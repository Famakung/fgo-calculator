import os
from urllib.parse import urlparse


def _skill_name(sk: dict) -> str:
    return sk.get("name") or sk.get("originalName") or ""

from .effect_map import (
    TRAIT_ID_LABELS,
    BTN_SELECT_IMAGE_MAP,
    SELECT_OPTION_LABELS,
)
from .utils import (
    fmt_condition,
    get_card_prefix,
    group_items_with_meta,
    classify_costume_forms,
    detect_costume_form,
    append_chained_roll_tag,
)
from .context import FetchContext
from .locale import get_active_locale
from .function_formatter import (
    _buff_icon_token,
    _extract_td_type_change_info,
    _guts_activation_str,
    _guts_stackable_label,
    fmt_function,
    fmt_function_stacked,
    fmt_delay_fn,
    format_td_type_change_infos,
)


def _ordinal_time_label(n: int) -> str:
    """Canonical '[Nth Time]' wire label consumed by frontend parseSkillOptions()."""
    if 10 <= n % 100 <= 20:
        suf = "th"
    else:
        suf = {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suf} Time"


def _resolve_cycling_skill_chain(sk: dict, ctx=None) -> list[tuple[str, int]] | None:
    """Detect cycling SkillRankUp skill chains directly from svt_data.script.SkillRankUp."""
    if not (ctx and getattr(ctx, "svt_data", None)):
        return None
    sk_id = sk.get("id")
    if not sk_id:
        return None
    rankup_map = (ctx.svt_data.get("script") or {}).get("SkillRankUp") or {}
    targets = rankup_map.get(str(sk_id))
    if not targets or len(targets) <= 1:
        return None
    has_rankup_buff = any(
        b.get("type") == "skillRankUp"
        for fn in sk.get("functions", [])
        for b in fn.get("buffs", [])
    )
    if not has_rankup_buff:
        return None
    return [(_ordinal_time_label(i + 1), tid) for i, tid in enumerate(targets)]


