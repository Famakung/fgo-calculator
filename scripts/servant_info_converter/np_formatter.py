from .effect_map import (
    BATTLE_POINT_NAMES,
    CLASS_TRAIT_IDS,
    NP_TYPE_MAP,
    TRAIT_ID_LABELS,
)
from .utils import (
    CARD_NAMES,
    NP_GAIN_CARD_KEY,
    oc_last,
    fmt_trait_name,
    fmt_condition,
    fmt_quest_field_target,
    fmt_quest_field_prefix,
    is_demerit,
    apply_tvals_target,
    classify_costume_forms,
    group_items_with_meta,
    fold_chained_functions,
    append_chained_roll_tag,
    fmt_val_range,
    fmt_sub_state_label,
    fmt_sub_state_target_arg,
    fmt_trait_tag,
    sub_state_count,
    trait_icon_token,
)
from .context import FetchContext
from .locale import get_active_locale
from .function_formatter import fmt_function, _buff_icon_token, _fmt_buff_script_indv_suffix

DAMAGE_FUNC_TYPES = {
    "damageNp",
    "damageNpIndividual",
    "damageNpIndividualSum",
    "damageNpPierce",
    "damageNpRare",
    "damageNpBattlePointPhase",
    "damageNpStateIndividualFix",
    "damageNpAndOrCheckIndividuality",
    "damageNpHpratioLow",
    "damageNpHpratioHigh",
}


def _trait_icon_part(trait_id) -> str:
    """Return ' {{icon:<stem>}}' if trait_id maps to a known buff/debuff icon."""
    tok = trait_icon_token(trait_id)
    return f" {tok}" if tok else ""


def _fmt_trait_with_icon(trait_id) -> str:
    """Format a bracketed trait label followed by its icon token when mapped."""
    label = TRAIT_ID_LABELS.get(trait_id, f"{trait_id}:Unknown")
    return f"[{label}]{_trait_icon_part(trait_id)}"


