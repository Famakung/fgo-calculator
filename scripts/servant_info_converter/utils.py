import os

from .constants import TRAIT_PLACEHOLDER, is_custom_trait
from .effect_map import TRAIT_ID_LABELS, NEGATIVE_TRAIT_LABELS, TRAIT_ICON_MAP
from .locale import LocaleMap, LocaleTriggerMap, get_active_locale


def trait_icon_token(trait_id) -> str:
    """Return '{{icon:<stem>}}' if trait_id maps to a known buff/debuff icon, else ''."""
    stem = TRAIT_ICON_MAP.get(trait_id) if trait_id else None
    return f"{{{{icon:{stem}}}}}" if stem else ""


def atomic_write_text(path, content, encoding="utf-8"):
    """Write text to a sibling temp file, then os.replace it into place.

    A crash mid-write leaves the destination untouched, so a failed sync never
    ships a half-written dataset. The temp file is removed on any failure.
    """
    tmp = f"{path}.tmp.{os.getpid()}"
    try:
        with open(tmp, "w", encoding=encoding) as f:
            f.write(content)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise

_TRIGGER_COMMAND_FLAGS = {
    "attackBeforeFunction": False,
    "attackBeforeFunctionMainOnly": False,
    "attackAfterFunction": False,
    "attackAfterFunctionMainOnly": False,
    "damageFunction": False,
    "deadattackFunction": False,
    "gutsFunction": False,
    "commandattackBeforeFunction": True,
    "commandattackBeforeFunctionMainOnly": True,
    "commandattackAfterFunction": True,
    "commandattackAfterFunctionMainOnly": True,
    "lastSelfturnprogressFunction": False,
    "selfturnendFunction": False,
    "selfturnstartFunction": False,
    "entryFunction": False,
    "continueFunction": False,
    "treasureDeviceAfterFunction": False,
    "treasureDeviceBeforeFunction": False,
    "npattackPrevBuff": False,
}
TRIGGER_INFO = LocaleTriggerMap(_TRIGGER_COMMAND_FLAGS)

AILMENT_IGNORE = {
    2729,
    3005,
    3010,
    2191,
    3045,
    3063,
    3004,
    3006,
    3007,
    3008,
    3009,
    3092,
    3093,
    3094,
    3095,
    3096,
    3100,
    3139,
    3140,
    3024,
    3064,
}

INDIVIDUALITIE_IGNORE = {
    3086,  # gutsBlock
    3057,  # buffChangeField
    3079,  # unknown field category
    3024,  # Guts
    3021,  # Evade
    3064,  # Anti-Enforcement DEF
}

FIELD_TRAITS = {
    2038,  # Sunlight
    2039,  # Near Water
    2073,  # Forest
    2121,  # Burning
    2392,  # City
    2730,  # Void Space
    2732,  # Near Water or Void Space
    2829,  # Millennium Castle
    2878,  # Aerial
    2884,  # Darkness
}

# Atlas's generic "unknown buff" icon. Mapping a trait to it would add a
# meaningless marker (e.g. "[Good] {{icon:bufficon_520}}"), so dynamic icon
# hydration only keeps traits whose addIndividuality buff has a specific icon.
_GENERIC_TRAIT_ICON = "bufficon_520"

# skill containers that carry functions in a servant/skill object.
_SKILL_GROUP_KEYS = ("skills", "noblePhantasms", "classPassive", "appendPassive")

# Servant-applied custom traits that mark a battle field condition.
_FIELD_BUFF_TYPES = ("fieldIndividuality", "toFieldChangeField")

# Function types whose trait references count stackable states ("per [X] state").
# Only "damageNpIndividualSum" counts buff stacks on the acting unit; the
# gainNp*Sum variants count units/targets present on the field, so their trait
# references mark field/entity states rather than stackable counters.
_COUNTING_FUNC_TYPES = ("damageNpIndividualSum",)

# Custom traits that act as stackable counters rather than binary states,
# discovered structurally in hydrate_dynamic_registries (zero hardcoded IDs).
STACKABLE_TRAITS: set[int] = set()


def fmt_trait_tag(trait_id, label: str) -> str:
    """Bracketed trait label with its icon token appended when the trait maps to one."""
    tok = trait_icon_token(trait_id)
    return f"[{label}] {tok}" if tok else f"[{label}]"


def _iter_functions(container):
    """Yield every function dict across a container's skill groups."""
    for key in _SKILL_GROUP_KEYS:
        for skill in container.get(key, []) or []:
            for fn in skill.get("functions", []) or []:
                yield fn


def _iter_function_lists(container):
    """Yield each function list across a container's skill groups."""
    for key in _SKILL_GROUP_KEYS:
        for skill in container.get(key, []) or []:
            yield skill.get("functions", []) or []


_URL_STEM_CACHE: dict[str, str] = {}


def url_file_stem(url: str) -> str:
    """Extract filename stem from a URL or path without urlparse/regex overhead (cached)."""
    cached = _URL_STEM_CACHE.get(url)
    if cached is not None:
        return cached
    s = url.split("?", 1)[0].split("#", 1)[0]
    scheme_idx = s.find("://")
    if scheme_idx >= 0:
        path_start = s.find("/", scheme_idx + 3)
        s = s[path_start:] if path_start >= 0 else ""
    slash = s.rfind("/")
    base = s[slash + 1 :] if slash >= 0 else s
    dot = base.rfind(".")
    stem = base[:dot] if dot > 0 else base
    _URL_STEM_CACHE[url] = stem
    return stem


def _buff_stem(buff) -> str:
    """Icon stem of a buff's icon URL ('' when absent)."""
    if not isinstance(buff, dict):
        return ""
    icon = buff.get("icon") or ""
    return url_file_stem(icon) if icon else ""


def _sv_int(sv, key):
    """Integer value of sv[key], or None when absent/non-integer."""
    if not isinstance(sv, dict):
        return None
    value = sv.get(key)
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _first_sval(fn):
    svals = fn.get("svals") or [{}]
    return svals[0] if svals else {}


def sub_state_count(sv) -> int:
    """Removal count of a subState sval; 0 means remove all.

    The count lives in 'Value' (oldest-first) or 'Value2' (newest-first).
    Only positive values count; both absent/0 means the removal has no limit.
    """
    v1 = _sv_int(sv, "Value") or 0
    v2 = _sv_int(sv, "Value2") or 0
    return (v1 if v1 > 0 else 0) + (v2 if v2 > 0 else 0)


def _resolve_add_individuality_trait_id(fn):
    """Primary trait id granted by an addIndividuality function, or None."""
    buffs = fn.get("buffs") or []
    if not buffs or buffs[0].get("type") != "addIndividuality":
        return None
    value = _sv_int(_first_sval(fn), "Value")
    if value is not None and value > 0 and value != TRAIT_PLACEHOLDER:
        return value
    for val in buffs[0].get("vals", []) or []:
        tid = val.get("id") if isinstance(val, dict) else None
        if is_custom_trait(tid):
            return tid
    return None