def _fmt_single_skill_functions(lines, sk, ctx=None):
    raw_functions = sk.get("functions", [])
    if ctx is None:
        ctx = FetchContext(functions=raw_functions)
    elif not ctx.functions:
        ctx.functions = raw_functions
    functions = raw_functions
    add_indiv_ex_ids = {
        sv0["AddIndividualityEx"]
        for fn in functions
        for sv0 in [(fn.get("svals") or [{}])[0]]
        if sv0.get("AddIndividualityEx")
    }
    if add_indiv_ex_ids:
        functions = [
            fn
            for fn in functions
            if not (
                (sv0 := (fn.get("svals") or [{}])[0]).get("ShowState") == -2
                and sv0.get("SameIndivBuffActorOnField") in add_indiv_ex_ids
            )
        ]
    if not any(
        (fn.get("buffs") or [{}])[0].get("type", "")
        in (
            "tdTypeChange",
            "tdTypeChangeArts",
            "tdTypeChangeBuster",
            "tdTypeChangeQuick",
        )
        for fn in functions
        if fn.get("buffs")
    ) and any(
        (fn.get("svals") or [{}])[0].get("ActSet") is not None for fn in functions
    ):
        for fn in functions:
            if (fn.get("svals") or [{}])[0].get("ActSet") is None:
                res = fmt_function(fn, ctx=ctx)
                if res:
                    lines.append(res)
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
            lines.append(label)
            for fn in set_fns:
                res = fmt_function(fn, ctx=ctx)
                if res:
                    lines.append(res)
    else:
        has_gain_np_crit_star = any(
            f.get("funcType") == "gainNpCriticalstarSum" for f in functions
        )
        i = 0
        while i < len(functions):
            fn = functions[i]
            if fn.get("funcType") == "lossStar" and has_gain_np_crit_star:
                i += 1
                continue
            buff_type = (
                (fn.get("buffs") or [{}])[0].get("type", "") if fn.get("buffs") else ""
            )
            if buff_type in (
                "tdTypeChange",
                "tdTypeChangeArts",
                "tdTypeChangeBuster",
                "tdTypeChangeQuick",
            ):
                j = i
                td_infos = []
                while j < len(functions):
                    fn_j = functions[j]
                    bt_j = (
                        (fn_j.get("buffs") or [{}])[0].get("type", "")
                        if fn_j.get("buffs")
                        else ""
                    )
                    if bt_j not in (
                        "tdTypeChange",
                        "tdTypeChangeArts",
                        "tdTypeChangeBuster",
                        "tdTypeChangeQuick",
                    ):
                        break
                    info = _extract_td_type_change_info(fn_j, ctx=ctx)
                    if not info:
                        j += 1
                        continue
                    if td_infos and (
                        info["kind"] != "type_change"
                        or td_infos[0]["kind"] != "type_change"
                        or info["state_trait"] != td_infos[0]["state_trait"]
                    ):
                        break
                    td_infos.append(info)
                    j += 1
                if td_infos:
                    formatted_td = format_td_type_change_infos(td_infos)
                    if formatted_td:
                        lines.append(formatted_td)
                i = j
                continue

            j = i + 1
            func_id = fn.get("funcId")
            sv_i = (fn.get("svals") or [{}])[0]
            hp_i = sv_i.get("TriggeredTargetHpRateRange")
            star_h_i = sv_i.get("StarHigher")
            star_l_i = sv_i.get("StarLower")
            param_i = sv_i.get("ParamAddValue")
            rate_i = sv_i.get("Rate", 1000)

            is_chained = False
            if rate_i > 0 and j < len(functions):
                sv_next = (functions[j].get("svals") or [{}])[0]
                if sv_next.get("Rate", 1000) == -abs(rate_i):
                    is_chained = True

            if is_chained:
                while j < len(functions):
                    fn_j = functions[j]
                    sv_j = (fn_j.get("svals") or [{}])[0]
                    if (
                        sv_j.get("Rate", 1000) != -abs(rate_i)
                        or fn_j.get("funcType") != fn.get("funcType")
                        or fn_j.get("funcTargetType") != fn.get("funcTargetType")
                        or [b.get("id") for b in fn_j.get("buffs", [])]
                        != [b.get("id") for b in fn.get("buffs", [])]
                        or sv_j.get("Value") != sv_i.get("Value")
                        or sv_j.get("Turn") != sv_i.get("Turn")
                        or sv_j.get("Count") != sv_i.get("Count")
                    ):
                        break
                    j += 1
                res = fmt_function(fn, ctx=ctx)
                if res:
                    if j - i > 1:
                        res = append_chained_roll_tag(res, j - i)
                    lines.append(res)
                i = j
                continue

            sv_i9 = (fn.get("svals") or [{}])[-1]
            while j < len(functions):
                fn_j = functions[j]
                sv_j = (fn_j.get("svals") or [{}])[0]
                sv_j9 = (fn_j.get("svals") or [{}])[-1]
                if (
                    fn_j.get("funcId") != func_id
                    or fn_j.get("funcTargetType") != fn.get("funcTargetType")
                    or hp_i != sv_j.get("TriggeredTargetHpRateRange")
                    or star_h_i != sv_j.get("StarHigher")
                    or star_l_i != sv_j.get("StarLower")
                    or param_i != sv_j.get("ParamAddValue")
                    or sv_i.get("Turn") != sv_j.get("Turn")
                    or sv_i.get("Count") != sv_j.get("Count")
                    or sv_i.get("Value") != sv_j.get("Value")
                    or sv_i.get("Rate") != sv_j.get("Rate")
                    or sv_i9.get("Turn") != sv_j9.get("Turn")
                    or sv_i9.get("Count") != sv_j9.get("Count")
                    or sv_i9.get("Value") != sv_j9.get("Value")
                    or sv_i9.get("Rate") != sv_j9.get("Rate")
                ):
                    break
                j += 1
            res = (
                fmt_function_stacked(fn, j - i, ctx=ctx)
                if j - i > 1
                else fmt_function(fn, ctx=ctx)
            )
            if res:
                lines.append(res)
            i = j


