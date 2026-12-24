from dataclasses import dataclass

from .effect_map import (
    FUNC_TYPE_NO_BUFF,
    FuncTypeEntry,
    BuffTypeEntry,
    BUFF_TYPE_MAP,
    BATTLE_POINT_NAMES,
    TRAIT_ID_LABELS,
    HP_REDUCE_LABELS,
    JP_BUFF_NAME_MAP,
    get_buff_target_role,
    get_func_target_role,
)
from .constants import (
    ANIMAL_CHARACTERISTIC_TRAITS,
    GENERIC_BUFF_CATEGORY_TRAITS,
    NON_TAGGABLE_BUFF_TYPES,
    TRAIT_PLACEHOLDER,
    is_custom_trait,
)
from .context import FetchContext
from .locale import get_active_locale, insert_icon_in_template
from .utils import (
    TRIGGER_INFO,
    AILMENT_IGNORE,
    INDIVIDUALITIE_IGNORE,
    FIELD_TRAITS,
    STACKABLE_TRAITS,
    ASC_ORD,
    CARD_NAMES,
    get_card_prefix,
    apply_card_prefix,
    is_demerit,
    apply_tvals_target,
    _collapse_servant_pair,
    _join_trait_brackets,
    _join_single_bracket,
    _resolve_add_individuality_trait_id,
    insert_tval_into_target,
    fmt_trait_name,
    fmt_trait_tag,
    url_file_stem,
    fmt_quest_field_target,
    fmt_quest_field_prefix,
    fmt_val_range,
    fmt_condition,
    fmt_hp_cond,
    fmt_sub_state_label,
    fmt_sub_state_target_arg,
    oc_last,
    sub_state_count,
    trait_icon_token,
)


# ---------------------------------------------------------------------------
# Shared context for effect-type handlers
# ---------------------------------------------------------------------------


@dataclass
class _CoreCtx:
    """Shared context for effect-type handlers."""

    fn: dict
    sv0: dict
    sv9: dict
    svals: list
    func_type: str
    target_type: str
    target_key: str
    target: str
    tvals: list
    cond_str: str
    on_field_str: str
    invert: bool = False
    val0: int = None
    val9: int = None
    oc_times_cond: str = None
    oc_times_tag: str = ""
    ctx: FetchContext = None

    def target_for(self, role: str) -> str:
        """Resolve localized target string for a semantic role ('apply', 'inflict', 'of')."""
        return _build_target_str(
            self.fn,
            self.target_key,
            self.target_type,
            self.tvals,
            role=role,
            invert=self.invert,
            ctx=self.ctx,
        )


# ---------------------------------------------------------------------------
# Module-level helpers (zero regex)
# ---------------------------------------------------------------------------


_BUFF_ICON_TOKEN_CACHE: dict[str, str] = {}


def _is_valid_icon_stem(stem: str) -> bool:
    return bool(stem) and all(c.isalnum() or c in "_-" for c in stem)


def _buff_icon_token(buff) -> str:
    """Return {{icon:<stem>}} for a buff with a valid icon URL, else empty string."""
    if not isinstance(buff, dict):
        return ""
    url = buff.get("icon")
    if not isinstance(url, str) or not url:
        return ""
    cached = _BUFF_ICON_TOKEN_CACHE.get(url)
    if cached is not None:
        return cached
    stem = url_file_stem(url)
    token = f"{{{{icon:{stem}}}}}" if _is_valid_icon_stem(stem) else ""
    _BUFF_ICON_TOKEN_CACHE[url] = token
    return token


def _insert_buff_icon_in_template(template: str, buff) -> str:
    """Insert {{icon:<stem>}} after the effect display phrase and before values or <explain>."""
    return insert_icon_in_template(template, _buff_icon_token(buff))


def _fmt_mult(m):
    """Format a multiplier value, removing unnecessary trailing zeros."""
    return str(int(m)) if m == int(m) else f"{m:.2f}".rstrip("0").rstrip(".")


def _get_np_type(np_data):
    """Determine the NP scope key ('aoe', 'st', or 'support') from NP function data."""
    for f in np_data.get("functions", []):
        ft = f.get("funcType", "")
        if ft.startswith("damageNp"):
            tt = f.get("funcTargetType", "")
            if tt == "enemyAll":
                return "aoe"
            if tt in ("enemy", "enemyOther"):
                return "st"
    return "support"


def _fmt_np_scope_label(scope_key: str) -> str:
    loc = get_active_locale()
    if scope_key == "aoe":
        return loc.phrase("np_scope_aoe")
    if scope_key == "st":
        return loc.phrase("np_scope_st")
    return loc.phrase("np_scope_support")


def _join_or(items: list[str]) -> str:
    loc = get_active_locale()
    or_word = loc.phrase("conj_or")
    if len(items) <= 1:
        return items[0] if items else ""
    if len(items) == 2:
        return f"{items[0]} {or_word} {items[1]}"
    return ", ".join(items[:-1]) + f" {or_word} {items[-1]}"


def _get_trigger_prefix(sv0, ctx=None) -> str:
    sv_trigger_pos = sv0.get("TriggeredFuncPosition")
    dis_type = sv0.get("DisplayLastFuncInvalidType")
    if sv_trigger_pos is None and "DisplayLastFuncInvalidType" not in sv0:
        return ""

    ref_fn = None
    if ctx and hasattr(ctx, "functions") and ctx.functions and sv_trigger_pos is not None:
        pos = abs(sv_trigger_pos)
        if 1 <= pos <= len(ctx.functions):
            ref_fn = ctx.functions[pos - 1]

    loc = get_active_locale()
    if ref_fn is not None:
        ref_type = ref_fn.get("funcType", "")
        if ref_type in ("addState", "addStateShort"):
            tvals = ref_fn.get("functvals", [])
            if tvals:
                traits = [
                    fmt_trait_tag(t.get("id"), TRAIT_ID_LABELS.get(t.get("id"), fmt_trait_name(t)))
                    for t in tvals
                ]
                joined = _join_or(traits)
                ref_target = ref_fn.get("funcTargetType", "")
                if ref_target in ("ptOtherFull", "ptOther", "other"):
                    return loc.phrase("trig_on_field_excl_self", traits=joined)
                if ref_target in ("enemyAll", "enemyOne", "enemy"):
                    return loc.phrase("trig_on_field_enemy", traits=joined)
                return loc.phrase("trig_on_field", traits=joined)
        elif ref_type == "displayBuffstring":
            ref_sv0 = (ref_fn.get("svals") or [{}])[0]
            star_higher = ref_sv0.get("StarHigher")
            if star_higher is not None and (dis_type == 1 or sv_trigger_pos < 0):
                return loc.phrase("trig_stars_lt", n=star_higher)
        elif ref_type == "instantDeath":
            if sv_trigger_pos == -1 or dis_type == -1 or dis_type == 1:
                key = (
                    "trig_death_fail"
                    if (dis_type == 1 or sv_trigger_pos == -1)
                    else "trig_death_succeed"
                )
                return loc.phrase(key)

    return ""


_ROMAN_NUMERAL_STEMS = ("III", "II", "IV", "VII", "VI", "V", "I")


def _roman_side_suffix(word):
    """Join a trailing class letter to a Roman numeral word (IIIL -> III/L)."""
    if len(word) < 2 or word[-1] not in "LR":
        return word
    if word[:-1] in _ROMAN_NUMERAL_STEMS:
        return f"{word[:-1]}/{word[-1]}"
    return word


def _camel_to_title(s):
    """Convert camelCase to Title Case words, preserving Roman numerals (e.g. III/L, II, IV)."""
    text = str(s or "")
    words, word = [], ""
    for i, ch in enumerate(text):
        if word:
            prev = word[-1]
            nxt = text[i + 1] if i + 1 < len(text) else ""
            if (prev.islower() or prev.isdigit()) and ch.isupper():
                words.append(word)
                word = ch
                continue
            if prev.isupper() and ch.isupper() and nxt.islower():
                words.append(word)
                word = ch
                continue
        word += ch
    if word:
        words.append(word)
    out = [_roman_side_suffix(w) for w in words]
    return " ".join(w if w.isupper() else w.capitalize() for w in out)


def _fmt_state_flags_note(sv0: dict, buff: dict, sibling_fns=None) -> str:
    """Build localized state-flag annotation (<nullify Resistance, unable to remove, ...>) from API fields."""
    loc = get_active_locale()
    notes = []
    val_ids = {v.get("id") for v in buff.get("vals", [])}
    if sv0.get("ForceAddState") == 1 or ({3066, 3076}.issubset(val_ids)):
        notes.append(loc.phrase("flag_nullify_resist"))
    if sv0.get("UnSubState") == 1 or ({3066, 3076}.issubset(val_ids)):
        notes.append(loc.phrase("flag_unable_remove"))
    if 3076 in val_ids:
        notes.append(loc.phrase("flag_unable_sacrifice"))
    has_donot_replace = {3066, 3076}.issubset(val_ids) or any(
        b.get("type") == "donotReplace"
        for f in (sibling_fns or [])
        for b in f.get("buffs", [])
    )
    if 3076 in val_ids and has_donot_replace:
        notes.append(loc.phrase("flag_unable_order_change"))
    if not notes:
        return ""
    return f" <{', '.join(notes)}>"


def _slice_inner_svals(inner_svals: list, outer_sv0: dict, outer_sv9: dict, lv_key: str = "Value2"):
    """Select (sv_start, sv_end) from an inner function's svals using outer level indices."""
    if not inner_svals:
        return None, None
    n = len(inner_svals)
    lv0 = outer_sv0.get(lv_key)
    lv9 = outer_sv9.get(lv_key, lv0)
    if isinstance(lv0, int) and lv0 >= 1:
        i0 = min(max(lv0 - 1, 0), n - 1)
        i9 = min(max((lv9 if isinstance(lv9, int) and lv9 >= 1 else lv0) - 1, 0), n - 1)
        return inner_svals[i0], inner_svals[i9]
    return inner_svals[0], inner_svals[-1]


# ---------------------------------------------------------------------------
# Trigger / Delay function formatters
# ---------------------------------------------------------------------------


def _is_engine_cleanup_hook(fn, inner_skill):
    """Detect if trigger function only removes internal tracking traits after attack/damage."""
    buff = fn.get("buffs", [{}])[0]
    btype = buff.get("type", "")
    if btype not in (
        "commandattackAfterFunction",
        "commandattackAfterFunctionMainOnly",
        "attackAfterFunction",
        "attackAfterFunctionMainOnly",
    ):
        return False
    inner_fns = [
        f
        for f in (inner_skill or {}).get("functions", [])
        if f.get("funcType") not in ("displayBuffstring",)
    ]
    if not inner_fns:
        return False
    for ifn in inner_fns:
        if ifn.get("funcType") != "subState":
            return False
        if ifn.get("funcTargetType") in ("enemy", "enemyOne", "enemyAll"):
            return False
        traits = ifn.get("traitVals", [])
        if not traits:
            return False
        for t in traits:
            if t.get("id", 0) < 2000 or t.get("id", 0) in (3004, 3005):
                return False
    return True