def _stack_consumption_trait_id(fns):
    """Trait id consumed by a repeating (subState, addState/addStateShort) loop, else None."""
    pairs = [f for f in fns if f.get("funcType") != "displayBuffstring"]
    if not pairs or len(pairs) % 2 != 0:
        return None
    consumed = None
    for i in range(0, len(pairs), 2):
        sub_fn, add_fn = pairs[i], pairs[i + 1]
        if sub_fn.get("funcType") != "subState" or not sub_fn.get("traitVals"):
            return None
        if add_fn.get("funcType") not in ("addState", "addStateShort") or not add_fn.get("buffs"):
            return None
        first = sub_fn["traitVals"][0]
        tid = first.get("id") if isinstance(first, dict) else None
        if not is_custom_trait(tid):
            return None
        if consumed is None:
            consumed = tid
        elif consumed != tid:
            return None
    return consumed


def _collect_stackable_traits(fns):
    """Record stackable counter traits from one function list's API signals."""
    run_tid = None
    run_len = 0
    for fn in fns:
        buffs = fn.get("buffs") or []
        btype = buffs[0].get("type") if buffs else None
        if btype == "addIndividuality":
            tid = _resolve_add_individuality_trait_id(fn)
            if tid is not None:
                if (_sv_int(_first_sval(fn), "SameBuffLimitNum") or 0) > 1:
                    STACKABLE_TRAITS.add(tid)
                run_len = run_len + 1 if tid == run_tid else 1
                run_tid = tid
                if run_len > 1 and is_custom_trait(tid):
                    STACKABLE_TRAITS.add(tid)
                continue
        run_tid, run_len = None, 0
        if fn.get("funcType") in _COUNTING_FUNC_TYPES:
            for key in ("functvals", "traitVals"):
                for t in fn.get(key) or []:
                    tid = t.get("id") if isinstance(t, dict) else None
                    if is_custom_trait(tid):
                        STACKABLE_TRAITS.add(tid)
    consumed = _stack_consumption_trait_id(fns)
    if consumed is not None:
        STACKABLE_TRAITS.add(consumed)


def hydrate_dynamic_registries(servants, inner_skills=None, equips=None):
    """Discover field traits, trait icons, and stackable counter traits from Atlas data.

    Adds servant-applied field traits to FIELD_TRAITS, addIndividuality and
    unique-stem custom status icons to TRAIT_ICON_MAP, and counter traits to
    STACKABLE_TRAITS so new servants work with no code edits. Static seed
    entries always win because additions use setdefault-style insertion.
    """
    servant_list = list(servants or [])
    containers = list(servant_list)
    containers.extend(equips or [])
    skill_iter = inner_skills.values() if isinstance(inner_skills, dict) else (inner_skills or [])
    for skill in skill_iter:
        containers.append({"skills": [skill]})

    # Innate entities (servant traits and ascension individuality) are binary
    # states, never stackable counters, so a counting function or a repeated
    # grant must not leak them into STACKABLE_TRAITS.
    innate_traits = set()
    for svt in servant_list:
        for trait in svt.get("traits") or []:
            tid = trait.get("id") if isinstance(trait, dict) else None
            if tid is not None:
                innate_traits.add(tid)
        asc_indv = ((svt.get("ascensionAdd") or {}).get("individuality") or {}).get("ascension") or {}
        for trait_list in asc_indv.values():
            for trait in trait_list or []:
                tid = trait.get("id") if isinstance(trait, dict) else None
                if tid is not None:
                    innate_traits.add(tid)

    non_add_stems = {}
    for container in containers:
        for fn in _iter_functions(container):
            for buff in fn.get("buffs", []) or []:
                btype = buff.get("type")
                if btype in _FIELD_BUFF_TYPES:
                    for val in buff.get("vals", []) or []:
                        tid = val.get("id") if isinstance(val, dict) else None
                        if is_custom_trait(tid):
                            FIELD_TRAITS.add(tid)
                # shortcut: 520 is unreadable as an icon, so only specific icons hydrate.
                stem = _buff_stem(buff)
                if not stem or stem == _GENERIC_TRAIT_ICON:
                    continue
                if btype == "addIndividuality":
                    for sv in fn.get("svals", []) or []:
                        value = _sv_int(sv, "Value")
                        if value is not None and value > 0 and value != TRAIT_PLACEHOLDER:
                            TRAIT_ICON_MAP.setdefault(value, stem)
                    trait_id = _resolve_add_individuality_trait_id(fn)
                    if trait_id is not None:
                        TRAIT_ICON_MAP.setdefault(trait_id, stem)
                else:
                    for val in buff.get("vals", []) or []:
                        tid = val.get("id") if isinstance(val, dict) else None
                        if is_custom_trait(tid):
                            non_add_stems.setdefault(tid, set()).add(stem)
        for fns in _iter_function_lists(container):
            _collect_stackable_traits(fns)

    # A custom status carried by exactly one distinct icon stem is that icon.
    for tid, stems in non_add_stems.items():
        if len(stems) == 1:
            TRAIT_ICON_MAP.setdefault(tid, next(iter(stems)))

    # Field markers and innate entity traits are binary states, never counters.
    STACKABLE_TRAITS.difference_update(innate_traits)
    STACKABLE_TRAITS.difference_update(FIELD_TRAITS)

CARD_MAP = {
    "1": "A",
    "2": "B",
    "3": "Q",
    "arts": "A",
    "buster": "B",
    "quick": "Q",
}
CARD_NAMES = LocaleMap("card_names")
ASC_ORD = {"1": "1st", "2": "2nd", "3": "3rd", "4": "4th"}
STRENGTH_ORDINALS = ["1st", "2nd", "3rd", "4th", "5th"]
NP_GAIN_CARD_KEY = {
    "1": "arts",
    "2": "buster",
    "3": "quick",
    "arts": "arts",
    "buster": "buster",
    "quick": "quick",
}

ATTR_LABELS = LocaleMap("attr_labels")
GENDER_LABELS = LocaleMap("gender_labels", int_keys=True)
_GENDER_TRAIT_IDS = frozenset((1, 2, 3))


def _match_profile_traits(traits, prefix):
    """Filter profile trait entries, restricting gender to canonical IDs 1/2/3 (skips e.g. 2615 genderCaenisServant)."""
    if prefix == "gender":
        return [t for t in traits if t.get("id") in _GENDER_TRAIT_IDS]
    return [t for t in traits if t.get("name", "").startswith(prefix)]


def get_card_prefix(buff):
    traits = buff.get("ckSelfIndv", []) or buff.get("ckOpIndv", [])
    trait_ids = {indv.get("id") for indv in traits}
    labels = []
    for indv in traits:
        tid = indv["id"]
        if tid in (3139, 4008):
            continue
        if tid == 3018 and {3021, 3022}.issubset(trait_ids):
            continue
        label = TRAIT_ID_LABELS.get(tid, fmt_trait_name(indv))
        if label:
            s_label = str(label)
            if s_label not in labels:
                labels.append(s_label)
    if not labels:
        return ""
    or_word = get_active_locale().phrase("conj_or")
    return f" {or_word} ".join(labels) + " "