def _fmt_skill_functions_to_lines(lines, sk, ctx=None):
    functions = sk.get("functions", [])
    if ctx is None:
        ctx = FetchContext(functions=functions)
    else:
        ctx.functions = functions

    loc = get_active_locale()
    script = sk.get("script", {})
    np_higher = script.get("NP_HIGHER")
    if np_higher:
        val_str = (
            f"{np_higher[0]}%"
            if np_higher[0] == np_higher[-1]
            else f"{np_higher[0]}-{np_higher[-1]}%"
        )
        lines.append(loc.phrase("usable_np_higher", val=val_str))

    star_higher = script.get("STAR_HIGHER")
    if star_higher:
        lines.append(loc.phrase("usable_star_higher", val=star_higher[0]))

    np_lower = script.get("NP_LOWER")
    if np_lower:
        val_str = (
            f"{np_lower[0]}%"
            if np_lower[0] == np_lower[-1]
            else f"{np_lower[0]}-{np_lower[-1]}%"
        )
        lines.append(loc.phrase("usable_np_lower", val=val_str))

    hp_val_higher = script.get("HP_VAL_HIGHER")
    if hp_val_higher:
        val_str = (
            str(hp_val_higher[0])
            if hp_val_higher[0] == hp_val_higher[-1]
            else f"{hp_val_higher[0]}-{hp_val_higher[-1]}"
        )
        lines.append(loc.phrase("usable_hp_higher", val=val_str))

    hp_per_lower = script.get("HP_PER_LOWER")
    if hp_per_lower:
        p0, p9 = hp_per_lower[0] // 10, hp_per_lower[-1] // 10
        val_str = f"{p0}%" if p0 == p9 else f"{p0}-{p9}%"
        lines.append(loc.phrase("usable_hp_lower", val=val_str))

    init_cd = script.get("battleStartRemainingTurn")
    if init_cd:
        t0, t9 = init_cd[0], init_cd[-1]
        t_str = str(t0) if t0 == t9 else f"{t0}-{t9}"
        key = "usable_charge_singular" if t0 == 1 and t9 == 1 else "usable_charge_plural"
        lines.append(loc.phrase(key, val=t_str))

    cycling_chain = _resolve_cycling_skill_chain(sk, ctx=ctx)
    if cycling_chain:
        for time_label, skill_id in cycling_chain:
            lines.append(f"[{time_label}]")
            cur_sk = (
                sk
                if skill_id == sk.get("id")
                else (
                    ctx.fetch_inner_skill(skill_id)
                    if ctx and ctx.fetch_inner_skill
                    else None
                )
            )
            if cur_sk:
                _fmt_single_skill_functions(lines, cur_sk, ctx=ctx)
        return

    cond_branches = sk.get("script", {}).get("condBranchSkillInfo", [])
    if cond_branches:
        for branch in cond_branches:
            inner_id = branch.get("skillId")
            cond_vals = branch.get("condValue", [])
            is_self = 1 in cond_vals or True in cond_vals
            branch_label = (
                loc.phrase("when_target_self") if is_self else loc.phrase("when_target_other")
            )
            lines.append(branch_label)
            inner_sk = (
                ctx.fetch_inner_skill(inner_id)
                if ctx and ctx.fetch_inner_skill
                else None
            )
            if inner_sk:
                _fmt_single_skill_functions(lines, inner_sk, ctx=ctx)
    elif any(
        (fn.get("svals") or [{}])[0].get("ActSelectIndex") is not None
        for fn in functions
    ):
        max_idx = max(
            (fn.get("svals") or [{}])[0].get("ActSelectIndex", -1) for fn in functions
        )
        select_add_info = sk.get("script", {}).get("SelectAddInfo")
        btn_list = select_add_info[0].get("btn", []) if select_add_info else []
        btn_labels = []
        for idx, b in enumerate(btn_list):
            raw_lbl = b.get("name") or BTN_SELECT_IMAGE_MAP.get(b.get("image", "")) or f"Option {idx + 1}"
            lbl = SELECT_OPTION_LABELS.get(raw_lbl, raw_lbl)
            if lbl.endswith("個消費する") and lbl[:-4].isdigit():
                lbl = loc.phrase("expend_stars", n=lbl[:-4])
            btn_labels.append(lbl)

        if btn_labels and len(btn_labels) >= 2:
            opt_names = " / ".join(f"[{lbl}]" for lbl in btn_labels)
            lines.append(loc.phrase("select_n_options_with_opts", n=max_idx + 1, opts=opt_names))
        else:
            lines.append(loc.phrase("select_n_options", n=max_idx + 1))

        for fn in functions:
            ai = (fn.get("svals") or [{}])[0].get("ActSelectIndex")
            if ai is not None:
                if btn_labels and ai < len(btn_labels):
                    opt_label = f"[{btn_labels[ai]}]"
                else:
                    opt_label = f"[Option {ai + 1}]"
            else:
                opt_label = ""
            res = (
                fmt_delay_fn(fn, ctx=ctx)
                if fn.get("buffs", []) and fn["buffs"][0]["type"] == "delayFunction"
                else fmt_function(fn, ctx=ctx)
            )
            if res:
                lines.append(f"{opt_label} {res}" if opt_label else res)
    else:
        _fmt_single_skill_functions(lines, sk, ctx=ctx)


def _get_tier_from_title(title: str) -> int:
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


def _skill_icon_path(sk) -> str:
    raw = sk.get("icon") if isinstance(sk, dict) else sk
    if not isinstance(raw, str) or not raw.strip():
        return ""
    raw = raw.strip()
    if raw.startswith("skill_icons/") and raw.endswith(".webp") and "://" not in raw:
        return raw
    base = os.path.basename(urlparse(raw).path)
    stem = os.path.splitext(base)[0]
    return f"skill_icons/{stem}.webp" if stem else ""