def _parse_stack_consumption_loop(inner_skill, buff, outer_target_type="self"):
    """Detect if inner_skill is a stack-consumption loop of repeating (subState, addState/addStateShort) pairs."""
    inner_fns = [
        f
        for f in (inner_skill or {}).get("functions", [])
        if f.get("funcType") not in ("displayBuffstring",)
    ]
    if not inner_fns or len(inner_fns) % 2 != 0:
        return None

    sub_fn0 = inner_fns[0]
    add_fn0 = inner_fns[1]
    if sub_fn0.get("funcType") != "subState" or not sub_fn0.get("traitVals"):
        return None
    if add_fn0.get("funcType") not in ("addState", "addStateShort") or not add_fn0.get("buffs"):
        return None

    trait_obj = sub_fn0["traitVals"][0]
    trait_id = trait_obj.get("id", 0)
    if trait_id in (3004, 3005) or "buff" in trait_obj.get("name", "").lower():
        return None

    if sub_fn0.get("funcTargetType") not in ("self", "ptOne", "ptAll"):
        return None
    if add_fn0.get("funcTargetType") not in ("self", "ptOne", "ptAll"):
        return None

    trait_name = TRAIT_ID_LABELS.get(trait_id, fmt_trait_name(trait_obj))
    buff_type = add_fn0["buffs"][0].get("type")
    buff_val = (add_fn0.get("svals") or [{}])[0].get("Value", 0)

    num_pairs = len(inner_fns) // 2
    for i in range(num_pairs):
        sub_fn = inner_fns[2 * i]
        add_fn = inner_fns[2 * i + 1]
        if sub_fn.get("funcType") != "subState" or not sub_fn.get("traitVals"):
            return None
        if sub_fn["traitVals"][0].get("id") != trait_id:
            return None
        if sub_fn.get("funcTargetType") != sub_fn0.get("funcTargetType"):
            return None
        if add_fn.get("funcType") not in ("addState", "addStateShort") or not add_fn.get("buffs"):
            return None
        if add_fn["buffs"][0].get("type") != buff_type:
            return None
        if add_fn.get("funcTargetType") != add_fn0.get("funcTargetType"):
            return None
        if (add_fn.get("svals") or [{}])[0].get("Value", 0) != buff_val:
            return None

    entry = BUFF_TYPE_MAP.get(buff_type)
    if not entry or not entry.template:
        return None
    if "{val}" not in entry.template or "{traits}" in entry.template:
        return None

    loc = get_active_locale()
    divisor = entry.divisor or 1
    val_str = f"{buff_val // divisor}%" if entry.is_pct else str(buff_val // divisor)
    role = get_buff_target_role(buff_type)
    target_str = loc.target(outer_target_type, role=role)
    icon_tok = _buff_icon_token(add_fn0["buffs"][0])
    trait_tok = trait_icon_token(trait_id)
    trait_icon_part = f" {trait_tok}" if trait_tok else ""

    if loc.target_order == "before_val":
        buff_action = loc.assemble_effect(entry.template, icon=icon_tok, target=target_str, val=val_str)
    else:
        template = insert_icon_in_template(entry.template, icon_tok)
        buff_action = template.replace("{val}", val_str)
        if buff_action:
            buff_action = buff_action[0].lower() + buff_action[1:]

    ck_self = buff.get("ckSelfIndv", [])
    is_extra = any(t.get("id") == 4004 and not t.get("negative") for t in ck_self)
    is_normal = any(t.get("id") == 4004 and t.get("negative") for t in ck_self)
    if is_normal:
        trig = loc.phrase("stack_when_normal")
    elif is_extra:
        trig = loc.phrase("stack_when_extra")
    else:
        card_t = next((t.get("id") for t in ck_self if t.get("id") in {4001, 4002, 4003}), None)
        if card_t:
            cname = TRAIT_ID_LABELS.get(card_t, loc.phrase("command_card"))
            trig = loc.phrase("stack_when_card", card=cname)
        else:
            trig = loc.phrase("stack_when_attacking")

    single_trait_name = (
        trait_name[:-1]
        if trait_name.endswith("s") and not trait_name.endswith("ss")
        else trait_name
    )
    cond_1 = fmt_condition(-1, 1)
    if num_pairs == 1:
        return loc.phrase(
            "stack_consume_one",
            trig=trig,
            trait=single_trait_name,
            icon_part=trait_icon_part,
            action=buff_action,
            cond=cond_1,
            target=target_str,
        )
    return loc.phrase(
        "stack_consume_all",
        trig=trig,
        traits=trait_name,
        single_trait=single_trait_name,
        icon_part=trait_icon_part,
        action=buff_action,
        cond=cond_1,
        target=target_str,
    )


def _fmt_trigger_phrase(buff: dict, info: tuple | None) -> str:
    """Build localized trigger timing phrase directly from buff type and ckSelfIndv traits."""
    loc = get_active_locale()
    if not info:
        return loc.phrase("trigger_default_attack")

    btype = buff.get("type", "")
    action, timing, is_normal = info
    traits = buff.get("ckSelfIndv", [])[:]
    script_indv = (buff.get("script") or {}).get("INDIVIDUALITIE")
    if script_indv:
        traits.append(script_indv)

    if loc.target_order == "before_val":
        cards = []
        is_crit = False
        is_non_crit = False
        is_np = False
        is_extra = False
        other_traits = []
        state_pos = []
        state_neg = []
        for t in traits:
            tid = t.get("id")
            if tid == 4008:
                continue
            if tid in (4001, 4002, 4003) and not t.get("negative"):
                cname = TRAIT_ID_LABELS.get(tid, fmt_trait_name(t))
                if cname not in cards:
                    cards.append(str(cname))
            elif tid == 4004 and not t.get("negative"):
                is_extra = True
            elif tid in (4100, 10050):
                if t.get("negative"):
                    is_non_crit = True
                else:
                    is_crit = True
            elif tid in (4005, 4007) and not t.get("negative"):
                is_np = True
            else:
                lbl = TRAIT_ID_LABELS.get(tid, fmt_trait_name(t))
                tag = fmt_trait_tag(tid, lbl)
                if t.get("negative"):
                    if tag not in state_neg:
                        state_neg.append(tag)
                    neg_tag = f"[{loc.phrase('not_trait', name=lbl)}]"
                    if neg_tag not in other_traits:
                        other_traits.append(neg_tag)
                else:
                    if tag not in state_pos:
                        state_pos.append(tag)
                    if tag not in other_traits:
                        other_traits.append(tag)

        if btype == "damageFunction":
            if other_traits:
                return loc.phrase("trig_th_damaged_while", traits=_join_or(other_traits))
            return action
        if btype in ("gutsFunction", "entryFunction", "continueFunction", "treasureDeviceAfterFunction", "treasureDeviceBeforeFunction", "deadattackFunction"):
            if btype == "entryFunction":
                cond = ""
                if state_pos:
                    cond += loc.phrase("trig_th_while_state", traits=_join_or(state_pos))
                if state_neg:
                    cond += loc.phrase("trig_th_while_no_state", traits=_join_or(state_neg))
                if cond:
                    return action + cond
            return action
        if btype == "npattackPrevBuff":
            if cards:
                return loc.phrase("trig_th_np_before_card", cards=_join_or(cards))
            return loc.phrase("trig_th_np_before")

        is_before = "Before" in btype
        head = loc.phrase("trig_th_before_attack" if is_before else "trig_th_after_attack")
        extra_only = is_extra and not cards and not is_np
        if is_normal and not extra_only:
            head += loc.phrase("trig_th_normal_mod")
        parts = [head]
        if extra_only:
            parts.append(loc.phrase("trig_th_with_extra"))
        else:
            if cards and is_extra:
                cards = cards + ["Extra Attack"]
            if cards and is_np:
                parts.append(loc.phrase("trig_th_with_card_or_np", cards=_join_or(cards)))
            elif cards:
                parts.append(loc.phrase("trig_th_with_card", cards=_join_or(cards)))
            elif is_np:
                parts.append(loc.phrase("trig_th_with_np"))
        has_attack_mod = bool(is_normal or cards or is_extra or is_np)
        if is_crit:
            parts.append(loc.phrase("trig_th_crit_normal" if has_attack_mod else "trig_th_crit"))
        elif is_non_crit:
            parts.append(loc.phrase("trig_th_non_crit"))
        if other_traits:
            parts.append(loc.phrase("trig_th_with_state", traits=" ".join(other_traits)))
        return "".join(parts)

    attack_types = (
        "attackBeforeFunction",
        "attackBeforeFunctionMainOnly",
        "attackAfterFunction",
        "attackAfterFunctionMainOnly",
        "commandattackBeforeFunction",
        "commandattackBeforeFunctionMainOnly",
        "commandattackAfterFunction",
        "commandattackAfterFunctionMainOnly",
    )
    if btype in attack_types:
        cards = []
        crit_mods = []
        state_traits = []
        is_extra = False
        is_np = False
        for t in traits:
            tid = t.get("id")
            if tid == 4008:
                continue
            if tid in (4001, 4002, 4003) and not t.get("negative"):
                cname = str(TRAIT_ID_LABELS.get(tid, fmt_trait_name(t)))
                if cname not in cards:
                    cards.append(cname)
            elif tid == 4004 and not t.get("negative"):
                is_extra = True
            elif tid in (4005, 4007) and not t.get("negative"):
                is_np = True
            elif tid in (4100, 10050):
                mod = "Non-Critical" if t.get("negative") else "Critical"
                if mod not in crit_mods:
                    crit_mods.append(mod)
            else:
                lbl = str(TRAIT_ID_LABELS.get(tid, fmt_trait_name(t)))
                if t.get("negative"):
                    tag = f"[Non-{lbl}]"
                else:
                    tag = fmt_trait_tag(tid, lbl)
                if tag not in state_traits:
                    state_traits.append(tag)

        timing_str = f" {timing}" if timing else ""
        state_str = f" with {' or '.join(state_traits)}" if state_traits else ""
        crit_prefix = f"{' '.join(crit_mods)} " if crit_mods else ""

        if is_extra and not cards and not is_np:
            return f"when {crit_prefix}attacking with an Extra Attack{state_str}{timing_str}"
        if is_np and not cards and not is_extra:
            return f"when {crit_prefix}attacking with NP{state_str}{timing_str}"
        card_parts = list(cards)
        if is_extra and cards:
            card_parts.append("Extra")
        card_str = f"{' or '.join(card_parts)} " if card_parts else ""
        np_tail = " with NP" if is_np else ""
        normal_prefix = "Normal " if is_normal else ""
        return f"when {card_str}{crit_prefix}{normal_prefix}{action}{np_tail}{state_str}{timing_str}"

    if btype in ("entryFunction", "damageFunction"):
        state_pos = []
        state_neg = []
        for t in traits:
            tid = t.get("id")
            if tid == 4008:
                continue
            tag = fmt_trait_tag(tid, TRAIT_ID_LABELS.get(tid, fmt_trait_name(t)))
            bucket = state_neg if t.get("negative") else state_pos
            if tag not in bucket:
                bucket.append(tag)

        cond = ""
        if state_pos:
            cond += loc.phrase("buff_cond_self_trait", traits=_join_or(state_pos))
        if state_neg:
            cond += loc.phrase("buff_cond_self_not_trait", traits=_join_or(state_neg))
        if cond:
            return f"when {action}{cond}"

    trait_labels = []
    for t in traits:
        if t["id"] == 4008:
            continue
        if t.get("negative") and t["id"] == 10050:
            label = "Non-Critical"
        else:
            label = TRAIT_ID_LABELS.get(t["id"], fmt_trait_name(t))
            if t.get("negative"):
                label = f"Non-{label}"
        if label == "NP" and "NP" in action:
            continue
        if label not in trait_labels:
            trait_labels.append(str(label))

    trait_str = " ".join(trait_labels)
    if trait_str:
        trait_str += " "
    prefix = "Normal " if is_normal else ""
    timing_str = f" {timing}" if timing else ""

    if btype == "damageFunction":
        return f"when {trait_str}{action}"
    if btype == "gutsFunction":
        return f"when {trait_str}{action}"
    if btype == "deadattackFunction":
        return f"when {trait_str}{action}"
    return f"when {trait_str}{prefix}{action}{timing_str}"


def _try_collapse_oc_battle_points(inner_fns: list) -> str | None:
    """Collapse OC-gated addBattlePoint inner functions (e.g. 970541) into one OC-scaled line."""
    valid = [f for f in inner_fns if f.get("funcType") != "displayBuffstring"]
    if len(valid) < 2:
        return None
    if not all(f.get("funcType") == "addBattlePoint" for f in valid):
        return None
    bp_ids = set()
    vals = []
    for f in valid:
        sv0 = (f.get("svals") or [{}])[0]
        if not sv0.get("CheckOverChargeStageRange"):
            return None
        bp_ids.add(sv0.get("BattlePointId"))
        vals.append(sv0.get("BattlePointValue") or sv0.get("Value") or 0)
    if len(bp_ids) != 1 or not vals:
        return None
    loc = get_active_locale()
    bp_id = next(iter(bp_ids))
    bp_label = _battle_point_label({"BattlePointId": bp_id})
    target = loc.target(valid[0].get("funcTargetType", "self"), role="of")
    val_str = f"{min(vals)}-{max(vals)}" if min(vals) != max(vals) else str(vals[0])
    oc_note = loc.scaling_note("note_oc")
    return loc.assemble_effect(
        loc.phrase("add_battle_point_tmpl", bp_label=bp_label),
        target=target,
        val=val_str,
        extra_after_val=f" {oc_note}",
    )


def _extract_add_individuality_label(fn: dict) -> str | None:
    """Extract trait/state display label for an addIndividuality buff function from API fields."""
    buffs = fn.get("buffs") or []
    if not buffs or buffs[0].get("type") != "addIndividuality":
        return None
    sv0 = (fn.get("svals") or [{}])[0]
    trait_id = sv0.get("Value")
    buff = buffs[0]
    valid_vals = [v for v in buff.get("vals", []) if v.get("id") not in (3004, 3005, 3009)]
    raw_name = buff.get("name")
    # Val 9999 (placeholder) carries no label: reuse the first custom trait in vals instead.
    custom_trait_id = None
    if not trait_id or trait_id == TRAIT_PLACEHOLDER:
        custom_trait_id = next(
            (
                v.get("id")
                for v in buff.get("vals", [])
                if isinstance(v, dict)
                and is_custom_trait(v.get("id"))
                and v.get("id") in TRAIT_ID_LABELS
            ),
            None,
        )
    return (
        (TRAIT_ID_LABELS.get(trait_id) if trait_id and trait_id != TRAIT_PLACEHOLDER else None)
        or (TRAIT_ID_LABELS.get(custom_trait_id) if custom_trait_id else None)
        or (JP_BUFF_NAME_MAP.get(raw_name, raw_name) if raw_name else None)
        or (fmt_trait_name(valid_vals[0]) if valid_vals else None)
        or (fmt_trait_name(trait_id) if trait_id and trait_id != TRAIT_PLACEHOLDER else None)
    )


def _format_inner_skill_parts(
    inner_skill: dict | None,
    outer_fn: dict,
    outer_sv0: dict,
    outer_sv9: dict,
    ctx=None,
    *,
    inherit_team: bool = True,
    invert_perspective: bool = False,
    triggered_actor_target: bool = False,
    lv_key: str = "Value2",
    outer_trait_ids=None,
    unnamed_outer_trigger: bool = False,
) -> tuple[list[str], list[dict]]:
    """Format an inner skill's functions through the shared converter core. Returns (parts, kept_fns)."""
    if not inner_skill:
        return [], []
    raw_fns = inner_skill.get("functions", [])
    collapsed_bp = _try_collapse_oc_battle_points(raw_fns)
    if collapsed_bp:
        return [collapsed_bp], raw_fns

    inner_ctx = (
        ctx.with_perspective(invert_perspective, triggered_actor_target=triggered_actor_target)
        if ctx is not None
        else FetchContext(
            invert_perspective=invert_perspective,
            triggered_actor_target=triggered_actor_target,
        )
    )
    inner_ctx.functions = raw_fns
    if outer_trait_ids is not None:
        inner_ctx.outer_trait_ids = outer_trait_ids
    inner_ctx.unnamed_outer_trigger = unnamed_outer_trigger or bool(
        getattr(inner_ctx, "unnamed_outer_trigger", False)
    )
    is_enemy_outer = (
        outer_fn.get("funcTargetType") in ("enemy", "enemyOne", "enemyAll")
        or outer_fn.get("funcTargetTeam") == "enemy"
    )

    parts = []
    kept_fns = []
    for raw_ifn in raw_fns:
        raw_team = raw_ifn.get("funcTargetTeam")
        ft = raw_ifn.get("funcType", "")
        tt = raw_ifn.get("funcTargetType", "")
        if ft in ("displayBuffstring", "hastenNpturnFromOtherUsedNpturn"):
            continue
        if ft == "hastenNpturn" and (invert_perspective or not tt.startswith("enemy")):
            continue
        if ft == "delayNpturn" and not invert_perspective and tt in ("self", "ptOne", "ptAll"):
            continue
        if _is_wrong_team_for_perspective(raw_ifn, invert_perspective=invert_perspective):
            continue
        if ft == "moveToLastSubmember":
            parts.append(get_active_locale().phrase("retreat_submember"))
            kept_fns.append(raw_ifn)
            continue

        ifn = dict(raw_ifn)

        in_svals = ifn.get("svals", [])
        in_sv0, in_sv9 = _slice_inner_svals(in_svals, outer_sv0, outer_sv9, lv_key=lv_key)
        res = fmt_function(ifn, sv_start=in_sv0, sv_end=in_sv9, ctx=inner_ctx)
        if not res:
            continue
        if is_enemy_outer and res.endswith(" [Demerit]") and not invert_perspective:
            res = res[: -len(" [Demerit]")]

        # Wrap state-trait named inner buffs (e.g. special passive states with trait >= 10000)
        in_buffs = ifn.get("buffs") or []
        if in_buffs and in_buffs[0].get("type") not in ("addIndividuality", "donotAct", "delayFunction"):
            b0 = in_buffs[0]
            state_trait_vals = [
                v
                for v in b0.get("vals", [])
                if (v.get("id", 0) >= 10000 or v.get("id", 0) in (3121, 3122))
                and v.get("id", 0) not in AILMENT_IGNORE
            ]
            if not state_trait_vals and b0.get("vals"):
                state_trait_vals = [
                    v
                    for v in b0.get("vals", [])
                    if v.get("id", 0) in TRAIT_ID_LABELS
                    and v.get("id", 0) >= 3000
                    and v.get("id", 0) not in AILMENT_IGNORE
                    and v.get("id", 0) not in GENERIC_BUFF_CATEGORY_TRAITS
                ]
            if state_trait_vals:
                st = state_trait_vals[0]
                st_label = TRAIT_ID_LABELS.get(st["id"], fmt_trait_name(st))
                if f"[{st_label}]" not in res:
                    res = f"[{st_label}] <{res}>"

        parts.append(res)
        kept_fns.append(ifn)

    return parts, kept_fns


def _prepend_th_bracket_verb(inner_parts: list, inner_skill, loc) -> list:
    """TH-only: prefix a bracketed inner trigger state with a Thai apply/inflict verb."""
    if loc.target_order != "before_val" or not inner_parts or not inner_parts[0].startswith("["):
        return inner_parts
    is_inner_enemy = any(
        ifn.get("funcTargetType") in ("enemy", "enemyOne", "enemyAll")
        or ifn.get("funcTargetTeam") == "enemy"
        for ifn in (inner_skill or {}).get("functions", [])
    )
    prefix = loc.phrase("th_inner_inflict_prefix" if is_inner_enemy else "th_inner_apply_prefix")
    return [prefix + inner_parts[0], *inner_parts[1:]]


def _en_bracket_that_verb(inner_parts: list, inner_skill, loc) -> str:
    """EN-only: verb for a bracketed inner state in a trigger phrase ('applies'/'inflicts')."""
    if inner_parts and inner_parts[0].startswith("[") and loc.target_order == "after_cond":
        is_inner_enemy = any(
            ifn.get("funcTargetType") in ("enemy", "enemyOne", "enemyAll")
            or ifn.get("funcTargetTeam") == "enemy"
            for ifn in (inner_skill or {}).get("functions", [])
        )
        return "inflicts " if is_inner_enemy else "applies "
    return ""


def fmt_trigger_function(fn, outer_svals, ctx=None) -> str | None:
    buff = fn["buffs"][0]
    sv0 = outer_svals[0] if outer_svals else {}
    sv9 = outer_svals[-1] if outer_svals else sv0
    inner_skill_id = sv0.get("SkillID") or sv0.get("Value")
    if not inner_skill_id:
        return "[trigger: no inner_skill_id in svals[0]]"

    outer_trait_ids = {
        v["id"]
        for v in buff.get("vals", []) or []
        if isinstance(v, dict) and is_custom_trait(v.get("id"))
    }
    unnamed_outer_trigger = not any(
        isinstance(v, dict)
        and isinstance(v.get("id"), int)
        and v["id"] >= 3000
        and v["id"] not in AILMENT_IGNORE
        for v in buff.get("vals", []) or []
    )

    loc = get_active_locale()
    info = TRIGGER_INFO.get(buff["type"])
    trigger_phrase = _fmt_trigger_phrase(buff, info)

    outer_turn = sv0.get("Turn", -1)
    outer_count = sv0.get("Count", -1)
    outer_cond = fmt_condition(outer_turn, outer_count, sv9.get("Turn", -1), count_end=sv9.get("Count", -1))
    outer_cond_str = f" {outer_cond}" if outer_cond else ""

    inner_skill = (
        ctx.fetch_inner_skill(inner_skill_id) if ctx and ctx.fetch_inner_skill else None
    )

    if _is_engine_cleanup_hook(fn, inner_skill):
        return None

    target_type = fn.get("funcTargetType", "")
    stack_loop_res = _parse_stack_consumption_loop(inner_skill, buff, outer_target_type=target_type)
    if stack_loop_res is not None:
        return stack_loop_res

    use_rate0 = sv0.get("UseRate")
    use_rate9 = sv9.get("UseRate")
    if use_rate0 or use_rate9:
        rate_str = fmt_val_range(use_rate0, use_rate9, 10, False)
        rate_prefix = loc.phrase("has_chance_to_trigger", rate=rate_str)
        countdown_rate_prefix = loc.phrase("countdown_chance_prefix", rate=rate_str)
    else:
        rate_prefix = ""
        countdown_rate_prefix = ""

    is_enemy_target = target_type in ("enemy", "enemyOne", "enemyAll", "enemyFull", "enemyOther", "enemyOtherFull")
    parent_invert = bool(ctx and ctx.invert_perspective)
    child_invert = (not parent_invert) if is_enemy_target else parent_invert

    inner_parts, kept_fns = _format_inner_skill_parts(
        inner_skill,
        fn,
        sv0,
        sv9,
        ctx=ctx,
        inherit_team=not child_invert,
        invert_perspective=child_invert,
        outer_trait_ids=outer_trait_ids,
        unnamed_outer_trigger=unnamed_outer_trigger,
    )

    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    outer_flags_note = _fmt_state_flags_note(sv0, buff)
    demerit_suffix = " [Demerit]" if is_demerit(fn, invert_perspective=parent_invert) else ""

    if buff.get("type") == "lastSelfturnprogressFunction":
        trait_vals = [v for v in buff.get("vals", []) if v["id"] >= 3000 and v["id"] not in AILMENT_IGNORE]
        raw_bname = buff.get("name", "Countdown")
        trait_name = (
            TRAIT_ID_LABELS.get(trait_vals[0]["id"], fmt_trait_name(trait_vals[0]))
            if trait_vals
            else JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)
        )
        outer_target = loc.target(target_type, role="inflict" if is_enemy_target else "apply", invert=parent_invert)
        if inner_parts:
            return loc.phrase(
                "countdown_trigger_state",
                trait_name=trait_name,
                icon_part=icon_part,
                rate_prefix=countdown_rate_prefix,
                inner=loc.join_inline_clauses(inner_parts),
                cond_str=outer_cond_str,
                target=outer_target,
                flags=outer_flags_note,
                demerit=demerit_suffix,
            )
        return loc.assemble_effect(
            loc.phrase("apply_bracket_trait", trait=trait_name),
            icon=tok,
            target=outer_target,
            cond=outer_cond_str,
            extra_after_cond=outer_flags_note,
            demerit=demerit_suffix,
        )

    if buff.get("type") in ("selfturnendFunction", "selfturnstartFunction"):
        timing_str = loc.phrase(
            "at_turn_start" if buff.get("type") == "selfturnstartFunction" else "at_turn_end"
        )
        trait_vals = [v for v in buff.get("vals", []) if v["id"] >= 3000 and v["id"] not in AILMENT_IGNORE]
        trait_name = ""
        if trait_vals:
            trait_name = TRAIT_ID_LABELS.get(trait_vals[0]["id"], fmt_trait_name(trait_vals[0]))
        elif buff.get("name") and buff.get("name", "").lower() not in ("triggers each turn", "毎ターン発動"):
            raw_bname = buff.get("name")
            trait_name = JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)

        is_inflict = is_enemy_target or is_demerit(fn, invert_perspective=parent_invert)
        outer_target = loc.target(
            target_type,
            role="inflict" if is_inflict else "apply",
            invert=parent_invert,
        )

        if trait_name:
            if inner_parts:
                res = loc.phrase(
                    "trigger_inflict_state" if is_inflict else "trigger_apply_named_state",
                    trait_name=trait_name,
                    icon_part=icon_part,
                    rate_prefix=rate_prefix,
                    inner=loc.join_inline_clauses(inner_parts),
                    timing_str=timing_str,
                    cond_str=outer_cond_str,
                    target=outer_target,
                )
                return f"{res}{outer_flags_note}{demerit_suffix}"
            return loc.assemble_effect(
                loc.phrase("inflict_trait_plain" if is_inflict else "apply_bracket_trait", trait=trait_name),
                icon=tok,
                target=outer_target,
                cond=outer_cond_str,
                extra_after_cond=outer_flags_note,
                demerit=demerit_suffix,
            )

        if inner_parts:
            tag_traits = [
                TRAIT_ID_LABELS[v["id"]]
                for v in buff.get("vals", [])
                if v.get("id") in TRAIT_ID_LABELS
                and v.get("id") not in AILMENT_IGNORE
                and v.get("id") != 3004
            ]
            tag_str = loc.phrase("with_bracket_tag", tag=tag_traits[0]) if tag_traits else ""
            if outer_turn == -1 and outer_count == -1:
                # Direct API check (zero regex) for repeated addIndividuality stack gain each turn
                if len(kept_fns) > 1 and len(set(inner_parts)) == 1:
                    counter_name = _extract_add_individuality_label(kept_fns[0])
                    if counter_name:
                        inner_buff = (kept_fns[0].get("buffs") or [{}])[0]
                        inner_tok = _buff_icon_token(inner_buff) or tok
                        inner_icon_part = f" {inner_tok}" if inner_tok else ""
                        inner_sv0 = (kept_fns[0].get("svals") or [{}])[0]
                        inner_max = inner_sv0.get("SameBuffLimitNum")
                        gain_cond = loc.phrase("max_stacks", n=inner_max) if inner_max else ""
                        return loc.phrase(
                            "gain_stacks_each_turn",
                            count=len(kept_fns),
                            label=counter_name,
                            icon_part=inner_icon_part,
                            timing=timing_str,
                            target=loc.target(target_type, role="of", invert=parent_invert),
                            cond_str=f" ({gain_cond})" if gain_cond else "",
                        )
                elif len(inner_parts) == 1:
                    p = inner_parts[0]
                    return loc.phrase("each_turn_effect", effect=p, timing=timing_str)

            res = loc.phrase(
                "trigger_inflict_state_tag"
                if (is_enemy_target and loc.target_order == "before_val")
                else "trigger_apply_state_tag",
                icon_part=icon_part,
                tag_str=tag_str,
                that_verb=_en_bracket_that_verb(inner_parts, inner_skill, loc),
                rate_prefix=rate_prefix,
                inner=loc.join_inline_clauses(
                    _prepend_th_bracket_verb(inner_parts, inner_skill, loc)
                ),
                timing_str=timing_str,
                cond_str=outer_cond_str,
                target=outer_target,
            )
            return f"{res}{outer_flags_note}{demerit_suffix}"
        raw_bname = buff.get("name", "")
        bname = JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)
        return loc.assemble_effect(
            loc.phrase("inflict_trait_plain" if is_inflict else "apply_bracket_trait", trait=bname),
            icon=tok,
            target=outer_target,
            cond=outer_cond_str,
            extra_after_cond=outer_flags_note,
            demerit=demerit_suffix,
        )

    that_verb = _en_bracket_that_verb(inner_parts, inner_skill, loc)

    enemy_inflict = is_enemy_target and loc.target_order == "before_val"
    outer_target = apply_tvals_target(
        loc.target(target_type, role="inflict" if enemy_inflict else "apply", invert=parent_invert),
        fn.get("functvals", []),
        target_type=target_type,
    )

    if not inner_parts:
        if inner_skill is not None:
            return None
        raw_label = buff.get("name") or loc.phrase("trigger_fallback_label")
        label = JP_BUFF_NAME_MAP.get(raw_label, raw_label)
        return loc.phrase(
            "trigger_apply_state_fallback",
            label=label,
            icon_part=icon_part,
            trigger_phrase=trigger_phrase,
            cond_str=outer_cond_str,
            target=outer_target,
        )

    res = loc.phrase(
        "trigger_inflict_state_plain" if enemy_inflict else "trigger_apply_state",
        icon_part=icon_part,
        that_verb=that_verb,
        rate_prefix=rate_prefix,
        inner=loc.join_inline_clauses(
            _prepend_th_bracket_verb(inner_parts, inner_skill, loc)
        ),
        trigger_phrase=trigger_phrase,
        cond_str=outer_cond_str,
        target=outer_target,
    )
    return f"{res}{outer_flags_note}{demerit_suffix}"