def fmt_np_function(fn, np_individuality_trait=None, ctx=None) -> str | None:
    func_type = fn.get("funcType", "")
    target_type = fn.get("funcTargetType", "")
    svals = fn.get("svals", [])
    loc = get_active_locale()

    def _with_qf(res):
        if res is None:
            return None
        qf = fmt_quest_field_prefix(fn)
        return f"{qf}{res}" if qf else res

    if func_type == "moveToLastSubmember":
        return _with_qf(loc.phrase("retreat_submember"))

    def _np_target(role: str) -> str:
        t = loc.target(target_type, role=role)
        tvals = fn.get("functvals", [])
        if tvals:
            t = apply_tvals_target(t, tvals, target_type=target_type)
        t = fmt_quest_field_target(fn, t)
        return t

    target_of = _np_target("of")
    target_apply = _np_target("apply")
    target_inflict = _np_target("inflict")
    dmg_target = {
        "enemyAll": loc.phrase("np_dmg_target_all"),
        "enemyOne": loc.phrase("np_dmg_target_one"),
        "enemy": loc.phrase("np_dmg_target_one"),
    }.get(target_type, target_inflict)
    damage_word = loc.phrase("np_damage_heavy" if target_type == "enemyAll" else "np_damage_significant")
    sv0 = svals[0] if svals else {}
    sv_np5 = svals[-1] if svals else {}

    if func_type == "gainNp":
        sv_oc5 = oc_last(fn, svals)
        val_oc1, val_oc5 = sv0.get("Value", 0) // 100, sv_oc5.get("Value", 0) // 100
        if val_oc1 != val_oc5:
            return _with_qf(loc.phrase(
                "np_gain_np_oc",
                val=f"{val_oc1}-{val_oc5}",
                note=loc.scaling_note("note_oc"),
                target=target_of,
                demerit=" [Demerit]" if is_demerit(fn) else "",
            ))

    if func_type == "gainHp":
        sv_oc5 = oc_last(fn, svals)
        val_oc1, val_oc5 = sv0.get("Value", 0), sv_oc5.get("Value", 0)
        if val_oc1 != val_oc5:
            return _with_qf(loc.phrase(
                "np_restore_hp_oc",
                val=f"{val_oc1}-{val_oc5}",
                note=loc.scaling_note("note_oc"),
                target=target_of,
            ))

    if func_type == "instantDeath":
        sv_oc5 = oc_last(fn, svals)
        rate_oc1, rate_oc5 = sv0.get("Rate", 0) // 10, sv_oc5.get("Rate", 0) // 10
        if rate_oc1 != rate_oc5:
            return _with_qf(loc.phrase(
                "np_instant_death_oc",
                val=f"{rate_oc1}-{rate_oc5}",
                note=loc.scaling_note("note_oc"),
                target=target_inflict,
            ))
    if func_type == "gainStar":
        sv_oc5 = oc_last(fn, svals)
        val_oc1, val_oc5 = sv0.get("Value", 0), sv_oc5.get("Value", 0)
        if val_oc1 != val_oc5:
            res = fmt_function(fn, sv_start=sv0, sv_end=sv_oc5, ctx=ctx)
            if res:
                return f"{res} {loc.scaling_note('note_oc')}"
    if func_type == "shortenSkill":
        sv_oc5 = oc_last(fn, svals)
        val_oc1, val_oc5 = sv0.get("Value", 0), sv_oc5.get("Value", 0)
        if val_oc1 != val_oc5:
            v2 = sv0.get("Value2")
            slot_str = loc.phrase("for_skill_slot", n=v2) if v2 else ""
            demerit = " [Demerit]" if is_demerit(fn) else ""
            return _with_qf(loc.phrase(
                "np_shorten_skill_oc",
                val=f"{val_oc1}-{val_oc5}",
                slot_str=slot_str,
                note=loc.scaling_note("note_cd_oc"),
                target=target_of,
                demerit=demerit,
            ))
    if func_type == "subState" and fn.get("traitVals"):
        cnt0 = sub_state_count(sv0)
        cnt5 = sub_state_count(sv_np5)
        has_count = cnt0 > 0
        count_str = fmt_val_range(cnt0, cnt5, 1, False) if has_count else ""
        is_singular = bool(cnt0 == 1 and (cnt5 == 0 or cnt5 == 1))
        trait_labels = []
        for t in fn["traitVals"]:
            tid = t.get("id")
            label = fmt_sub_state_label(
                TRAIT_ID_LABELS.get(tid, fmt_trait_name(t)),
                is_singular,
            )
            if tid is not None and tid < 3000 and label not in ("Debuff", "Debuffs"):
                trait_labels.append(fmt_trait_tag(tid, label))
            else:
                trait_labels.append(label)
        joined = ", ".join(trait_labels)
        lbl_arg = f" {joined}" if loc.target_order == "before_val" and joined.startswith("[") else joined
        target_arg = fmt_sub_state_target_arg(trait_labels, joined, target_of, loc)
        all_bracketed_status = bool(trait_labels) and all(lbl.startswith("[") for lbl in trait_labels)
        if has_count:
            return _with_qf(loc.phrase(
                "remove_state_counted_stack" if all_bracketed_status else "remove_state_counted",
                count=count_str,
                labels=lbl_arg,
                cond_str="",
                target=target_arg,
            ))
        return _with_qf(loc.phrase(
            "np_remove_state",
            count_prefix="",
            labels=lbl_arg,
            target=target_arg,
        ))
    if func_type in DAMAGE_FUNC_TYPES:
        val_np1, val_np5 = sv0.get("Value", 0) // 10, sv_np5.get("Value", 0) // 10
        if val_np1 == 0 and val_np5 == 0:
            sv_oc2 = (fn.get("svals2") or [{}])[0]
            sv_oc5 = oc_last(fn, svals)
            oc_val2 = sv_oc2.get("Value", 0) // 10
            oc_val5 = sv_oc5.get("Value", 0) // 10
            if oc_val5 > 0:
                return _with_qf(loc.phrase(
                    "np_additional_dmg",
                    damage_word=damage_word,
                    val=f"{oc_val2}-{oc_val5}",
                    note=loc.scaling_note("note_oc"),
                    dmg_target=dmg_target,
                ))
        val_str = f"{val_np1}-{val_np5}" if val_np1 != val_np5 else str(val_np1)
        template = NP_TYPE_MAP.get(func_type)
        if func_type == "damageNpIndividualSum":
            max_count = sv0.get("ParamAddMaxCount", 0)
            if max_count == 0:
                template = template.get(
                    "flat",
                    "Deal {damage_word} Special Attack {trait} by {corr_str}% damage{oc_tag} by {val_str}% <effect increases with Level> {dmg_target}",
                )
            else:
                template = template.get(sv0.get("Target", 1), template[1])
        if template:
            sv_oc5 = oc_last(fn, svals)
            bp_min_str = ""
            bp_max_str = ""
            bp_level_name = ""
            if func_type == "damageNpBattlePointPhase":
                # 1-indexed phases 1..10 (0..90 BattlePoint Gauge): STR = Value2 + phase * Correction
                bp_id = sv0.get("Target") or ((ctx.svt_data or {}).get("id") if ctx else None)
                bp_level_name = BATTLE_POINT_NAMES.get(
                    bp_id, ("Battle Point Gauge", "Battle Point Gauge", "Battle Point Level")
                )[2]
                base_val = sv0["Value2"] if sv0.get("Value2") is not None else 1000
                step_val = sv0.get("Correction") or 0
                bp_min_str = fmt_val_range(base_val + step_val, base_val + step_val, 10, False)
                bp_max_str = fmt_val_range(base_val + 10 * step_val, base_val + 10 * step_val, 10, False)
                corr_str = fmt_val_range(step_val, step_val, 10, False)
                oc_tag = ""
            else:
                if func_type in ("damageNpHpratioLow", "damageNpHpratioHigh"):
                    corr_val0 = sv0.get("Target", 0)
                    corr_val_end = sv_oc5.get("Target", 0)
                    corr_is_level = False
                else:
                    corr_val0 = sv0.get("Correction") or sv0.get("Value2", 0)
                    corr_val_oc5 = sv_oc5.get("Correction") or sv_oc5.get("Value2", 0)
                    corr_val_np5 = sv_np5.get("Correction") or sv_np5.get("Value2", 0)
                    if corr_val0 == corr_val_oc5 and corr_val_np5 != corr_val0:
                        corr_val_end = corr_val_np5
                        corr_is_level = True
                    else:
                        corr_val_end = corr_val_oc5
                        corr_is_level = False
                corr_oc1, corr_oc5 = (
                    corr_val0 // 10,
                    corr_val_end // 10,
                )
                corr_str = (
                    f"{corr_oc1}-{corr_oc5}" if corr_oc1 != corr_oc5 else str(corr_oc1)
                )
                if func_type in ("damageNpHpratioLow", "damageNpHpratioHigh"):
                    oc_tag = (
                        f" {loc.scaling_note('note_str_oc')}"
                        if corr_oc1 != corr_oc5
                        else ""
                    )
                elif corr_oc1 != corr_oc5:
                    oc_tag = (
                        f" {loc.scaling_note('note_sp_lv')}"
                        if corr_is_level
                        else f" {loc.scaling_note('note_sp_oc')}"
                    )
                else:
                    oc_tag = ""
            trait_icon = ""
            if func_type == "damageNpAndOrCheckIndividuality":
                and_list = sv0.get("AndCheckIndividualityList") or []
                or_list = sv0.get("OrCheckIndividualityList") or []
                if and_list:
                    class_traits = [t for t in and_list if t in CLASS_TRAIT_IDS]
                    if 1000 in and_list and class_traits:
                        cls_name = TRAIT_ID_LABELS.get(class_traits[0], "Unknown")
                        other = [
                            t for t in and_list if t != 1000 and t != class_traits[0]
                        ]
                        if other:
                            with_word = loc.phrase("conj_with")
                            other_str = f" {with_word} ".join(
                                TRAIT_ID_LABELS.get(t, f"{t}:Unknown") for t in other
                            )
                            trait = loc.phrase(
                                "np_class_servant_with", cls=cls_name, other=other_str
                            )
                        else:
                            trait = loc.phrase("np_class_servant", cls=cls_name)
                    else:
                        with_word = loc.phrase("conj_with")
                        trait = f" {with_word} ".join(
                            TRAIT_ID_LABELS.get(t, f"{t}:Unknown") for t in and_list
                        )
                elif or_list:
                    labels = []
                    for t in or_list:
                        lbl = TRAIT_ID_LABELS.get(t, f"{t}:Unknown")
                        if lbl not in labels:
                            labels.append(lbl)
                    trait = f" {loc.phrase('conj_or')} ".join(labels)
                else:
                    trait_id = sv0.get("Target")
                    trait = (
                        TRAIT_ID_LABELS.get(trait_id, f"{trait_id}:Unknown")
                        if trait_id
                        else ""
                    )
                    trait_icon = _trait_icon_part(trait_id)
            elif func_type == "damageNpIndividualSum":
                max_count = sv0.get("ParamAddMaxCount", 0)
                if max_count == 0:
                    target_list = sv0.get("TargetList") or []
                    if target_list:
                        trait = f" {loc.phrase('conj_or')} ".join(
                            _fmt_trait_with_icon(t) for t in target_list
                        )
                    else:
                        trait_id = sv0.get("Target")
                        trait = _fmt_trait_with_icon(trait_id) if trait_id else ""
                else:
                    trait_id = sv0.get("TargetList", [None])[0]
                    trait = (
                        TRAIT_ID_LABELS.get(trait_id, f"{trait_id}:Unknown")
                        if trait_id
                        else ""
                    )
                    trait_icon = _trait_icon_part(trait_id)
            elif func_type == "damageNpRare":
                trait = loc.phrase("np_low_rarity")
            elif func_type in ("damageNpHpratioLow", "damageNpHpratioHigh", "damageNpBattlePointPhase"):
                trait = ""
            else:
                trait_id = sv0.get("Target")
                trait = (
                    TRAIT_ID_LABELS.get(trait_id, f"{trait_id}:Unknown")
                    if trait_id
                    else ""
                )
                trait_icon = _trait_icon_part(trait_id)
            return _with_qf(template.format(
                damage_word=damage_word,
                val_str=val_str,
                dmg_target=dmg_target,
                trait=trait,
                trait_icon=trait_icon,
                corr_str=corr_str,
                bp_level_name=bp_level_name,
                bp_min_str=bp_min_str,
                bp_max_str=bp_max_str,
                max_count=sv0.get("ParamAddMaxCount", 1),
                oc_tag=oc_tag,
            ))
    if func_type == "forceInstantDeath":
        trait_str = (
            loc.phrase("np_force_death_trait", trait=np_individuality_trait)
            if np_individuality_trait
            else ""
        )
        ignore_guts = (
            f" {loc.scaling_note('note_ignore_guts')}"
            if any(
                t.get("id") == 3139
                for t in (fn.get("script") or {}).get("funcIndividuality", [])
            )
            else ""
        )
        bare_target = target_inflict
        for prefix in loc.section("target_bare_prefixes").values():
            if prefix and bare_target.startswith(prefix):
                bare_target = bare_target[len(prefix) :]
                break
        return _with_qf(loc.phrase(
            "np_force_death",
            ignore_guts=ignore_guts,
            trait_str=trait_str,
            bare_target=bare_target,
            demerit=" [Demerit]" if is_demerit(fn) else "",
        ))
    buffs = fn.get("buffs", [])
    if buffs and buffs[0].get("type") == "addIndividuality":
        sv0 = svals[0] if svals else {}
        val = sv0.get("Value")
        if not val or sv0.get("ShowState") == -1 or sv0.get("HideNoEffect") == 1:
            return None
        trait_name = TRAIT_ID_LABELS.get(val, f"{val}:Unknown")
        tok = _buff_icon_token(buffs[0])
        icon_part = f" {tok}" if tok else ""
        cond = fmt_condition(sv0.get("Turn", -1), sv0.get("Count", -1))
        buff_cond_suffix = (
            _fmt_buff_script_indv_suffix(buffs[0], target_type, ctx, target=target_apply)
            if not fn.get("funcquestTvals")
            else ""
        )
        return _with_qf(
            loc.phrase(
                "np_apply_trait",
                trait=trait_name,
                icon_part=icon_part,
                cond_part=" " + cond if cond else "",
                target=target_apply,
            )
            + buff_cond_suffix
        )
    if svals:
        sv_oc5 = oc_last(fn, svals)
        if any(
            svals[0].get(k) != sv_oc5.get(k)
            for k in ("Value", "Rate", "UseRate", "Value2")
        ):
            res = fmt_function(fn, sv_start=svals[0], sv_end=sv_oc5, ctx=ctx)
            if res:
                oc_note = loc.scaling_note("note_oc")
                return res if oc_note in res else f"{res} {oc_note}"
    if fn.get("buffs") and svals:
        sv0, sv9 = svals[0], svals[-1]
        val_lv1, val_lv9 = sv0.get("Value"), sv9.get("Value")
        if val_lv1 is not None and val_lv9 is not None and val_lv1 != val_lv9:
            res = fmt_function(fn, sv_start=sv0, sv_end=sv9, ctx=ctx)
            if res:
                return f"{res} {loc.scaling_note('note_lv')}"
    return fmt_function(fn, ctx=ctx)