def _fmt_costume_form_skills_structured(skills, forms_info, ctx=None) -> list:
    label_by_index = forms_info["label_by_index"]
    forms = [label_by_index[i] for i in sorted(label_by_index)]
    slots = []

    rankup_map = {}
    if ctx and ctx.svt_data:
        rankup_map = ctx.svt_data.get("script", {}).get("SkillRankUp", {})

    for slot in (1, 2, 3):
        slot_skills = [sk for sk in skills if sk.get("num") == slot]
        by_form = {f: [] for f in forms}
        for sk in slot_skills:
            sk_form = "All Ascensions"
            for s in sk.get("skillSvts", []):
                f = detect_costume_form(s.get("releaseConditions", []), forms_info)
                if f != "All Ascensions":
                    sk_form = f
                    break
            by_form[sk_form].append(sk)

        form_tiers = {f: [] for f in forms}
        for f in forms:
            f_sks = sorted(
                by_form[f],
                key=lambda x: (x.get("strengthStatus", 0), x.get("priority", 0), x.get("id")),
            )
            unique_f_sks = []
            seen_names = set()
            for sk in f_sks:
                sk_name = sk.get("name")
                if sk_name not in seen_names:
                    seen_names.add(sk_name)
                    unique_f_sks.append(sk)
                elif rankup_map and str(sk.get("id")) in rankup_map:
                    unique_f_sks = [sk if x.get("name") == sk_name else x for x in unique_f_sks]
            form_tiers[f] = unique_f_sks

        slot_obj = {
            "slotKey": f"skill_{slot}",
            "type": "skill",
            "slotNum": slot,
            "variantsByTier": {},
            "tiers": [],
            "maxTier": 0,
            "activeTier": 0,
        }

        forms_list = []
        for f_idx, f in enumerate(forms):
            sks = form_tiers[f]
            if not sks:
                continue
            base_sk = sks[0]
            base_name = _skill_name(base_sk)
            cd = base_sk.get("coolDown") or [0]
            cd_str = get_active_locale().phrase("cooldown", range=f"{cd[0]}-{cd[-1]}" if cd[0] != cd[-1] else str(cd[0]))

            inner_sk_id = None
            if rankup_map and str(base_sk.get("id")) in rankup_map:
                targets = rankup_map[str(base_sk.get("id"))]
                if targets:
                    inner_sk_id = targets[0]

            inner_sk = (
                ctx.fetch_inner_skill(inner_sk_id)
                if inner_sk_id and ctx and ctx.fetch_inner_skill
                else None
            )
            icon_path = _skill_icon_path(base_sk)
            if inner_sk:
                opt1_lines = []
                _fmt_skill_functions_to_lines(opt1_lines, base_sk, ctx=ctx)
                effects_lines = [f"[Normal] {l}" for l in opt1_lines]
                opt2_lines = []
                _fmt_skill_functions_to_lines(opt2_lines, inner_sk, ctx=ctx)
                effects_lines.extend([f"[When loaded with the Holy Sword] {l}" for l in opt2_lines])
                form_entry = {
                    "formIndex": f_idx,
                    "label": f,
                    "name": base_name,
                    "cooldown": cd_str,
                    "effects": effects_lines,
                }
                if icon_path:
                    form_entry["icon"] = icon_path
                forms_list.append(form_entry)
            else:
                fx_lines = []
                _fmt_skill_functions_to_lines(fx_lines, base_sk, ctx=ctx)
                form_entry = {
                    "formIndex": f_idx,
                    "label": f,
                    "name": base_name,
                    "cooldown": cd_str,
                    "effects": fx_lines,
                }
                if icon_path:
                    form_entry["icon"] = icon_path
                forms_list.append(form_entry)

        var0 = {
            "tier": 0,
            "type": "skill",
            "rawTitle": f"Skill {slot}",
            "cleanTitle": f"Skill {slot}",
            "cooldown": forms_list[0]["cooldown"] if forms_list else "",
            "effects": [],
            "forms": forms_list,
        }
        if forms_list and forms_list[0].get("icon"):
            var0["icon"] = forms_list[0]["icon"]
        slot_obj["variantsByTier"][0] = var0
        slot_obj["tiers"].append(0)

        has_tier1 = any(len(form_tiers[f]) > 1 for f in forms)
        if has_tier1:
            tier1_forms = []
            for f_idx, f in enumerate(forms):
                sks = form_tiers[f]
                if len(sks) > 1:
                    st_sk = sks[1]
                    st_name = _skill_name(st_sk)
                    cd = st_sk.get("coolDown") or [0]
                    cd_str = get_active_locale().phrase("cooldown", range=f"{cd[0]}-{cd[-1]}" if cd[0] != cd[-1] else str(cd[0]))
                    fx_lines = []
                    _fmt_skill_functions_to_lines(fx_lines, st_sk, ctx=ctx)
                    form_entry = {
                        "formIndex": f_idx,
                        "label": f,
                        "name": st_name,
                        "cooldown": cd_str,
                        "effects": fx_lines,
                    }
                    icon_path = _skill_icon_path(st_sk)
                    if icon_path:
                        form_entry["icon"] = icon_path
                    tier1_forms.append(form_entry)
            var1 = {
                "tier": 1,
                "type": "skill",
                "rawTitle": f"Skill {slot} [Strengthen]",
                "cleanTitle": f"Skill {slot}",
                "cooldown": tier1_forms[0]["cooldown"] if tier1_forms else "",
                "effects": [],
                "forms": tier1_forms,
            }
            if tier1_forms and tier1_forms[0].get("icon"):
                var1["icon"] = tier1_forms[0]["icon"]
            slot_obj["variantsByTier"][1] = var1
            slot_obj["tiers"].append(1)

        has_tier2 = any(len(form_tiers[f]) > 2 for f in forms)
        if has_tier2:
            tier2_forms = []
            for f_idx, f in enumerate(forms):
                sks = form_tiers[f]
                if len(sks) > 2:
                    st_sk = sks[2]
                    st_name = _skill_name(st_sk)
                    cd = st_sk.get("coolDown") or [0]
                    cd_str = get_active_locale().phrase("cooldown", range=f"{cd[0]}-{cd[-1]}" if cd[0] != cd[-1] else str(cd[0]))
                    fx_lines = []
                    _fmt_skill_functions_to_lines(fx_lines, st_sk, ctx=ctx)
                    form_entry = {
                        "formIndex": f_idx,
                        "label": f,
                        "name": st_name,
                        "cooldown": cd_str,
                        "effects": fx_lines,
                    }
                    icon_path = _skill_icon_path(st_sk)
                    if icon_path:
                        form_entry["icon"] = icon_path
                    tier2_forms.append(form_entry)
            var2 = {
                "tier": 2,
                "type": "skill",
                "rawTitle": f"Skill {slot} [2nd Strengthen]",
                "cleanTitle": f"Skill {slot}",
                "cooldown": tier2_forms[0]["cooldown"] if tier2_forms else "",
                "effects": [],
                "forms": tier2_forms,
            }
            if tier2_forms and tier2_forms[0].get("icon"):
                var2["icon"] = tier2_forms[0]["icon"]
            slot_obj["variantsByTier"][2] = var2
            slot_obj["tiers"].append(2)

        slot_obj["maxTier"] = max(slot_obj["tiers"])
        slot_obj["activeTier"] = slot_obj["maxTier"]
        slots.append(slot_obj)

    return slots