def fmt_delay_fn(fn, ctx=None) -> str | None:
    svals = fn.get("svals") or [{}]
    sv0 = svals[0]
    sv9 = svals[-1]
    inner_skill_id = sv0.get("Value")
    if not inner_skill_id:
        return None
    inner_skill = (
        ctx.fetch_inner_skill(inner_skill_id) if ctx and ctx.fetch_inner_skill else None
    )
    delay_turn = sv0.get("Turn", 1)
    loc = get_active_locale()
    delay_str = loc.phrase(
        "delay_after_plural" if delay_turn > 1 else "delay_after_singular",
        n=delay_turn,
    )
    outer_cond = fmt_condition(sv0.get("Turn", -1), sv0.get("Count", -1))
    outer_cond_str = f" {outer_cond}" if outer_cond else ""
    target_type = fn.get("funcTargetType", "")
    parent_invert = bool(ctx and ctx.invert_perspective)
    is_enemy_target = target_type in ("enemy", "enemyOne", "enemyAll", "enemyFull", "enemyOther", "enemyOtherFull")
    outer_target = loc.target(
        target_type,
        role="inflict" if is_enemy_target and not parent_invert else "apply",
        invert=parent_invert,
    )
    if outer_target == target_type and loc.target_order == "after_cond":
        outer_target = f"for {target_type}"
    child_invert = (not parent_invert) if is_enemy_target else parent_invert

    inner_parts, _ = _format_inner_skill_parts(
        inner_skill,
        fn,
        sv0,
        sv9,
        ctx=ctx,
        inherit_team=False,
        invert_perspective=child_invert,
    )
    for add_id in ((inner_skill or {}).get("script") or {}).get("additionalSkillId", []):
        add_sk = (
            ctx.fetch_inner_skill(add_id) if ctx and ctx.fetch_inner_skill else None
        )
        if add_sk:
            add_parts, _ = _format_inner_skill_parts(
                add_sk,
                fn,
                sv0,
                sv9,
                ctx=ctx,
                inherit_team=False,
                invert_perspective=child_invert,
            )
            inner_parts.extend(add_parts)

    if not inner_parts:
        return None
    buffs = fn.get("buffs") or []
    tok = _buff_icon_token(buffs[0]) if buffs else ""
    icon_part = f" {tok}" if tok else ""
    return loc.phrase(
        "delay_state",
        delay_str=delay_str,
        icon_part=icon_part,
        inner=loc.join_inline_clauses(inner_parts),
        cond_str=outer_cond_str,
        target=outer_target,
    )


# ---------------------------------------------------------------------------
# Core context resolution
# ---------------------------------------------------------------------------


def _is_wrong_team_for_perspective(fn, invert_perspective: bool = False) -> bool:
    """Return True if fn's funcTargetTeam never fires under the current caster perspective.

    In Atlas data, funcTargetTeam is the target's team:
    - Player casting (invert=False): enemy* targets hit 'enemy'; self/pt*/noTarget hit 'player'.
    - Enemy casting inverted inner state (invert=True): self/pt* hit 'enemy'; enemy* hit 'player'.
    Exception: commandTypeSelfTreasureDevice keeps team='enemy' for NP card-type choices.
    """
    team = fn.get("funcTargetTeam", "")
    if team not in ("player", "enemy"):
        return False
    target_type = fn.get("funcTargetType", "")
    if not invert_perspective and target_type == "commandTypeSelfTreasureDevice":
        return False
    is_opposing = target_type.startswith("enemy")
    if invert_perspective:
        is_caster_side = target_type == "self" or (
            target_type.startswith("pt") and not target_type.startswith("ptAndEnemy")
        )
        if is_caster_side and team == "player":
            return True
        if is_opposing and team == "enemy":
            return True
        return False
    if is_opposing:
        return team == "player"
    return team == "enemy"


def _is_internal_hide_miss(func_type, buff_type, sv0) -> bool:
    """Identify internal engine hooks marked HideMiss=1 that should stay hidden."""
    if sv0.get("HideMiss") != 1:
        return False
    if func_type == "moveState" and sv0.get("HideNoEffect") == 1:
        return True
    if sv0.get("ShowState") != -1:
        return False
    if buff_type in ("addIndividuality", "skillRankUp", "delayFunction", "donotReplace"):
        return True
    if buff_type == "avoidState" and sv0.get("Rate", 1000) < 0:
        return True
    if buff_type == "upDamage" and (sv0.get("Value") or 0) == 0:
        return True
    if buff_type == "attackAfterFunctionMainOnly" and sv0.get("UnSubStateWhileLinkedToOthers") == 1:
        return True
    return False


def _resolve_buff_script_indv(buff, target, target_type, ctx) -> tuple[str, str]:
    """Resolve buff.script INDIVIDUALITIE / INDIVIDUALITIE_OR into (kind, traits).

    kind is "" (no condition), "target_filter" (weave into the target phrase),
    or one of only_when_field / only_when_not_field / only_when_on_field /
    if_self_trait / if_self_not_trait.
    """
    script = buff.get("script", {})
    buff_type_str = buff.get("type", "")
    if buff_type_str in (
        "tdTypeChange",
        "tdTypeChangeArts",
        "tdTypeChangeBuster",
        "tdTypeChangeQuick",
        "fieldIndividualityChangedFunction",
    ):
        return ("", "")

    loc = get_active_locale()
    is_self = target_type in ("self", "selfOnly", "commandTypeSelfTreasureDevice") or target in (
        "for yourself",
        "yourself",
        loc.target("self", "apply"),
        loc.target("self", "of"),
    )

    indv = script.get("INDIVIDUALITIE")
    if indv and indv.get("id") not in INDIVIDUALITIE_IGNORE:
        label = TRAIT_ID_LABELS.get(indv["id"], fmt_trait_name(indv))
        is_neg = bool(indv.get("negative"))
        if indv.get("id") in FIELD_TRAITS:
            key = "only_when_not_field" if is_neg else "only_when_field"
            return (key, f"[{label}]")
        if is_self:
            key = "if_self_not_trait" if is_neg else "if_self_trait"
            return (key, f"[{label}]")
        tval_str = f"[{loc.phrase('not_trait', name=label)}]" if is_neg else f"[{label}]"
        return ("target_filter", tval_str)

    indv_or = [t for t in script.get("INDIVIDUALITIE_OR", []) if t.get("id") not in INDIVIDUALITIE_IGNORE]
    if not indv_or:
        return ("", "")

    resolved_ids = []
    has_internal_field_check = False
    ctx_fns = getattr(ctx, "functions", None) or []
    for t in indv_or:
        tid = t.get("id")
        if tid and tid >= 10000 and ctx_fns:
            matched = False
            for f in ctx_fns:
                fb = f.get("buffs") or []
                fsv = (f.get("svals") or [{}])[0]
                if fb and fb[0].get("type") == "addIndividuality" and fsv.get("Value") == tid:
                    and_list = fb[0].get("script", {}).get("INDIVIDUALITIE_AND", [])
                    for at in and_list:
                        if not at.get("negative") and at.get("id") not in resolved_ids:
                            resolved_ids.append(at.get("id"))
                            matched = True
                    if matched:
                        has_internal_field_check = True
            if not matched and tid not in resolved_ids:
                resolved_ids.append(tid)
        elif tid is not None and tid not in resolved_ids:
            resolved_ids.append(tid)

    if ANIMAL_CHARACTERISTIC_TRAITS.issubset(set(resolved_ids)):
        animal_lbl = loc.phrase("trait_animal")
        return ("only_when_on_field", f"[{animal_lbl}]")

    labels = [
        fmt_trait_tag(tid, TRAIT_ID_LABELS.get(tid, fmt_trait_name(tid))) for tid in resolved_ids
    ]
    joined = _join_or(labels)
    if all(tid in FIELD_TRAITS for tid in resolved_ids):
        return ("only_when_field", joined)
    if has_internal_field_check:
        return ("only_when_on_field", joined)
    if is_self:
        return ("if_self_trait", joined)
    return ("target_filter", joined)


def _fmt_buff_script_indv(buff, target, target_type, ctx) -> str:
    """Weave non-self buff.script target filters into target (Type-2 conditions emit via suffix)."""
    kind, traits = _resolve_buff_script_indv(buff, target, target_type, ctx)
    if kind == "target_filter":
        return insert_tval_into_target(target, traits)
    return target


_BUFF_COND_SUFFIX_KEYS = {
    "only_when_field": "buff_cond_field",
    "only_when_not_field": "buff_cond_not_field",
    "only_when_on_field": "buff_cond_on_field",
    "if_self_trait": "buff_cond_self_trait",
    "if_self_not_trait": "buff_cond_self_not_trait",
}


def _fmt_buff_script_indv_suffix(buff, target_type, ctx, target="") -> str:
    """Return a trailing Type-2 (Disabled-when-unmet) condition for the active locale, else ''."""
    if not buff:
        return ""
    loc = get_active_locale()
    kind, traits = _resolve_buff_script_indv(buff, target, target_type, ctx)
    phrase_key = _BUFF_COND_SUFFIX_KEYS.get(kind)
    return loc.phrase(phrase_key, traits=traits) if phrase_key else ""


def _with_buff_cond_suffix(res, core, buff):
    """Append the Type-2 Disable suffix to a special-handler result when it applies."""
    if not isinstance(res, str) or not res:
        return res
    suffix = _fmt_buff_script_indv_suffix(buff, core.target_type, core.ctx, target=core.target)
    if not suffix:
        return res
    if res.endswith(" [Demerit]"):
        return f"{res[:-len(' [Demerit]')]}{suffix} [Demerit]"
    return f"{res}{suffix}"


def _resolve_target_key(fn, sv0, buffs, target_type, ctx) -> str:
    """Resolve canonical target lookup key directly from API fields (no funcId/detail hardcodes)."""
    if ctx and getattr(ctx, "triggered_actor_target", False) and target_type in ("enemy", "enemyOne"):
        return "triggeredAlly"
    if target_type == "noTarget":
        field_target = sv0.get("FieldBuffApplyTarget")
        if field_target == 1:
            return "fieldAllies"
        if field_target == 2:
            return "fieldEnemies"
    if any((b.get("originalScript") or {}).get("condGrantorRelativePosition") == -1 for b in buffs):
        return "ptBehind"
    return target_type


def _build_target_str(fn, target_key, target_type, tvals, *, role="apply", invert=False, ctx=None) -> str:
    loc = get_active_locale()
    target = loc.target(target_key, role=role, invert=invert)
    if tvals:
        new_target = apply_tvals_target(target, tvals, target_type=target_type)
        if new_target:
            target = new_target
    target = fmt_quest_field_target(fn, target)
    buffs = fn.get("buffs", [])
    if buffs:
        target = _fmt_buff_script_indv(buffs[0], target, target_type, ctx)
    return target


def _resolve_core_context(fn, sv_start=None, sv_end=None, ctx=None) -> _CoreCtx | None:
    """Pre-process a function dict into a _CoreCtx, or return None for early exits."""
    func_type = fn.get("funcType", "")
    target_type = fn.get("funcTargetType", "")
    buffs = fn.get("buffs", [])
    svals = fn.get("svals", [])
    buff_type_str = buffs[0].get("type", "") if buffs else ""

    invert = bool(ctx and ctx.invert_perspective)
    if _is_wrong_team_for_perspective(fn, invert_perspective=invert):
        return None

    if invert:
        is_caster_side = target_type == "self" or (
            target_type.startswith("pt") and not target_type.startswith("ptAndEnemy")
        )
        is_opposing_side = target_type.startswith("enemy")
        if func_type == "delayNpturn" and not is_caster_side:
            return None
        if func_type == "lossNp" and not is_opposing_side:
            return None
    else:
        if func_type == "delayNpturn" and target_type in ("self", "ptOne", "ptAll"):
            return None

    sv0 = sv_start if sv_start is not None else (svals[0] if svals else {})
    if func_type == "displayBuffstring" and "CheckOverChargeStageRange" not in sv0:
        return None
    if func_type == "hastenNpturn" and (invert or not target_type.startswith("enemy")):
        return None
    if func_type in (
        "hastenNpturnFromOtherUsedNpturn",
        "moveToLastSubmember",
        "none",
        "fixCommandcard",
    ):
        return None
    if func_type == "subState" and sv0.get("HideNoEffect") == 1:
        return None
    if not invert and func_type == "lossNp" and target_type in ("enemy", "enemyOne", "enemyAll"):
        return None

    if _is_internal_hide_miss(func_type, buff_type_str, sv0):
        return None

    target_key = _resolve_target_key(fn, sv0, buffs, target_type, ctx)

    tvals = fn.get("functvals", [])[:]
    if func_type == "subState":
        tvals = [t for t in tvals if t.get("id") not in (3004, 3005)]
    overwrite_tvals = fn.get("overWriteTvalsList", []) or fn.get("script", {}).get(
        "overwriteTvals", []
    )
    if overwrite_tvals:
        if isinstance(overwrite_tvals[0], list):
            for group in overwrite_tvals:
                for t in group:
                    if t not in tvals:
                        tvals.append(t)
        else:
            for t in overwrite_tvals:
                if t not in tvals:
                    tvals.append(t)

    target = _build_target_str(fn, target_key, target_type, tvals, role="apply", invert=invert, ctx=ctx)

    sv9 = sv_end if sv_end is not None else (svals[-1] if svals else {})

    val0 = sv0.get("Value")
    val9 = sv9.get("Value")
    turn = sv0.get("Turn", -1)
    count = sv0.get("Count", -1)
    loc = get_active_locale()
    stack_limit = sv0.get("SameBuffLimitNum")
    extra_cond = loc.phrase("max_stacks", n=stack_limit) if stack_limit else None
    cond = fmt_condition(
        turn,
        count,
        sv9.get("Turn", -1),
        extra=extra_cond,
        count_end=sv9.get("Count", -1),
    )
    cond_str = f" {cond}" if cond else ""
    on_field_str = loc.phrase("on_field") if sv0.get("OnField") else ""

    oc_last_sv = oc_last(fn, svals)
    _count_oc5 = oc_last_sv.get("Count")
    oc_times_cond = None
    oc_times_tag = ""
    if count != -1 and _count_oc5 is not None and count != _count_oc5:
        _times_str = loc.phrase("time_plural", n=f"{count}-{_count_oc5}")
        _turn_str = (
            loc.phrase("turn_plural" if turn != 1 else "turn_singular", n=turn)
            if turn > 0
            else None
        )
        oc_times_cond = (
            f" ({_times_str}, {_turn_str})" if _turn_str else f" ({_times_str})"
        )
        oc_times_tag = f" {loc.scaling_note('note_times_oc')}"

    return _CoreCtx(
        fn=fn,
        sv0=sv0,
        sv9=sv9,
        svals=svals,
        func_type=func_type,
        target_type=target_type,
        target_key=target_key,
        target=target,
        tvals=tvals,
        cond_str=cond_str,
        on_field_str=on_field_str,
        invert=invert,
        val0=val0,
        val9=val9,
        oc_times_cond=oc_times_cond,
        oc_times_tag=oc_times_tag,
        ctx=ctx,
    )