def _extract_single_np_data(np_data, ctx=None) -> dict:
    loc = get_active_locale()
    card_key = str(np_data.get("card", ""))
    card_name = CARD_NAMES.get(card_key, card_key.capitalize() if card_key else "")
    hits = len(np_data.get("npDistribution", []))
    functions = np_data.get("functions", [])
    if ctx is None:
        ctx = FetchContext(functions=functions)
    else:
        ctx.functions = functions
    flags = np_data.get("effectFlags", [])
    scope = (
        loc.phrase("np_scope_aoe")
        if "attackEnemyAll" in flags
        else (loc.phrase("np_scope_st") if any("attackEnemy" in f for f in flags) else "")
    )
    hits_str = (
        loc.phrase("np_hit_singular" if hits == 1 else "np_hit_plural", n=hits)
        if any(fn.get("funcType") in DAMAGE_FUNC_TYPES for fn in functions)
        else loc.phrase("np_hits_special")
    )
    type_line = " ".join(p for p in [card_name, scope, hits_str] if p)
    np_gain_dict = np_data.get("npGain") or {}
    gain_list = np_gain_dict.get(NP_GAIN_CARD_KEY.get(card_key, "arts")) or [0]
    gain_val = gain_list[0] if gain_list else 0
    gain_line = loc.phrase("np_gain_line", val=gain_val / 100)
    meta_lines = [type_line, gain_line]

    fx_lines = []
    star_higher = np_data.get("script", {}).get("STAR_HIGHER")
    if star_higher:
        fx_lines.append(loc.phrase("np_usable_star_higher", val=star_higher[0]))
    np_individuality_trait = None
    for fn in functions:
        if fn.get("buffs", []) and fn["buffs"][0].get("type") == "addIndividuality":
            trait_id = (fn.get("svals") or [{}])[0].get("Value")
            if trait_id:
                np_individuality_trait = TRAIT_ID_LABELS.get(
                    trait_id, f"{trait_id}:Unknown"
                )
            break
    def _append_np_fx(target_fns):
        rendered = []
        for fn, count in fold_chained_functions(target_fns):
            res = fmt_np_function(
                fn, np_individuality_trait=np_individuality_trait, ctx=ctx
            )
            if res:
                if count > 1:
                    res = append_chained_roll_tag(res, count)
                rendered.append(res)
        i = 0
        while i < len(rendered):
            j = i + 1
            while j < len(rendered) and rendered[j] == rendered[i]:
                j += 1
            dup_count = j - i
            fx_lines.append(
                loc.phrase("stacked_times", effect=rendered[i], count=dup_count)
                if dup_count > 1
                else rendered[i]
            )
            i = j

    if any((fn.get("svals") or [{}])[0].get("ActSet") is not None for fn in functions):
        _append_np_fx(
            [fn for fn in functions if (fn.get("svals") or [{}])[0].get("ActSet") is None]
        )
        seen_act_sets = []
        for fn in functions:
            aset = (fn.get("svals") or [{}])[0].get("ActSet")
            if aset is not None and aset not in seen_act_sets:
                seen_act_sets.append(aset)
        for aset in seen_act_sets:
            set_fns = [
                fn
                for fn in functions
                if (fn.get("svals") or [{}])[0].get("ActSet") == aset
            ]
            weight = (set_fns[0].get("svals") or [{}])[0].get("ActSetWeight")
            label = f"[{weight}% Chance]" if weight is not None else f"[Set {aset}]"
            fx_lines.append(label)
            _append_np_fx(set_fns)
    else:
        _append_np_fx(functions)

    return {
        "name": np_data.get("name") or np_data.get("originalName") or "",
        "card": card_name,
        "scope": scope,
        "hits": hits,
        "metaLines": meta_lines,
        "effects": fx_lines,
    }