def format_skills_structured(
    skills,
    svt_id,
    ctx=None,
    transform_skills=None,
    transform_svt_id=None,
) -> list:
    if not skills:
        return []
    forms_info = classify_costume_forms(ctx.svt_data if ctx else None)
    if forms_info:
        return _fmt_costume_form_skills_structured(skills, forms_info, ctx=ctx)

    items = group_items_with_meta(skills, svt_id, "Skill", svt_key="skillSvts")

    sub_groups = []
    curr_group = []
    curr_key = None
    for entry in items:
        sk = entry[0]
        key = (sk.get("num", 1), sk.get("strengthStatus", 0))
        if curr_key is not None and key != curr_key:
            sub_groups.append((curr_key, curr_group))
            curr_group = []
        curr_key = key
        curr_group.append(entry)
    if curr_group:
        sub_groups.append((curr_key, curr_group))

    trans_map_by_num_quest = {}
    trans_map_by_num_prio = {}
    trans_map_by_num_ss = {}
    trans_map_by_num_name = {}
    trans_map_by_num = {}
    if transform_skills:
        for t_sk in sorted(
            transform_skills,
            key=lambda x: (x.get("priority", 0), x.get("id", 0)),
        ):
            num = t_sk.get("num", 1)
            cond_quest = t_sk.get("condQuestId", 0)
            if cond_quest:
                trans_map_by_num_quest.setdefault((num, cond_quest), t_sk)
            prio = t_sk.get("priority")
            if prio is not None:
                trans_map_by_num_prio.setdefault((num, prio), t_sk)
            t_ss = t_sk.get("strengthStatus")
            if t_ss is not None:
                trans_map_by_num_ss.setdefault((num, t_ss), t_sk)
            name = _skill_name(t_sk)
            trans_map_by_num_name.setdefault((num, name), t_sk)
            trans_map_by_num.setdefault(num, t_sk)

    slots_by_num = {}

    for (num, ss), grp in sub_groups:
        slot_key = f"skill_{num}"
        if slot_key not in slots_by_num:
            slots_by_num[slot_key] = {
                "slotKey": slot_key,
                "type": "skill",
                "slotNum": num,
                "variantsByTier": {},
                "tiers": [],
                "maxTier": 0,
                "activeTier": 0,
            }
        slot_obj = slots_by_num[slot_key]

        sk0, label0, tier0, stag0, _asc0 = grp[0]
        cond_quest0 = sk0.get("condQuestId", 0)
        prio0 = sk0.get("priority")
        trans_sk = (
            (trans_map_by_num_quest.get((num, cond_quest0)) if cond_quest0 else None)
            or (trans_map_by_num_prio.get((num, prio0)) if prio0 is not None else None)
            or trans_map_by_num_ss.get((num, ss))
            or trans_map_by_num_name.get((num, sk0.get("name", "")))
            or trans_map_by_num.get(num)
        )

        # Case A: Transformed servant skills (different servant ID)
        if trans_sk and trans_sk.get("id") != sk0.get("id"):
            main_name = TRAIT_ID_LABELS.get(svt_id, "Form 1")
            trans_name = TRAIT_ID_LABELS.get(transform_svt_id, "Form 2")
            if main_name == trans_name:
                main_name, trans_name = "Form 1", "Form 2"

            header = f"Skill {num}{stag0}"
            tier = tier0

            cd0 = sk0.get("coolDown") or [0]
            cd_str0 = get_active_locale().phrase("cooldown", range=f"{cd0[0]}-{cd0[-1]}" if cd0[0] != cd0[-1] else str(cd0[0]))
            fx0 = []
            _fmt_skill_functions_to_lines(fx0, sk0, ctx=ctx)

            trans_cd = trans_sk.get("coolDown") or [0]
            cd_str1 = get_active_locale().phrase("cooldown", range=f"{trans_cd[0]}-{trans_cd[-1]}" if trans_cd[0] != trans_cd[-1] else str(trans_cd[0]))
            fx1 = []
            _fmt_skill_functions_to_lines(fx1, trans_sk, ctx=ctx)

            icon0 = _skill_icon_path(sk0)
            icon1 = _skill_icon_path(trans_sk)
            form0 = {
                "formIndex": 0,
                "label": f"If {main_name}",
                "name": _skill_name(sk0),
                "cooldown": cd_str0,
                "effects": fx0,
            }
            if icon0:
                form0["icon"] = icon0
            form1 = {
                "formIndex": 1,
                "label": f"If {trans_name}",
                "name": _skill_name(trans_sk),
                "cooldown": cd_str1,
                "effects": fx1,
            }
            if icon1:
                form1["icon"] = icon1
            forms = [form0, form1]

            variant = {
                "tier": tier,
                "type": "skill",
                "rawTitle": header,
                "cleanTitle": f"Skill {num}",
                "cooldown": cd_str0,
                "effects": [],
                "forms": forms,
            }
            if icon0 or icon1:
                variant["icon"] = icon0 or icon1
            slot_obj["variantsByTier"][tier] = variant
            if tier not in slot_obj["tiers"]:
                slot_obj["tiers"].append(tier)

        # Case B: Multiple ascension variant items for the same skill slot
        elif len(grp) > 1:
            tag = stag0
            header = f"Skill {num}{tag}"
            tier = tier0

            forms = []
            for idx, (sk, _label, _t, _st, asc_label) in enumerate(grp):
                form_lbl = asc_label if asc_label else f"Form {idx+1}"
                cd = sk.get("coolDown") or [0]
                cd_str = get_active_locale().phrase("cooldown", range=f"{cd[0]}-{cd[-1]}" if cd[0] != cd[-1] else str(cd[0]))
                fx = []
                _fmt_skill_functions_to_lines(fx, sk, ctx=ctx)
                form_entry = {
                    "formIndex": idx,
                    "label": form_lbl,
                    "name": _skill_name(sk),
                    "cooldown": cd_str,
                    "effects": fx,
                }
                icon_path = _skill_icon_path(sk)
                if icon_path:
                    form_entry["icon"] = icon_path
                forms.append(form_entry)

            by_sig = {}
            for form_entry in forms:
                sig = (
                    form_entry["label"],
                    form_entry["cooldown"],
                    tuple(form_entry["effects"]),
                )
                by_sig.setdefault(sig, []).append(form_entry)

            def _pick_skill_form(cands):
                return max(
                    cands,
                    key=lambda f: (
                        1
                        if (f.get("name") or "").strip()
                        and (f.get("name") or "").strip() != "???"
                        else 0,
                        f.get("formIndex", 0),
                    ),
                )

            deduped_forms = [_pick_skill_form(cands) for cands in by_sig.values()]
            if len(deduped_forms) > 1:
                effect_sigs = {
                    (f["cooldown"], tuple(f["effects"])) for f in deduped_forms
                }
                if len(effect_sigs) == 1:
                    deduped_forms = [_pick_skill_form(deduped_forms)]

            if len(deduped_forms) == 1:
                f0 = deduped_forms[0]
                sk_name = (f0.get("name") or "").strip()
                clean_title = (
                    f"Skill {num} ({sk_name})" if sk_name else f"Skill {num}"
                )
                raw_title = f"{clean_title}{tag}"
                variant = {
                    "tier": tier,
                    "type": "skill",
                    "rawTitle": raw_title,
                    "cleanTitle": clean_title,
                    "cooldown": f0["cooldown"],
                    "effects": f0["effects"],
                    "forms": [],
                }
                if f0.get("icon"):
                    variant["icon"] = f0["icon"]
            else:
                for new_idx, form_entry in enumerate(deduped_forms):
                    form_entry["formIndex"] = new_idx
                variant = {
                    "tier": tier,
                    "type": "skill",
                    "rawTitle": header,
                    "cleanTitle": f"Skill {num}",
                    "cooldown": deduped_forms[0]["cooldown"] if deduped_forms else "",
                    "effects": [],
                    "forms": deduped_forms,
                }
                if deduped_forms and deduped_forms[0].get("icon"):
                    variant["icon"] = deduped_forms[0]["icon"]
            slot_obj["variantsByTier"][tier] = variant
            if tier not in slot_obj["tiers"]:
                slot_obj["tiers"].append(tier)

        # Case C: Standard single skill
        else:
            sk, label, tier, _st, _asc = grp[0]
            cd = sk.get("coolDown") or [0]
            cd_str = get_active_locale().phrase("cooldown", range=f"{cd[0]}-{cd[-1]}" if cd[0] != cd[-1] else str(cd[0]))
            fx = []
            _fmt_skill_functions_to_lines(fx, sk, ctx=ctx)
            sk_name = _skill_name(sk).strip()
            clean_title = f"Skill {num} ({sk_name})" if sk_name else f"Skill {num}"

            variant = {
                "tier": tier,
                "type": "skill",
                "rawTitle": label,
                "cleanTitle": clean_title,
                "cooldown": cd_str,
                "effects": fx,
                "forms": [],
            }
            icon_path = _skill_icon_path(sk)
            if icon_path:
                variant["icon"] = icon_path
            slot_obj["variantsByTier"][tier] = variant
            if tier not in slot_obj["tiers"]:
                slot_obj["tiers"].append(tier)

    slots = []
    for slot_key in sorted(slots_by_num.keys()):
        slot_obj = slots_by_num[slot_key]
        slot_obj["tiers"].sort()
        slot_obj["maxTier"] = max(slot_obj["tiers"]) if slot_obj["tiers"] else 0
        slot_obj["activeTier"] = slot_obj["maxTier"]
        slots.append(slot_obj)

    return slots