# ---------------------------------------------------------------------------
# Effect-type handlers — simple func types
# ---------------------------------------------------------------------------


def _handle_gain_star(core):
    """Handle the gainStar func type."""
    loc = get_active_locale()
    v0 = core.sv0.get("Value", 0)
    v9 = core.sv9.get("Value", 0)
    val_str = f"{v0}-{v9}" if v0 != v9 else str(v0)
    if core.target_type == "ptOther" and core.tvals:
        trait_labels = ", ".join(fmt_trait_name(t) for t in core.tvals)
        return loc.phrase("gain_star_by_allies", val=val_str, traits=trait_labels)
    return loc.phrase("gain_star", val=val_str)


def _handle_gain_multiply_np(core):
    """Handle the gainMultiplyNp func type."""
    loc = get_active_locale()
    mult0 = core.sv0.get("Value", 0) / 1000 + 1
    mult9 = core.sv9.get("Value", 0) / 1000 + 1
    val_str = (
        f"{_fmt_mult(mult0)}-{_fmt_mult(mult9)}x"
        if mult0 != mult9
        else f"{_fmt_mult(mult0)}x"
    )
    return loc.assemble_effect(
        loc.phrase("multiply_np_tmpl"),
        target=core.target_for("of"),
        val=val_str,
    )


def _battle_point_label(sv, *, is_sub=False) -> str:
    """Return the display gauge name for a BattlePoint svals entry."""
    bp_id = sv.get("BattlePointId")
    entry = BATTLE_POINT_NAMES.get(bp_id)
    if entry:
        return entry[1] if is_sub else entry[0]
    return get_active_locale().phrase("battle_point_gauge_fallback")


def _handle_sub_battle_point(core):
    """Handle the subBattlePoint func type."""
    loc = get_active_locale()
    v0 = core.sv0.get("Target") or core.sv0.get("BattlePointValue") or core.sv0.get("Value", 0)
    v9 = core.sv9.get("Target") or core.sv9.get("BattlePointValue") or core.sv9.get("Value", 0)
    val_str = f"{v0}-{v9}" if v0 != v9 else str(v0)
    bp_label = _battle_point_label(core.sv0, is_sub=True)
    return loc.assemble_effect(
        loc.phrase("sub_battle_point_tmpl", bp_label=bp_label),
        val=val_str,
        cond=core.cond_str,
    )


def _handle_add_battle_point(core):
    """Handle the addBattlePoint func type."""
    loc = get_active_locale()
    v0 = core.sv0.get("BattlePointValue") or core.sv0.get("Value", 0)
    v9 = core.sv9.get("BattlePointValue") or core.sv9.get("Value", 0)
    val_str = f"{v0}-{v9}" if v0 != v9 else str(v0)
    bp_label = _battle_point_label(core.sv0)
    base = loc.assemble_effect(
        loc.phrase("add_battle_point_tmpl", bp_label=bp_label),
        target=core.target_for("of"),
        val=val_str,
        cond=core.cond_str,
    )
    if core.sv0.get("FriendShipAbove") is not None:
        return loc.phrase("when_bond_gte", n=core.sv0["FriendShipAbove"], result=base)
    if core.sv0.get("StartingPosition"):
        return loc.phrase("when_starting_party", result=base)
    return base


# ---------------------------------------------------------------------------
# Effect-type handlers — buff-based dispatch
# ---------------------------------------------------------------------------


def _handle_selfturnend(core):
    """Handle the selfturnendFunction buff type (when not routed to fmt_trigger_function)."""
    loc = get_active_locale()
    buff = core.fn.get("buffs", [])[0]
    sv0 = core.sv0
    sv9 = core.sv9
    use_rate0 = sv0.get("UseRate", 0)
    use_rate9 = sv9.get("UseRate", 0)
    cond = fmt_condition(sv0.get("Turn", -1), sv0.get("Count", -1))
    cond_str_outer = f" {cond}" if cond else ""
    ailment_ids = [v for v in buff.get("vals", []) if v["id"] not in AILMENT_IGNORE]
    ailment = (
        fmt_trait_name(ailment_ids[0])
        if ailment_ids
        else JP_BUFF_NAME_MAP.get(buff["name"], buff["name"])
    )
    target = core.target_for("inflict")
    if use_rate0 or use_rate9:
        use_rate_str = fmt_val_range(use_rate0, use_rate9, 10, True)
        return loc.assemble_effect(
            loc.phrase("inflict_ailment_val_tmpl", ailment=ailment),
            target=target,
            val=use_rate_str,
            cond=cond_str_outer,
        )
    return loc.assemble_effect(
        loc.phrase("inflict_trait_plain", trait=ailment),
        target=target,
        cond=cond_str_outer,
    )


def _handle_skill_rank_up(core, buff):
    """Dynamically handle skillRankUp buff by looking up svt_data.script.SkillRankUp."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    if core.ctx and getattr(core.ctx, "svt_data", None):
        rankup_map = core.ctx.svt_data.get("script", {}).get("SkillRankUp", {})
        non_empty = [(k, v) for k, v in rankup_map.items() if v]
        if len(non_empty) == 1:
            base_sk_id, target_ids = non_empty[0]
            inner_id = target_ids[0]
            inner_sk = (core.ctx.fetch_inner_skill(inner_id) if core.ctx.fetch_inner_skill else None) or {}
            sk_name = inner_sk.get("name") or inner_sk.get("originalName")
            if sk_name:
                slot = None
                for sk in core.ctx.svt_data.get("skills", []):
                    if str(sk.get("id")) == str(base_sk_id):
                        slot = sk.get("num")
                        break
                slot_str = loc.phrase("skill_slot_n", n=slot) if slot else loc.phrase("skill_word")
                return loc.assemble_effect(
                    loc.phrase("change_skill_to", slot=slot_str, name=sk_name),
                    icon=tok,
                    target=core.target_for("of"),
                    cond=core.cond_str,
                )
    return loc.assemble_effect(
        loc.phrase("apply_skill_rank_up"),
        icon=tok,
        target=core.target_for("apply"),
        cond=core.cond_str,
    )


def _extract_td_type_change_info(fn, ctx=None) -> dict | None:
    """Extract structured NP type-change data directly from API fields (zero regex)."""
    core = _resolve_core_context(fn, ctx=ctx)
    if core is None:
        return None
    buffs = core.fn.get("buffs", [])
    if not buffs:
        return None
    buff = buffs[0]
    btype = buff.get("type", "")
    sv0 = core.sv0
    tok = _buff_icon_token(buff)
    loc = get_active_locale()

    script = buff.get("script") or {}
    indv_val = script.get("INDIVIDUALITIE")
    svt_id = indv_val.get("id") if isinstance(indv_val, dict) else indv_val
    if not svt_id:
        indv_or = script.get("INDIVIDUALITIE_OR") or []
        if indv_or and isinstance(indv_or[0], dict):
            svt_id = indv_or[0].get("id")

    svt_data = None
    if svt_id and core.ctx and core.ctx.fetch:
        try:
            svt_data = core.ctx.fetch(svt_id)
        except Exception:
            svt_data = None
    if not svt_data and core.ctx and getattr(core.ctx, "svt_data", None):
        if not svt_id or core.ctx.svt_data.get("id") == svt_id:
            svt_data = core.ctx.svt_data

    btype_card_map = {
        "tdTypeChangeArts": ("1", "arts"),
        "tdTypeChangeBuster": ("2", "buster"),
        "tdTypeChangeQuick": ("3", "quick"),
    }
    forced_cards = btype_card_map.get(btype)

    td_ids = None
    if svt_data:
        for np in svt_data.get("noblePhantasms", []):
            np_script = np.get("script", {})
            if "tdTypeChangeIDs" in np_script:
                td_ids = np_script["tdTypeChangeIDs"]
                break

    # Resolve target NP from tdTypeChangeIDs
    target_np = None
    all_nps = []
    if svt_data and td_ids:
        all_nps = [n for n in svt_data.get("noblePhantasms", []) if n.get("id") in td_ids]
        if forced_cards:
            target_np = next(
                (n for n in all_nps if str(n.get("card", "")).lower() in forced_cards),
                None,
            )
        if target_np is None:
            act_set = sv0.get("ActSet")
            act_sel = sv0.get("ActSelectIndex")
            if act_set is not None:
                idx = act_set - 1
            elif act_sel is not None:
                idx = (act_sel + 1) % len(td_ids)
            else:
                idx = 0
            if idx < 0 or idx >= len(td_ids):
                idx = 0
            target_np_id = td_ids[idx]
            target_np = next((n for n in all_nps if n.get("id") == target_np_id), None)

    # Named NP replacement (e.g. Mash Paladin Holy Sword Loaded -> Rayproof Kyrielight)
    raw_bname = (buff.get("name") or "").strip()
    if (
        target_np
        and raw_bname
        and not raw_bname.lower().startswith("np type change")
        and all_nps
    ):
        distinct_names = {n.get("name") for n in all_nps if n.get("name")}
        if len(distinct_names) > 1:
            state_label = JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)
            return {
                "kind": "named_np",
                "state_label": state_label,
                "np_name": target_np.get("name") or target_np.get("originalName") or "",
                "icon": tok,
                "cond_str": core.cond_str,
                "target": core.target_for("apply"),
            }

    state_trait = None
    for v in buff.get("vals", []):
        if v["id"] >= 3000 and v["id"] not in AILMENT_IGNORE:
            state_trait = TRAIT_ID_LABELS.get(v["id"], fmt_trait_name(v))
            break

    is_card_label = True
    if target_np and all_nps:
        all_types = [_get_np_type(n) for n in all_nps]
        all_colors = [str(n.get("card")) for n in all_nps]
        same_type = len(set(all_types)) == 1
        same_color = len(set(all_colors)) == 1
        my_type = _get_np_type(target_np)
        my_color = CARD_NAMES.get(str(target_np.get("card")), "Unknown")
        if same_color and same_type:
            label = my_color
        elif same_color and not same_type:
            label = _fmt_np_scope_label(my_type)
            is_card_label = False
        elif not same_color and same_type:
            label = my_color
        else:
            label = f"{my_color} ({_fmt_np_scope_label(my_type)})"
            is_card_label = False
    else:
        val_card = CARD_NAMES.get(str(sv0.get("Value")), "")
        if not val_card and forced_cards:
            val_card = CARD_NAMES.get(forced_cards[0], "")
        label = val_card or loc.phrase("unknown_variant")
        is_card_label = bool(val_card)

    return {
        "kind": "type_change",
        "label": label,
        "is_card": is_card_label,
        "state_trait": state_trait,
        "icon": tok,
        "cond_str": core.cond_str,
        "target_of": core.target_for("of"),
        "target_apply": core.target_for("apply"),
    }


def format_td_type_change_infos(infos: list[dict]) -> str | None:
    """Format one or more extracted tdTypeChange info dicts natively (no regex)."""
    if not infos:
        return None
    loc = get_active_locale()
    first = infos[0]
    if first["kind"] == "named_np":
        return loc.phrase(
            "td_change_named_np",
            state=first["state_label"],
            icon_part=f" {first['icon']}" if first["icon"] else "",
            np_name=first["np_name"],
            cond_str=first["cond_str"],
            target=first["target"],
        )

    labels = []
    all_cards = True
    for inf in infos:
        if inf["label"] not in labels:
            labels.append(inf["label"])
        if not inf["is_card"]:
            all_cards = False

    joined = _join_or(labels)
    type_display = (
        loc.phrase("td_type_cards", label=joined)
        if all_cards
        else loc.phrase("td_type_other", label=joined)
    )
    if first["state_trait"]:
        inner = loc.phrase(
            "td_change_inner",
            type_display=type_display,
            cond_str=first["cond_str"],
        )
        return loc.phrase(
            "td_change_state_wrap",
            state=first["state_trait"],
            icon_part=f" {first['icon']}" if first["icon"] else "",
            inner=inner,
            target=first["target_apply"],
        )
    return loc.assemble_effect(
        loc.phrase("td_change_tmpl", type_display=type_display),
        icon=first["icon"],
        target=first["target_of"],
        cond=first["cond_str"],
    )


def _handle_td_type_change(core, buff):
    """Handle the tdTypeChange special buff handler."""
    info = _extract_td_type_change_info(core.fn, ctx=core.ctx)
    return format_td_type_change_infos([info]) if info else None


def _format_relation_class_list(class_keys):
    """Format overwriteClassRelation class keys, collapsing the full Beast-group (e.g. 1100100 Bond CE) to 'Beast'."""
    loc = get_active_locale()
    display_names = loc.section("class_display_names")
    beast_sub_keys = [k for k in class_keys if str(k).lower().startswith("beast")]
    collapse_beast_group = "beast" in class_keys and len(beast_sub_keys) >= 2

    formatted = []
    seen = set()
    for key in sorted(class_keys):
        skey = str(key)
        low = skey.lower()
        if collapse_beast_group and (
            low.startswith("beast")
            or low.startswith("unbeast")
            or skey in ("uOlgaMarieAlienGod", "demonGodPillar")
            or skey.isdigit()
        ):
            label = display_names.get("beast") or "Beast"
        else:
            label = display_names.get(skey) or _camel_to_title(skey)
        if label and label not in seen:
            seen.add(label)
            formatted.append(label)
    return ", ".join(formatted)


def _handle_overwrite_class_relation(core, buff):
    """Handle the overwriteClassRelation special buff handler."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    relation_id = buff.get("script", {}).get("relationId", {})
    atk_side = relation_id.get("atkSide", {})
    def_side = relation_id.get("defSide", {})

    atk_classes = set()
    for e in atk_side.values():
        atk_classes.update(e.keys())

    def_classes = set()
    for e in def_side.values():
        def_classes.update(e.keys())

    if atk_classes:
        class_names = _format_relation_class_list(atk_classes)
        return loc.assemble_effect(
            loc.phrase("class_advantage_against", classes=class_names),
            icon=tok,
            target=core.target_for("of"),
            cond=core.cond_str,
        )

    if def_classes:
        standard_classes = {
            "saber", "archer", "lancer", "rider", "caster", "assassin", "berserker",
        }
        if standard_classes.issubset(def_classes) or len(def_classes) >= 7:
            return loc.assemble_effect(
                loc.phrase("negate_def_disadvantage"),
                icon=tok,
                target=core.target_for("of"),
                cond=core.cond_str,
            )
        class_names = _format_relation_class_list(def_classes)
        return loc.assemble_effect(
            loc.phrase("negate_def_disadvantage_against", classes=class_names),
            icon=tok,
            target=core.target_for("of"),
            cond=core.cond_str,
        )

    return loc.assemble_effect(
        loc.phrase("negate_def_disadvantage"),
        icon=tok,
        target=core.target_for("of"),
        cond=core.cond_str,
    )


def _handle_multiattack(core, buff):
    """Handle multiattack buff (Musashi Fifth Force / Fifth Zenith)."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    card_label = ""
    for t in buff.get("ckSelfIndv", []):
        tid = t.get("id")
        if tid in {4001, 4002, 4003, 4004}:
            card_label = TRAIT_ID_LABELS.get(tid, "")
            break

    dmg_str = "0-30%"
    if core.ctx and core.ctx.functions:
        for fn in core.ctx.functions:
            fn_buffs = fn.get("buffs", [])
            if fn_buffs and fn_buffs[0].get("type") == "upDamage":
                svals = fn.get("svals", [])
                if svals:
                    v0 = svals[0].get("Value", 0) // 10
                    v9 = svals[-1].get("Value", 0) // 10
                    dmg_str = f"{v0}-{v9}%" if v0 != v9 else f"{v0}%"
                    break

    tmpl = (
        loc.phrase("multiattack_card_tmpl", card=card_label)
        if card_label
        else loc.phrase("multiattack_normal_tmpl")
    )
    return loc.assemble_effect(
        tmpl,
        icon=tok,
        target=core.target_for("of"),
        val=dmg_str,
        cond=core.cond_str,
    )


def _handle_overwrite_svt_card_type(core, buff):
    """Handle overwriteSvtCardType buff (change card attacks to attack all enemies)."""
    loc = get_active_locale()
    card_name = None
    traits = (buff.get("ckSelfIndv") or []) + (buff.get("ckOpIndv") or [])
    for t in traits:
        tid = t.get("id")
        if tid in {4001, 4002, 4003, 4004}:
            card_name = TRAIT_ID_LABELS.get(tid, "")
            break

    if not card_name:
        val = (core.sv0 or {}).get("Value", 0)
        card_map = {
            1: "Arts", 2: "Buster", 3: "Quick", 4: "Extra",
            101: "Arts", 102: "Buster", 103: "Quick", 104: "Extra",
        }
        card_name = card_map.get(val, "")

    if not card_name and buff.get("name"):
        bname = buff.get("name", "")
        for cname in ("Extra", "Buster", "Arts", "Quick"):
            if cname.lower() in bname.lower():
                card_name = cname
                break

    if card_name == "Extra":
        target_cards = loc.phrase("extra_attacks")
    elif card_name:
        target_cards = loc.phrase("card_plural", card=card_name)
    else:
        target_cards = loc.phrase("command_cards_plural")

    template = loc.phrase("change_cards_aoe", cards=target_cards)
    entry = BUFF_TYPE_MAP.get("overwriteSvtCardType") or BuffTypeEntry(template, 0, False)
    hp_cond = fmt_hp_cond(buff)
    return _render_buff_template(
        core, buff, "overwriteSvtCardType", entry, template, 0, False, {}, hp_cond
    )


def _handle_buff_convert(core, buff):
    """Handle the buffConvert special buff handler."""
    loc = get_active_locale()
    script_convert = buff.get("script", {}).get("convert", {})
    targets = script_convert.get("targets", [])
    convert_buffs = script_convert.get("convertBuffs", [])

    raw_from = targets[0].get("name", "Invincible") if targets else "Invincible"
    raw_to = convert_buffs[0].get("name", "Anti-Enforcement DEF") if convert_buffs else "Anti-Enforcement DEF"
    from_name = JP_BUFF_NAME_MAP.get(raw_from, raw_from)
    to_name = JP_BUFF_NAME_MAP.get(raw_to, raw_to)

    template = loc.phrase("convert_buff_tmpl", from_name=from_name, to_name=to_name)
    entry = BUFF_TYPE_MAP.get("buffConvert") or BuffTypeEntry(template, 0, False)
    hp_cond = fmt_hp_cond(buff)
    return _render_buff_template(
        core, buff, "buffConvert", entry, template, 0, False, {}, hp_cond
    )


def _handle_dead_function(core, buff):
    """Handle deadFunction buff triggers directly from API inner skill."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    inner_id = core.sv0.get("Value")
    inner_sk = (
        core.ctx.fetch_inner_skill(inner_id)
        if inner_id and core.ctx and core.ctx.fetch_inner_skill
        else None
    )
    is_enemy_target = core.target_type in ("enemy", "enemyOne", "enemyAll", "enemyFull", "enemyOther", "enemyOtherFull")
    child_invert = (not core.invert) if is_enemy_target else core.invert
    parts, _ = _format_inner_skill_parts(
        inner_sk,
        core.fn,
        core.sv0,
        core.sv9,
        ctx=core.ctx,
        inherit_team=False,
        invert_perspective=child_invert,
    )
    if inner_sk is not None and not parts:
        return None

    when_defeated = loc.phrase(
        "when_ally_defeated" if core.target_type in ("ptFull", "ptAll", "ptOther") else "when_defeated"
    )
    if parts:
        raw_name = (buff.get("name") or "").strip()
        is_named_debuff = (
            raw_name
            and not raw_name.startswith("Activate on Defeat")
            and any(v.get("id") == 3005 for v in buff.get("vals", []))
        )
        if is_named_debuff:
            bname = JP_BUFF_NAME_MAP.get(raw_name, raw_name)
            return loc.phrase(
                "dead_inflict_named",
                name=bname,
                icon_part=icon_part,
                inner=loc.join_inline_clauses(parts),
                when_defeated=when_defeated,
                cond_str=core.cond_str,
                target=core.target_for("inflict"),
            )
        return loc.phrase(
            "dead_apply_state",
            icon_part=icon_part,
            inner=loc.join_inline_clauses(parts),
            when_defeated=when_defeated,
            cond_str=core.cond_str,
            target=core.target_for("apply"),
        )
    return loc.assemble_effect(
        loc.phrase("activate_on_defeat_fallback"),
        icon=tok,
        target=core.target_for("apply"),
        cond=core.cond_str,
    )