def apply_card_prefix(buff_type, template, card_prefix, icon_token=""):
    if not card_prefix or buff_type in (
        "overwriteSvtCardType",
        "buffConvert",
        "avoidFunctionExecuteSelf",
        "upHate",
        "preventDeathByDamage",
        "upToleranceSubstate",
    ):
        return template
    loc = get_active_locale()
    clean_prefix = card_prefix.strip()
    is_card = clean_prefix in ("Arts", "Buster", "Quick", "Extra")
    overrides = loc.section("card_prefix_overrides")
    for key in (
        f"{buff_type}:{clean_prefix}",
        f"{buff_type}:*card*" if is_card else f"{buff_type}:*trait*",
    ):
        if key in overrides:
            res = overrides[key].replace("{prefix}", clean_prefix)
            if "{icon}" in res:
                res = res.replace("{icon}", icon_token)
                while "  " in res:
                    res = res.replace("  ", " ")
                res = res.strip()
            return res

    aliases = loc.section("card_prefix_aliases")
    for alt in aliases.get(clean_prefix, ()):
        if alt in template:
            return template

    card_word = loc.phrase("card_word")
    if card_word and card_word in template:
        card_fmt = loc.phrase("card_word_with_prefix", prefix=clean_prefix)
        return template.replace(card_word, card_fmt, 1)

    if is_card and "Critical" in template:
        return template.replace("Critical", f"{clean_prefix} Card Critical")

    if not is_card:
        for val_sep in (" by {val}", " {val}"):
            if val_sep in template:
                effect = template.split(val_sep, 1)[0]
                if clean_prefix.lower() in effect.lower():
                    return template
                for alt in aliases.get(clean_prefix, ()):
                    if alt in effect:
                        return template
                lead = f"{icon_token} " if icon_token else ""
                if loc.target_order == "before_val":
                    return f"{effect} {lead}[{clean_prefix}]" + template[len(effect):]
                return f"{effect} {lead}[{clean_prefix}]{val_sep}"

    if clean_prefix.lower() in template.lower():
        return template
    return f"{clean_prefix} {template}"


def is_demerit(fn, invert_perspective=False):
    target = fn.get("funcTargetType", "")
    team = fn.get("funcTargetTeam", "")
    # If the function itself targets the enemy team, it's not a demerit for the player.
    if team == "enemy":
        return False
    if invert_perspective:
        if target == "self" or (target.startswith("pt") and not target.startswith("ptAndEnemy")):
            return False
    elif target in ("enemy", "enemyOne", "enemyAll"):
        return False
    if (fn.get("svals") or [{}])[0].get("FieldBuffApplyTarget") == 2:
        return False
    # Check for specific demerit buff (id 3005) or demerit func types
    for b in fn.get("buffs", []):
        if any(v.get("id") == 3005 for v in b.get("vals", [])):
            return True
    if fn.get("funcType") in (
        "lossHp",
        "lossHpSafe",
        "lossNp",
        "lossStar",
        "forceInstantDeath",
    ):
        return True
    return False


def fmt_quest_field_prefix(fn) -> str:
    """Return a leading Type-1 (No Effect) field-condition prefix for the active locale, else ''."""
    loc = get_active_locale()
    quest_fields = fn.get("funcquestTvals", [])
    if not quest_fields:
        return ""
    or_word = loc.phrase("conj_or")
    labels = [f"[{fmt_trait_name(t)}]" for t in quest_fields]
    if len(labels) > 2:
        joined = ", ".join(labels[:-1]) + f" {or_word} {labels[-1]}"
    else:
        joined = f" {or_word} ".join(labels)
    return loc.phrase("quest_field_prefix", joined=joined)


def fmt_quest_field_target(fn, target):
    """Return target unchanged: quest-field handling now lives in fmt_quest_field_prefix for all locales."""
    return target


def insert_tval_into_target(target, tval_str):
    """Weave a bracketed trait string into a party/enemy target phrase."""
    loc = get_active_locale()
    for pattern, tmpl in loc.section("target_trait_patterns").items():
        if pattern in target:
            return target.replace(pattern, tmpl.format(tval=tval_str), 1)
    return f"{target} {tval_str}"


def _repeat_target_noun(target, labels):
    """Repeat a target's noun for each trait when the active locale enables it (e.g. EN)."""
    loc = get_active_locale()
    patterns = loc.section("target_repeat_patterns")
    if not patterns:
        return None
    conj = loc.phrase("target_union_conj")
    comma = ", " if loc.oxford_comma else " "
    for pattern, parts in patterns.items():
        if pattern in target and isinstance(parts, list) and len(parts) == 2:
            head, noun = parts
            brackets = [f"[{label}]" for label in labels]
            if len(brackets) == 2:
                woven = f"{head} {brackets[0]} {noun} {conj} {brackets[1]} {noun}"
            else:
                woven = f"{head} {', '.join(brackets[:-1])}{comma}{conj} {brackets[-1]} {noun}"
            return target.replace(pattern, woven, 1)
    return None


def _join_trait_brackets(labels, conjunction=None, icons=None, skip_token=""):
    """Join labels in separate brackets with the active locale's conjunction style."""
    loc = get_active_locale()
    if conjunction is None:
        conjunction = loc.phrase("conj_and")

    def bracket(label):
        tok = icons.get(label) if icons else None
        suffix = f" {tok}" if tok and tok != skip_token else ""
        return f"[{label}]{suffix}"

    brackets = [bracket(label) for label in labels]
    if not brackets:
        return ""
    if len(brackets) == 1:
        return brackets[0]
    if len(brackets) == 2:
        return f"{brackets[0]} {conjunction} {brackets[1]}"
    sep = f", {conjunction} " if loc.oxford_comma else f" {conjunction} "
    return ", ".join(brackets[:-1]) + sep + brackets[-1]


def _join_single_bracket(labels, conjunction=None):
    """Join labels inside one bracket with the active locale's conjunction style."""
    loc = get_active_locale()
    if conjunction is None:
        conjunction = loc.phrase("conj_and")
    if not labels:
        return ""
    if len(labels) == 1:
        inner = labels[0]
    elif len(labels) == 2:
        inner = f"{labels[0]} {conjunction} {labels[1]}"
    else:
        sep = f", {conjunction} " if loc.oxford_comma else f" {conjunction} "
        inner = ", ".join(labels[:-1]) + sep + labels[-1]
    return f"[{inner}]"


def _collapse_servant_pair(labels, servant_labels=None):
    """Collapse a two-trait Servant pair into one compound label."""
    if len(labels) != 2:
        return labels
    loc = get_active_locale()
    loc_svt = TRAIT_ID_LABELS.get(2011, "Servant")
    loc_svts = TRAIT_ID_LABELS.get(1000, "Servants")
    if servant_labels is None:
        s_set = {"Servant", "Servants", loc_svt, loc_svts}
    else:
        s_set = set(servant_labels) | {loc_svt, loc_svts}
    servants = [label for label in labels if label in s_set]
    others = [label for label in labels if label not in s_set]
    if len(servants) != 1 or len(others) != 1:
        return labels
    other = others[0]
    if any(other.endswith(s) or other.startswith(s) for s in s_set if s):
        return [other]
    return [loc.phrase("servant_pair", other=other)]