def _fmt_single_np(np_data, label="Noble Phantasm", ctx=None) -> list:
    info = _extract_single_np_data(np_data, ctx=ctx)
    return ["", label, *info["metaLines"], *info["effects"]]


def _get_np_tier_from_title(title: str) -> int:
    """Parse strengthen tier from a title string without regex."""
    pos = title.find("[")
    while pos != -1:
        end = title.find("]", pos + 1)
        if end == -1:
            break
        inner = title[pos + 1 : end].strip()
        lower = inner.lower()
        if lower == "strengthen":
            return 1
        if lower.endswith(" strengthen"):
            prefix = lower[: -len(" strengthen")].strip()
            digits = "".join(ch for ch in prefix if ch.isdigit())
            if digits:
                return int(digits)
            return 1
        pos = title.find("[", end + 1)
    return 0


def _normalize_noble_phantasms(nps):
    """Normalize variant Noble Phantasms (e.g. card changes from tdTypeChangeIDs)."""
    if not nps:
        return []
    primary_nps = [np for np in nps if np.get("num", 1) < 90]
    variant_nps = [np for np in nps if np.get("num", 1) >= 90]
    if not variant_nps:
        return nps

    norm_list = []
    for p in primary_nps:
        p_copy = dict(p)
        p_copy["_is_variant"] = False
        norm_list.append(p_copy)

    for v in variant_nps:
        v_copy = dict(v)
        v_copy["_is_variant"] = True
        vid = v.get("id")
        v_cond = v.get("condQuestId", 0)
        matched_p = None
        for p in primary_nps:
            cids = p.get("script", {}).get("tdTypeChangeIDs", [])
            if vid in cids:
                if p.get("condQuestId", 0) == v_cond:
                    matched_p = p
                    break
                elif matched_p is None:
                    matched_p = p
        if matched_p:
            v_copy["num"] = matched_p.get("num", 1)
            v_copy["strengthStatus"] = matched_p.get("strengthStatus", 0)
            v_copy["condQuestId"] = matched_p.get("condQuestId", 0)
        norm_list.append(v_copy)
    return norm_list