def _handle_shorten_skill_after_use(core, buff):
    """Handle shortenSkillAfterUseSkill buff (Append 5 Skill Reload)."""
    loc = get_active_locale()
    val_str = fmt_val_range(core.val0, core.val9, 1, False)
    c0 = core.sv0.get("Count", -1)
    c9 = core.sv9.get("Count", -1)
    parts = []
    if c0 > 0:
        c_str = f"{c0}-{c9}" if c9 > 0 and c0 != c9 else str(c0)
        parts.append(loc.phrase("time_plural" if (c9 if c9 > 0 else c0) > 1 else "time_singular", n=c_str))
    max_each = core.sv0.get("ShortenMaxCountEachSkill")
    if max_each and max_each[0] > 0:
        parts.append(loc.phrase("max_per_skill", n=max_each[0]))
    cond_part = f" ({', '.join(parts)})" if parts else core.cond_str
    return loc.assemble_effect(
        loc.phrase("skill_reload_tmpl"),
        target=core.target_for("of"),
        val=val_str,
        cond=cond_part,
    )


def _handle_functioned_function(core, buff):
    """Handle functionedFunction buff triggers directly from API inner skill and target traits."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    inner_id = core.sv0.get("Value")
    inner_sk = (
        core.ctx.fetch_inner_skill(inner_id)
        if inner_id and core.ctx and core.ctx.fetch_inner_skill
        else None
    )
    parts, _ = _format_inner_skill_parts(
        inner_sk,
        core.fn,
        core.sv0,
        core.sv9,
        ctx=core.ctx,
        inherit_team=False,
        invert_perspective=core.invert,
    )
    if inner_sk is not None and not parts:
        return None

    # Resolve trigger condition from TargetFunctionIndividuality / TargetBuffIndividuality
    cond_ids = list(core.sv0.get("TargetFunctionIndividuality") or []) + list(
        core.sv0.get("TargetBuffIndividuality") or []
    )
    cond_labels = []
    for tid in cond_ids:
        lbl = TRAIT_ID_LABELS.get(tid)
        if lbl and lbl not in cond_labels:
            cond_labels.append(lbl)
    if cond_labels:
        trig_phrase = loc.phrase("when_receiving_effects", effects=_join_or(cond_labels))
    else:
        trig_phrase = loc.phrase("when_receiving_effect_generic")

    if parts:
        return loc.phrase(
            "trigger_apply_state",
            icon_part=icon_part,
            that_verb="",
            rate_prefix="",
            inner=loc.join_inline_clauses(parts),
            trigger_phrase=trig_phrase,
            cond_str=core.cond_str,
            target=core.target_for("apply"),
        )
    return loc.phrase(
        "functioned_fallback",
        icon_part=icon_part,
        trigger_phrase=trig_phrase,
        cond_str=core.cond_str,
        target=core.target_for("apply"),
    )


def _handle_multi_guts_before(core, buff):
    """Handle multiGutsBeforeFunction buff directly from API inner skill."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    inner_id = core.sv0.get("Value")
    inner_sk = (
        core.ctx.fetch_inner_skill(inner_id)
        if inner_id and core.ctx and core.ctx.fetch_inner_skill
        else None
    )
    parts, _ = _format_inner_skill_parts(
        inner_sk,
        core.fn,
        core.sv0,
        core.sv9,
        ctx=core.ctx,
        inherit_team=False,
        invert_perspective=core.invert,
        triggered_actor_target=True,
    )
    if inner_sk is not None and not parts:
        return None
    if not parts:
        return None
    flag = core.sv0.get("FunctionTriggerActorTargetFlag")
    trig_phrase = loc.phrase(
        "before_guts_ally_excl_self" if flag == 2 else "before_guts_ally"
    )
    return loc.phrase(
        "trigger_apply_state",
        icon_part=icon_part,
        that_verb="",
        rate_prefix="",
        inner=loc.join_inline_clauses(parts),
        trigger_phrase=trig_phrase,
        cond_str=core.cond_str,
        target=core.target_for("apply"),
    )