def apply_tvals_target(target, tvals, *, target_type=""):
    loc = get_active_locale()
    if target_type in ("self", "selfOnly"):
        return target
    self_targets = {
        "for yourself",
        "yourself",
        loc.target("self", "apply"),
        loc.target("self", "of"),
    }
    if target in self_targets:
        return target

    tval_ids = {t.get("id") for t in tvals}
    positives = []
    negatives = []  # (display_label, base_label, is_prephrased)
    legacy_labels = []
    for t in tvals:
        tid = t.get("id")
        if tid == 3139:
            continue
        if tid in (2018, 2040) and (tval_ids & {1002, 1119, 2000}):
            continue
        name = loc.phrase("trait_genderless") if tid == 3 else fmt_trait_name(t)
        if t.get("negative") and tid in NEGATIVE_TRAIT_LABELS:
            label = NEGATIVE_TRAIT_LABELS[tid]
            if label not in [n[0] for n in negatives]:
                negatives.append((label, label, tid == 10000))
        elif t.get("negative"):
            label = loc.phrase("not_trait", name=name)
            if name not in [n[1] for n in negatives]:
                negatives.append((label, name, False))
        else:
            label = name
            if name not in positives:
                positives.append(name)
        if label not in legacy_labels:
            legacy_labels.append(label)

    if not positives and not negatives:
        return target

    # Atlas pairs the base "Servants" trait (1000) with one restriction in
    # overWriteTvalsList, e.g. "Servants with Shinsengumi". That is one concept,
    # not a union, so format via locale phrase.
    if 1000 in tval_ids:
        svts_lbl = TRAIT_ID_LABELS.get(1000, "Servants")
        others = [lbl for lbl in legacy_labels if lbl != svts_lbl]
        if others:
            with_word = loc.phrase("conj_with")
            joined_others = f" {with_word} ".join(others)
            if len(others) == 1 and any(t.get("id") in (200, 201, 202, 203, 204) for t in tvals):
                phrase = loc.phrase("servants_with_attr", trait=joined_others)
            else:
                phrase = loc.phrase("servants_with_trait", trait=joined_others)
            return insert_tval_into_target(target, f"[{phrase}]")
        return insert_tval_into_target(target, f"[{svts_lbl}]")

    # Collapse a two-trait "Servant" pair into a single "{Trait} Servant" label.
    positives = _collapse_servant_pair(positives)

    # Positive union: one trait is woven in; two or more repeat the target noun (EN) or join (TH).
    union_conj = loc.phrase("target_union_conj")
    if len(positives) == 1:
        result = insert_tval_into_target(target, f"[{positives[0]}]")
    elif len(positives) > 1:
        result = _repeat_target_noun(target, positives) or insert_tval_into_target(
            target, _join_trait_brackets(positives, conjunction=union_conj)
        )
    else:
        result = target

    # A lone negative keeps its historical "[not X]" / "[Non-King]" form.
    if len(negatives) == 1 and not positives:
        return insert_tval_into_target(target, f"[{negatives[0][0]}]")

    plain = [base for _, base, prephrased in negatives if not prephrased]
    if plain:
        result += loc.phrase("except_clause", traits=_join_trait_brackets(plain))
    for label, _, prephrased in negatives:
        if prephrased:
            result += f" ({label})"
    return result


def fmt_trait_name(trait):
    if not isinstance(trait, dict):
        tid = trait
        if tid in TRAIT_ID_LABELS:
            return TRAIT_ID_LABELS[tid]
        return f"{tid}:Unknown"
    tid = trait.get("id")
    if tid in TRAIT_ID_LABELS:
        return TRAIT_ID_LABELS[tid]
    name = trait.get("name", "Unknown")
    if not name or name == "unknown":
        name = "Unknown"
    return f"{tid}:{name}"


def fmt_asc_ordinal(ascs):
    return "&".join(ASC_ORD.get(str(a), f"{a}th") for a in sorted(ascs)) + " Ascension"


def fmt_attribute(data):
    base_key = data.get("attribute", "")
    base = ATTR_LABELS.get(base_key, base_key.capitalize())
    asc_map = data.get("ascensionAdd", {}).get("attribute", {}).get("ascension", {})
    if not asc_map:
        return base

    all_vals = {}
    for asc_num in (0, 1, 2, 3, 4):
        attr_val = asc_map.get(str(asc_num))
        all_vals[asc_num] = ATTR_LABELS.get(attr_val, attr_val.capitalize()) if attr_val else base

    if len(set(all_vals.values())) == 1:
        return base

    grouped = {}
    for asc_num, label in sorted(all_vals.items()):
        grouped.setdefault(label, []).append(_ASC_DISPLAY[asc_num])

    parts = []
    for label, ascs in sorted(grouped.items(), key=lambda x: min(x[1])):
        asc_label = fmt_asc_ordinal(sorted(set(ascs)))
        parts.append(f"{label}({asc_label})")
    return ", ".join(parts)


def get_ascension_profile_variants(data):
    """Detect if a servant has differing traits (attribute, alignment, gender) across ascensions."""
    base_attr_key = data.get("attribute", "")
    base_attr = ATTR_LABELS.get(base_attr_key, base_attr_key.capitalize())
    asc_attr_map = data.get("ascensionAdd", {}).get("attribute", {}).get("ascension", {})

    attrs = {}
    for a in (0, 1, 2, 3, 4):
        raw = asc_attr_map.get(str(a))
        attrs[a] = ATTR_LABELS.get(raw, raw.capitalize()) if raw else base_attr

    indv_map = data.get("ascensionAdd", {}).get("individuality", {}).get("ascension", {})
    base_align = _match_profile_traits(data.get("traits", []), "alignment")
    base_gender = _match_profile_traits(data.get("traits", []), "gender")

    aligns = {}
    genders = {}
    for a in (0, 1, 2, 3, 4):
        t_list = indv_map.get(str(a), [])
        m_align = _match_profile_traits(t_list, "alignment")
        aligns[a] = tuple(sorted(t["id"] for t in (m_align or base_align)))
        m_gender = _match_profile_traits(t_list, "gender")
        genders[a] = tuple(sorted(t["id"] for t in (m_gender or base_gender)))

    has_diff = (
        len(set(attrs.values())) > 1
        or len(set(aligns.values())) > 1
        or len(set(genders.values())) > 1
    )
    if not has_diff:
        return None

    groups = {}
    for a in (0, 1, 2, 3, 4):
        key = (attrs[a], aligns[a], genders[a])
        disp = _ASC_DISPLAY[a]
        groups.setdefault(key, []).append(disp)

    result = []
    for (attr, align_ids, gender_ids), disp_list in sorted(
        groups.items(), key=lambda item: min(item[1])
    ):
        asc_tag = fmt_asc_ordinal(sorted(set(disp_list)))

        align_traits = [t for t in data.get("traits", []) if t["id"] in align_ids]
        if not align_traits and indv_map:
            for t_list in indv_map.values():
                align_traits = [t for t in t_list if t["id"] in align_ids]
                if align_traits:
                    break
        align_label = _join_trait_labels(align_traits, TRAIT_ID_LABELS)

        gender_traits = [t for t in data.get("traits", []) if t["id"] in gender_ids]
        if not gender_traits and indv_map:
            for t_list in indv_map.values():
                gender_traits = [t for t in t_list if t["id"] in gender_ids]
                if gender_traits:
                    break
        gender_label = _join_trait_labels(gender_traits, GENDER_LABELS)

        result.append({
            "tag": asc_tag,
            "attribute": attr,
            "alignment": align_label,
            "gender": gender_label,
        })
    return result