def _get_np_scope_type(np_data) -> str:
    """Resolve the scope or type (Special, AOE, Single-Target) of a Noble Phantasm."""
    funcs = np_data.get("functions", [])
    flags = np_data.get("effectFlags", [])
    is_dmg = any(fn.get("funcType") in DAMAGE_FUNC_TYPES for fn in funcs)
    if not is_dmg:
        return "Special"
    if "attackEnemyAll" in flags:
        return "AOE"
    if any("attackEnemy" in f for f in flags):
        return "Single-Target"
    return "Special"


def _resolve_np_variant_labels(np_list: list) -> list:
    """Dynamically generate human-readable variant labels for a list of Noble Phantasms."""
    if len(np_list) <= 1:
        return [None] * len(np_list)

    cards = [
        CARD_NAMES.get(str(d.get("card")), str(d.get("card")).capitalize())
        for d in np_list
    ]
    distinct_cards = len(set(cards)) == len(np_list) and len(set(cards)) > 1

    scopes = [_get_np_scope_type(d) for d in np_list]
    distinct_scopes = len(set(scopes)) == len(np_list) and len(set(scopes)) > 1

    labels = []
    for i in range(len(np_list)):
        if distinct_cards and distinct_scopes:
            labels.append(f"{cards[i]} {scopes[i]}")
        elif distinct_cards:
            labels.append(cards[i])
        elif distinct_scopes:
            labels.append(scopes[i])
        else:
            labels.append(f"Form {i+1}")
    return labels