def _handle_td_post_after(core, buff):
    """Handle treasureDevicePostAfterFunction buff directly from API inner skill & ckOpIndv."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    inner_id = core.sv0.get("Value")
    inner_sk = (
        core.ctx.fetch_inner_skill(inner_id)
        if inner_id and core.ctx and core.ctx.fetch_inner_skill
        else None
    )
    parts, _ = _format_inner_skill_parts(
        inner_sk,
        core.fn,
        core.sv0,
        core.sv9,
        ctx=core.ctx,
        inherit_team=False,
        invert_perspective=core.invert,
    )
    if inner_sk is not None and not parts:
        return None
    if not parts:
        return None

    op_traits = [
        fmt_trait_tag(t["id"], TRAIT_ID_LABELS.get(t["id"], fmt_trait_name(t)))
        for t in buff.get("ckOpIndv", [])
        if not t.get("negative")
    ]
    if op_traits:
        trig_phrase = loc.phrase("when_trait_ally_uses_np", traits=_join_or(op_traits))
    else:
        trig_phrase = loc.phrase("when_ally_uses_np")
    return loc.phrase(
        "trigger_apply_state",
        icon_part=icon_part,
        that_verb="",
        rate_prefix="",
        inner=loc.join_inline_clauses(parts),
        trigger_phrase=trig_phrase,
        cond_str=core.cond_str,
        target=core.target_for("apply"),
    )


def _handle_battle_point_trigger(core, buff):
    """Handle passive BattlePoint trigger buffs directly from API inner skills & buff scripts."""
    loc = get_active_locale()
    btype = buff.get("type")
    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    inner_id = core.sv0.get("Value")
    inner_sk = (
        core.ctx.fetch_inner_skill(inner_id)
        if inner_id and core.ctx and core.ctx.fetch_inner_skill
        else None
    )
    parts, _ = _format_inner_skill_parts(
        inner_sk,
        core.fn,
        core.sv0,
        core.sv9,
        ctx=core.ctx,
        inherit_team=False,
        invert_perspective=core.invert,
    )
    if not parts:
        return None

    script = buff.get("script") or {}
    if btype == "fieldIndividualityChangedFunction":
        indv = script.get("INDIVIDUALITIE")
        field_name = TRAIT_ID_LABELS.get(indv["id"], fmt_trait_name(indv)) if isinstance(indv, dict) else ""
        trig_phrase = loc.phrase("when_entering_field", field=field_name)
    elif btype == "confirmCommandFunction":
        ck_ids = {t.get("id") for t in buff.get("ckSelfIndv", [])}
        trig_phrase = loc.phrase(
            "when_brave_chain" if 4004 in ck_ids else "when_selecting_card"
        )
    elif btype == "skillBeforeFunction":
        trig_phrase = loc.phrase(
            "when_using_skill_first" if script.get("useFirstTimeInTurn") else "when_using_skill"
        )
    elif btype == "skillTargetedBeforeFunction":
        trig_phrase = loc.phrase(
            "when_targeted_command_spell" if script.get("fromCommandSpell") else "when_targeted_master_skill"
        )
    else:
        return None

    return loc.phrase(
        "trigger_apply_state",
        icon_part=icon_part,
        that_verb="",
        rate_prefix="",
        inner=loc.join_inline_clauses(parts),
        trigger_phrase=trig_phrase,
        cond_str=core.cond_str,
        target=core.target_for("apply"),
    )


def _handle_counter_function(core, buff):
    """Handle counterFunction buff directly from API CounterId NP/skill."""
    from .np_formatter import fmt_np_function

    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    counter_id = core.sv0.get("CounterId")
    use_td = bool(core.sv0.get("UseTreasureDevice"))
    lookup_key = f"np:{counter_id}" if (counter_id and use_td) else counter_id
    counter_obj = (
        core.ctx.fetch_inner_skill(lookup_key)
        if lookup_key and core.ctx and core.ctx.fetch_inner_skill
        else None
    )

    parts = []
    if counter_obj:
        card_key = str(counter_obj.get("card", ""))
        card_name = CARD_NAMES.get(card_key, "")
        counter_ctx = (
            core.ctx.with_perspective(core.invert)
            if core.ctx is not None
            else FetchContext(invert_perspective=core.invert)
        )
        counter_ctx.functions = counter_obj.get("functions", [])
        for cfn in counter_obj.get("functions", []):
            if _is_wrong_team_for_perspective(cfn, invert_perspective=core.invert):
                continue
            if use_td:
                c_svals = cfn.get("svals") or []
                sv0, sv9 = _slice_inner_svals(c_svals, core.sv0, core.sv9, lv_key="CounterLv")
                sliced_fn = dict(cfn)
                if sv0 is not None and sv9 is not None:
                    sliced_fn["svals"] = [sv0, sv9] if sv0 != sv9 else [sv0]
                res = fmt_np_function(sliced_fn, ctx=counter_ctx)
                if res and cfn.get("funcType", "").startswith("damageNp") and card_name:
                    res = loc.phrase("counter_card_damage_prefix", card=card_name, line=res)
            else:
                sv0, sv9 = _slice_inner_svals(cfn.get("svals") or [], core.sv0, core.sv9, lv_key="CounterLv")
                res = fmt_function(cfn, sv_start=sv0, sv_end=sv9, ctx=counter_ctx)
            if res:
                parts.append(res)

    raw_bname = buff.get("name") or loc.phrase("counter_state_fallback")
    bname = JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)
    if parts:
        return loc.phrase(
            "counter_apply_state",
            name=bname,
            icon_part=icon_part,
            inner=loc.join_inline_clauses(parts),
            cond_str=core.cond_str,
            target=core.target_for("apply"),
        )
    return loc.assemble_effect(
        loc.phrase("apply_bracket_trait", trait=bname),
        icon=tok,
        target=core.target_for("apply"),
        cond=core.cond_str,
    )


def _handle_reflection_function(core, buff):
    """Handle reflectionFunction buff directly from API inner skill (damageNpCounter)."""
    loc = get_active_locale()
    tok = _buff_icon_token(buff)
    icon_part = f" {tok}" if tok else ""
    inner_id = core.sv0.get("Value")
    inner_sk = (
        core.ctx.fetch_inner_skill(inner_id)
        if inner_id and core.ctx and core.ctx.fetch_inner_skill
        else None
    )
    parts, _ = _format_inner_skill_parts(
        inner_sk,
        core.fn,
        core.sv0,
        core.sv9,
        ctx=core.ctx,
        inherit_team=False,
        invert_perspective=core.invert,
    )
    raw_bname = buff.get("name") or "Reflect Damage"
    bname = JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)
    if parts:
        return loc.phrase(
            "reflection_apply_state",
            name=bname,
            icon_part=icon_part,
            inner=loc.join_inline_clauses(parts),
            cond_str=core.cond_str,
            target=core.target_for("apply"),
        )
    return loc.assemble_effect(
        loc.phrase("apply_bracket_trait", trait=bname),
        icon=tok,
        target=core.target_for("apply"),
        cond=core.cond_str,
    )


def _resolve_traits_from_config(core, buff, config, template, divisor, is_pct):
    """Resolve trait-based template modifications from config."""
    buff_type_str = buff.get("type", "")
    traits_raw = []
    source = config.get("trait_source")
    if source == "ckOpIndv":
        traits_raw = buff.get("ckOpIndv", [])
    elif source == "ckOpIndv_negative":
        traits_raw = [t for t in buff.get("ckOpIndv", []) if t.get("negative")]
    elif source == "ckSelfIndv":
        traits_raw = buff.get("ckSelfIndv", [])
    elif source == "ckSelfIndv_hp_reduce":
        traits_raw = buff.get("ckSelfIndv", [])
    elif source == "vals_ailment":
        traits_raw = [v for v in buff.get("vals", []) if v["id"] not in AILMENT_IGNORE]
        if not traits_raw and buff.get("name"):
            raw_bname = buff["name"]
            traits_raw = [{"name": JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)}]
    elif source == "card_type_value":
        tid = core.sv0.get("Value")
        if tid:
            traits_raw = [{"name": CARD_NAMES.get(str(tid), str(tid))}]
    elif source == "sv0_value":
        tid = core.sv0.get("Value")
        valid_vals = [
            v for v in buff.get("vals", []) if v.get("id") not in (3004, 3005)
        ]
        if tid and tid != TRAIT_PLACEHOLDER and tid in TRAIT_ID_LABELS:
            traits_raw = [{"id": tid}]
        elif not tid and core.sv0.get("AddIndividualityEx") and buff.get("name"):
            raw_bname = buff["name"]
            traits_raw = [{"name": JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)}]
        elif valid_vals:
            traits_raw = valid_vals
        elif buff.get("name"):
            raw_bname = buff["name"]
            traits_raw = [{"name": JP_BUFF_NAME_MAP.get(raw_bname, raw_bname)}]
        elif tid and tid != TRAIT_PLACEHOLDER:
            traits_raw = [{"id": tid}]
    elif source == "vals_field":
        field_indiv = core.sv0.get("FieldIndividuality") or core.sv0.get("TargetList")
        if field_indiv:
            traits_raw = [{"id": tid} for tid in field_indiv]
        else:
            traits_raw = [
                v for v in buff.get("vals", [])
                if v.get("id") not in (3004, 3005)
            ]
    elif source == "hp_reduce_indiv":
        tid = core.sv0.get("HpReduceToRegainIndiv")
        if tid:
            traits_raw = [{"id": tid}]
        else:
            fallback = config.get("fallback_source")
            if fallback == "ckSelfIndv":
                traits_raw = buff.get("ckSelfIndv", [])

    special_case_id = 0
    used_trait_tmpl = False
    loc = get_active_locale()

    if traits_raw:
        traits_raw = [
            t for t in traits_raw if t.get("id", 0) not in INDIVIDUALITIE_IGNORE
        ]
        if not traits_raw:
            script_indv = buff.get("script", {}).get("INDIVIDUALITIE")
            if script_indv and script_indv.get("id") in INDIVIDUALITIE_IGNORE:
                status_id = script_indv["id"]
                status_label = TRAIT_ID_LABELS.get(status_id, fmt_trait_name(script_indv))
                while_clause = loc.phrase("while_status_applied", status=status_label)
                template = (
                    template.replace(">", f" {while_clause}>")
                    if " <" in template and ">" in template
                    else f"{template} {while_clause}"
                )
            return template, divisor, is_pct, special_case_id, used_trait_tmpl
        t0_id = traits_raw[0].get("id", 0) if traits_raw else 0
        special_case_ids = config.get("special_case_ids", ())
        special_case_val_ids = config.get("special_case_val_ids")
        if isinstance(special_case_val_ids, dict):
            req_val_ids = special_case_val_ids.get(t0_id)
        else:
            req_val_ids = special_case_val_ids
        val_ids_ok = not req_val_ids or any(
            v.get("id") in req_val_ids for v in buff.get("vals", [])
        )
        special_tmpl = (
            loc.buff_special_case(buff_type_str, t0_id)
            if len(traits_raw) == 1 and t0_id in special_case_ids and val_ids_ok
            else None
        )
        if special_tmpl:
            template = special_tmpl
            special_case_id = t0_id
        else:
            if config.get("trait_template"):
                template = config["trait_template"]
                used_trait_tmpl = True
            script_indv = buff.get("script", {}).get("INDIVIDUALITIE")
            if script_indv and script_indv.get("id") in INDIVIDUALITIE_IGNORE:
                status_id = script_indv["id"]
                status_label = TRAIT_ID_LABELS.get(status_id, fmt_trait_name(script_indv))
                while_clause = loc.phrase("while_status_applied", status=status_label)
                template = (
                    template.replace(">", f" {while_clause}>")
                    if " <" in template and ">" in template
                    else f"{template} {while_clause}"
                )
            raw_names = []
            trait_icons = {}
            trait_id_set = {t.get("id", 0) for t in traits_raw}
            for t in traits_raw:
                tid = t.get("id", 0)
                if tid in INDIVIDUALITIE_IGNORE:
                    continue
                if tid in (2018, 2040) and (trait_id_set & {1002, 1119, 2000}):
                    continue
                name = (
                    HP_REDUCE_LABELS[tid]
                    if source == "ckSelfIndv_hp_reduce" and tid in HP_REDUCE_LABELS
                    else (
                        TRAIT_ID_LABELS.get(tid, fmt_trait_name(t))
                        if tid != 0
                        else JP_BUFF_NAME_MAP.get(t.get("name", "Unknown"), t.get("name", "Unknown"))
                    )
                )
                if tid in (1000, 2011):
                    name = loc.phrase("trait_non_servant" if t.get("negative") else "trait_servant")
                if name not in raw_names:
                    raw_names.append(name)
                icon = trait_icon_token(tid)
                if icon and name not in trait_icons:
                    trait_icons[name] = icon

            effect_tok = _buff_icon_token(buff)
            cond_markers = loc.section("trait_condition_markers")
            is_condition = bool(config.get("trait_condition")) or any(
                m in template for m in cond_markers.values()
            )
            bracketed = config.get("brackets", True) and not (
                config.get("oc_no_brackets") and core.oc_times_cond
            )
            per_trait_icons = (
                trait_icons
                if config.get("trait_condition")
                and bracketed
                and buff.get("script", {}).get("checkIndvType") != 1
                and len(raw_names) <= 4
                else None
            )
            if config.get("oc_no_brackets") and core.oc_times_cond:
                join_sep = config.get("join_sep") or (
                    f" {loc.phrase('conj_with')} "
                    if buff.get("script", {}).get("checkIndvType") == 1
                    else f" {loc.phrase('conj_and')} "
                )
                traits_str = join_sep.join(raw_names)
            elif not config.get("brackets", True):
                join_sep = config.get("join_sep") or (
                    f" {loc.phrase('conj_with')} "
                    if buff.get("script", {}).get("checkIndvType") == 1
                    else f" {loc.phrase('conj_and')} "
                )
                traits_str = join_sep.join(raw_names)
            else:
                if buff.get("script", {}).get("checkIndvType") == 1:
                    if len(raw_names) == 2:
                        raw_names = _collapse_servant_pair(raw_names)
                    traits_str = _join_single_bracket(raw_names)
                elif len(raw_names) <= 4:
                    or_conj = (
                        loc.phrase("conj_or")
                        if loc.target_order == "before_val"
                        and not config.get("trait_source", "").endswith("_negative")
                        and buff_type_str != "subFuncHpReduce"
                        else loc.phrase("conj_and")
                    )
                    traits_str = _join_trait_brackets(
                        raw_names, conjunction=or_conj, icons=per_trait_icons, skip_token=effect_tok
                    )
                else:
                    traits_str = _join_single_bracket(raw_names)

            # Place the effect icon ahead of the trait condition marker
            if effect_tok and effect_tok not in template:
                placed = False
                for marker in cond_markers.values():
                    if marker:
                        idx = template.find(marker)
                        if idx != -1:
                            lead_sp = " " if idx > 0 and template[idx - 1] != " " else ""
                            template = (
                                template[:idx]
                                + f"{lead_sp}{effect_tok} {marker}"
                                + template[idx + len(marker):]
                            )
                            placed = True
                            break
                if not placed and is_condition and bracketed:
                    idx = template.find("{traits}")
                    if idx != -1:
                        lead_sp = " " if idx > 0 and template[idx - 1] != " " else ""
                        template = (
                            template[:idx]
                            + f"{lead_sp}{effect_tok} {{traits}}"
                            + template[idx + len("{traits}"):]
                        )
            template = template.replace("{traits}", traits_str)
        divisor = config.get("divisor", divisor)
        is_pct = config.get("is_percent", is_pct)
    return template, divisor, is_pct, special_case_id, used_trait_tmpl


def _guts_mutual_exclusion(fn) -> bool:
    """True when a stackable Guts excludes activation-chance Guts (trait 2941)."""
    tvals = fn.get("functvals") or []
    return len(tvals) == 1 and tvals[0].get("id") == 2941 and bool(tvals[0].get("negative"))


def _guts_stackable_label(fn, buff) -> str | None:
    """Official stackable-Guts qualifier, or None when the Guts does not stack."""
    if buff.get("buffGroup") != 0 and "重複可能" not in (buff.get("detail") or ""):
        return None
    loc = get_active_locale()
    if _guts_mutual_exclusion(fn):
        return loc.phrase("guts_stackable_excl_chance")
    return loc.phrase("guts_stackable")


def _guts_activation_str(sv0, sv9) -> str:
    """Inline activation chance qualifier for UseRate<1000 Guts, else ''."""
    ur0, ur9 = sv0.get("UseRate", 1000), sv9.get("UseRate", 1000)
    if ur0 < 1000 or ur9 < 1000:
        return get_active_locale().phrase(
            "guts_activation_chance",
            rate=fmt_val_range(abs(ur0), abs(ur9), 10, False),
        )
    return ""


def build_servant_trait_graph(svt_data, fetch_inner_skill=None):
    """Scan a servant (plus 1-level inner skills) for its trait reference graph.

    Returns (referenced_traits, buff_trait_freq):
      referenced_traits: every integer trait ID the servant references through
        functvals / traitVals / tvals / ckSelfIndv / ckOpIndv / script individuality.
      buff_trait_freq: how many distinct buffs carry each custom trait ID.
    """
    referenced: set = set()
    freq: dict = {}
    if not isinstance(svt_data, dict):
        return referenced, freq

    seen_inner: set = set()

    def scan_fn(fn):
        for field in ("functvals", "traitVals", "tvals"):
            for tv in fn.get(field, []) or []:
                tid = tv.get("id") if isinstance(tv, dict) else None
                if isinstance(tid, int):
                    referenced.add(tid)
        for b in fn.get("buffs", []) or []:
            scan_buff(b)

    def scan_buff(b):
        if not isinstance(b, dict):
            return
        for field in ("ckSelfIndv", "ckOpIndv"):
            for tv in b.get(field, []) or []:
                tid = tv.get("id") if isinstance(tv, dict) else None
                if isinstance(tid, int):
                    referenced.add(tid)
        script = b.get("script") or {}
        for field in ("INDIVIDUALITIE", "INDIVIDUALITIE_OR"):
            val = script.get(field)
            vals = val if isinstance(val, list) else ([val] if isinstance(val, dict) else [])
            for tv in vals:
                tid = tv.get("id") if isinstance(tv, dict) else tv
                if isinstance(tid, int):
                    referenced.add(tid)
        custom_here = set()
        for v in b.get("vals", []) or []:
            tid = v.get("id") if isinstance(v, dict) else None
            if not is_custom_trait(tid):
                continue
            if tid in AILMENT_IGNORE or tid in FIELD_TRAITS or tid in GENERIC_BUFF_CATEGORY_TRAITS:
                continue
            custom_here.add(tid)
        for tid in custom_here:
            freq[tid] = freq.get(tid, 0) + 1

    def scan_container(container):
        if not isinstance(container, dict):
            return
        for key in ("skills", "noblePhantasms", "classPassive", "appendPassive"):
            for sk in container.get(key, []) or []:
                if not isinstance(sk, dict):
                    continue
                for fn in sk.get("functions", []) or []:
                    if isinstance(fn, dict):
                        scan_fn(fn)

    def scan_inner(container):
        if not fetch_inner_skill or not isinstance(container, dict):
            return
        for key in ("skills", "noblePhantasms", "classPassive", "appendPassive"):
            for sk in container.get(key, []) or []:
                if not isinstance(sk, dict):
                    continue
                for fn in sk.get("functions", []) or []:
                    if not isinstance(fn, dict):
                        continue
                    has_trigger_buff = any(
                        isinstance(b, dict) and str(b.get("type") or "").endswith("Function")
                        for b in (fn.get("buffs") or [])
                    )
                    for sv in fn.get("svals", []) or []:
                        if not isinstance(sv, dict):
                            continue
                        iid = sv.get("SkillID")
                        if iid is None and has_trigger_buff:
                            iid = sv.get("Value")
                        if iid is None or not isinstance(iid, int) or isinstance(iid, bool) or iid <= 0:
                            continue
                        key_s = str(iid)
                        if key_s in seen_inner:
                            continue
                        seen_inner.add(key_s)
                        try:
                            in_sk = fetch_inner_skill(iid)
                        except Exception:
                            in_sk = None
                        if in_sk:
                            scan_container({"skills": [in_sk]})

    scan_container(svt_data)
    scan_inner(svt_data)
    return referenced, freq


def _servant_trait_graph(ctx):
    """Return (referenced_traits, buff_trait_freq) for ctx, or (None, {}) when unknown."""
    if ctx is None:
        return None, {}
    if getattr(ctx, "referenced_traits", None) is not None:
        return ctx.referenced_traits, getattr(ctx, "buff_trait_freq", None) or {}
    cached = getattr(ctx, "_trait_graph_cache", None)
    if cached is not None:
        return cached
    shared = getattr(ctx, "_shared_cache", None)
    if isinstance(shared, dict):
        shared_graph = shared.get("trait_graph")
        if shared_graph is not None:
            ctx._trait_graph_cache = shared_graph
            return shared_graph
    svt_data = getattr(ctx, "svt_data", None)
    if not isinstance(svt_data, dict):
        return None, {}
    graph = build_servant_trait_graph(svt_data, getattr(ctx, "fetch_inner_skill", None))
    ctx._trait_graph_cache = graph
    if isinstance(shared, dict):
        shared["trait_graph"] = graph
    return graph


def _pick_buff_bracket_tag(buff, ctx) -> str | None:
    """Return the bracket-tag label for the buff's most specific referenced trait, else None.

    Traits are resolved from the servant's own reference graph (no hardcoded IDs).
    Traits carried by an outer trigger are excluded so an inner buff shows its own
    (more specific) trait, and unnamed-state inner traits >= 10000 are left to the
    inner-skill wrapper instead of being tagged here.
    """
    if not isinstance(buff, dict) or buff.get("type") in NON_TAGGABLE_BUFF_TYPES:
        return None
    referenced, freq = _servant_trait_graph(ctx)
    if not referenced:
        return None
    outer_ids = getattr(ctx, "outer_trait_ids", None) or set()
    unnamed_outer = bool(getattr(ctx, "unnamed_outer_trigger", False))
    candidates = []
    for v in buff.get("vals", []) or []:
        tid = v.get("id") if isinstance(v, dict) else None
        if not is_custom_trait(tid):
            continue
        if tid not in referenced or tid in outer_ids:
            continue
        if tid in AILMENT_IGNORE or tid in FIELD_TRAITS or tid in GENERIC_BUFF_CATEGORY_TRAITS:
            continue
        if tid not in TRAIT_ID_LABELS:
            continue
        if unnamed_outer and tid >= 10000:
            continue
        candidates.append(tid)
    if not candidates:
        return None
    best = candidates[0]
    best_freq = freq.get(best, 0)
    for tid in candidates[1:]:
        tid_freq = freq.get(tid, 0)
        if tid_freq < best_freq:
            best, best_freq = tid, tid_freq
    return TRAIT_ID_LABELS[best]


def _render_buff_template(
    core,
    buff,
    buff_type_str,
    entry,
    template,
    divisor,
    is_pct,
    config,
    hp_cond,
    *,
    special_case_id=0,
    used_trait_tmpl=False,
):
    """Render the final formatted string from a buff template natively for the active locale."""
    loc = get_active_locale()
    if template is None:
        template = ""
    trait_src = config.get("trait_source") if config else None
    already_resolved_ck = trait_src in (
        "ckOpIndv",
        "ckSelfIndv",
        "ckOpIndv_negative",
        "ckSelfIndv_hp_reduce",
    ) and bool(
        buff.get("ckOpIndv" if "ckOpIndv" in trait_src else "ckSelfIndv")
    )
    if not already_resolved_ck:
        card_prefix = get_card_prefix(buff)
        template = apply_card_prefix(
            buff_type_str, template, card_prefix, _buff_icon_token(buff)
        )
    # Run the named-status gate first so a buff already displayed as "[State] <...>"
    # is not re-tagged with the same state by the bracket-tag injection below.
    script_indv = (buff.get("script") or {}).get("INDIVIDUALITIE")
    if (
        buff_type_str == "upCommandall"
        and isinstance(script_indv, dict)
        and script_indv.get("id") in INDIVIDUALITIE_IGNORE
        and script_indv.get("id") in TRAIT_ID_LABELS
        and " <" not in template
    ):
        status_label = TRAIT_ID_LABELS[script_indv["id"]]
        while_clause = loc.phrase(
            "while_status_not_applied" if script_indv.get("negative") else "while_status_applied",
            status=status_label,
        )
        raw_bname = buff.get("name", "")
        state_name = JP_BUFF_NAME_MAP.get(raw_bname, raw_bname).strip()
        if state_name:
            template = loc.phrase(
                "named_status_gated_tmpl",
                state=state_name,
                inner=template,
                while_clause=while_clause,
            )
    tag_name = _pick_buff_bracket_tag(buff, core.ctx)
    if tag_name and f"[{tag_name}]" not in template:
        tag_phrase = loc.phrase("with_bracket_tag", tag=tag_name).strip()
        if " by {val}" in template:
            template = template.replace(" by {val}", f" {tag_phrase} by {{val}}")
        elif "{val}" in template:
            template = template.replace("{val}", f"{tag_phrase} {{val}}")
        else:
            template = f"{template} {tag_phrase}"

    use_rate = not config and isinstance(entry, FuncTypeEntry) and entry.use_rate
    val0 = core.val0
    val9 = core.val9
    if use_rate:
        val0 = core.sv0.get("Rate")
        val9 = core.sv9.get("Rate")
    op_cond_str = (
        loc.phrase("when_receiving_buff")
        if buff_type_str != "avoidState"
        and len(buff.get("ckOpIndv", [])) == 1
        and buff.get("ckOpIndv", [])[0]["id"] == 3004
        and loc.phrase("when_receiving_buff").strip() not in template
        else ""
    )
    demerit_suffix = " [Demerit]" if is_demerit(core.fn, invert_perspective=core.invert) else ""
    role = get_buff_target_role(
        buff_type_str,
        has_trait_template=used_trait_tmpl,
        special_case_id=special_case_id,
    )
    if config and config.get("target_override") == "inflict_target" and not core.invert:
        role = "inflict_to"
    _target = core.target_for(role)
    rate_prefix = (
        loc.phrase(
            "chance_to",
            rate=fmt_val_range(core.sv0.get("Rate", 1000), core.sv9.get("Rate", 1000), 10, False),
            result="",
        )
        if config and config.get("use_rate_prefix")
        else ""
    )

    guts_activation = ""
    guts_cond_str = core.cond_str
    if buff_type_str in ("guts", "gutsRatio"):
        _guts_cond = fmt_condition(
            core.sv0.get("Turn", -1),
            core.sv0.get("Count", -1),
            core.sv9.get("Turn", -1),
            extra=_guts_stackable_label(core.fn, buff),
            count_end=core.sv9.get("Count", -1),
        )
        guts_cond_str = f" {_guts_cond}" if _guts_cond else ""
        guts_activation = _guts_activation_str(core.sv0, core.sv9)

    icon_tok = _buff_icon_token(buff)

    buff_cond_suffix = _fmt_buff_script_indv_suffix(buff, core.target_type, core.ctx, target=_target)

    if divisor == 0:
        _cond = core.oc_times_cond if core.oc_times_cond else core.cond_str
        res = loc.assemble_effect(
            template,
            icon=icon_tok,
            target=_target,
            val=str(val0) if "{val}" in template else None,
            cond=_cond,
            extra_after_cond=f"{core.oc_times_tag}{op_cond_str}{hp_cond}{buff_cond_suffix}",
            on_field=core.on_field_str,
            demerit=demerit_suffix,
            rate_prefix=rate_prefix,
        )
        return res

    val_str = fmt_val_range(val0, val9, divisor, is_pct)
    if (
        buff_type_str == "upChagetd"
        and loc.target_order == "after_cond"
        and val_str == "1"
        and "{val} stages" in template
    ):
        template = template.replace("{val} stages", "{val} stage", 1)
    param_add_val = core.sv0.get("ParamAddValue")
    ratio_hp_low = core.sv0.get("RatioHPLow")
    ratio_hp_high = core.sv0.get("RatioHPHigh")
    if ratio_hp_low is not None:
        low0 = core.sv0.get("RatioHPLow", 0)
        low9 = core.sv9.get("RatioHPLow", 0)
        min_v0 = val0 or 0
        min_v9 = val9 or 0
        max_v0 = min_v0 + low0
        max_v9 = min_v9 + low9
        note = loc.scaling_note("note_hp_low")
        if min_v0 == min_v9 and max_v0 == max_v9:
            min_str = fmt_val_range(min_v0, min_v0, divisor, is_pct).rstrip("%")
            max_str = fmt_val_range(max_v0, max_v0, divisor, is_pct)
            val_str = f"{min_str}-{max_str} {note}"
        else:
            min_str = fmt_val_range(min_v0, min_v9, divisor, is_pct).rstrip("%")
            max_str = fmt_val_range(max_v0, max_v9, divisor, is_pct)
            val_str = f"{loc.phrase('val_to_val', min_val=min_str, max_val=max_str)} {note}"
    elif ratio_hp_high is not None:
        high0 = core.sv0.get("RatioHPHigh", 0)
        high9 = core.sv9.get("RatioHPHigh", 0)
        min_v0 = val0 or 0
        min_v9 = val9 or 0
        max_v0 = min_v0 + high0
        max_v9 = min_v9 + high9
        note = loc.scaling_note("note_hp_high")
        if min_v0 == min_v9 and max_v0 == max_v9:
            min_str = fmt_val_range(min_v0, min_v0, divisor, is_pct).rstrip("%")
            max_str = fmt_val_range(max_v0, max_v0, divisor, is_pct)
            val_str = f"{min_str}-{max_str} {note}"
        else:
            min_str = fmt_val_range(min_v0, min_v9, divisor, is_pct).rstrip("%")
            max_str = fmt_val_range(max_v0, max_v9, divisor, is_pct)
            val_str = f"{loc.phrase('val_to_val', min_val=min_str, max_val=max_str)} {note}"
    elif param_add_val is not None:
        param_val0 = core.sv0.get("ParamAddValue", 0)
        param_val9 = core.sv9.get("ParamAddValue", 0)
        param_val_str = fmt_val_range(param_val0, param_val9, divisor, is_pct)
        max_count = core.sv0.get("ParamAddMaxCount")
        max_count_str = loc.phrase("max_paren", n=max_count) if max_count else ""
        max_count_stack_str = loc.phrase("max_paren_stack", n=max_count) if max_count else ""

        param_traits = []
        seen_names = set()
        for key in ("ParamAddSelfIndividuality", "ParamAddOpIndividuality"):
            for tid in core.sv0.get(key, []):
                if tid not in INDIVIDUALITIE_IGNORE:
                    tname = TRAIT_ID_LABELS.get(tid, str(tid))
                    if tname not in seen_names:
                        seen_names.add(tname)
                        param_traits.append((tid, tname))
        and_check_ids = [
            tid
            for grp in core.sv0.get("ParamAddOpIndividualityAndCheck", [])
            for tid in grp
            if tid > 0 and tid != 5000 and tid not in INDIVIDUALITIE_IGNORE
        ]
        if ANIMAL_CHARACTERISTIC_TRAITS.issubset(set(and_check_ids)):
            animal_lbl = loc.phrase("trait_animal")
            if animal_lbl not in seen_names:
                seen_names.add(animal_lbl)
                param_traits.append((None, animal_lbl))
            and_check_ids = [tid for tid in and_check_ids if tid not in ANIMAL_CHARACTERISTIC_TRAITS]
        for tid in and_check_ids:
            tname = TRAIT_ID_LABELS.get(tid, str(tid))
            if tname not in seen_names:
                seen_names.add(tname)
                param_traits.append((tid, tname))
        trait_str = (
            f" {loc.phrase('conj_and')} ".join(fmt_trait_tag(tid, tname) for tid, tname in param_traits)
            if param_traits
            else ""
        )

        target_type_id = core.sv0.get("ParamAddIndividualityTargetType")
        if target_type_id == 6:
            scaling_desc = loc.phrase("param_based_on_enemies", val=param_val_str, max_str=max_count_str)
        elif trait_str:
            scaling_desc = loc.phrase(
                "param_based_on_states", val=param_val_str, traits=trait_str, max_str=max_count_stack_str
            )
        elif max_count:
            scaling_desc = f"{param_val_str}{max_count_str}"
        else:
            scaling_desc = param_val_str

        if val0 == 0 or val0 is None:
            val_str = scaling_desc
        else:
            val_str = f"{val_str} {loc.phrase('increases_by_note', desc=scaling_desc)}"

    if "{traits}" in template:
        if buff.get("name"):
            raw_bname = buff["name"]
            template = template.replace("{traits}", JP_BUFF_NAME_MAP.get(raw_bname, raw_bname))
        else:
            return None

    hide_zero = bool(
        config
        and config.get("hide_zero_val")
        and (val0 == 0 or val0 is None)
        and param_add_val is None
        and ratio_hp_low is None
        and ratio_hp_high is None
    )
    res = loc.assemble_effect(
        template,
        icon=icon_tok,
        target=_target,
        val=val_str,
        cond=guts_cond_str,
        extra_after_val=guts_activation,
        extra_after_cond=f"{op_cond_str}{hp_cond}{buff_cond_suffix}",
        on_field=core.on_field_str,
        demerit=demerit_suffix,
        rate_prefix=rate_prefix,
        hide_zero_val=hide_zero,
    )
    return None if "{traits}" in res else res


def _handle_buff_type(core):
    """Handle buff-type dispatch via BUFF_TYPE_MAP."""
    loc = get_active_locale()
    buff = core.fn.get("buffs", [])[0]
    buff_type_str = buff["type"]

    if buff_type_str == "addIndividuality":
        ex_id = core.sv0.get("AddIndividualityEx")
        if ex_id and core.ctx and getattr(core.ctx, "functions", None):
            linked_parts = []
            for sib in core.ctx.functions:
                sib_sv0 = (sib.get("svals") or [{}])[0]
                if sib_sv0.get("SameIndivBuffActorOnField") == ex_id:
                    sib_copy = dict(sib)
                    sib_copy["svals"] = [
                        {k: v for k, v in s.items() if k != "ShowState"}
                        for s in (sib.get("svals") or [{}])
                    ]
                    sib_res = _fmt_function_core(sib_copy, ctx=core.ctx)
                    if sib_res:
                        linked_parts.append(sib_res)
            if linked_parts:
                raw_name = buff.get("name", "")
                bname = JP_BUFF_NAME_MAP.get(raw_name, raw_name)
                tok = _buff_icon_token(buff)
                icon_part = f" {tok}" if tok else ""
                return loc.phrase(
                    "apply_linked_state",
                    name=bname,
                    icon_part=icon_part,
                    linked=loc.join_inline_clauses(linked_parts),
                    cond_str=core.cond_str,
                    target=core.target_for("apply"),
                )
        if not buff.get("name") and not core.sv0.get("Value") and not [v for v in buff.get("vals", []) if v.get("id") not in (3004, 3005)]:
            return None

        tid = _resolve_add_individuality_trait_id(core.fn)
        custom_vals = [
            v for v in buff.get("vals", []) if isinstance(v, dict) and is_custom_trait(v.get("id"))
        ]
        if (
            tid is not None
            and len(custom_vals) <= 1
            and ((core.sv0.get("SameBuffLimitNum") or 0) > 1 or tid in STACKABLE_TRAITS)
        ):
            label = _extract_add_individuality_label(core.fn)
            if label:
                tok = _buff_icon_token(buff)
                flags_note = _fmt_state_flags_note(core.sv0, buff, getattr(core.ctx, "functions", None))
                return loc.assemble_effect(
                    loc.phrase("apply_counted_trait", count=1, label=label),
                    icon=tok,
                    target=core.target_for("apply"),
                    cond=core.cond_str,
                    extra_after_cond=flags_note,
                    on_field=core.on_field_str,
                    demerit=" [Demerit]" if is_demerit(core.fn, invert_perspective=core.invert) else "",
                )

    if buff_type_str == "donotAct" and {3066, 3076}.issubset(
        {v.get("id") for v in buff.get("vals", [])}
    ):
        raw_name = buff.get("name", "")
        bname = JP_BUFF_NAME_MAP.get(raw_name, raw_name)
        rate_str = fmt_val_range(core.sv0.get("Rate", 1000), core.sv9.get("Rate", 1000), 10, False)
        rate_prefix = loc.phrase("chance_to", rate=rate_str, result="") if core.sv0.get("Rate", 1000) != 5000 or core.sv0.get("Turn", -1) > 0 else ""
        tok = _buff_icon_token(buff)
        flags_note = _fmt_state_flags_note(core.sv0, buff, getattr(core.ctx, "functions", None))
        return loc.assemble_effect(
            f"{loc.phrase('apply_bracket_trait', trait=bname)}{flags_note}",
            icon=tok,
            target=core.target_for("apply"),
            cond=core.cond_str,
            rate_prefix=rate_prefix,
        )

    if buff_type_str in BUFF_TYPE_MAP:
        entry = BUFF_TYPE_MAP[buff_type_str]
    elif core.func_type in BUFF_TYPE_MAP:
        entry = BUFF_TYPE_MAP[core.func_type]
    else:
        return f"[unknown buff type: {buff_type_str}] {core.target}"

    template = entry.template
    if template == "NONE":
        return None
    divisor = entry.divisor
    is_pct = entry.is_pct
    config = entry.config
    special_case_id = 0
    used_trait_tmpl = False

    if config:
        if config.get("check_show_state") and core.sv0.get("ShowState", 0) != 1:
            return None
        handler = config.get("special_handler")
        if handler == "tdTypeChange":
            return _handle_td_type_change(core, buff)
        if handler == "skillRankUp":
            return _with_buff_cond_suffix(_handle_skill_rank_up(core, buff), core, buff)
        if handler == "overwriteClassRelation":
            return _with_buff_cond_suffix(_handle_overwrite_class_relation(core, buff), core, buff)
        if handler == "multiattack":
            return _with_buff_cond_suffix(_handle_multiattack(core, buff), core, buff)
        if handler == "overwriteSvtCardType":
            return _handle_overwrite_svt_card_type(core, buff)
        if handler == "buffConvert":
            return _handle_buff_convert(core, buff)
        if handler == "deadFunction":
            return _with_buff_cond_suffix(_handle_dead_function(core, buff), core, buff)
        if handler == "functionedFunction":
            return _with_buff_cond_suffix(_handle_functioned_function(core, buff), core, buff)
        if handler == "multiGutsBeforeFunction":
            return _with_buff_cond_suffix(_handle_multi_guts_before(core, buff), core, buff)
        if handler == "treasureDevicePostAfterFunction":
            return _with_buff_cond_suffix(_handle_td_post_after(core, buff), core, buff)
        if handler == "battlePointTrigger":
            return _handle_battle_point_trigger(core, buff)
        if handler == "counterFunction":
            return _with_buff_cond_suffix(_handle_counter_function(core, buff), core, buff)
        if handler == "reflectionFunction":
            return _with_buff_cond_suffix(_handle_reflection_function(core, buff), core, buff)
        if handler == "shortenSkillAfterUseSkill":
            return _with_buff_cond_suffix(_handle_shorten_skill_after_use(core, buff), core, buff)
        template, divisor, is_pct, special_case_id, used_trait_tmpl = _resolve_traits_from_config(
            core, buff, config, template, divisor, is_pct
        )

    hp_cond = fmt_hp_cond(buff)
    return _render_buff_template(
        core,
        buff,
        buff_type_str,
        entry,
        template,
        divisor,
        is_pct,
        config,
        hp_cond,
        special_case_id=special_case_id,
        used_trait_tmpl=used_trait_tmpl,
    )


# ---------------------------------------------------------------------------
# Effect-type handlers — remaining func types (no buff)
# ---------------------------------------------------------------------------


def _handle_shorten_buffcount(core):
    """Handle the shortenBuffcount func type."""
    loc = get_active_locale()
    counter = (core.ctx.counter_name if core.ctx else None) or loc.phrase("counter_fallback")
    val = core.sv0.get("Value", 1)
    demerit = " [Demerit]" if is_demerit(core.fn, invert_perspective=core.invert) else ""
    return loc.assemble_effect(
        loc.phrase("decrease_counter_tmpl", counter=counter),
        target=core.target_for("of"),
        val=str(val),
        demerit=demerit,
    )


def format_sub_state(fn, sv_start, sv_end, target_of, cond_str="", uncounted_phrase="remove_state_all"):
    """Format a subState function (with traitVals) shared by skill and NP formatters."""
    if sv_start.get("HideNoEffect") == 1:
        return None
    traits = fn.get("traitVals", [])
    if not traits:
        return None
    loc = get_active_locale()
    cnt0 = sub_state_count(sv_start)
    cnt_end = sub_state_count(sv_end)
    has_count = cnt0 > 0
    count_str = fmt_val_range(cnt0, cnt_end, 1, False) if has_count else ""
    is_singular = bool(cnt0 == 1 and (cnt_end == 0 or cnt_end == 1))
    labels = []
    for t in traits:
        tid = t.get("id")
        if tid is not None and tid >= 10000:
            continue
        label = fmt_sub_state_label(
            TRAIT_ID_LABELS.get(tid, fmt_trait_name(t)),
            is_singular,
        )
        if tid is not None and tid < 3000 and tid != 2122:
            labels.append(fmt_trait_tag(tid, label))
        else:
            labels.append(label)
    if not labels:
        return None
    joined_labels = ", ".join(labels)
    lbl_arg = f" {joined_labels}" if loc.target_order == "before_val" and joined_labels.startswith("[") else joined_labels
    target = fmt_sub_state_target_arg(labels, joined_labels, target_of, loc)
    all_bracketed_status = bool(labels) and all(lbl.startswith("[") for lbl in labels)
    if has_count:
        return loc.phrase(
            "remove_state_counted_stack" if all_bracketed_status else "remove_state_counted",
            count=count_str,
            labels=lbl_arg,
            cond_str=cond_str,
            target=target,
        )
    if uncounted_phrase == "np_remove_state":
        return loc.phrase(
            "np_remove_state",
            count_prefix="",
            labels=lbl_arg,
            target=target,
        )
    return loc.phrase(
        "remove_state_all",
        labels=lbl_arg,
        cond_str=cond_str,
        target=target,
    )


def _handle_sub_state(core):
    """Handle the subState func type (with traitVals)."""
    return format_sub_state(core.fn, core.sv0, core.sv9, core.target_for("of"), cond_str=core.cond_str)


def _handle_transform_servant(core):
    """Handle the transformServant func type."""
    loc = get_active_locale()
    asc = core.sv0.get("SetLimitCount")
    if asc:
        asc_label = loc.section("asc_labels").get(str(asc))
        if not asc_label:
            asc_ord = ASC_ORD.get(str(asc), f"{asc}th") if loc.lang == "en" else str(asc)
            asc_label = loc.phrase("ascension_fallback", asc=asc_ord)
        return loc.assemble_effect(
            loc.phrase("transform_asc_tmpl", asc=asc_label),
            target=core.target_for("of"),
        )
    svt_id = core.sv0.get("Value")
    if svt_id:
        target_name = TRAIT_ID_LABELS.get(svt_id)
        if not target_name and core.ctx and core.ctx.fetch:
            try:
                svt_data = core.ctx.fetch(svt_id)
                if svt_data:
                    target_name = svt_data.get("name")
            except Exception:
                pass
        if target_name:
            return loc.assemble_effect(
                loc.phrase("transform_into_tmpl", name=target_name),
                target=core.target_for("of"),
            )
    return None


def _handle_gain_np_individual_sum(core):
    """Handle the gainNpIndividualSum and gainNpTargetSum func types."""
    loc = get_active_locale()
    v0, v9 = core.sv0.get("Value", 0) / 100, core.sv9.get("Value", 0) / 100
    val_str = f"{v0:g}-{v9:g}%" if v0 != v9 else f"{v0:g}%"
    val2 = core.sv0.get("Value2", 0)
    if val2 == 2:
        scope_key = "enemies"
    elif val2 == 1:
        scope_key = "allies"
    elif val2 == 3:
        scope_key = "allies_and_enemies"
    elif val2 == 4:
        scope_key = "allies_and_enemies_excl_self"
    else:
        check_target_id = core.sv0.get("GainNpTargetPassiveIndividuality", 0)
        scope_key = "allies_and_enemies" if check_target_id == 1 else "enemies"
    scope_label = loc.phrase(f"count_scope_{scope_key}")

    trait_ids = [t.get("id") for t in core.fn.get("traitVals", [])]
    target = core.target_for("of")
    if 5000 in trait_ids:
        return loc.phrase("gain_np_by_count", val=val_str, target=target, scope=scope_label)

    trait_labels = [
        f"{TRAIT_ID_LABELS.get(t['id'], fmt_trait_name(t))}"
        for t in core.fn.get("traitVals", [])
    ]
    joined = f" {loc.phrase('conj_and')} ".join(trait_labels)
    return loc.phrase("gain_np_by_state_count", val=val_str, target=target, scope=scope_label, traits=joined)


def _handle_gain_np_buff_individual_sum(core):
    """Handle the gainNpBuffIndividualSum func type."""
    loc = get_active_locale()
    v0, v9 = core.sv0.get("Value", 0) / 100, core.sv9.get("Value", 0) / 100
    val_str = f"{v0:g}-{v9:g}%" if v0 != v9 else f"{v0:g}%"
    traits = core.fn.get("traitVals", [])
    trait_ids = [t.get("id") for t in traits]
    target = core.target_for("of")
    if 2836 in trait_ids:
        return loc.phrase("gain_np_by_count", val=val_str, target=target, scope=loc.phrase("count_scope_enemies"))
    trait_labels = [
        f"{TRAIT_ID_LABELS.get(t['id'], fmt_trait_name(t))}"
        for t in traits
    ]
    joined = f" {loc.phrase('conj_and')} ".join(trait_labels)
    return loc.phrase("gain_np_per_state", val=val_str, traits=joined, target=target)


def _handle_gain_hp_from_targets(core):
    """Handle the gainHpFromTargets func type."""
    loc = get_active_locale()
    sv0, sv9 = core.sv0, core.sv9
    df = sv0.get("DependFunc") or sv9.get("DependFunc") or {}
    df_vals0 = sv0.get("DependFuncVals") or {}
    df_vals9 = sv9.get("DependFuncVals") or {}

    df_target_type = df.get("funcTargetType", "")
    df_target = loc.target(df_target_type, role="of") if df_target_type else ""
    val0 = df_vals0.get("Value", 0)
    val9 = df_vals9.get("Value", 0)
    val_str = fmt_val_range(val0, val9, 1, False)
    drain_part = (
        loc.assemble_effect(FUNC_TYPE_NO_BUFF["lossHpSafe"].template, target=df_target, val=val_str)
        if df_target
        else ""
    )

    hp_v0 = df_vals0.get("Value2") if "Value2" in df_vals0 else (core.val0 if core.val0 is not None else val0)
    hp_v9 = df_vals9.get("Value2") if "Value2" in df_vals9 else (core.val9 if core.val9 is not None else val9)
    hp_val_str = fmt_val_range(hp_v0, hp_v9, 1, False)
    gain_part = loc.phrase(
        "restore_hp_corresponding",
        val=hp_val_str,
        cond_str=core.cond_str,
        target=core.target_for("of"),
    )
    if drain_part:
        return loc.phrase("join_clauses_and", first=drain_part, second=gain_part)
    return gain_part


def _handle_extend_buffturn(core):
    """Handle the extendBuffturn func type."""
    loc = get_active_locale()
    val_str = fmt_val_range(core.val0, core.val9, 1, False)
    target_list = core.sv0.get("TargetList") or []
    traits = [TRAIT_ID_LABELS.get(t, fmt_trait_name(t)) for t in target_list]
    removable = bool(core.sv0.get("IgnoreIndivUnreleaseable"))
    trait_part = f"[{', '.join(traits)}]" if traits else ""
    key = "extend_removable_buffturn" if removable else "extend_buffturn"
    return loc.phrase(
        key,
        traits=trait_part,
        val=val_str,
        target=core.target_for("of"),
    )


def _handle_move_state(core):
    """Handle the moveState func type."""
    loc = get_active_locale()
    df = core.sv0.get("DependFunc") or core.sv9.get("DependFunc") or {}
    df_target_type = df.get("funcTargetType", "")
    from_str = loc.from_target(df_target_type)
    raw_traits = df.get("traitVals") or []
    traits = [TRAIT_ID_LABELS.get(t["id"], fmt_trait_name(t)) for t in raw_traits]
    trait_str = f" {loc.phrase('conj_and')} ".join(f"[{t}]" for t in traits) if traits else loc.phrase("states_word")
    is_ailment = any(t.get("id") in (3011, 3015, 3026, 3005) for t in raw_traits)
    demerit_str = " [Demerit]" if is_ailment or is_demerit(core.fn, invert_perspective=core.invert) else ""
    return loc.phrase(
        "absorb_state",
        traits=trait_str,
        from_str=from_str,
        target=core.target_for("of"),
        demerit=demerit_str,
    )


def _handle_extend_user_equip_skill(core):
    """Handle the extendUserEquipSkill func type (Kingprotea Alter NP)."""
    loc = get_active_locale()
    val_str = fmt_val_range(core.val0, core.val9, 1, False)
    max_num = core.sv0.get("UserEquipSkillMaxTargetNum")
    max_str = loc.phrase("max_available_skills", n=max_num) if max_num else ""
    return loc.assemble_effect(
        loc.phrase("extend_master_skill_cd_tmpl"),
        target=core.target_for("of"),
        val=val_str,
        extra_after_val=max_str,
        demerit=" [Demerit]",
    )


def _handle_gain_np_from_targets(core):
    """Handle the gainNpFromTargets func type."""
    loc = get_active_locale()
    sv0, sv9 = core.sv0, core.sv9
    df = sv0.get("DependFunc") or sv9.get("DependFunc") or {}
    df_vals0 = sv0.get("DependFuncVals") or {}
    df_vals9 = sv9.get("DependFuncVals") or {}

    df_type = df.get("funcType", "")
    df_target_type = df.get("funcTargetType", "")
    df_target = loc.target(df_target_type, role="of") if df_target_type else ""

    if df_type == "delayNpturn":
        val0 = df_vals0.get("Value", 0)
        val9 = df_vals9.get("Value", 0)
        if val0 > 1 or val9 > 1:
            val_str = fmt_val_range(val0, val9, 1, False)
            drain_part = loc.assemble_effect(
                loc.phrase("decrease_charge_val_tmpl"), target=df_target, val=val_str
            )
        else:
            drain_part = loc.assemble_effect(FUNC_TYPE_NO_BUFF["delayNpturn"].template, target=df_target)
    elif df_type == "lossNp":
        val0 = df_vals0.get("Value", 0)
        val9 = df_vals9.get("Value", 0)
        val_str = fmt_val_range(val0, val9, 100, True)
        drain_part = loc.assemble_effect(FUNC_TYPE_NO_BUFF["lossNp"].template, target=df_target, val=val_str)
    elif df_type in FUNC_TYPE_NO_BUFF:
        entry = FUNC_TYPE_NO_BUFF[df_type]
        if entry.divisor == 0:
            drain_part = loc.assemble_effect(entry.template, target=df_target)
        else:
            val_str = fmt_val_range(df_vals0.get("Value", 0), df_vals9.get("Value", 0), entry.divisor, entry.is_pct)
            drain_part = loc.assemble_effect(entry.template, target=df_target, val=val_str)
    elif df_type:
        drain_part = loc.assemble_effect(FUNC_TYPE_NO_BUFF["delayNpturn"].template, target=df_target)
    else:
        drain_part = ""

    np_v0 = df_vals0.get("Value2") if "Value2" in df_vals0 else (core.val0 if core.val0 is not None else df_vals0.get("Value"))
    np_v9 = df_vals9.get("Value2") if "Value2" in df_vals9 else (core.val9 if core.val9 is not None else df_vals9.get("Value"))
    np_val_str = fmt_val_range(np_v0, np_v9, 100, True)
    gain_part = loc.phrase(
        "increase_np_corresponding",
        val=np_val_str,
        cond_str=core.cond_str,
        target=core.target_for("of"),
    )

    if drain_part:
        return loc.phrase("join_clauses_and", first=drain_part, second=gain_part)
    return gain_part


def _handle_gain_np_criticalstar_sum(core):
    """Handle the gainNpCriticalstarSum func type."""
    loc = get_active_locale()
    v0, v9 = core.sv0.get("Value", 0) / 100, core.sv9.get("Value", 0) / 100
    val_str = f"{v0:g}-{v9:g}%" if v0 != v9 else f"{v0:g}%"
    max_stars = core.sv0.get("Value2", 50)
    return loc.phrase(
        "consume_stars_gain_np",
        max_stars=max_stars,
        val=val_str,
        cond_str=core.cond_str,
        target=core.target_for("of"),
    )


def _handle_damage_np_counter(core):
    """Handle damageNpCounter (Angra Mainiiu Verg Avesta reflection inner skill 930004)."""
    loc = get_active_locale()
    m0 = (core.val0 or 0) / 1000
    m9 = (core.val9 or 0) / 1000
    mult_str = f"{_fmt_mult(m0)}-{_fmt_mult(m9)}" if m0 != m9 else _fmt_mult(m0)
    return loc.phrase(
        "reflect_damage_inner",
        mult=mult_str,
        dmg_target=loc.target(core.target_type, role="inflict_to", invert=core.invert),
    )


def _handle_func_type_no_buff(core):
    """Handle func types that don't have buffs (FUNC_TYPE_NO_BUFF lookup)."""
    if (
        core.func_type in ("lossHp", "lossHpSafe", "lossHpPerSafe")
        and core.val0 == 0
        and core.val9 == 0
        and core.sv0.get("ParamAddValue") is None
    ):
        return None
    if core.func_type == "damageNpCounter":
        return _handle_damage_np_counter(core)

    loc = get_active_locale()
    entry = FUNC_TYPE_NO_BUFF[core.func_type]
    template, divisor, is_pct = entry.template, entry.divisor, entry.is_pct
    if core.func_type == "forceInstantDeath" and any(
        t.get("id") == 3139
        for t in (core.fn.get("script") or {}).get("funcIndividuality", [])
    ):
        template = f"{template} {loc.scaling_note('note_ignore_guts')}"
    use_rate = entry.use_rate
    demerit_suffix = " [Demerit]" if is_demerit(core.fn, invert_perspective=core.invert) else ""
    role = get_func_target_role(core.func_type)
    target = "" if core.func_type in {"cardReset", "lossStar"} else core.target_for(role)

    if core.func_type == "shortenSkill":
        val_str = fmt_val_range(core.val0, core.val9, 1, False)
        v2 = core.sv0.get("Value2")
        slot_str = loc.phrase("for_skill_slot", n=v2) if v2 else ""
        return loc.assemble_effect(
            loc.phrase("shorten_skill_tmpl", slot_str=slot_str),
            target=target,
            val=val_str,
            cond=core.cond_str,
            on_field=core.on_field_str,
            demerit=demerit_suffix,
        )
    if divisor == 0:
        return loc.assemble_effect(
            template,
            target=target,
            cond=core.cond_str,
            on_field=core.on_field_str,
            demerit=demerit_suffix,
        )
    val_str = fmt_val_range(
        core.sv0.get("Rate") if use_rate else core.val0,
        core.sv9.get("Rate") if use_rate else core.val9,
        divisor,
        is_pct,
    )
    return loc.assemble_effect(
        template,
        target=target,
        val=val_str,
        cond=core.cond_str,
        on_field=core.on_field_str,
        demerit=demerit_suffix,
    )