def fmt_attribute_blocks(data):
    """Format Sub-Attribute line(s)."""
    base_key = data.get("attribute", "")
    base = ATTR_LABELS.get(base_key, base_key.capitalize())
    asc_map = data.get("ascensionAdd", {}).get("attribute", {}).get("ascension", {})
    if not asc_map:
        return [f"Sub-Attribute: {base}"]

    all_vals = {}
    for asc_num in (0, 1, 2, 3, 4):
        attr_val = asc_map.get(str(asc_num))
        all_vals[asc_num] = ATTR_LABELS.get(attr_val, attr_val.capitalize()) if attr_val else base

    if len(set(all_vals.values())) == 1:
        return [f"Sub-Attribute: {base}"]

    grouped = {}
    for asc_num, label in sorted(all_vals.items()):
        grouped.setdefault(label, []).append(_ASC_DISPLAY[asc_num])

    lines = []
    for label, ascs in sorted(grouped.items(), key=lambda x: min(x[1])):
        asc_label = fmt_asc_ordinal(sorted(set(ascs)))
        lines.append(f"[{asc_label}]")
        lines.append(f"Sub-Attribute: {label}")
    return lines


def fmt_alignment_blocks(data):
    """Format Alignment line(s)."""
    base_traits = [t for t in data.get("traits", []) if t.get("name", "").startswith("alignment")]
    indv = data.get("ascensionAdd", {}).get("individuality", {}).get("ascension", {})
    if not indv:
        return [f"Alignment: {_join_trait_labels(base_traits, TRAIT_ID_LABELS)}"]

    all_aligns = {}
    for a in (0, 1, 2, 3, 4):
        t_list = indv.get(str(a), [])
        m_align = [t for t in t_list if t.get("name", "").startswith("alignment")]
        all_aligns[a] = m_align or base_traits

    first_ids = tuple(sorted(t["id"] for t in all_aligns[0]))
    if all(tuple(sorted(t["id"] for t in v)) == first_ids for v in all_aligns.values()):
        return [f"Alignment: {_join_trait_labels(all_aligns[0], TRAIT_ID_LABELS)}"]

    groups = {}
    for a in (0, 1, 2, 3, 4):
        key = tuple(sorted(t["id"] for t in all_aligns[a]))
        groups.setdefault(key, []).append(_ASC_DISPLAY[a])

    lines = []
    for trait_ids, ascs in sorted(groups.items(), key=lambda item: min(item[1])):
        asc_label = fmt_asc_ordinal(sorted(set(ascs)))
        matching = next(t for t in all_aligns.values() if tuple(sorted(t2["id"] for t2 in t)) == trait_ids)
        label = _join_trait_labels(matching, TRAIT_ID_LABELS)
        lines.append(f"[{asc_label}]")
        lines.append(f"Alignment: {label}")
    return lines


def fmt_gender_blocks(data):
    """Format Gender line(s)."""
    base_traits = _match_profile_traits(data.get("traits", []), "gender")
    indv = data.get("ascensionAdd", {}).get("individuality", {}).get("ascension", {})
    if not indv:
        return [f"Gender: {_join_trait_labels(base_traits, GENDER_LABELS)}"]

    all_genders = {}
    for a in (0, 1, 2, 3, 4):
        t_list = indv.get(str(a), [])
        m_gender = _match_profile_traits(t_list, "gender")
        all_genders[a] = m_gender or base_traits

    first_ids = tuple(sorted(t["id"] for t in all_genders[0]))
    if all(tuple(sorted(t["id"] for t in v)) == first_ids for v in all_genders.values()):
        return [f"Gender: {_join_trait_labels(all_genders[0], GENDER_LABELS)}"]

    groups = {}
    for a in (0, 1, 2, 3, 4):
        key = tuple(sorted(t["id"] for t in all_genders[a]))
        groups.setdefault(key, []).append(_ASC_DISPLAY[a])

    lines = []
    for trait_ids, ascs in sorted(groups.items(), key=lambda item: min(item[1])):
        asc_label = fmt_asc_ordinal(sorted(set(ascs)))
        matching = next(t for t in all_genders.values() if tuple(sorted(t2["id"] for t2 in t)) == trait_ids)
        label = _join_trait_labels(matching, GENDER_LABELS)
        lines.append(f"[{asc_label}]")
        lines.append(f"Gender: {label}")
    return lines


_ASC_DISPLAY = {0: 1, 1: 2, 2: 2, 3: 3, 4: 3}


def fmt_trait_by_asc(data, trait_prefix, label_map):
    """Resolve a trait value across ascensions from individuality data."""
    base_traits = _match_profile_traits(data.get("traits", []), trait_prefix)
    indv = data.get("ascensionAdd", {}).get("individuality", {}).get("ascension", {})
    if not indv:
        return _join_trait_labels(base_traits, label_map)

    by_asc = {}
    for asc_key, traits in sorted(indv.items()):
        asc_num = int(asc_key)
        matching = _match_profile_traits(traits, trait_prefix)
        by_asc[asc_num] = matching if matching else base_traits

    if not any(by_asc.values()):
        return _join_trait_labels(base_traits, label_map)

    first_val = next(iter(by_asc.values()))
    first_ids = tuple(sorted(t["id"] for t in first_val))
    all_same = all(
        tuple(sorted(t["id"] for t in v)) == first_ids for v in by_asc.values()
    )
    if all_same:
        return _join_trait_labels(first_val, label_map)

    grouped = {}
    for asc_num, traits in sorted(by_asc.items()):
        key = tuple(sorted(t["id"] for t in traits))
        grouped.setdefault(key, []).append(_ASC_DISPLAY[asc_num])

    parts = []
    for trait_ids, ascs in grouped.items():
        trait = next(
            t
            for t in by_asc.values()
            if tuple(sorted(t2["id"] for t2 in t)) == trait_ids
        )
        label = _join_trait_labels(trait, label_map)
        asc_label = fmt_asc_ordinal(sorted(set(ascs)))
        parts.append(f"{label}({asc_label})")
    return ", ".join(parts)


_PROFILE_TRAIT_ID_MIN = 1000
_PROFILE_TRAIT_ID_MAX = 100000
# Universally redundant or internal-only traits never shown as profile badges.
_PROFILE_TRAIT_EXCLUDED = frozenset(
    {
        1000,  # Servants (universal)
        2008,  # weakToEnumaElish (broad; overlaps Star Attribute)
        2011,  # skyOrEarthServant (generic "Servant")
        2018,  # Undead or Demon (composite duplicate)
        2037,  # skyOrEarthExceptPseudoAndDemiServant (broad; overlaps Sub-Attribute)
        2040,  # Divine, Demon, or Undead (composite duplicate)
        2075,  # Saber-class Servant (redundant with Class)
        2858,  # Seven Knights Servant (redundant with Class)
        2875,  # internal ascension gate
        2876,  # internal ascension gate
        5000,  # canBeInBattle (internal)
    }
)
_PROFILE_TRAIT_STAGES = (1, 2, 3)