def skills_to_markdown(structured_skills: list) -> list:
    lines = []
    for slot in structured_skills:
        tiers = sorted(slot.get("tiers", [0]))
        for t in tiers:
            var = slot["variantsByTier"].get(t) or slot["variantsByTier"].get(str(t))
            lines.append("")
            lines.append(var["rawTitle"])
            forms = var.get("forms", [])
            if forms:
                for idx, f in enumerate(forms):
                    if idx > 0:
                        lines.append("")
                    f_lbl = f["label"]
                    lbl_tag = f"[{f_lbl}]" if not f_lbl.startswith("[") else f_lbl
                    f_name = f.get("name", "")
                    name_tag = f" ({f_name})" if f_name else ""
                    lines.append(f"{lbl_tag}{name_tag}")
                    if f.get("cooldown"):
                        lines.append(f["cooldown"])
                    lines.extend(f.get("effects", []))
            else:
                if var.get("cooldown"):
                    lines.append(var["cooldown"])
                lines.extend(var.get("effects", []))
    return lines


def fmt_skills(
    skills,
    svt_id,
    ctx=None,
    transform_skills=None,
    transform_svt_id=None,
) -> list:
    structured = format_skills_structured(
        skills,
        svt_id,
        ctx=ctx,
        transform_skills=transform_skills,
        transform_svt_id=transform_svt_id,
    )
    return skills_to_markdown(structured)