# ---------------------------------------------------------------------------
# Thin dispatcher
# ---------------------------------------------------------------------------


def _get_bp_max_phase(ctx, bp_id) -> int | None:
    """Return the highest declared phase for a servant's battle point, else None."""
    battle_points = ((getattr(ctx, "svt_data", None) or {}).get("battlePoints") or []) if ctx else []
    if not battle_points:
        return None
    entry = None
    for bp in battle_points:
        if bp_id is not None and bp.get("id") == bp_id:
            entry = bp
            break
    if entry is None:
        entry = battle_points[0]
    phases = [
        p.get("phase")
        for p in entry.get("phases") or []
        if isinstance(p.get("phase"), int)
    ]
    return max(phases) if phases else None


def _fmt_function_core(fn, sv_start=None, sv_end=None, ctx=None) -> str | None:
    core = _resolve_core_context(fn, sv_start, sv_end, ctx)
    if core is None:
        return None

    loc = get_active_locale()
    if core.func_type == "displayBuffstring" and "CheckOverChargeStageRange" in core.sv0:
        # Derive OC BattlePoint gain directly from servant's treasureDeviceBeforeFunction inner skill
        svt_data = core.ctx.svt_data if core.ctx else None
        if svt_data and core.ctx and core.ctx.fetch_inner_skill:
            for psk in svt_data.get("classPassive", []):
                for pfn in psk.get("functions", []):
                    pb = pfn.get("buffs") or []
                    if pb and pb[0].get("type") == "treasureDeviceBeforeFunction":
                        in_id = (pfn.get("svals") or [{}])[0].get("Value")
                        in_sk = core.ctx.fetch_inner_skill(in_id) if in_id else None
                        if in_sk:
                            collapsed = _try_collapse_oc_battle_points(in_sk.get("functions", []))
                            if collapsed:
                                return collapsed
        return None

    if core.func_type == "addStateShortUserEquipSkillAvailable":
        val_str = fmt_val_range(core.val0, core.val9, 10, True)
        max_count = core.sv0.get("ParamAddMaxCount")
        max_str = loc.phrase("max_paren", n=max_count) if max_count else ""
        return loc.assemble_effect(
            loc.phrase("np_str_per_master_skill_tmpl"),
            target=core.target_for("of"),
            val=val_str,
            extra_after_val=max_str,
            cond=core.cond_str,
        )
    if core.func_type == "gainStar":
        return _handle_gain_star(core)
    if core.func_type == "gainMultiplyNp":
        return _handle_gain_multiply_np(core)
    if core.func_type == "subBattlePoint":
        return _handle_sub_battle_point(core)
    if core.func_type == "addBattlePoint":
        return _handle_add_battle_point(core)

    buffs = core.fn.get("buffs", [])
    if buffs:
        buff = buffs[0]
        if buff["type"] in TRIGGER_INFO:
            return fmt_trigger_function(core.fn, [core.sv0, core.sv9], ctx=core.ctx)
        if buff["type"] == "delayFunction":
            if core.sv0.get("ActSelectIndex") is not None:
                return None
            return fmt_delay_fn(core.fn, ctx=core.ctx)
        if buff["type"] == "selfturnendFunction":
            return _handle_selfturnend(core)
        return _handle_buff_type(core)

    if core.func_type == "shortenBuffcount":
        return _handle_shorten_buffcount(core)
    if core.func_type == "subState":
        if core.fn.get("traitVals"):
            return _handle_sub_state(core)
    if core.func_type == "transformServant":
        result = _handle_transform_servant(core)
        if result is not None:
            return result
    if core.func_type in ("gainNpIndividualSum", "gainNpTargetSum"):
        return _handle_gain_np_individual_sum(core)
    if core.func_type == "gainNpBuffIndividualSum":
        return _handle_gain_np_buff_individual_sum(core)
    if core.func_type == "gainNpFromTargets":
        return _handle_gain_np_from_targets(core)
    if core.func_type == "gainHpFromTargets":
        return _handle_gain_hp_from_targets(core)
    if core.func_type == "extendBuffturn":
        return _handle_extend_buffturn(core)
    if core.func_type == "moveState":
        return _handle_move_state(core)
    if core.func_type == "extendUserEquipSkill":
        return _handle_extend_user_equip_skill(core)
    if core.func_type == "gainNpCriticalstarSum":
        return _handle_gain_np_criticalstar_sum(core)
    if core.func_type in FUNC_TYPE_NO_BUFF:
        return _handle_func_type_no_buff(core)

    return (
        f"[unknown func type: {core.func_type} (id: {core.fn.get('funcId', '?')})] {core.target}"
    )


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