def _asc_stage(asc_key):
    """Battle sprite stage (1-3) for an ascensionAdd individuality key, or None."""
    key = str(asc_key)
    return _ASC_DISPLAY.get(int(key)) if key.lstrip("-").isdigit() else None


def _profile_trait_id_set(traits):
    """Labeled, profile-relevant trait IDs from one Atlas trait list."""
    ids = set()
    for trait in traits or []:
        tid = trait.get("id") if isinstance(trait, dict) else None
        if tid is None or tid in _PROFILE_TRAIT_EXCLUDED:
            continue
        if not (_PROFILE_TRAIT_ID_MIN <= tid < _PROFILE_TRAIT_ID_MAX):
            continue
        if not TRAIT_ID_LABELS.get(tid):
            continue
        ids.add(tid)
    return ids


def _fmt_trait_stages(stages, stage_prefix, stage_labels):
    """Render ascending stages as a range (``1st-2nd``) or a list (``1st, 3rd``)."""
    names = [str(stage_labels.get(str(s), s)) for s in stages]
    is_contiguous = len(stages) > 1 and stages[-1] - stages[0] == len(stages) - 1
    if is_contiguous:
        return f"{stage_prefix}{names[0]}-{names[-1]}"
    return f"{stage_prefix}{', '.join(names)}"


def fmt_profile_traits(svt_obj, costume_id=None):
    """Localized trait badges for one servant form.

    Resolves the effective traits of every battle stage from base ``traits`` plus
    ``ascensionAdd.individuality.ascension`` (empty list inherits base, non-empty
    replaces it) and adds Spiritron Dress traits from
    ``ascensionAdd.individuality.costume``. Always-present traits render bare; a
    stage-gated or dress-only trait carries a localized parenthetical qualifier.
    Labels come from TRAIT_ID_LABELS and qualifier wording from the active locale.
    """
    data = svt_obj or {}
    indv = (data.get("ascensionAdd") or {}).get("individuality") or {}
    base_traits = data.get("traits") or []
    if costume_id is not None:
        bound = (indv.get("costume") or {}).get(str(costume_id))
        effective = bound if bound else base_traits
        # A Spiritron Dress form shows only its own bound traits, never ascension overrides.
        return [TRAIT_ID_LABELS[tid] for tid in sorted(_profile_trait_id_set(effective))]

    base_ids = _profile_trait_id_set(base_traits)
    asc_map = indv.get("ascension") or {}
    stage_ids = {}
    for stage in _PROFILE_TRAIT_STAGES:
        ids = set()
        overridden = False
        for asc_key, traits in asc_map.items():
            if _asc_stage(asc_key) != stage:
                continue
            overridden = True
            ids |= _profile_trait_id_set(traits) if traits else base_ids
        stage_ids[stage] = ids if overridden else base_ids

    universe = stage_ids[1] | stage_ids[2] | stage_ids[3]
    always = universe & stage_ids[1] & stage_ids[2] & stage_ids[3]

    costume_ids = set()
    if costume_id is None:
        for traits in (indv.get("costume") or {}).values():
            costume_ids |= _profile_trait_id_set(traits)

    loc = get_active_locale()
    stage_prefix = loc.phrase("profile_trait_stage_prefix")
    stage_labels = loc.section("trait_stage_labels")
    costume_qualifier = loc.phrase("profile_trait_costume_qualifier")

    out = [TRAIT_ID_LABELS[tid] for tid in sorted(always)]
    for tid in sorted(universe - always):
        stages = [s for s in _PROFILE_TRAIT_STAGES if tid in stage_ids[s]]
        qualifiers = [_fmt_trait_stages(stages, stage_prefix, stage_labels)]
        if tid in costume_ids:
            qualifiers.append(costume_qualifier)
        out.append(f"{TRAIT_ID_LABELS[tid]} ({', '.join(qualifiers)})")
    for tid in sorted(costume_ids - universe):
        out.append(f"{TRAIT_ID_LABELS[tid]} ({costume_qualifier})")
    return out


def _join_trait_labels(traits, label_map):
    """Join trait labels with '-' for multi-value traits (e.g. alignment)."""
    labels = [
        label_map.get(t["id"], t.get("name", "Unknown")) for t in sorted(traits, key=lambda x: x["id"])
    ]
    return "-".join(labels) if labels else "Unknown"


def fmt(n):
    return f"{n:,}"


def fmt_val_range(v0, v9, divisor, is_pct):
    def process(v):
        if v is None:
            return None
        r = v / divisor if divisor > 1 else v
        return int(r) if isinstance(r, float) and r == int(r) else r

    pv0 = process(v0)
    pv9 = process(v9)
    suffix = "%" if is_pct else ""
    if pv0 is None:
        return ""
    if pv9 is None or pv0 == pv9:
        return f"{pv0}{suffix}"
    return f"{pv0}-{pv9}{suffix}"


def fmt_sub_state_label(label: str, is_singular: bool) -> str:
    if is_singular:
        if label.endswith(("Buffs", "Debuffs")):
            return label[:-1]
        return label
    if label in ("Buff", "Debuff", "Mental Debuff"):
        return f"{label}s"
    return label


def fmt_sub_state_target_arg(labels, joined_labels: str, target: str, loc) -> str:
    """Return the `of`-target argument for a subState removal phrase.

    Thai ('before_val') glues the target to a bare single-word label so
    `ลบล้างดีบัฟ ของตนเอง` becomes `ลบล้างดีบัฟของตนเอง`. Bracketed statuses,
    icon-tagged labels, multi-item lists and labels with inner spaces keep the
    separating space. English keeps the target untouched (templates hold it).
    """
    if loc.target_order != "before_val" or not target:
        return target
    needs_space = len(labels) > 1 or " " in joined_labels or joined_labels.endswith(("]", "}"))
    return f" {target}" if needs_space else target


def fmt_condition(turn, count, turn_end=None, extra=None, count_end=None):
    loc = get_active_locale()
    parts = []
    if count > 0:
        if count_end is not None and count_end > 0 and count_end != count:
            parts.append(loc.phrase("time_plural", n=f"{count}-{count_end}"))
        else:
            parts.append(loc.phrase("time_plural" if count > 1 else "time_singular", n=count))
    if turn > 0:
        if turn_end is not None and turn_end > 0 and turn_end != turn:
            parts.append(loc.phrase("turn_range", start=turn, end=turn_end))
        else:
            parts.append(loc.phrase("turn_plural" if turn > 1 else "turn_singular", n=turn))
    if extra:
        parts.append(extra)
    return f"({', '.join(parts)})" if parts else ""


def fmt_hp_cond(buff):
    loc = get_active_locale()
    script = buff.get("script", {})
    hp_lower = script.get("HP_LOWER")
    hp_higher = script.get("HP_HIGHER")
    if hp_lower is not None:
        pct = hp_lower // 10
        return loc.phrase("hp_eq" if pct == 1 else "hp_lte", pct=pct)
    if hp_higher is not None:
        pct = hp_higher // 10
        return loc.phrase("hp_eq" if pct == 100 else "hp_gte", pct=pct)
    return ""