def _fmt_passive_skill_list(passives, ctx=None) -> list:
    loc = get_active_locale()
    lines = []
    for sk in passives:
        sk_fns = sk.get("functions", [])
        if ctx is not None:
            ctx.functions = sk_fns
        seen_lines = set()
        k = 0
        while k < len(sk_fns):
            fn = sk_fns[k]
            bufs = fn.get("buffs", [])
            if bufs and bufs[0]["type"] == "guts":
                sv0 = (fn.get("svals") or [{}])[0]
                card_prefix = get_card_prefix(bufs[0]).strip()
                tok = _buff_icon_token(bufs[0])
                prefix_tag = f" [{card_prefix}]" if card_prefix else ""
                raw_val = sv0.get("Value")
                cond = fmt_condition(
                    sv0.get("Turn", -1),
                    sv0.get("Count", -1),
                    extra=_guts_stackable_label(fn, bufs[0]),
                )
                cond_str = f" {cond}" if cond else ""
                activation = _guts_activation_str(sv0, sv0)
                target = loc.target(fn.get("funcTargetType", ""), role="apply")
                tmpl = (
                    loc.phrase("passive_guts_trait_val_tmpl", prefix_tag=prefix_tag)
                    if prefix_tag
                    else loc.phrase("passive_guts_val_tmpl")
                )
                extra_guts_state = ""
                if k + 1 < len(sk_fns):
                    nb = sk_fns[k + 1].get("buffs", [])
                    if nb and nb[0]["type"] == "guts" and not nb[0].get("ckOpIndv"):
                        inner_id = (sk_fns[k + 1].get("svals") or [{}])[0].get("Value")
                        hp_val = None
                        if inner_id:
                            _inner_sk = (
                                ctx.fetch_inner_skill(inner_id)
                                if ctx and ctx.fetch_inner_skill
                                else None
                            )
                            for ifn in (_inner_sk or {}).get("functions", []):
                                if ifn.get("funcType") in ("gainHp", "addHp"):
                                    hp_val = (ifn.get("svals") or [{}])[0].get("Value")
                                    break
                        extra_guts_state = (
                            loc.phrase("passive_guts_restore_hp_val", val=hp_val)
                            if hp_val
                            else loc.phrase("passive_guts_restore_hp")
                        )
                        k += 1
                full_line = loc.assemble_effect(
                    tmpl,
                    icon=tok,
                    target=target,
                    val=str(raw_val) if raw_val else None,
                    cond=cond_str,
                    extra_after_val=activation,
                    extra_after_cond=extra_guts_state,
                    hide_zero_val=not bool(raw_val),
                )
                if full_line not in seen_lines:
                    seen_lines.add(full_line)
                    lines.append(full_line)
            else:
                res = fmt_function(fn, ctx=ctx)
                if res and res not in seen_lines:
                    seen_lines.add(res)
                    lines.append(res)
            k += 1
    return lines