def _fmt_costume_form_nps_structured(nps, forms_info, ctx=None) -> list:
    """Group costume-form NPs into Classic / alternate / upgraded tiers from Atlas data.

    Classic NPs carry no costume condition; alternate NPs are gated by the alternate
    (Ortinax-style) costume ids; the upgraded form is the multi-variant tdTypeChange
    group. Placeholder and NPC-only-costume NPs are dropped, and each form's NPs order
    by priority (lowest -> Tier 0).
    """
    np_map = {np["id"]: np for np in nps}
    label_by_index = forms_info["label_by_index"]
    index_by_cid = forms_info["index_by_costume_id"]
    skipped_ids = forms_info["skipped_ids"]

    def _costume_conds(np_data):
        return [
            c.get("condNum")
            for c in (np_data.get("releaseConditions") or [])
            if c.get("condType") == "equipWithTargetCostume"
        ]

    def _form_label(idx):
        return label_by_index.get(idx, f"Form {idx + 1}")

    td_group = None
    for np in nps:
        td_ids = (np.get("script") or {}).get("tdTypeChangeIDs") or []
        if len(td_ids) > 1:
            td_group = list(td_ids)
            break

    form_nps = {}
    for np in nps:
        name = (np.get("name") or "").strip()
        if not name or name == "???" or not np.get("functions"):
            continue
        conds = _costume_conds(np)
        if conds and all(c in skipped_ids for c in conds):
            continue
        if td_group and np["id"] in td_group:
            continue
        idx = index_by_cid.get(conds[0]) if conds else 0
        if idx is None:
            idx = 0
        form_nps.setdefault(idx, []).append(np)

    tiers_by_form = {}
    for idx, group in form_nps.items():
        group = sorted(group, key=lambda x: x.get("priority", 0))
        for tier, np_data in enumerate(group):
            info = _extract_single_np_data(np_data, ctx=ctx)
            tiers_by_form.setdefault(tier, {})[idx] = {
                "formIndex": idx,
                "label": _form_label(idx),
                "name": info["name"],
                "metaLines": info["metaLines"],
                "effects": info["effects"],
            }

    if td_group:
        upgraded_nps = [np_map[nid] for nid in td_group if nid in np_map and np_map[nid].get("functions")]
        if upgraded_nps:
            idx = None
            for np_data in upgraded_nps:
                conds = _costume_conds(np_data)
                if conds:
                    idx = index_by_cid.get(conds[0])
                    if idx is not None:
                        break
            if idx is None:
                idx = max(label_by_index)
            options = []
            for p_idx, (p_np, p_lbl) in enumerate(
                zip(upgraded_nps, _resolve_np_variant_labels(upgraded_nps))
            ):
                p_info = _extract_single_np_data(p_np, ctx=ctx)
                options.append({
                    "idx": p_idx,
                    "label": p_lbl,
                    "name": p_info["name"],
                    "metaLines": p_info["metaLines"],
                    "effects": p_info["effects"],
                })
            tiers_by_form.setdefault(0, {})[idx] = {
                "formIndex": idx,
                "label": _form_label(idx),
                "name": options[0]["name"],
                "metaLines": options[0]["metaLines"],
                "effects": options[0]["effects"],
                "options": options,
            }

    tiers = sorted(tiers_by_form)
    variants = {}
    for tier in tiers:
        forms = [tiers_by_form[tier][idx] for idx in sorted(tiers_by_form[tier])]
        variants[tier] = {
            "tier": tier,
            "type": "np",
            "rawTitle": "Noble Phantasm" if tier == 0 else "Noble Phantasm [Strengthen]",
            "cleanTitle": "Noble Phantasm",
            "metaLines": forms[0]["metaLines"] if forms else [],
            "effects": [],
            "forms": forms,
        }
    max_tier = max(tiers) if tiers else 0
    return [
        {
            "slotKey": "np_1",
            "type": "np",
            "variantsByTier": variants,
            "tiers": tiers,
            "maxTier": max_tier,
            "activeTier": max_tier,
        }
    ]