def oc_last(fn, svals):
    last = (
        fn.get("svals5")
        or fn.get("svals4")
        or fn.get("svals3")
        or fn.get("svals2")
        or svals
    )
    return last[0] if last else {}


def fmt_asc_label(asc_set):
    if not asc_set:
        return ""
    return (
        "&".join(ASC_ORD.get(str(a), f"{a}th") for a in sorted(asc_set)) + " Ascension"
    )


def get_ascension_conditions(item, svt_id, svt_key=None):
    """Extract ascension numbers from releaseConditions."""
    if svt_key:
        ssvt = next((s for s in item.get(svt_key, []) if s.get("svtId") == svt_id), None)
        if not ssvt:
            return set()
        conditions = ssvt.get("releaseConditions", [])
    else:
        conditions = item.get("releaseConditions", [])

    ascs = set()
    for c in conditions:
        if c["condType"] == "equipWithTargetCostume":
            num = c["condNum"]
            if 1 <= num <= 4:
                ascs.add(num if num < 4 else 3)
            elif num >= 11:
                # Costume-locked (Spiritron Dress) skill/NP: attribute to Stage 3 unless the
                # item pins a specific ascension through condLimitCount.
                lim = item.get("condLimitCount")
                ascs.add(lim if isinstance(lim, int) and 2 <= lim <= 3 else 3)
    return ascs


def group_items_with_meta(items, svt_id, item_prefix, svt_key=None, include_num=True):
    """Group items by num, then by strengthStatus, returning (item, label, tier, strengthen_tag, asc_label)."""
    groups = {}
    for item in items:
        groups.setdefault(item.get("num", 1), []).append(item)

    result = []
    for num in sorted(groups):
        group = sorted(groups[num], key=lambda x: x["id"])
        by_ss = {}
        for item in group:
            ss = item.get("strengthStatus", 0)
            by_ss.setdefault(ss, []).append(item)

        def _ss_sort_key(ss):
            items_in_ss = by_ss[ss]
            prios = [it["priority"] for it in items_in_ss if it.get("priority") is not None]
            if prios:
                return (0, min(prios), 1 if ss == 99 else 0, -ss)
            if 99 in by_ss:
                return (1, 1 if ss == 99 else 0, -ss if ss > 0 else -1000, 0)
            return (1, 0, ss, 0)

        sorted_ss = sorted(by_ss.keys(), key=_ss_sort_key)
        for i, ss in enumerate(sorted_ss):
            sub_group = by_ss[ss]
            prefix = f"{item_prefix} {num}" if include_num else item_prefix
            strengthen_tag = ""
            if len(sorted_ss) > 1 and i > 0:
                if len(sorted_ss) == 2:
                    strengthen_tag = " [Strengthen]"
                else:
                    strengthen_tag = f" [{STRENGTH_ORDINALS[i - 1]} Strengthen]"

            if len(sub_group) > 1:
                item_to_ascs, all_defined = {}, set()
                for item in sub_group:
                    ascs = get_ascension_conditions(item, svt_id, svt_key)
                    item_to_ascs[item["id"]] = ascs
                    all_defined.update(ascs)

                possible = {1, 2, 3}
                remaining = possible - all_defined
                undefined_items = [it for it in sub_group if not item_to_ascs[it["id"]]]
                if len(undefined_items) == 1 and remaining:
                    item_to_ascs[undefined_items[0]["id"]] = remaining

                def _asc_sort_key(it):
                    ascs = item_to_ascs.get(it["id"], set())
                    min_asc = min(ascs) if ascs else 999
                    variant_order = 1 if it.get("_is_variant") else 0
                    return (min_asc, variant_order, it.get("priority", 0), it["id"])

                sorted_sub_group = sorted(sub_group, key=_asc_sort_key)

                for item in sorted_sub_group:
                    asc_label = fmt_asc_label(item_to_ascs[item["id"]])
                    asc_tag = f" [{asc_label}]" if asc_label else ""
                    label = f"{prefix} ({item['name']}){strengthen_tag}{asc_tag}"
                    result.append((item, label, i, strengthen_tag, asc_label))
            else:
                item = sub_group[0]
                label = f"{prefix} ({item['name']}){strengthen_tag}"
                result.append((item, label, i, strengthen_tag, ""))
    return result


def group_and_label_items(items, svt_id, item_prefix, svt_key=None, include_num=True):
    """Group items by num, then by strengthStatus, and assign strengthen/ascension tags."""
    return [
        (item, label)
        for item, label, _tier, _stag, _asc in group_items_with_meta(
            items, svt_id, item_prefix, svt_key=svt_key, include_num=include_num
        )
    ]


def find_transform_svt_id(data):
    """Find secondary servant ID for transform servants (e.g. Aoko, Prélati, Jekyll)."""
    relate_transform = data.get("relateId", {}).get("transform")
    if relate_transform:
        if isinstance(relate_transform, list) and relate_transform:
            tid = relate_transform[0]
            if tid != data.get("id"):
                return tid
        elif isinstance(relate_transform, int) and relate_transform != data.get("id"):
            return relate_transform

    for sk in data.get("skills", []) + data.get("noblePhantasms", []):
        for fn in sk.get("functions", []):
            if fn.get("funcType") == "transformServant":
                svals = fn.get("svals") or [{}]
                if svals:
                    tid = svals[0].get("Value")
                    if tid and tid != data.get("id"):
                        return tid
    return None


def has_separate_saint_graph(base_svt: dict, partner_svt: dict) -> bool:
    """True when a transform partner ships its own CharaGraph art on Atlas CDN.

    Battle-only partners that share the base servant's exact name and carry no
    collection number reuse the base art; a distinct name or a real collection
    number means separate art (e.g. Francesca Prelati vs Henry Jekyll & Hyde).
    """
    if not base_svt or not partner_svt:
        return False
    if base_svt.get("name") != partner_svt.get("name"):
        return True
    return partner_svt.get("collectionNo", 0) != 0


def _costume_sort_key(key):
    skey = str(key)
    return (0, int(skey)) if skey.lstrip("-").isdigit() else (1, 0)


def is_costume_form_servant(svt_data) -> bool:
    """Structural trigger for multi-form costume servants: a costume tier that
    overwrites rarity or base HP. Selects Mash and any future rarity/form-changing
    Spiritron Dress servant without naming any servant ID."""
    if not svt_data:
        return False
    asc_add = svt_data.get("ascensionAdd") or {}
    return any((asc_add.get(field) or {}).get("costume") for field in ("overwriteRarity", "overwriteHpBase"))