def format_passives_structured(
    data,
    ctx=None,
    transform_passives=None,
    transform_svt_id=None,
) -> list:
    if isinstance(data, dict):
        base_passives = data.get("classPassive", [])
    else:
        base_passives = data

    base_lines = _fmt_passive_skill_list(base_passives, ctx=ctx)

    trans_lines = []
    if transform_passives:
        trans_lines = _fmt_passive_skill_list(transform_passives, ctx=ctx)

    passive_title = get_active_locale().phrase("slot_passives")
    if trans_lines and trans_lines != base_lines:
        svt_id = data.get("id") if isinstance(data, dict) else None
        main_name = TRAIT_ID_LABELS.get(svt_id, "Form 1")
        trans_name = TRAIT_ID_LABELS.get(transform_svt_id, "Form 2")
        if main_name == trans_name:
            main_name, trans_name = "Form 1", "Form 2"
        forms = [
            {
                "formIndex": 0,
                "label": f"If {main_name}",
                "effects": base_lines,
            },
            {
                "formIndex": 1,
                "label": f"If {trans_name}",
                "effects": trans_lines,
            },
        ]
        variant = {
            "tier": 0,
            "type": "passive",
            "rawTitle": passive_title,
            "cleanTitle": passive_title,
            "effects": [],
            "forms": forms,
        }
    else:
        variant = {
            "tier": 0,
            "type": "passive",
            "rawTitle": passive_title,
            "cleanTitle": passive_title,
            "effects": base_lines,
            "forms": [],
        }

    slot_obj = {
        "slotKey": "passive_1",
        "type": "passive",
        "variantsByTier": {0: variant},
        "tiers": [0],
        "maxTier": 0,
        "activeTier": 0,
    }
    return [slot_obj]


def passives_to_markdown(structured_passives: list) -> list:
    lines = []
    for slot in structured_passives:
        var = slot["variantsByTier"].get(0) or slot["variantsByTier"].get("0")
        lines.append("")
        lines.append(var["rawTitle"])
        forms = var.get("forms", [])
        if forms:
            for idx, f in enumerate(forms):
                if idx > 0:
                    lines.append("")
                f_lbl = f["label"]
                lbl_tag = f"[{f_lbl}]" if not f_lbl.startswith("[") else f_lbl
                lines.append(lbl_tag)
                lines.extend(f.get("effects", []))
        else:
            lines.extend(var.get("effects", []))
    return lines


def fmt_passives(
    data,
    ctx=None,
    transform_passives=None,
    transform_svt_id=None,
) -> list:
    structured = format_passives_structured(
        data,
        ctx=ctx,
        transform_passives=transform_passives,
        transform_svt_id=transform_svt_id,
    )
    return passives_to_markdown(structured)


def format_append_skills_structured(data, ctx=None) -> list:
    """Format appendPassive skills into a single append_1 slot matching passive_1 schema."""
    raw_appends = data.get("appendPassive", []) if isinstance(data, dict) else (data or [])
    sorted_appends = sorted(
        raw_appends,
        key=lambda ap: (ap.get("num", 0), ap.get("priority", 0)),
    )
    append_lines = []
    for ap in sorted_appends:
        sk = ap.get("skill", ap) if isinstance(ap, dict) else {}
        sk_fns = sk.get("functions", [])
        if ctx is not None:
            ctx.functions = sk_fns
        fx_parts = []
        for fn in sk_fns:
            res = fmt_function(fn, ctx=ctx)
            if res and res not in fx_parts:
                fx_parts.append(res)
        if fx_parts:
            append_lines.append(get_active_locale().join_inline_clauses(fx_parts))

    append_title = get_active_locale().phrase("slot_append_skills")
    variant = {
        "tier": 0,
        "type": "append",
        "rawTitle": append_title,
        "cleanTitle": append_title,
        "effects": append_lines,
        "forms": [],
    }
    slot_obj = {
        "slotKey": "append_1",
        "type": "append",
        "variantsByTier": {0: variant},
        "tiers": [0],
        "maxTier": 0,
        "activeTier": 0,
    }
    return [slot_obj]


def append_skills_to_markdown(structured_append: list) -> list:
    lines = []
    for slot in structured_append:
        var = slot["variantsByTier"].get(0) or slot["variantsByTier"].get("0")
        if var and var.get("effects"):
            lines.append("")
            lines.append(var["rawTitle"])
            lines.extend(var["effects"])
    return lines