def _pick_preferred_np(candidates):
    """Pick the best representative NP when collapsing duplicate-effect entries."""
    def _key(item):
        np_data, _label, _asc, info = item
        nm = (info.get("name") or "").strip()
        has_real_name = 1 if (nm and nm != "???") else 0
        return (has_real_name, np_data.get("priority", 0), np_data.get("id", 0))

    return max(candidates, key=_key)


def format_np_structured(
    nps,
    svt_id,
    ctx=None,
    transform_nps=None,
    transform_svt_id=None,
) -> list:
    if not nps:
        return []
    forms_info = classify_costume_forms(ctx.svt_data if ctx else None)
    if forms_info:
        return _fmt_costume_form_nps_structured(nps, forms_info, ctx=ctx)

    nps = _normalize_noble_phantasms(nps)
    items = group_items_with_meta(nps, svt_id, "Noble Phantasm", include_num=False)

    has_diff_trans = False
    if transform_nps:
        base_np_ids = {np_data.get("id") for np_data in nps}
        diff_trans_items = [
            np_data
            for np_data in transform_nps
            if np_data.get("id") not in base_np_ids and np_data.get("functions")
        ]
        if diff_trans_items:
            has_diff_trans = True

    if not has_diff_trans:
        sub_groups = []
        curr_group = []
        curr_key = None
        for entry in items:
            np_data = entry[0]
            key = np_data.get("strengthStatus", 0)
            if curr_key is not None and key != curr_key:
                sub_groups.append((curr_key, curr_group))
                curr_group = []
            curr_key = key
            curr_group.append(entry)
        if curr_group:
            sub_groups.append((curr_key, curr_group))

        slot_obj = {
            "slotKey": "np_1",
            "type": "np",
            "variantsByTier": {},
            "tiers": [],
            "maxTier": 0,
            "activeTier": 0,
        }

        for ss, grp in sub_groups:
            tier = grp[0][2]
            stag = grp[0][3]

            non_empty = [entry for entry in grp if entry[0].get("functions")]
            if non_empty:
                grp = non_empty

            extracted = []
            for np_data, label, _t, _st, asc_label in grp:
                asc_str = asc_label or None
                info = _extract_single_np_data(np_data, ctx=ctx)
                extracted.append((np_data, label, asc_str, info))

            by_asc_sig = {}
            for item in extracted:
                _np_data, _label, asc_str, info = item
                sig = (asc_str, tuple(info["metaLines"]), tuple(info["effects"]))
                by_asc_sig.setdefault(sig, []).append(item)
            deduped = [_pick_preferred_np(cands) for cands in by_asc_sig.values()]

            if len(deduped) > 1:
                effect_sigs = {
                    (tuple(info["metaLines"]), tuple(info["effects"]))
                    for _np_data, _label, _asc, info in deduped
                }
                if len(effect_sigs) == 1:
                    deduped = [_pick_preferred_np(deduped)]

            if len(deduped) > 1:
                header = f"Noble Phantasm{stag}"

                grp_nps = [d for d, _, _, _ in deduped]
                variant_labels = _resolve_np_variant_labels(grp_nps)

                forms = []
                for idx, (np_data, label, asc_str, info) in enumerate(deduped):
                    form_label = asc_str if asc_str else variant_labels[idx]
                    forms.append({
                        "formIndex": idx,
                        "label": form_label,
                        "name": info["name"],
                        "metaLines": info["metaLines"],
                        "effects": info["effects"],
                    })

                var = {
                    "tier": tier,
                    "type": "np",
                    "rawTitle": header,
                    "cleanTitle": "Noble Phantasm",
                    "metaLines": forms[0]["metaLines"],
                    "effects": [],
                    "forms": forms,
                }
            else:
                np_data, label, asc_str, info = deduped[0]
                asc_suffix = f" [{asc_str}]" if asc_str else ""
                raw_title = (
                    label[: -len(asc_suffix)]
                    if asc_suffix and label.endswith(asc_suffix)
                    else label
                )
                clean_title = (
                    f"Noble Phantasm ({info['name']})" if info["name"] else "Noble Phantasm"
                )
                var = {
                    "tier": tier,
                    "type": "np",
                    "rawTitle": raw_title,
                    "cleanTitle": clean_title,
                    "name": info["name"],
                    "metaLines": info["metaLines"],
                    "effects": info["effects"],
                    "forms": [],
                }

            slot_obj["variantsByTier"][tier] = var
            if tier not in slot_obj["tiers"]:
                slot_obj["tiers"].append(tier)

        slot_obj["tiers"].sort()
        slot_obj["maxTier"] = max(slot_obj["tiers"]) if slot_obj["tiers"] else 0
        slot_obj["activeTier"] = slot_obj["maxTier"]
        return [slot_obj]

    # Transform servants
    main_name = TRAIT_ID_LABELS.get(svt_id, "Form 1")
    trans_name = TRAIT_ID_LABELS.get(transform_svt_id, "Form 2")
    if main_name == trans_name:
        main_name, trans_name = "Form 1", "Form 2"

    trans_items = (
        group_items_with_meta(
            transform_nps, transform_svt_id, "Noble Phantasm", include_num=False
        )
        if transform_nps
        else []
    )
    base_np_ids = {np_data.get("id") for np_data in nps}
    trans_nps_diff = [
        (entry[0], entry[1])
        for entry in trans_items
        if entry[0].get("id") not in base_np_ids and entry[0].get("functions")
    ]

    slot_obj = {
        "slotKey": "np_1",
        "type": "np",
        "variantsByTier": {},
        "tiers": [],
        "maxTier": 0,
        "activeTier": 0,
    }

    for idx, (np_data, label, tier, stag, _asc) in enumerate(items):
        header = f"Noble Phantasm{stag}"

        info0 = _extract_single_np_data(np_data, ctx=ctx)
        forms = [
            {
                "formIndex": 0,
                "label": f"If {main_name}",
                "name": info0["name"],
                "metaLines": info0["metaLines"],
                "effects": info0["effects"],
            }
        ]

        if idx < len(trans_nps_diff):
            t_np_data, t_label = trans_nps_diff[idx]
            info1 = _extract_single_np_data(t_np_data, ctx=ctx)
            forms.append({
                "formIndex": 1,
                "label": f"If {trans_name}",
                "name": info1["name"],
                "metaLines": info1["metaLines"],
                "effects": info1["effects"],
            })

        var = {
            "tier": tier,
            "type": "np",
            "rawTitle": header,
            "cleanTitle": "Noble Phantasm",
            "metaLines": forms[0]["metaLines"],
            "effects": [],
            "forms": forms,
        }
        slot_obj["variantsByTier"][tier] = var
        if tier not in slot_obj["tiers"]:
            slot_obj["tiers"].append(tier)

    slot_obj["tiers"].sort()
    slot_obj["maxTier"] = max(slot_obj["tiers"]) if slot_obj["tiers"] else 0
    slot_obj["activeTier"] = slot_obj["maxTier"]
    return [slot_obj]