def classify_costume_forms(svt_data):
    """Derive multi-form costume tiers (base / alternate battle / upgraded) from Atlas data.

    Returns None for single-form servants. Otherwise a dict:
      - forms: {0,1,2} form tables matching the profile/formConfig schema
      - index_by_costume_id: {costume numeric id -> form index} for skill/NP grouping
      - label_by_index: {form index -> display label}
      - skipped_keys / skipped_ids: duplicate or NPC costume entries (costumeCollectionNo == 0)
    """
    if not is_costume_form_servant(svt_data):
        return None
    data = svt_data
    asc_add = data.get("ascensionAdd") or {}
    costumes = (data.get("profile") or {}).get("costume") or {}

    id_by_key = {}
    for key, info in costumes.items():
        cid = info.get("id") if isinstance(info, dict) else None
        if isinstance(cid, int):
            id_by_key[str(key)] = cid

    def _ids_from_field(field):
        ids = set()
        for key in ((asc_add.get(field) or {}).get("costume") or {}):
            skey = str(key)
            if skey in id_by_key:
                ids.add(id_by_key[skey])
            elif skey.isdigit():
                ids.add(int(skey))
        return ids

    upgraded_ids = _ids_from_field("overwriteRarity") | _ids_from_field("attribute")
    skipped_keys = {
        k for k, info in costumes.items() if isinstance(info, dict) and info.get("costumeCollectionNo") == 0
    }
    skipped_ids = {id_by_key.get(str(k)) for k in skipped_keys}
    skipped_ids.discard(None)

    def _is_alternate(key):
        info = costumes.get(key) or {}
        text = f"{info.get('shortName', '')} {info.get('name', '')}"
        return "Ortinax" in text or "オルテナウス" in text

    index_by_costume_id = {}
    for key in costumes:
        cid = id_by_key.get(str(key))
        if cid is None:
            continue
        if cid in upgraded_ids:
            index_by_costume_id[cid] = 2
        elif _is_alternate(key):
            index_by_costume_id[cid] = 1
        else:
            index_by_costume_id[cid] = 0
    for cid in upgraded_ids:
        index_by_costume_id.setdefault(cid, 2)

    def _rep_shortname(form_index):
        for key in sorted(costumes, key=_costume_sort_key):
            if str(key) in skipped_keys:
                continue
            cid = id_by_key.get(str(key))
            if cid is not None and index_by_costume_id.get(cid) == form_index:
                info = costumes[key]
                return (info.get("shortName") or info.get("name") or "").strip()
        return ""

    label_by_index = {0: "All Ascensions"}
    for idx in (1, 2):
        rep = _rep_shortname(idx)
        label_by_index[idx] = f"Spiritron Dress: {rep}" if rep else f"Form {idx + 1}"

    base_attr = (data.get("attribute") or "earth").capitalize()

    def _overwrite(field, fallback):
        for key, val in (((asc_add.get(field) or {}).get("costume")) or {}).items():
            skey = str(key)
            cid = id_by_key.get(skey)
            if cid is None and skey.isdigit():
                cid = int(skey)
            if cid in upgraded_ids:
                return val
        return fallback

    upgraded_attr = (_overwrite("attribute", "") or "").capitalize() or base_attr

    costume_ids = {0: [], 1: [], 2: []}
    for key in sorted(costumes, key=_costume_sort_key):
        if str(key) in skipped_keys:
            continue
        cid = id_by_key.get(str(key))
        if cid is None:
            continue
        costume_ids[index_by_costume_id.get(cid, 0)].append(str(key))

    forms = {}
    for idx in (0, 1, 2):
        label = label_by_index[idx]
        upgraded = idx == 2
        forms[idx] = {
            "index": idx,
            "key": label.lower().replace(": ", "_").replace(" ", "_"),
            "label": label,
            "name": label,
            "attribute": upgraded_attr if upgraded else base_attr,
            "hpBase": _overwrite("overwriteHpBase", data.get("hpBase")) if upgraded else data.get("hpBase"),
            "hpMax": _overwrite("overwriteHpMax", data.get("hpMax")) if upgraded else data.get("hpMax"),
            "atkBase": _overwrite("overwriteAtkBase", data.get("atkBase")) if upgraded else data.get("atkBase"),
            "atkMax": _overwrite("overwriteAtkMax", data.get("atkMax")) if upgraded else data.get("atkMax"),
            "rarity": _overwrite("overwriteRarity", data.get("rarity")) if upgraded else data.get("rarity"),
            "changeName": False,
            "changeIcon": True,
            "costume_ids": costume_ids[idx],
        }

    return {
        "forms": forms,
        "index_by_costume_id": index_by_costume_id,
        "label_by_index": label_by_index,
        "skipped_keys": skipped_keys,
        "skipped_ids": skipped_ids,
    }


def detect_costume_form(release_conditions, forms_info=None):
    """Map an equipWithTargetCostume condition to its derived form label."""
    if forms_info:
        index_by_cid = forms_info["index_by_costume_id"]
        label_by_index = forms_info["label_by_index"]
        for r in (release_conditions or []):
            if r.get("condType") == "equipWithTargetCostume":
                idx = index_by_cid.get(r.get("condNum"))
                if idx in label_by_index:
                    return label_by_index[idx]
        return label_by_index.get(0, "All Ascensions")
    return "All Ascensions"


def resolve_costume_forms(data):
    """Multi-form costume configuration for costume-based servants, or None."""
    forms_info = classify_costume_forms(data)
    return forms_info["forms"] if forms_info else None


def fold_chained_functions(functions: list) -> list[tuple[dict, int]]:
    """Group consecutive chained conditional roll functions."""
    if not functions:
        return []
    result = []
    i = 0
    n = len(functions)
    while i < n:
        fn = functions[i]
        sv0 = (fn.get("svals") or [{}])[0]
        rate0 = sv0.get("Rate", 1000)
        if rate0 > 0:
            j = i + 1
            while j < n:
                fn_next = functions[j]
                sv_next = (fn_next.get("svals") or [{}])[0]
                rate_next = sv_next.get("Rate", 1000)
                if (
                    rate_next == -abs(rate0)
                    and fn_next.get("funcType") == fn.get("funcType")
                    and fn_next.get("funcTargetType") == fn.get("funcTargetType")
                    and [b.get("id") for b in fn_next.get("buffs", [])]
                    == [b.get("id") for b in fn.get("buffs", [])]
                    and sv_next.get("Value") == sv0.get("Value")
                    and sv_next.get("Turn") == sv0.get("Turn")
                    and sv_next.get("Count") == sv0.get("Count")
                ):
                    j += 1
                else:
                    break
            count = j - i
            if count > 1:
                result.append((fn, count))
                i = j
                continue
        result.append((fn, 1))
        i += 1
    return result


def append_chained_roll_tag(text: str, count: int) -> str:
    """Append the chained-roll note before trailing target (EN) or before [Demerit] (TH)."""
    if count <= 1 or not text:
        return text
    loc = get_active_locale()
    tag = loc.phrase("chained_roll_note", count=count)
    demerit = " [Demerit]" if text.endswith(" [Demerit]") else ""
    if demerit:
        text = text[: -len(demerit)].rstrip()
    if loc.target_order == "before_val":
        return f"{text} {tag}{demerit}"
    for tgt_val in loc.section("targets").values():
        suffix = f" {tgt_val}"
        if text.endswith(suffix):
            base = text[: -len(suffix)].rstrip()
            return f"{base} {tag}{suffix}{demerit}"
    for tgt_val in loc.section("targets_inflict").values():
        suffix = f" {tgt_val}"
        if text.endswith(suffix):
            base = text[: -len(suffix)].rstrip()
            return f"{base} {tag}{suffix}{demerit}"
    return f"{text} {tag}{demerit}"