_RATE_PREFIX_EXEMPT_BUFFS = {"donotAct", "selfturnendFunction", "selfturnstartFunction"}


def fmt_function(fn, sv_start=None, sv_end=None, ctx=None) -> str | None:
    result = _fmt_function_core(fn, sv_start, sv_end, ctx=ctx)
    if result is None:
        return None
    svals = fn.get("svals") or [{}]
    sv0 = sv_start if sv_start is not None else (svals[0] if svals else {})
    sv9 = sv_end if sv_end is not None else (svals[-1] if svals else {})
    loc = get_active_locale()
    hp_range = sv0.get("TriggeredTargetHpRateRange")
    if hp_range:
        result = loc.phrase("when_hp_below", pct=int(hp_range[1:]) // 10, result=result)
    star_higher = sv0.get("StarHigher")
    if star_higher is not None:
        result = loc.phrase("when_stars_gte", n=star_higher, result=result)
    star_lower = sv0.get("StarLower")
    if star_lower is not None:
        result = loc.phrase("when_stars_lte", n=star_lower, result=result)
    bp_phase_ranges = sv0.get("CheckBattlePointPhaseRange")
    if bp_phase_ranges:
        bp_id = bp_phase_ranges[0].get("battlePointId") or ((ctx.svt_data or {}).get("id") if ctx else None)
        level_name = BATTLE_POINT_NAMES.get(
            bp_id,
            (
                loc.phrase("battle_point_gauge_fallback"),
                loc.phrase("battle_point_gauge_fallback"),
                loc.phrase("battle_point_level_fallback"),
            ),
        )[2]
        rng = (bp_phase_ranges[0].get("range") or [""])[0]
        if rng.endswith("<=") and rng[:-2].isdigit():
            lvl_num = int(rng[:-2])
            max_phase = _get_bp_max_phase(ctx, bp_id)
            if max_phase is not None and lvl_num >= max_phase:
                result = loc.phrase("when_bp_eq", name=level_name, val=lvl_num, result=result)
            else:
                result = loc.phrase("when_bp_gte", name=level_name, val=lvl_num, result=result)
        elif rng.isdigit():
            result = loc.phrase("when_bp_eq", name=level_name, val=rng, result=result)
    buff_type = ((fn.get("buffs") or [{}])[0]).get("type", "")
    rate0, rate9 = sv0.get("Rate", 1000), sv9.get("Rate", 1000)
    if (
        abs(rate0) < 1000
        or abs(rate9) < 1000
        or (rate0 != rate9 and abs(rate0) != 5000 and abs(rate9) != 5000)
    ):
        if not (
            fn.get("funcType", "") == "instantDeath"
            or buff_type in _RATE_PREFIX_EXEMPT_BUFFS
        ):
            result = loc.phrase(
                "chance_to",
                rate=fmt_val_range(abs(rate0), abs(rate9), 10, False),
                result=result,
            )
    elif (
        ("UseRate" in sv0 or "UseRate" in sv9)
        and buff_type not in TRIGGER_INFO
        and buff_type not in _RATE_PREFIX_EXEMPT_BUFFS
        and buff_type not in ("guts", "gutsRatio")
    ):
        ur0, ur9 = sv0.get("UseRate", 1000), sv9.get("UseRate", 1000)
        if ur0 < 1000 or ur9 < 1000:
            result = loc.phrase(
                "chance_to",
                rate=fmt_val_range(abs(ur0), abs(ur9), 10, False),
                result=result,
            )
    func_type = fn.get("funcType", "")
    sv_trigger_pos = sv0.get("TriggeredFuncPosition")
    if sv_trigger_pos is not None or "DisplayLastFuncInvalidType" in sv0:
        if func_type in ("gainNp", "gainStar", "addState", "addStateShort", "hastenNpturn"):
            trig_prefix = _get_trigger_prefix(sv0, ctx=ctx)
            if trig_prefix:
                lowered = (
                    result[0].lower() + result[1:]
                    if (
                        loc.target_order == "after_cond"
                        and result
                        and result[0].isalpha()
                        and not (len(result) > 1 and result[1].isupper())
                    )
                    else result
                )
                result = f"{trig_prefix}{lowered}"
    tvals = fn.get("functvals", [])
    if tvals and not (
        buff_type in ("guts", "gutsRatio") and _guts_mutual_exclusion(fn)
    ):
        if fn.get("funcTargetType", "") in ("self", "selfOnly"):
            neg_traits = loc.section("negative_traits") if loc.target_order == "before_val" else {}
            traits = []
            for t in tvals:
                label = TRAIT_ID_LABELS.get(t["id"], fmt_trait_name(t))
                if t.get("negative"):
                    neg_label = neg_traits.get(str(t["id"]))
                    traits.append(f"[{neg_label}]" if neg_label else f"[{loc.phrase('not_trait', name=label)}]")
                else:
                    traits.append(fmt_trait_tag(t["id"], label))
            joined = _join_or(traits)
            result = loc.phrase("if_cond", cond=joined, result=result)
    qf_prefix = fmt_quest_field_prefix(fn)
    if qf_prefix:
        result = f"{qf_prefix}{result}"
    return result


def fmt_function_stacked(fn, count, ctx=None) -> str | None:
    svals = fn.get("svals") or [{}]
    sv0, sv9 = svals[0], svals[-1]
    buff = (fn.get("buffs") or [{}])[0]
    loc = get_active_locale()
    stack_limit = sv0.get("SameBuffLimitNum")
    extra_cond = loc.phrase("max_stacks", n=stack_limit) if stack_limit else None
    cond_str = fmt_condition(sv0.get("Turn", -1), sv0.get("Count", -1), extra=extra_cond)
    cond_str = f" {cond_str}" if cond_str else ""
    if (
        buff.get("type") == "downTolerance"
        and buff.get("ckOpIndv")
        and buff.get("vals")
    ):
        state_name = TRAIT_ID_LABELS.get(
            buff["vals"][0]["id"], fmt_trait_name(buff["vals"][0])
        )
        sep = f" {loc.phrase('conj_with')} " if buff.get("script", {}).get("checkIndvType") == 1 else f" {loc.phrase('conj_and')} "
        traits = sep.join(fmt_trait_name(t) for t in buff["ckOpIndv"])
        tok = _buff_icon_token(buff)
        icon_part = f" {tok}" if tok else ""
        val_str = fmt_val_range(sv0.get("Value", 0), sv9.get("Value", 0), 10, True)
        target = loc.target(fn.get("funcTargetType", ""), role="apply")
        return loc.phrase(
            "apply_stacked_down_tolerance",
            count=count,
            state=state_name,
            icon_part=icon_part,
            traits=traits,
            val=val_str,
            cond_str=cond_str,
            target=target,
        )
    if count > 1 and buff.get("type") == "addIndividuality":
        label = _extract_add_individuality_label(fn)
        if label:
            tok = _buff_icon_token(buff)
            target = loc.target(fn.get("funcTargetType", ""), role="apply")
            base_stacked = loc.assemble_effect(
                loc.phrase("apply_counted_trait", count=count, label=label),
                icon=tok,
                target=target,
                cond=cond_str,
            )
            return base_stacked
    base_res = fmt_function(fn, ctx=ctx)
    if not base_res:
        return None
    if count > 1:
        return loc.phrase("stacked_times", effect=base_res, count=count)
    return base_res