def np_to_markdown(structured_nps: list) -> list:
    lines = []
    for slot in structured_nps:
        tiers = sorted(slot.get("tiers", [0]))
        for t in tiers:
            var = slot["variantsByTier"].get(t) or slot["variantsByTier"].get(str(t))
            forms = var.get("forms", [])
            if forms:
                lines.append("")
                lines.append(var["rawTitle"])
                for idx, f in enumerate(forms):
                    options = f.get("options", [])
                    if options:
                        for opt_idx, opt in enumerate(options):
                            if idx > 0 or opt_idx > 0:
                                lines.append("")
                            lbl_tag = f"[{f['label']}] [{opt['label']}]"
                            name_tag = f" ({opt['name']})" if opt.get("name") else ""
                            lines.append(f"{lbl_tag}{name_tag}")
                            lines.extend(opt.get("metaLines", []))
                            lines.extend(opt.get("effects", []))
                    else:
                        if idx > 0:
                            lines.append("")
                        f_lbl = f["label"]
                        lbl_tag = f"[{f_lbl}]" if not f_lbl.startswith("[") else f_lbl
                        name_tag = f" ({f['name']})" if f.get("name") else ""
                        lines.append(f"{lbl_tag}{name_tag}")
                        lines.extend(f.get("metaLines", []))
                        lines.extend(f.get("effects", []))
            else:
                lines.append("")
                lines.append(var["rawTitle"])
                lines.extend(var.get("metaLines", []))
                lines.extend(var.get("effects", []))
    return lines


def fmt_np(
    nps,
    svt_id,
    ctx=None,
    transform_nps=None,
    transform_svt_id=None,
) -> list:
    structured = format_np_structured(
        nps,
        svt_id,
        ctx=ctx,
        transform_nps=transform_nps,
        transform_svt_id=transform_svt_id,
    )
    return np_to_markdown(structured)
