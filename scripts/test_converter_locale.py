import os
import sys
import unittest

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from scripts.servant_info_converter import effect_map as em
from scripts.servant_info_converter.locale import (
    apply_servant_override,
    load_locale,
    load_locale_data,
    register_locale_data,
    use_locale,
)
from scripts.servant_info_converter.utils import fmt_condition


def _synthetic_stack_servant():
    """Fixture with synthetic future trait IDs (2991-2994) proving zero hardcode."""

    def indiv(icon, tid, **svals):
        sval = {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 9999}
        sval.update(svals)
        return {
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [{"type": "addIndividuality", "icon": f"https://x/{icon}.png", "vals": [{"id": tid}]}],
            "svals": [sval],
        }

    def carrier(buff_type, icon, tid):
        return {
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [{"type": buff_type, "icon": f"https://x/{icon}.png", "vals": [{"id": 3004}, {"id": tid}]}],
            "svals": [{"Rate": 1000, "Value": 20}],
        }

    def counting(func_type, tid):
        return {
            "funcType": func_type,
            "funcTargetType": "self",
            "traitVals": [{"id": tid, "name": "synthetic"}],
            "svals": [{"Rate": 1000, "Value": 20}],
        }

    return {
        "id": 9999999,
        # Innate identity traits are never stackable counters, even when counted.
        "traits": [{"id": 2995, "name": "innate"}, {"id": 10010, "name": "identity"}],
        "skills": [
            {
                "id": 1,
                "functions": [
                    # Placeholder Val (9999) custom counter with a stack limit.
                    indiv("bufficon_901", 2991, SameBuffLimitNum=5),
                    # Reinforced by two identical consecutive grants (no limit set).
                    indiv("bufficon_904", 2994, Value=2994),
                    indiv("bufficon_904", 2994, Value=2994),
                    # Custom status carried by exactly one icon stem.
                    carrier("upAtk", "bufficon_902", 2992),
                    # Ambiguous status: two distinct stems -> never hydrated.
                    carrier("upAtk", "bufficon_905", 2993),
                    carrier("downAtk", "bufficon_906", 2993),
                    # Field marker granted by a servant buff (never a counter).
                    carrier("fieldIndividuality", "bufficon_907", 2996),
                    # Counting functions must never promote innate/field traits.
                    counting("damageNpIndividualSum", 2995),
                    counting("gainNpIndividualSum", 2996),
                    counting("damageNpIndividualSum", 2039),
                    # Innate identity trait granted twice: still excluded.
                    indiv("bufficon_908", 10010, Value=10010),
                    indiv("bufficon_908", 10010, Value=10010),
                    # Engine (non-custom) trait granted twice: never a counter.
                    indiv("bufficon_909", 4004, Value=4004),
                    indiv("bufficon_909", 4004, Value=4004),
                ],
            }
        ],
    }


class ConverterLocaleTests(unittest.TestCase):
    def test_en_locale_covers_all_specs(self):
        en = load_locale("en")
        func_no_buff = en.section("func_no_buff")
        buff_templates = en.section("buff_templates")

        for key in em.FUNC_TYPE_NO_BUFF_SPEC:
            self.assertIn(key, func_no_buff, f"Missing func_no_buff key in locales/en/*.json: {key}")
            self.assertIsInstance(em.FUNC_TYPE_NO_BUFF[key], em.FuncTypeEntry)

        for key in em.BUFF_TYPE_SPEC:
            self.assertIn(key, buff_templates, f"Missing buff_templates key in locales/en/*.json: {key}")
            entry = em.BUFF_TYPE_MAP[key]
            self.assertIsInstance(entry, em.BuffTypeEntry)

    def test_use_locale_overlays_and_restores_en(self):
        register_locale_data(
            "th_test",
            {
                "buff_templates": {"upAtk": "เพิ่ม ATK {val}"},
                "targets": {"self": "ให้ตนเอง"},
                "phrases": {"turn_plural": "{n} เทิร์น"},
            },
        )
        self.assertEqual(em.BUFF_TYPE_MAP["upAtk"].template, "Increase ATK by {val}")
        with use_locale("th_test"):
            self.assertEqual(em.BUFF_TYPE_MAP["upAtk"].template, "เพิ่ม ATK {val}")
            self.assertEqual(em.TARGET_LABELS["self"], "ให้ตนเอง")
            self.assertEqual(fmt_condition(3, 0), "(3 เทิร์น)")
            # Unspecified keys fall back to EN
            self.assertEqual(em.BUFF_TYPE_MAP["downAtk"].template, "Decrease ATK by {val}")
        self.assertEqual(em.BUFF_TYPE_MAP["upAtk"].template, "Increase ATK by {val}")
        self.assertEqual(fmt_condition(3, 0), "(3 turns)")

    def test_empty_string_fallback_and_scaling_note(self):
        loc = register_locale_data(
            "th_empty",
            {
                "scaling_note_open": "<<",
                "scaling_note_close": ">>",
                "buff_templates": {"upAtk": ""},
                "np_types": {"damageNpIndividual": ""},
                "trigger_info": {"attackAfterFunction": ["", "เมื่อโจมตี"]},
                "phrases": {"note_oc": "เพิ่มตาม OC", "note_lv": ""},
            },
        )
        with use_locale("th_empty"):
            self.assertEqual(em.BUFF_TYPE_MAP["upAtk"].template, "Increase ATK by {val}")
            self.assertIn("Deal", em.NP_TYPE_MAP["damageNpIndividual"])
            self.assertEqual(loc.scaling_note("note_oc"), "<<เพิ่มตาม OC>>")
            self.assertEqual(loc.scaling_note("note_lv"), "<effect increases with Level>")

    def test_apply_servant_override_merges_fields(self):
        payload = {
            "id": 100100,
            "name": "Altria Pendragon",
            "formatted": {
                "profile": {"name": "Altria Pendragon"},
                "slots": [
                    {
                        "slotKey": "skill_1",
                        "variantsByTier": {
                            "0": {
                                "rawTitle": "Skill 1 (Charisma B)",
                                "cleanTitle": "Skill 1 (Charisma B)",
                                "cooldown": "Cooldown 7-5 turns",
                                "effects": ["Increase ATK by 9-18%"],
                            }
                        },
                    }
                ],
            },
            "bondCEs": [
                {
                    "id": 9300010,
                    "name": "Crown of the Star",
                    "equipLine": "Only when equipped on Altria",
                    "effects": ["Increase ATK by 15%"],
                }
            ],
        }
        override = {
            "name": {"en": "Altria Pendragon", "th": "อาเธอเรีย เพนดราก้อน"},
            "slots": {
                "skill_1": {
                    "0": {
                        "title": {"en": "Skill 1", "th": "สกิล 1 (คาริสม่า B)"},
                        "cooldown": {"en": "Cooldown 7-5 turns", "th": ""},
                        "effects": [{"en": "Increase ATK", "th": "เพิ่ม ATK 9-18%"}],
                    }
                }
            },
            "bondCEs": {
                "9300010": {
                    "name": "มงกุฎแห่งดวงดาว",
                    "effects": [{"en": "Increase ATK by 15%", "th": ""}],
                }
            },
        }
        apply_servant_override(payload, override, lang="th")
        self.assertEqual(payload["name"], "อาเธอเรีย เพนดราก้อน")
        self.assertEqual(payload["formatted"]["profile"]["name"], "อาเธอเรีย เพนดราก้อน")
        v0 = payload["formatted"]["slots"][0]["variantsByTier"]["0"]
        self.assertEqual(v0["cleanTitle"], "สกิล 1 (คาริสม่า B)")
        self.assertEqual(v0["cooldown"], "Cooldown 7-5 turns")
        self.assertEqual(v0["effects"][0], "เพิ่ม ATK 9-18%")
        self.assertEqual(payload["bondCEs"][0]["name"], "มงกุฎแห่งดวงดาว")
        self.assertEqual(payload["bondCEs"][0]["effects"][0], "Increase ATK by 15%")

    def test_apply_servant_override_forms_options_and_profile(self):
        payload = {
            "id": 800100,
            "name": "Mash Kyrielight",
            "formatted": {
                "profile": {
                    "name": "Mash Kyrielight",
                    "forms": [
                        {
                            "alignment": "Lawful-Good",
                            "subAttr": "Earth",
                            "gender": "Female",
                            "hits": ["Buster 1 Hit"],
                        }
                    ],
                },
                "slots": [
                    {
                        "slotKey": "np_1",
                        "variantsByTier": {
                            "0": {
                                "rawTitle": "Noble Phantasm",
                                "cleanTitle": "Noble Phantasm",
                                "metaLines": ["Arts Special"],
                                "forms": [
                                    {
                                        "name": "Lord Chaldeas",
                                        "metaLines": ["Arts Special"],
                                        "effects": ["Increase DEF"],
                                        "options": [
                                            {
                                                "name": "Rayproof Kyrielight",
                                                "metaLines": ["Buster AOE 5 Hits"],
                                                "effects": ["Remove Buffs"],
                                            }
                                        ],
                                    }
                                ],
                            }
                        },
                    }
                ],
            },
        }
        override = {
            "profile": {
                "forms": {
                    "0": {
                        "alignment": {"en": "Lawful-Good", "th": "เคร่งครัด-ดี"},
                        "subAttr": {"en": "Earth", "th": "โลก"},
                        "gender": {"en": "Female", "th": "หญิง"},
                        "hits": [{"en": "Buster 1 Hit", "th": "Buster 1 ฮิต"}],
                    }
                }
            },
            "slots": {
                "np_1": {
                    "0": {
                        "metaLines": [{"en": "Arts Special", "th": "Arts พิเศษ"}],
                        "forms": {
                            "0": {
                                "name": {"en": "Lord Chaldeas", "th": "ลอร์ด คาลเดียส"},
                                "metaLines": [{"en": "Arts Special", "th": "Arts พิเศษ"}],
                                "effects": [{"en": "Increase DEF", "th": "เพิ่ม DEF"}],
                                "options": {
                                    "0": {
                                        "name": {"en": "Rayproof Kyrielight", "th": "เรย์พรูฟ คิริเอไลท์"},
                                        "metaLines": [{"en": "Buster AOE 5 Hits", "th": "Buster โจมตีหมู่ 5 ฮิต"}],
                                        "effects": [{"en": "Remove Buffs", "th": "ลบบัฟ"}],
                                    }
                                },
                            }
                        },
                    }
                }
            },
        }
        apply_servant_override(payload, override, lang="th")
        pf = payload["formatted"]["profile"]["forms"][0]
        self.assertEqual(pf["alignment"], "เคร่งครัด-ดี")
        self.assertEqual(pf["hits"][0], "Buster 1 ฮิต")
        v0 = payload["formatted"]["slots"][0]["variantsByTier"]["0"]
        self.assertEqual(v0["metaLines"][0], "Arts พิเศษ")
        self.assertEqual(v0["forms"][0]["name"], "ลอร์ด คาลเดียส")
        self.assertEqual(v0["forms"][0]["options"][0]["name"], "เรย์พรูฟ คิริเอไลท์")
        self.assertEqual(v0["forms"][0]["options"][0]["effects"][0], "ลบบัฟ")

        from scripts.servant_info_converter.skill_formatter import _skill_name
        from scripts.servant_info_converter.np_formatter import _extract_single_np_data

        self.assertEqual(_skill_name({"name": "", "originalName": "カリスマ B"}), "カリスマ B")
        self.assertEqual(_skill_name({"name": "Charisma B", "originalName": "カリスマ B"}), "Charisma B")
        np_info = _extract_single_np_data(
            {"name": "", "originalName": "約束された勝利の剣", "card": "buster", "functions": []}
        )
        self.assertEqual(np_info["name"], "約束された勝利の剣")

    def test_export_all_servant_info_respects_lang(self):
        import json
        import tempfile
        from pathlib import Path
        from scripts.servant_info_converter.export_servant_info import export_all_servant_info

        mash_stub = {
            "id": 800100,
            "collectionNo": 1,
            "name": "Mash Kyrielight",
            "originalName": "マシュ・キリエライト",
            "className": "shielder",
            "type": "normal",
            "flag": "normal",
            "rarity": 4,
            "cost": 0,
            "hpBase": 2060,
            "hpMax": 11516,
            "atkBase": 1455,
            "atkMax": 7815,
            "cards": ["arts", "arts", "buster", "buster", "quick"],
            "hitsDistribution": {"buster": [1], "arts": [2], "quick": [2], "extra": [3]},
            "skills": [],
            "noblePhantasms": [],
            "classPassive": [],
            "appendPassive": [],
            "extraAssets": {},
            "ascensionAdd": {},
            "profile": {},
        }
        with tempfile.TemporaryDirectory() as tmp:
            res = export_all_servant_info([mash_stub], output_dir=tmp, lang="th")
            self.assertEqual(res["exported"], 1)
            out_data = json.loads((Path(tmp) / "800100.json").read_text(encoding="utf-8"))
            self.assertEqual(out_data["id"], 800100)

    def test_i18n_tool_helpers(self):
        from scripts import i18n_tool

        errors = []
        done, total = i18n_tool._count_leaf_strings("Deal {val}%", "สร้าง {typo}%", "np.test", errors)
        self.assertEqual((done, total), (1, 1))
        self.assertEqual(len(errors), 1)
        self.assertEqual(i18n_tool._count_leaf_strings("NONE", "", "buff.none", []), (0, 0))
        synced = i18n_tool._merge_sync(
            {"a": "One", "b": "Two", "flag": True},
            {"a": "หนึ่ง", "extra_th": "เพิ่ม", "flag": False},
        )
        self.assertEqual(synced, {"a": "หนึ่ง", "b": "", "flag": False, "extra_th": "เพิ่ม"})
        self.assertEqual(i18n_tool._merge_pair("Hello", {"en": "Old", "th": "สวัสดี"}, "th"), {"en": "Hello", "th": "สวัสดี"})

    def test_i18n_tool_hydrates_before_build_payload(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        from scripts import i18n_tool

        fake_svt = {
            "id": 999900,
            "collectionNo": 9999,
            "type": "normal",
            "name": "Test",
            "skills": [],
            "noblePhantasms": [],
        }
        fake_payload = {
            "id": 999900,
            "collectionNo": 9999,
            "name": "Test",
            "formatted": {"slots": [], "profile": {"forms": []}},
        }
        for cmd_name in ("cmd_preview", "cmd_extract"):
            events = []

            def _fake_hydrate(servants, skills, equips=None):
                events.append(("hydrate", list(servants), list(skills), list(equips) if equips is not None else None))

            def _fake_build(*args, **kwargs):
                events.append(("build", kwargs.get("lang")))
                return fake_payload

            with (
                tempfile.TemporaryDirectory() as tmp,
                patch.object(i18n_tool, "ROOT", Path(tmp)),
                patch.object(i18n_tool, "LOCALES_DIR", Path(tmp)),
                patch.object(
                    i18n_tool,
                    "_load_atlas_cache",
                    return_value=([fake_svt], {}, {1: {"id": 1}}, {"1": "CE"}),
                ),
                patch.object(i18n_tool, "hydrate_dynamic_registries", side_effect=_fake_hydrate),
                patch.object(i18n_tool, "build_servant_info_payload", side_effect=_fake_build),
            ):
                rc = getattr(i18n_tool, cmd_name)("th", "999900", Path(tmp))

            self.assertEqual(rc, 0, f"{cmd_name} failed")
            self.assertEqual([e[0] for e in events], ["hydrate", "build"], f"{cmd_name} call order wrong")
            self.assertEqual(events[0][3], [{"id": 1}], f"{cmd_name} did not pass equip values")

    def test_directory_locale_loading_and_duplicate_guard(self):
        import json
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            (base / "en").mkdir()
            (base / "th" / "servants").mkdir(parents=True)
            (base / "ja" / "servants").mkdir(parents=True)
            (base / "dup").mkdir()

            (base / "en" / "buffs.json").write_text(json.dumps({"buff_templates": {"upAtk": "Increase ATK"}}), encoding="utf-8")
            (base / "en" / "targets.json").write_text(json.dumps({"targets": {"self": "for self"}}), encoding="utf-8")
            (base / "th" / "buffs.json").write_text(json.dumps({"buff_templates": {"upAtk": "เพิ่ม ATK"}}), encoding="utf-8")
            # Subdir override file must not be merged into top-level locale sections
            (base / "th" / "servants" / "800100.json").write_text(json.dumps({"name": "มาชู"}), encoding="utf-8")
            # Single-file fallback works even when <lang>/servants/ exists
            (base / "ja.json").write_text(json.dumps({"buff_templates": {"upAtk": "攻撃力アップ"}}), encoding="utf-8")
            (base / "ja" / "servants" / "800100.json").write_text(json.dumps({"name": "マシュ"}), encoding="utf-8")

            th = load_locale("th", locales_dir=base)
            self.assertEqual(th.section("buff_templates")["upAtk"], "เพิ่ม ATK")
            self.assertEqual(th.section("targets")["self"], "for self")
            self.assertNotIn("name", th.data)

            ja = load_locale("ja", locales_dir=base)
            self.assertEqual(ja.section("buff_templates")["upAtk"], "攻撃力アップ")

            (base / "dup" / "a.json").write_text(json.dumps({"phrases": {"x": "1"}}), encoding="utf-8")
            (base / "dup" / "b.json").write_text(json.dumps({"phrases": {"y": "2"}}), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_locale_data("dup", locales_dir=base)

    def test_native_th_grammar_and_zero_regex(self):
        from pathlib import Path
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_function
        from scripts.servant_info_converter.utils import apply_card_prefix

        # Guarantee zero regex usage across the entire converter package
        conv_dir = Path(__file__).resolve().parent / "servant_info_converter"
        for py_file in sorted(conv_dir.glob("*.py")):
            src = py_file.read_text(encoding="utf-8")
            self.assertNotIn("import re", src, f"Regex import found in {py_file.name}")

        with use_locale("th"):
            # Stat buff -> ของ + target before value
            self.assertEqual(
                fmt_function({
                    "funcId": 1, "funcType": "addState", "funcTargetType": "ptAll",
                    "buffs": [{"id": 146, "type": "upDefence", "icon": "https://x/bufficon_301.png"}],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 150}, {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}],
                }),
                "เพิ่มพลังป้องกัน {{icon:bufficon_301}} ของพันธมิตรทั้งหมด 15-20% (3 เทิร์น)",
            )
            # Apply state -> ให้ + target before duration
            self.assertEqual(
                fmt_function({
                    "funcId": 2, "funcType": "addState", "funcTargetType": "ptOne",
                    "buffs": [{"id": 155, "type": "invincible", "icon": "https://x/bufficon_311.png"}],
                    "svals": [{"Rate": 1000, "Turn": 1, "Count": -1}],
                }),
                "มอบสถานะอมตะ {{icon:bufficon_311}} ให้พันธมิตรหนึ่งคน (1 เทิร์น)",
            )
            # Inflict debuff -> ติดสถานะ + ใส่ + unit หน่วย
            self.assertEqual(
                fmt_function({
                    "funcId": 3, "funcType": "addState", "funcTargetType": "enemy",
                    "buffs": [{"id": 124, "type": "reduceHp", "name": "Poison", "icon": "https://x/bufficon_500.png", "vals": [{"id": 3011}]}],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 300}, {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 500}],
                }),
                "ติดสถานะพิษ {{icon:bufficon_500}} ใส่ศัตรูหนึ่งตัว 300-500 หน่วย (3 เทิร์น)",
            )
            # Dual-clause NP drain preserves both targets natively
            self.assertEqual(
                fmt_function({
                    "funcId": 4, "funcType": "gainNpFromTargets", "funcTargetType": "self",
                    "svals": [
                        {"Rate": 1000, "Value": 2000, "DependFunc": {"funcType": "lossNp", "funcTargetType": "ptOther"}, "DependFuncVals": {"Value": 2000, "Value2": 2000}},
                        {"Rate": 1000, "Value": 3000, "DependFunc": {"funcType": "lossNp", "funcTargetType": "ptOther"}, "DependFuncVals": {"Value": 3000, "Value2": 3000}},
                    ],
                }),
                "ลด NP ของพันธมิตรทั้งหมดยกเว้นตนเอง 20-30% และเพิ่ม NP ของตนเอง 20-30% ตามจำนวนที่ลดลง",
            )
            # Triggered inner effect + native Thai timing phrase
            inner_ctx = FetchContext(
                fetch_inner_skill=lambda sid: {
                    "id": 999999,
                    "functions": [{
                        "funcId": 10, "funcType": "addState", "funcTargetType": "enemy",
                        "buffs": [{"id": 124, "type": "reduceHp", "name": "Poison", "icon": "https://x/bufficon_500.png", "vals": [{"id": 3011}]}],
                        "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 300}, {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 500}],
                    }],
                } if sid == 999999 else None
            )
            self.assertEqual(
                fmt_function({
                    "funcId": 5, "funcType": "addState", "funcTargetType": "self",
                    "buffs": [{"id": 500, "type": "attackAfterFunction", "icon": "https://x/bufficon_528.png"}],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 999999, "Value2": 1}, {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 999999, "Value2": 2}],
                }, ctx=inner_ctx),
                'มอบสถานะ {{icon:bufficon_528}} "ติดสถานะพิษ {{icon:bufficon_500}} ใส่ศัตรูหนึ่งตัว 300-500 หน่วย (3 เทิร์น)" หลังโจมตี ให้ตนเอง (3 เทิร์น)',
            )
            # Thai card/trait prefixes in apply_card_prefix
            self.assertEqual(
                apply_card_prefix("upStarweight", "เพิ่มอัตราการดึงดูดดาวคริติคอล {val}", "Buster "),
                "เพิ่มอัตราการดึงดูดดาวคริติคอลการ์ด Buster {val}",
            )
            self.assertEqual(
                apply_card_prefix("upGrantstate", "เพิ่มอัตราสำเร็จดีบัฟ {val}", "Buff "),
                "เพิ่มอัตราสำเร็จบัฟ {val}",
            )
            self.assertEqual(
                apply_card_prefix("downDefencecommandall", "ลดความต้านทานการ์ด {val}", "Critical "),
                "ลดความต้านทานการโจมตีคริติคอล {val}",
            )

    def test_named_selfturn_buff_uses_apply_not_inflict(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_function

        ctx = FetchContext(
            fetch_inner_skill=lambda sid: {
                "id": 999998,
                "functions": [{
                    "funcId": 11, "funcType": "addState", "funcTargetType": "self",
                    "buffs": [{"id": 100, "type": "addMaxhp", "icon": "https://x/bufficon_330.png"}],
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 2000}, {"Rate": 1000, "Turn": -1, "Count": -1, "Value": 3000}],
                }],
            } if sid == 999998 else None
        )
        fn = {
            "funcId": 6, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 200, "type": "selfturnendFunction", "name": "Infinite Growth", "icon": "https://x/bufficon_343.png", "vals": [{"id": 3004}]}],
            "svals": [
                {"Rate": 1000, "Turn": 10, "Count": -1, "Value": 999998, "Value2": 1},
                {"Rate": 1000, "Turn": 10, "Count": -1, "Value": 999998, "Value2": 2},
            ],
        }
        with use_locale("en"):
            self.assertEqual(
                fmt_function(fn, ctx=ctx),
                'Apply [Infinite Growth] {{icon:bufficon_343}} <Apply a state that "Increase Max HP {{icon:bufficon_330}} by 2000-3000 for yourself" at turn end> (10 turns) for yourself',
            )
        with use_locale("th"):
            self.assertEqual(
                fmt_function(fn, ctx=ctx),
                'มอบสถานะ [การเติบโตไร้ขีดจำกัด] {{icon:bufficon_343}} <มอบสถานะ "เพิ่ม HP สูงสุด {{icon:bufficon_330}} ของตนเอง 2000-3000 หน่วย" เมื่อจบเทิร์น> ให้ตนเอง (10 เทิร์น)',
            )

    def test_tagged_buff_trait_priority_and_new_traits(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_function

        def ctx_for(referenced, freq=None, **extra):
            return FetchContext(
                referenced_traits=set(referenced),
                buff_trait_freq=freq or {},
                **extra,
            )

        def buff_fn(buff_type, vals, icon=None, ck_op=None):
            buff = {"id": 1, "type": buff_type, "vals": [{"id": v} for v in vals]}
            if icon:
                buff["icon"] = icon
            if ck_op:
                buff["ckOpIndv"] = [{"id": t} for t in ck_op]
            return {
                "funcId": 1, "funcType": "addState", "funcTargetType": "self",
                "buffs": [buff],
                "svals": [
                    {"Rate": 1000, "Turn": -1, "Count": -1, "Value": 2000},
                    {"Rate": 1000, "Turn": -1, "Count": -1, "Value": 3000},
                ],
            }

        # addMaxhp carries both 2387 (Infinite Growth) and 2386 (Growth); the most
        # specific (lowest buff frequency) trait 2386 wins.
        add_maxhp = buff_fn("addMaxhp", [3004, 2387, 2386], icon="https://x/bufficon_330.png")
        add_maxhp_ctx = ctx_for({2386, 2387}, {2387: 2, 2386: 1})
        with use_locale("en"):
            out = fmt_function(add_maxhp, ctx=add_maxhp_ctx)
            self.assertIn("Increase Max HP with [Growth]", out)
            self.assertNotIn("[Infinite Growth]", out)
        with use_locale("th"):
            out = fmt_function(add_maxhp, ctx=add_maxhp_ctx)
            self.assertIn("เพิ่ม HP สูงสุด พร้อม [การเติบโต]", out)
            self.assertNotIn("[การเติบโตไร้ขีดจำกัด]", out)

        # upToleranceSubstate carries only 2387 -> Infinite Growth.
        tol = buff_fn("upToleranceSubstate", [3004, 2387], icon="https://x/bufficon_348.png")
        tol_ctx = ctx_for({2387})
        with use_locale("en"):
            self.assertIn("with [Infinite Growth]", fmt_function(tol, ctx=tol_ctx))
        with use_locale("th"):
            self.assertIn("พร้อม [การเติบโตไร้ขีดจำกัด]", fmt_function(tol, ctx=tol_ctx))

        # upSpecialdefence carries 2664: keep [NP] / ต่อโฮกุ and add the tagged trait.
        spec = buff_fn("upSpecialdefence", [3004, 2664], icon="https://x/bufficon_334.png", ck_op=[4007])
        spec_ctx = ctx_for({2664})
        with use_locale("en"):
            out = fmt_function(spec, ctx=spec_ctx)
            self.assertIn("[NP]", out)
            self.assertIn("with [NP Damage Resistance [Growth]]", out)
        with use_locale("th"):
            out = fmt_function(spec, ctx=spec_ctx)
            self.assertIn("ต่อโฮกุ", out)
            self.assertIn("พร้อม [ต้านทานความเสียหายโฮกุ [การเติบโต]]", out)

        # upCriticaldamage carries 2874 -> Enshrined Deity's Anger.
        crit = buff_fn("upCriticaldamage", [3004, 2874], icon="https://x/bufficon_324.png")
        crit_ctx = ctx_for({2874})
        with use_locale("en"):
            self.assertIn("with [Enshrined Deity's Anger]", fmt_function(crit, ctx=crit_ctx))
        with use_locale("th"):
            self.assertIn("พร้อม [ความพิโรธของเทพผู้สถิต]", fmt_function(crit, ctx=crit_ctx))

        # Regression: 2911 (regainStar on Aoko) stays EN "Normal Aoko Buff" and TH "บัฟอาโอโกะ (ปกติ)".
        star = buff_fn("regainStar", [3004, 3081, 2911], icon="https://x/bufficon_320.png")
        star_ctx = ctx_for({2911})
        with use_locale("en"):
            self.assertEqual(
                fmt_function(star, ctx=star_ctx),
                "Gain Critical Stars each turn with [Normal Aoko Buff] {{icon:bufficon_320}} by 2000-3000 for yourself",
            )
        with use_locale("th"):
            self.assertEqual(
                fmt_function(star, ctx=star_ctx),
                "ได้รับดาวคริติคอลทุกเทิร์น พร้อม [บัฟอาโอโกะ (ปกติ)] {{icon:bufficon_320}} ของตนเอง 2000-3000 ดวง",
            )

    def test_dynamic_trait_graph_excludes_outer_for_unknown_ids(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import (
            _pick_buff_bracket_tag,
            build_servant_trait_graph,
        )

        inner_skill = {
            "id": 999001,
            "functions": [
                {
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "traitVals": [{"id": 2998}, {"id": 10998}],
                    "buffs": [{"type": "upCriticaldamage", "vals": [{"id": 3004}, {"id": 10998}, {"id": 2998}]}],
                    "svals": [{"Rate": 1000, "Value": 2000}],
                }
            ],
        }
        outer_fn = {
            "funcId": 1,
            "funcType": "addState",
            "funcTargetType": "self",
            "traitVals": [{"id": 10998}],
            "buffs": [{"type": "gutsFunction", "vals": [{"id": 3004}, {"id": 10998}]}],
            "svals": [{"Rate": 1000, "Value": 999001}],
        }
        svt_data = {"id": 9999999, "skills": [{"id": 9999998, "functions": [outer_fn]}]}

        def fetch_inner(iid):
            return inner_skill if str(iid) == "999001" else None

        referenced, freq = build_servant_trait_graph(svt_data, fetch_inner)
        self.assertIn(10998, referenced)
        self.assertIn(2998, referenced)
        self.assertEqual(freq.get(2998), 1)

        loc = register_locale_data(
            "future_traits",
            {"traits": {"2998": "Future Inner", "10998": "Future Outer"}},
        )
        with use_locale(loc):
            ctx = FetchContext(
                svt_data=svt_data,
                fetch_inner_skill=fetch_inner,
                outer_trait_ids={10998},
            )
            tag = _pick_buff_bracket_tag(
                {"type": "upCriticaldamage", "vals": [{"id": 3004}, {"id": 10998}, {"id": 2998}]},
                ctx,
            )
            self.assertEqual(tag, "Future Inner")
            # Only the outer trait present -> nothing surfaces inside.
            self.assertIsNone(
                _pick_buff_bracket_tag(
                    {"type": "upCriticaldamage", "vals": [{"id": 3004}, {"id": 10998}]},
                    ctx,
                )
            )

    def test_build_servant_trait_graph_ignores_non_trigger_values(self):
        from scripts.servant_info_converter.function_formatter import build_servant_trait_graph

        svt_data = {
            "id": 9000001,
            "skills": [
                {
                    "id": 9000000,
                    "functions": [
                        {
                            "funcType": "addState",
                            "funcTargetType": "self",
                            "buffs": [{"type": "upCommandatk", "vals": [{"id": 3004}]}],
                            "svals": [
                                {"Rate": 1000, "Value": 100},
                                {"Rate": 1000, "Value": 1000},
                                {"Rate": 1000, "Value": 2501500},
                            ],
                        },
                        {
                            "funcType": "addState",
                            "funcTargetType": "self",
                            "buffs": [{"type": "selfturnendFunction", "vals": [{"id": 3004}]}],
                            "svals": [{"Rate": 1000, "Value": 900001}],
                        },
                        {
                            "funcType": "addState",
                            "funcTargetType": "self",
                            "buffs": [{"type": "upCommandatk", "vals": [{"id": 3004}]}],
                            "svals": [{"Rate": 1000, "SkillID": 900002, "Value": 100}],
                        },
                    ],
                }
            ],
        }

        calls = []

        def fetch_inner(iid):
            calls.append(iid)
            return None

        build_servant_trait_graph(svt_data, fetch_inner)
        self.assertEqual(sorted(calls), [900001, 900002])

    def test_dynamic_battle_point_max_phase(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_function

        svt_data = {
            "id": 9999999,
            "battlePoints": [
                {"id": 9999999, "phases": [{"phase": p} for p in range(8)]},
            ],
        }
        ctx = FetchContext(svt_data=svt_data)

        def bp_fn(level):
            return {
                "funcId": 1,
                "funcType": "addState",
                "funcTargetType": "self",
                "buffs": [{"type": "upAtk", "vals": [{"id": 3004}]}],
                "svals": [
                    {
                        "Rate": 1000,
                        "Turn": 3,
                        "Count": -1,
                        "Value": 300,
                        "CheckBattlePointPhaseRange": [
                            {"battlePointId": 9999999, "range": [f"{level}<="]}
                        ],
                    },
                    {
                        "Rate": 1000,
                        "Turn": 3,
                        "Count": -1,
                        "Value": 500,
                        "CheckBattlePointPhaseRange": [
                            {"battlePointId": 9999999, "range": [f"{level}<="]}
                        ],
                    },
                ],
            }

        with use_locale("en"):
            top = fmt_function(bp_fn(7), ctx=ctx)
            mid = fmt_function(bp_fn(5), ctx=ctx)
        self.assertIn("When Battle Point Level is 7,", top)
        self.assertIn("When Battle Point Level is 5 or higher,", mid)

    def test_hydrate_dynamic_registries_future_ids(self):
        from scripts.servant_info_converter.utils import (
            FIELD_TRAITS,
            TRAIT_ICON_MAP,
            hydrate_dynamic_registries,
        )

        field_before = set(FIELD_TRAITS)
        icon_before = dict(TRAIT_ICON_MAP)
        try:
            servant = {
                "id": 9999999,
                "skills": [
                    {
                        "id": 1,
                        "functions": [
                            {
                                "funcType": "addState",
                                "funcTargetType": "fieldOther",
                                "buffs": [{"type": "fieldIndividuality", "vals": [{"id": 2997}]}],
                                "svals": [{"Rate": 1000, "Value": 1}],
                            },
                            {
                                "funcType": "addState",
                                "funcTargetType": "self",
                                "buffs": [
                                    {
                                        "type": "addIndividuality",
                                        "icon": "https://x/bufficon_999.png",
                                        "vals": [{"id": 10997}],
                                    }
                                ],
                                "svals": [{"Rate": 1000, "Value": 10997}],
                            },
                            {
                                "funcType": "addState",
                                "funcTargetType": "self",
                                "buffs": [
                                    {
                                        "type": "addIndividuality",
                                        "icon": "https://x/bufficon_998.png",
                                        "vals": [{"id": 9999}],
                                    }
                                ],
                                "svals": [{"Rate": 1000, "Value": 0}],
                            },
                            {
                                "funcType": "addState",
                                "funcTargetType": "self",
                                "buffs": [
                                    {
                                        "type": "addIndividuality",
                                        "icon": "https://x/bufficon_997.png",
                                        "vals": [{"id": 9999}],
                                    }
                                ],
                                "svals": [{"Rate": 1000, "Value": 9999}],
                            },
                        ],
                    }
                ],
            }
            hydrate_dynamic_registries([servant])
            self.assertIn(2997, FIELD_TRAITS)
            self.assertEqual(TRAIT_ICON_MAP.get(10997), "bufficon_999")
            self.assertNotIn(0, TRAIT_ICON_MAP)
            self.assertNotIn(9999, TRAIT_ICON_MAP)
        finally:
            FIELD_TRAITS.clear()
            FIELD_TRAITS.update(field_before)
            TRAIT_ICON_MAP.clear()
            TRAIT_ICON_MAP.update(icon_before)

    def test_hydrate_stackable_traits_and_unique_stem_icons(self):
        from scripts.servant_info_converter.utils import (
            STACKABLE_TRAITS,
            TRAIT_ICON_MAP,
            hydrate_dynamic_registries,
        )

        icon_before = dict(TRAIT_ICON_MAP)
        stack_before = set(STACKABLE_TRAITS)
        try:
            hydrate_dynamic_registries([_synthetic_stack_servant()])
            self.assertEqual(TRAIT_ICON_MAP.get(2991), "bufficon_901")
            self.assertEqual(TRAIT_ICON_MAP.get(2992), "bufficon_902")
            self.assertNotIn(2993, TRAIT_ICON_MAP)
            self.assertIn(2991, STACKABLE_TRAITS)
            self.assertIn(2994, STACKABLE_TRAITS)
            self.assertNotIn(2993, STACKABLE_TRAITS)
            # Innate servant traits and field traits are never stackable counters.
            self.assertNotIn(2995, STACKABLE_TRAITS)
            self.assertNotIn(10010, STACKABLE_TRAITS)
            self.assertNotIn(2996, STACKABLE_TRAITS)
            self.assertNotIn(2039, STACKABLE_TRAITS)
            # Engine (non-custom) repeated grants are never counters.
            self.assertNotIn(4004, STACKABLE_TRAITS)
        finally:
            TRAIT_ICON_MAP.clear()
            TRAIT_ICON_MAP.update(icon_before)
            STACKABLE_TRAITS.clear()
            STACKABLE_TRAITS.update(stack_before)

    def test_counted_stack_and_status_icon_rendering(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import _fmt_trigger_phrase, fmt_function
        from scripts.servant_info_converter.np_formatter import fmt_np_function
        from scripts.servant_info_converter.utils import (
            STACKABLE_TRAITS,
            TRAIT_ICON_MAP,
            TRIGGER_INFO,
            hydrate_dynamic_registries,
        )

        icon_before = dict(TRAIT_ICON_MAP)
        stack_before = set(STACKABLE_TRAITS)

        def indiv(name, icon, tid, **svals):
            sval = {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 9999}
            sval.update(svals)
            return {
                "funcId": 1,
                "funcType": "addState",
                "funcTargetType": "self",
                "buffs": [
                    {
                        "id": 1,
                        "type": "addIndividuality",
                        "name": name,
                        "icon": f"https://x/{icon}.png",
                        "vals": [{"id": tid}],
                    }
                ],
                "svals": [sval],
            }

        inner = {
            "id": 888888,
            "functions": [
                {
                    "funcId": 1,
                    "funcType": "subState",
                    "funcTargetType": "self",
                    "traitVals": [{"id": 2991, "name": "synthetic"}],
                    "svals": [{"Rate": 1000, "Count": 1, "Value": 1}],
                },
                {
                    "funcId": 2,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 3, "type": "upAtk", "icon": "https://x/bufficon_300.png", "vals": [{"id": 3004}]}],
                    "svals": [{"Rate": 1000, "Turn": 3, "Value": 100}],
                },
            ],
        }
        gain_inner = {
            "id": 888889,
            "functions": [
                {
                    "funcId": 1,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [
                        {
                            "id": 1,
                            "type": "addIndividuality",
                            "name": "Synthetic Stack",
                            "icon": "https://x/bufficon_901.png",
                            "vals": [{"id": 2991}],
                        }
                    ],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 9999, "SameBuffLimitNum": 20}],
                },
                {
                    "funcId": 2,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [
                        {
                            "id": 1,
                            "type": "addIndividuality",
                            "name": "Synthetic Stack",
                            "icon": "https://x/bufficon_901.png",
                            "vals": [{"id": 2991}],
                        }
                    ],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 9999, "SameBuffLimitNum": 20}],
                },
            ],
        }
        inner_by_id = {888888: inner, 888889: gain_inner}
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_by_id.get(sid))
        consume_fn = {
            "funcId": 9,
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [
                {
                    "id": 9,
                    "type": "selfturnendFunction",
                    "name": "Synthetic Inner",
                    "icon": "https://x/bufficon_999.png",
                    "ckSelfIndv": [{"id": 4004, "negative": True}],
                    "vals": [{"id": 3004}],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 888888, "Value2": 1}],
        }
        sub_fn = {
            "funcId": 5,
            "funcType": "subState",
            "funcTargetType": "self",
            "traitVals": [{"id": 2991, "name": "synthetic"}],
            "svals": [{"Rate": 1000, "Count": 1, "Value": 0, "Value2": 0}],
        }
        sub_count_fn = {
            "funcId": 6,
            "funcType": "subState",
            "funcTargetType": "self",
            "traitVals": [{"id": 2991, "name": "synthetic"}],
            "svals": [{"Rate": 1000, "Count": 1, "Value": 10, "Value2": 0}],
        }
        gain_fn = {
            "funcId": 10,
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [
                {
                    "id": 10,
                    "type": "selfturnendFunction",
                    "icon": "https://x/bufficon_999.png",
                    "vals": [{"id": 3004}],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 888889, "Value2": 1}],
        }
        try:
            hydrate_dynamic_registries([_synthetic_stack_servant()])
            with use_locale("en"):
                multi = fmt_function(indiv("Synthetic Stack", "bufficon_901", 2991, SameBuffLimitNum=5), ctx=ctx)
                single = fmt_function(indiv("Synthetic Stack", "bufficon_901", 2991), ctx=ctx)
                risky = fmt_function(indiv("Synthetic Stack", "bufficon_901", 2991, Rate=800, UnSubState=1), ctx=ctx)
                binary = fmt_function(indiv("Binary State", "bufficon_903", 2993), ctx=ctx)
                consume = fmt_function(consume_fn, ctx=ctx)
                substate = fmt_function(sub_fn, ctx=ctx)
                substate_counted = fmt_function(sub_count_fn, ctx=ctx)
                np_substate = fmt_np_function(sub_fn)
                np_substate_counted = fmt_np_function(sub_count_fn)
                gain = fmt_function(gain_fn, ctx=ctx)
            self.assertIn("Apply 1 [Synthetic Stack] {{icon:bufficon_901}} (3 turns, Max 5 stacks)", multi)
            self.assertIn("Apply 1 [Synthetic Stack] {{icon:bufficon_901}} (3 turns)", single)
            self.assertNotIn("Max", single)
            self.assertNotIn("Chance", single)
            # Probabilistic + unremovable single-stack buff keeps its metadata.
            self.assertIn("80% Chance to", risky)
            self.assertIn("Apply 1 [Synthetic Stack] {{icon:bufficon_901}}", risky)
            self.assertIn("<unable to remove>", risky)
            self.assertNotIn("Apply 1", binary)
            self.assertIn("consume 1 [2991:synthetic] {{icon:bufficon_901}}", consume)
            self.assertIn("Remove [2991:synthetic] {{icon:bufficon_901}}", substate)
            self.assertIn("Remove 10 [2991:synthetic] {{icon:bufficon_901}}", substate_counted)
            self.assertNotIn("Remove 10", substate)
            # Value2-only (newest-first) and Value-only (oldest-first) NP counts.
            self.assertIn("Remove [2991:synthetic] {{icon:bufficon_901}}", np_substate)
            self.assertIn("Remove 10 [2991:synthetic] {{icon:bufficon_901}}", np_substate_counted)
            # EN repeated-stack gain each turn carries the stack cap.
            self.assertIn("Gain 2 [Synthetic Stack] {{icon:bufficon_901}} (Max 20 stacks) each turn", gain)
            with use_locale("th"):
                th_multi = fmt_function(indiv("Synthetic Stack", "bufficon_901", 2991, SameBuffLimitNum=5), ctx=ctx)
                th_binary = fmt_function(indiv("Binary State", "bufficon_903", 2993), ctx=ctx)
                th_consume = fmt_function(consume_fn, ctx=ctx)
                th_substate = fmt_function(sub_fn, ctx=ctx)
                th_substate_counted = fmt_function(sub_count_fn, ctx=ctx)
                th_np_substate = fmt_np_function(sub_fn)
                th_np_substate_counted = fmt_np_function(sub_count_fn)
                th_neg = _fmt_trigger_phrase(
                    {"type": "damageFunction", "ckSelfIndv": [{"id": 2997, "name": "syntheticNeg", "negative": True}]},
                    TRIGGER_INFO.get("damageFunction"),
                )
            self.assertIn("มอบสถานะ [Synthetic Stack] {{icon:bufficon_901}} 1 ขั้น", th_multi)
            self.assertIn("สูงสุด 5 ขั้น", th_multi)
            self.assertLess(th_multi.index("{{icon:bufficon_901}}"), th_multi.index("1 ขั้น"))
            self.assertNotIn("1 ขั้น", th_binary)
            self.assertIn("ใช้ [2991:synthetic] {{icon:bufficon_901}} 1 ขั้น", th_consume)
            self.assertIn("ลบล้าง [2991:synthetic] {{icon:bufficon_901}}", th_substate)
            self.assertIn("ลบล้าง [2991:synthetic] {{icon:bufficon_901}} ของตนเอง 10 ขั้น", th_substate_counted)
            self.assertNotIn("10 อัน", th_substate)
            self.assertIn("ลบล้าง [2991:synthetic] {{icon:bufficon_901}}", th_np_substate)
            self.assertIn("ลบล้าง [2991:synthetic] {{icon:bufficon_901}} ของตนเอง 10 ขั้น", th_np_substate_counted)
            # Negative trigger traits keep exactly one bracket pair.
            self.assertIn("เมื่อได้รับความเสียหายขณะมีสถานะ [ไม่ใช่ ", th_neg)
            for out in (
                multi, single, risky, binary, consume, substate, gain,
                substate_counted, np_substate, np_substate_counted,
                th_multi, th_binary, th_consume, th_substate, th_neg,
                th_substate_counted, th_np_substate, th_np_substate_counted,
            ):
                self.assertNotIn("{{icon:bufficon_901}} {{icon:bufficon_901}}", out)
                self.assertNotIn("[[", out)
                self.assertNotIn("]]", out)
        finally:
            TRAIT_ICON_MAP.clear()
            TRAIT_ICON_MAP.update(icon_before)
            STACKABLE_TRAITS.clear()
            STACKABLE_TRAITS.update(stack_before)

    def test_profile_gender_labels_and_caenis_filter(self):
        from scripts.servant_info_converter.utils import GENDER_LABELS, fmt_gender_blocks, fmt_trait_by_asc

        caenis = {
            "traits": [
                {"id": 3, "name": "genderUnknown"},
                {"id": 2615, "name": "genderCaenisServant"},
            ]
        }
        female = {"traits": [{"id": 2, "name": "genderFemale"}]}
        with use_locale("en"):
            self.assertEqual(fmt_trait_by_asc(caenis, "gender", GENDER_LABELS), "Unknown")
            self.assertEqual(fmt_gender_blocks(caenis), ["Gender: Unknown"])
            self.assertEqual(fmt_trait_by_asc(female, "gender", GENDER_LABELS), "Female")
        with use_locale("th"):
            self.assertEqual(fmt_trait_by_asc(caenis, "gender", GENDER_LABELS), "ไม่ระบุ")
            self.assertEqual(fmt_gender_blocks(caenis), ["Gender: ไม่ระบุ"])
            self.assertEqual(fmt_trait_by_asc(female, "gender", GENDER_LABELS), "หญิง")

    def test_join_inline_clauses_locale_aware(self):
        en = load_locale("en")
        th = load_locale("th")
        self.assertEqual(en.join_inline_clauses(["Increase ATK", "Increase DEF"]), "Increase ATK & Increase DEF")
        self.assertEqual(en.join_inline_clauses(["solo"]), "solo")
        self.assertEqual(en.join_inline_clauses([]), "")
        # Thai clause starting with a Thai letter: separator with no trailing space
        self.assertEqual(th.join_inline_clauses(["เพิ่ม ATK", "เพิ่ม DEF"]), "เพิ่ม ATK และเพิ่ม DEF")
        # Bracket / ASCII-starting clause: separator with a trailing space
        self.assertEqual(
            th.join_inline_clauses(["เพิ่ม ATK", "[ได้รับดาวคริติคอลทุกเทิร์น]"]),
            "เพิ่ม ATK และ [ได้รับดาวคริติคอลทุกเทิร์น]",
        )
        self.assertEqual(th.join_inline_clauses(["เพิ่ม ATK", "NP"]), "เพิ่ม ATK และ NP")

    def test_normalize_thai_latin_spacing(self):
        from scripts.servant_info_converter.locale import normalize_thai_latin_spacing

        self.assertEqual(
            normalize_thai_latin_spacing("เปลี่ยนExtra Attackให้โจมตีศัตรูทั้งหมด"),
            "เปลี่ยน Extra Attack ให้โจมตีศัตรูทั้งหมด",
        )
        self.assertEqual(
            normalize_thai_latin_spacing("ขณะมีสถานะCait Cú Cerpriestess อยู่ในสนาม"),
            "ขณะมีสถานะ Cait Cú Cerpriestess อยู่ในสนาม",
        )
        self.assertEqual(normalize_thai_latin_spacing("{{icon:bufficon_521}}{val}"), "{{icon:bufficon_521}}{val}")
        self.assertEqual(normalize_thai_latin_spacing("ติดสถานะพิษ 500 หน่วย"), "ติดสถานะพิษ 500 หน่วย")

    def test_deadattack_function_localized(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_function

        inner = {
            "id": 999901,
            "functions": [{
                "funcId": 1, "funcType": "addState", "funcTargetType": "self",
                "buffs": [{"id": 1, "type": "addIndividuality", "name": "", "icon": "", "vals": [{"id": 2827}]}],
                "svals": [{"Rate": 1000, "Turn": 5, "Count": -1}],
            }],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner if str(sid) == "999901" else None)
        fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 2, "type": "deadattackFunction", "name": "", "icon": ""}],
            "svals": [
                {"Rate": 1000, "Turn": -1, "Count": -1, "SkillID": 999901},
                {"Rate": 1000, "Turn": -1, "Count": -1, "SkillID": 999901},
            ],
        }
        with use_locale("en"):
            out = fmt_function(fn, ctx=ctx)
            self.assertIn("when defeating an enemy", out)
            self.assertIn("[Likes!]", out)
        with use_locale("th"):
            out = fmt_function(fn, ctx=ctx)
            self.assertIn("เมื่อกำจัดศัตรูได้", out)
            self.assertIn("[ถูกใจ!]", out)
        self.assertNotIn("unknown buff type", out.lower())

    def test_ailment_curse_fallback_localized(self):
        from scripts.servant_info_converter.function_formatter import _CoreCtx, _handle_selfturnend, fmt_function

        reduce_hp = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "enemy",
            "buffs": [{"id": 1, "type": "reduceHp", "name": "Curse", "icon": "", "vals": [{"id": 2729}, {"id": 3005}]}],
            "svals": [
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 500},
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 800},
            ],
        }
        with use_locale("th"):
            out = fmt_function(reduce_hp)
            self.assertIn("คำสาป", out)
            self.assertNotIn("Curse", out)

            s_fn = {"buffs": [{"id": 1, "type": "selfturnendFunction", "name": "Curse", "vals": []}]}
            sv0 = {"Turn": 3, "Count": -1}
            core = _CoreCtx(
                fn=s_fn, sv0=sv0, sv9=sv0, svals=[sv0, sv0], func_type="addState",
                target_type="enemy", target_key="enemy", target="for one enemy",
                tvals=[], cond_str="", on_field_str="",
            )
            out = _handle_selfturnend(core)
            self.assertIn("คำสาป", out)
            self.assertNotIn("Curse", out)

    def test_new_traits_2501300_2835_2615(self):
        from scripts.servant_info_converter.utils import apply_tvals_target, fmt_trait_name

        with use_locale("en"):
            self.assertEqual(fmt_trait_name({"id": 2501300}), "Wandjina")
            self.assertEqual(fmt_trait_name({"id": 2615}), "Caenis")
            self.assertEqual(
                apply_tvals_target("for one enemy", [{"id": 2835, "negative": True}]),
                "for one [not Immune to Pigify] enemy",
            )
        with use_locale("th"):
            self.assertEqual(fmt_trait_name({"id": 2501300}), "Wandjina")
            self.assertEqual(fmt_trait_name({"id": 2615}), "ไคนิส")
            self.assertEqual(fmt_trait_name({"id": 2835}), "ภูมิคุ้มกันกลายเป็นหมู")
            self.assertEqual(
                apply_tvals_target("for one enemy", [{"id": 2835, "negative": True}]),
                "for one [ที่ไม่มีภูมิคุ้มกันกลายเป็นหมู] enemy",
            )

    def test_transform_form_names_localized_with_same_name_guard(self):
        from scripts.servant_info_converter.export_servant_info import (
            build_servant_info_payload,
            build_svt_by_id,
        )
        from scripts.servant_info_converter.function_formatter import fmt_function
        from scripts.test_servant_info_converter import _make_transform_pair

        def form_labels(payload):
            slots = {s["slotKey"]: s for s in payload["formatted"]["slots"]}
            return {
                key: [f["label"] for f in slots[key]["variantsByTier"][0]["forms"]]
                for key in ("skill_1", "np_1")
                if key in slots
            }

        # Same-name transform (Flora): distinct locale labels distinguish the two
        # forms, while the shared Atlas name keeps changeName False on both.
        main_svt, trans_svt = _make_transform_pair()
        flora = dict(main_svt, id=1002000, collectionNo=464, name="Flora", originalName="フローラ", relateId={"transform": [1002100]})
        flora2 = dict(trans_svt, id=1002100, collectionNo=0, name="Flora", originalName="フローラ")
        flora_by_id = build_svt_by_id([flora, flora2])
        for lang, normal, garden in (
            ("en", "Flora (Normal)", "Flora (Underworld Garden)"),
            ("th", "ฟลอรา (ปกติ)", "ฟลอรา (สวนดอกไม้ยมโลก)"),
        ):
            with use_locale(lang):
                payload = build_servant_info_payload(flora, svt_by_id=flora_by_id, skill_by_id={})
            labels = form_labels(payload)
            self.assertEqual(labels["skill_1"], [f"If {normal}", f"If {garden}"])
            self.assertEqual(labels["np_1"], [f"If {normal}", f"If {garden}"])
            fc = payload["formatted"]["formConfig"]
            self.assertEqual(fc["0"]["label"], normal)
            self.assertEqual(fc["0"]["name"], normal)
            self.assertEqual(fc["1"]["label"], garden)
            self.assertEqual(fc["1"]["name"], garden)
            self.assertIs(fc["0"]["changeName"], False)
            self.assertIs(fc["1"]["changeName"], False)

        # transformServant trait names come from locales/{en,th}/traits.json.
        to_garden = {
            "funcId": 331, "funcType": "transformServant", "funcTargetType": "self",
            "funcTargetTeam": "player", "buffs": [], "svals": [{"Value": 1002100}],
        }
        to_normal = {
            "funcId": 331, "funcType": "transformServant", "funcTargetType": "self",
            "funcTargetTeam": "player", "buffs": [], "svals": [{"Value": 1002000}],
        }
        with use_locale("en"):
            self.assertIn("[Flora (Underworld Garden)]", fmt_function(to_garden))
            self.assertIn("[Flora (Normal)]", fmt_function(to_normal))
        with use_locale("th"):
            self.assertIn("[ฟลอรา (สวนดอกไม้ยมโลก)]", fmt_function(to_garden))
            self.assertIn("[ฟลอรา (ปกติ)]", fmt_function(to_normal))

        # Same-name guard stays covered by a synthetic pair (IDs absent from
        # TRAIT_ID_LABELS, identical Atlas names) -> labels collapse to Form 1 / Form 2.
        syn_main, syn_trans = _make_transform_pair()
        synthetic = dict(syn_main, id=9902000, name="Synthetic", originalName="シンセ", relateId={"transform": [9902100]})
        synthetic2 = dict(syn_trans, id=9902100, collectionNo=0, name="Synthetic", originalName="シンセ")
        syn_by_id = build_svt_by_id([synthetic, synthetic2])
        with use_locale("en"):
            syn_payload = build_servant_info_payload(synthetic, svt_by_id=syn_by_id, skill_by_id={})
        syn_labels = form_labels(syn_payload)
        self.assertEqual(syn_labels["skill_1"], ["If Form 1", "If Form 2"])
        self.assertEqual(syn_labels["np_1"], ["If Form 1", "If Form 2"])
        syn_fc = syn_payload["formatted"]["formConfig"]
        self.assertEqual(syn_fc["0"]["label"], "Form 1")
        self.assertEqual(syn_fc["1"]["label"], "Form 2")
        self.assertIs(syn_fc["0"]["changeName"], False)
        self.assertIs(syn_fc["1"]["changeName"], False)

        # Distinct-name transform (505600/505700): EN unchanged, TH names localized.
        main_5056, trans_5057 = _make_transform_pair()
        pair_by_id = build_svt_by_id([main_5056, trans_5057])
        with use_locale("en"):
            en_labels = form_labels(build_servant_info_payload(main_5056, svt_by_id=pair_by_id, skill_by_id={}))
            self.assertEqual(en_labels["skill_1"], ["If François Prélati", "If Francesca Prélati"])
        with use_locale("th"):
            th_labels = form_labels(build_servant_info_payload(main_5056, svt_by_id=pair_by_id, skill_by_id={}))
            self.assertEqual(th_labels["skill_1"], ["If ฟร็องซัวส์ เปรลาตี", "If ฟรานเชสกา เปรลาตี"])

        # functvals trait names also come from locales/{en,th}/traits.json.
        condition_fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [{"id": 10, "type": "upAtk", "name": "ATK Up", "icon": "https://x/bufficon_101.png"}],
            "functvals": [{"id": 600710}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 20}],
        }
        with use_locale("en"):
            self.assertIn("[Hyde]", fmt_function(condition_fn))
        with use_locale("th"):
            self.assertIn("หาก [ไฮด์]", fmt_function(condition_fn))

    def test_camel_to_title_and_class_relation_collapse(self):
        from scripts.servant_info_converter.function_formatter import (
            _CoreCtx,
            _camel_to_title,
            _handle_overwrite_class_relation,
        )

        self.assertEqual(_camel_to_title("beastIIIL"), "Beast III/L")
        self.assertEqual(_camel_to_title("beastII"), "Beast II")
        self.assertEqual(_camel_to_title("beastIV"), "Beast IV")
        self.assertEqual(_camel_to_title("alterEgo"), "Alter Ego")

        buff = {
            "type": "overwriteClassRelation",
            "script": {"relationId": {"atkSide": {"1": {
                "42": 1, "44": 1, "beast": 1, "beastI": 1, "beastIIIL": 1,
                "demonGodPillar": 1, "uOlgaMarieAlienGod": 1,
            }}}},
        }
        core = _CoreCtx(
            fn={"funcTargetType": "self"}, sv0={}, sv9={}, svals=[{}], func_type="addState",
            target_type="self", target_key="self", target="for yourself",
            tvals=[], cond_str="", on_field_str="",
        )
        with use_locale("en"):
            self.assertIn("(Beast)", _handle_overwrite_class_relation(core, buff))
        with use_locale("th"):
            self.assertIn("(Beast)", _handle_overwrite_class_relation(core, buff))

    def test_trigger_phrase_th_fixes(self):
        from scripts.servant_info_converter.function_formatter import _fmt_trigger_phrase
        from scripts.servant_info_converter.utils import TRIGGER_INFO

        def trig(btype, ids):
            return _fmt_trigger_phrase(
                {"type": btype, "ckSelfIndv": [{"id": i} for i in ids]},
                TRIGGER_INFO[btype],
            )

        with use_locale("th"):
            self.assertEqual(trig("attackAfterFunction", [4007]), "หลังโจมตีด้วยโฮกุ")
            self.assertEqual(trig("attackBeforeFunction", [4007]), "ก่อนโจมตีด้วยโฮกุ")
            self.assertEqual(trig("npattackPrevBuff", [4001]), "ก่อนโจมตีด้วยโฮกุการ์ด Arts")
            self.assertEqual(trig("commandattackAfterFunction", [4004]), "หลังโจมตีด้วย Extra Attack")
            combo = trig("attackAfterFunction", [4002, 4100])
            self.assertIn("ด้วยการ์ด Buster", combo)
            self.assertIn("แบบคริติคอล", combo)
            self.assertNotIn("[NP]", trig("attackAfterFunction", [4007]))

    def test_trigger_phrase_th_entry_function_condition(self):
        from scripts.servant_info_converter.function_formatter import _fmt_trigger_phrase
        from scripts.servant_info_converter.utils import TRIGGER_INFO

        def trig(btype, ids):
            return _fmt_trigger_phrase(
                {"type": btype, "ckSelfIndv": [{"id": i} for i in ids]},
                TRIGGER_INFO[btype],
            )

        with use_locale("th"):
            self.assertEqual(
                trig("entryFunction", [2875]),
                "เมื่อลงสนามขณะมีสถานะ [ยกระดับร่างวิญญาณขั้นที่ 1 หรือ 2]",
            )
            self.assertEqual(
                trig("entryFunction", [2876]),
                "เมื่อลงสนามขณะมีสถานะ [ยกระดับร่างวิญญาณขั้นที่ 3]",
            )
            self.assertEqual(trig("entryFunction", []), "เมื่อลงสนาม")
            self.assertEqual(
                _fmt_trigger_phrase(
                    {"type": "entryFunction", "ckSelfIndv": [{"id": 2875, "negative": True}]},
                    TRIGGER_INFO["entryFunction"],
                ),
                "เมื่อลงสนามขณะไม่มีสถานะ [ยกระดับร่างวิญญาณขั้นที่ 1 หรือ 2]",
            )

    def test_en_entry_and_damage_trigger_state_conditions(self):
        from scripts.servant_info_converter.function_formatter import _fmt_trigger_phrase
        from scripts.servant_info_converter.utils import TRAIT_ICON_MAP, TRIGGER_INFO

        icon_before = dict(TRAIT_ICON_MAP)
        TRAIT_ICON_MAP[2997] = "bufficon_901"
        try:
            def trig(btype, traits):
                return _fmt_trigger_phrase({"type": btype, "ckSelfIndv": traits}, TRIGGER_INFO[btype])

            neg = [{"id": 2997, "name": "syntheticNeg", "negative": True}]
            pos = [{"id": 2997, "name": "synthetic"}]

            with use_locale("en"):
                en_entry_neg = trig("entryFunction", neg)
                en_entry_pos = trig("entryFunction", pos)
                en_entry_none = trig("entryFunction", [])
                en_damage_pos = trig("damageFunction", pos)
            with use_locale("th"):
                th_entry_neg = trig("entryFunction", neg)

            self.assertEqual(en_entry_neg, "when entering the field while not [2997:syntheticNeg] {{icon:bufficon_901}}")
            self.assertNotIn("Non-", en_entry_neg)
            self.assertEqual(en_entry_pos, "when entering the field while [2997:synthetic] {{icon:bufficon_901}}")
            self.assertEqual(en_entry_none, "when entering the field")
            self.assertEqual(en_damage_pos, "when damaged while [2997:synthetic] {{icon:bufficon_901}}")
            self.assertEqual(th_entry_neg, "เมื่อลงสนามขณะไม่มีสถานะ [2997:syntheticNeg] {{icon:bufficon_901}}")
        finally:
            TRAIT_ICON_MAP.clear()
            TRAIT_ICON_MAP.update(icon_before)

    def test_add_individuality_placeholder_label_from_vals(self):
        from scripts.servant_info_converter.function_formatter import _extract_add_individuality_label

        fn = {
            "buffs": [
                {"type": "addIndividuality", "name": "マジックバレット", "vals": [{"id": 2885}]}
            ],
            "svals": [{"Value": 9999}, {"Value": 9999}],
        }
        with use_locale("en"):
            self.assertEqual(_extract_add_individuality_label(fn), "Magic Bullets")
        with use_locale("th"):
            self.assertEqual(_extract_add_individuality_label(fn), "กระสุนเวท")

    def test_select_n_options_phrase_localized(self):
        from scripts.servant_info_converter.locale import get_active_locale

        with use_locale("en"):
            loc = get_active_locale()
            self.assertEqual(
                loc.phrase("select_n_options_with_opts", n=2, opts="[A] / [B]"),
                "Select 2 Options ([A] / [B])",
            )
            self.assertEqual(loc.phrase("select_n_options", n=3), "Select 3 Options")
        with use_locale("th"):
            loc = get_active_locale()
            self.assertEqual(
                loc.phrase("select_n_options_with_opts", n=2, opts="[A] / [B]"),
                "เลือก 2 ตัวเลือก ([A] / [B])",
            )
            self.assertEqual(loc.phrase("select_n_options", n=3), "เลือก 3 ตัวเลือก")

    def test_counter_th_phrase(self):
        from scripts.servant_info_converter.locale import get_active_locale

        with use_locale("th"):
            out = get_active_locale().phrase(
                "counter_apply_state",
                name="Fragarach Counter",
                icon_part="",
                inner="X",
                target="ให้ตนเอง",
                cond_str="",
            )
            self.assertIn("จากการกระทำปกติของศัตรู", out)

    def test_trigger_use_rate_th_prefixes(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_trigger_function

        inner = {
            "id": 999902,
            "functions": [{
                "funcId": 1, "funcType": "addState", "funcTargetType": "enemy",
                "buffs": [{"id": 1, "type": "upDefence", "name": "", "icon": "", "vals": [{"id": 3001}]}],
                "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 100}],
            }],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner if str(sid) == "999902" else None)

        def make(btype):
            return {
                "funcId": 1, "funcType": "addState", "funcTargetType": "enemy",
                "buffs": [{"id": 2, "type": btype, "name": "Countdown", "icon": "", "vals": [{"id": 3001}]}],
                "svals": [
                    {"Rate": 1000, "Turn": 3, "Count": -1, "SkillID": 999902, "UseRate": 300},
                    {"Rate": 1000, "Turn": 3, "Count": -1, "SkillID": 999902, "UseRate": 300},
                ],
            }

        with use_locale("th"):
            fn = make("attackAfterFunction")
            self.assertIn("ที่มีโอกาส 30% ที่จะทำงาน", fmt_trigger_function(fn, fn["svals"], ctx=ctx))
            fn = make("lastSelfturnprogressFunction")
            out = fmt_trigger_function(fn, fn["svals"], ctx=ctx)
            self.assertIn("ด้วยโอกาส 30%", out)
            self.assertNotIn("จะเปิดใช้งาน ที่มีโอกาส", out)

    def test_enemy_trigger_th_perspective(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_trigger_function

        inner = {
            "id": 999903,
            "functions": [{
                "funcId": 1, "funcType": "addState", "funcTargetType": "self",
                "buffs": [{"id": 1, "type": "upDefence", "name": "", "icon": "", "vals": [{"id": 3001}]}],
                "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 100}],
            }],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner if str(sid) == "999903" else None)
        fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "enemyAll",
            "buffs": [{"id": 2, "type": "attackAfterFunction", "name": "", "icon": ""}],
            "svals": [
                {"Rate": 1000, "Turn": 3, "Count": -1, "SkillID": 999903},
                {"Rate": 1000, "Turn": 3, "Count": -1, "SkillID": 999903},
            ],
        }
        with use_locale("th"):
            out = fmt_trigger_function(fn, fn["svals"], ctx=ctx)
            self.assertTrue(out.startswith("ติดสถานะ"))
            self.assertIn("ใส่ศัตรูทั้งหมด", out)
            self.assertIn("ศัตรูตัวนั้น", out)
        with use_locale("en"):
            out = fmt_trigger_function(fn, fn["svals"], ctx=ctx)
            self.assertTrue(out.startswith("Apply a state"))
            self.assertIn("for all enemies", out)
            self.assertIn("for that enemy", out)
            self.assertNotIn("for yourself", out)

    def test_th_bracket_inner_verb(self):
        from scripts.servant_info_converter.function_formatter import _prepend_th_bracket_verb
        from scripts.servant_info_converter.locale import get_active_locale

        inner_self = {"functions": [{"funcType": "addState", "funcTargetType": "self"}]}
        inner_enemy = {"functions": [{"funcType": "addState", "funcTargetType": "enemy"}]}
        inner_team = {"functions": [{"funcType": "addState", "funcTargetTeam": "enemy"}]}

        with use_locale("th"):
            loc = get_active_locale()
            self.assertEqual(
                _prepend_th_bracket_verb(["[X] <y>"], inner_self, loc), ["มอบสถานะ [X] <y>"]
            )
            self.assertEqual(
                _prepend_th_bracket_verb(["[X] <y>"], inner_enemy, loc), ["ติดสถานะ [X] <y>"]
            )
            self.assertEqual(
                _prepend_th_bracket_verb(["[X] <y>"], inner_team, loc), ["ติดสถานะ [X] <y>"]
            )
            # Non-bracketed inner parts are left untouched.
            self.assertEqual(_prepend_th_bracket_verb(["ลด HP"], inner_enemy, loc), ["ลด HP"])
        with use_locale("en"):
            loc = get_active_locale()
            self.assertEqual(_prepend_th_bracket_verb(["[X] <y>"], inner_enemy, loc), ["[X] <y>"])

    def test_np_force_death_trait_th(self):
        from scripts.servant_info_converter.np_formatter import fmt_np_function

        fn = {
            "funcId": 1, "funcType": "forceInstantDeath", "funcTargetType": "self",
            "svals": [{"Rate": 1000}], "script": {},
        }
        with use_locale("th"):
            self.assertTrue(
                fmt_np_function(fn, np_individuality_trait="ใช้โฮกุแล้ว").startswith(
                    "หากมีสถานะ [ใช้โฮกุแล้ว] ทำให้ตายทันที"
                )
            )
        with use_locale("en"):
            self.assertTrue(
                fmt_np_function(fn, np_individuality_trait="Used NP").startswith("If [Used NP], Apply Death")
            )

    def test_trigger_prefix_drops_trailing_comma_th(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_function
        from scripts.servant_info_converter.locale import get_active_locale

        trig_keys = [
            "trig_on_field",
            "trig_on_field_excl_self",
            "trig_on_field_enemy",
            "trig_stars_lt",
            "trig_death_fail",
            "trig_death_succeed",
        ]
        with use_locale("th"):
            loc = get_active_locale()
            for key in trig_keys:
                rendered = loc.phrase(key, traits="[X]", n=50)
                self.assertTrue(rendered.endswith(" "), rendered)
                self.assertNotIn(", ", rendered, rendered)
        with use_locale("en"):
            loc = get_active_locale()
            for key in trig_keys:
                self.assertTrue(loc.phrase(key, traits="[X]", n=50).endswith(", "))

        # End-to-end: TH conditional prefix + effect join with a single space, EN keeps ", ".
        star_fn = {
            "funcId": 1,
            "funcType": "gainStar",
            "funcTargetType": "self",
            "svals": [{"Rate": 1000, "TriggeredFuncPosition": -1, "Value": 500}],
        }
        star_ref = {"funcId": 2, "funcType": "displayBuffstring", "svals": [{"StarHigher": 50}]}
        ctx = FetchContext(functions=[star_ref])
        with use_locale("th"):
            out = fmt_function(star_fn, ctx=ctx)
            self.assertTrue(out.startswith("หากมีดาวคริติคอลน้อยกว่า 50 ดวง "), out)
            self.assertNotIn(", ", out, out)
        with use_locale("en"):
            out = fmt_function(star_fn, ctx=ctx)
            self.assertTrue(out.startswith("If there are less than 50 Critical Stars, "), out)

    def test_up_tolerance_special_case(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "enemy",
            "buffs": [{
                "id": 1, "type": "upTolerance", "name": "",
                "icon": "https://x/bufficon_506.png",
                "ckOpIndv": [{"id": 3005}], "vals": [{"id": 3005}],
            }],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 100}],
        }
        with use_locale("en"):
            self.assertIn("Decrease Buff Success Rate when receiving a Buff", fmt_function(fn))
        with use_locale("th"):
            self.assertIn("ลดอัตราสำเร็จบัฟเมื่อได้รับบัฟ", fmt_function(fn))

    def test_up_tolerance_special_case_variants(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        def fn(ck_id, val_ids):
            return {
                "funcId": 1, "funcType": "addState", "funcTargetType": "enemy",
                "buffs": [{
                    "id": 1, "type": "upTolerance", "name": "",
                    "icon": "https://x/bufficon_506.png",
                    "ckOpIndv": [{"id": ck_id}],
                    "vals": [{"id": v} for v in val_ids],
                }],
                "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 100}],
            }

        # val match is any(...) across all vals, not just vals[0]
        with use_locale("en"):
            self.assertIn(
                "Decrease Buff Success Rate when receiving a Buff", fmt_function(fn(3005, [9999, 3005]))
            )
        with use_locale("th"):
            self.assertIn("ลดอัตราสำเร็จบัฟเมื่อได้รับบัฟ", fmt_function(fn(3005, [9999, 3005])))

        # 3004 Buff -> upTolerance:3004 (mirrors TH wording)
        with use_locale("en"):
            en = fmt_function(fn(3004, [3005]))
            self.assertIn("Decrease Buff Success Rate when receiving a Buff", en)
            self.assertEqual(en.count("when receiving a Buff"), 1)
        with use_locale("th"):
            th = fmt_function(fn(3004, [3005]))
            self.assertIn("ลดอัตราสำเร็จบัฟเมื่อได้รับบัฟ", th)
            self.assertEqual(th.count("เมื่อได้รับบัฟ"), 1)

        # 3006 ATK Buffs -> upTolerance:3006
        with use_locale("en"):
            self.assertIn("Decrease ATK Buff Success Rate", fmt_function(fn(3006, [3005])))
        with use_locale("th"):
            self.assertIn("ลดอัตราสำเร็จเมื่อได้รับบัฟโจมตี", fmt_function(fn(3006, [3005])))

        # 3005 with vals=3004 stays Debuff Resist Up (special case NOT hijacked)
        with use_locale("th"):
            th = fmt_function(fn(3005, [3004]))
            self.assertIn("เพิ่มความต้านทานดีบัฟ", th)
            self.assertNotIn("ลดอัตราสำเร็จบัฟ", th)

    def test_th_icon_space_before_trait(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        def fn(buff_type, icon):
            return {
                "funcId": 1, "funcType": "addState", "funcTargetType": "self",
                "buffs": [{"id": 1, "type": buff_type, "icon": f"https://x/{icon}.png",
                           "ckOpIndv": [{"id": 3005}]}],
                "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 200},
                          {"Rate": 1000, "Turn": -1, "Count": -1, "Value": 300}],
            }

        with use_locale("th"):
            for buff_type, icon in (("upAtk", "bufficon_300"), ("upDefence", "bufficon_301"),
                                    ("upDamage", "bufficon_302")):
                th = fmt_function(fn(buff_type, icon))
                self.assertIn(f" {{{{icon:{icon}}}}}", th, th)
                self.assertNotIn(f"{{{{icon:{icon}}}}}", th.replace(f" {{{{icon:{icon}}}}}", ""), th)
                self.assertNotIn("  ", th)
        with use_locale("en"):
            self.assertIn("Increase ATK {{icon:bufficon_300}} against [Debuff]",
                          fmt_function(fn("upAtk", "bufficon_300")))

    def test_th_remove_state_counted_spacing(self):
        from scripts.servant_info_converter.function_formatter import fmt_function
        from scripts.servant_info_converter.np_formatter import fmt_np_function

        def fn(target_type, tid):
            return {
                "funcId": 1, "funcType": "subState", "funcTargetType": target_type,
                "traitVals": [{"id": tid}],
                "svals": [{"Rate": 1000, "Value2": 1, "Turn": -1, "Count": -1}],
            }

        with use_locale("th"):
            self.assertIn("ลบล้างดีบัฟของพันธมิตรทั้งหมด 1 อัน", fmt_function(fn("ptAll", 3005)))
            self.assertIn("ลบล้าง [ตราบาป] ของตนเอง 1 ขั้น", fmt_function(fn("self", 2951)))
            # Engine buff (tid >= 3000) glues a plain single noun to ของ, for skills and NPs alike.
            self.assertIn("ลบล้างบัฟของตนเอง 1 อัน", fmt_function(fn("self", 3004)))
            self.assertIn("ลบล้างบัฟของตนเอง 1 อัน", fmt_np_function(fn("self", 3004)))
            # Bracketed custom status uses the ขั้น stack unit for NPs too, and keeps its space.
            self.assertIn("ลบล้าง [ตราบาป] ของตนเอง 1 ขั้น", fmt_np_function(fn("self", 2951)))
        with use_locale("en"):
            self.assertIn("Remove 1 Debuff for all allies", fmt_function(fn("ptAll", 3005)))
            self.assertIn("Remove 1 [Mark of Sin]", fmt_function(fn("self", 2951)))

    def test_th_remove_state_target_spacing(self):
        from scripts.servant_info_converter.function_formatter import fmt_function
        from scripts.servant_info_converter.np_formatter import fmt_np_function
        from scripts.servant_info_converter.utils import TRAIT_ICON_MAP

        def fn(target_type, tids, count=0):
            return {
                "funcId": 1, "funcType": "subState", "funcTargetType": target_type,
                "traitVals": [{"id": t} for t in tids],
                "svals": [{"Rate": 1000, "Value2": count, "Turn": -1, "Count": -1}],
            }

        icon_before = dict(TRAIT_ICON_MAP)
        TRAIT_ICON_MAP[2951] = "bufficon_415"
        try:
            with use_locale("th"):
                # A single plain Thai noun carries no space before ของ (skill and NP).
                self.assertIn("ลบล้างดีบัฟของตนเอง", fmt_function(fn("self", [3005])))
                self.assertIn("ลบล้างดีบัฟของตนเอง", fmt_np_function(fn("self", [3005])))
                self.assertIn("ลบล้างบัฟของศัตรูหนึ่งตัว 1 อัน", fmt_function(fn("enemyOne", [3004], 1)))
                self.assertIn("ลบล้างบัฟของศัตรูหนึ่งตัว 1 อัน", fmt_np_function(fn("enemyOne", [3004], 1)))
                # Bracketed status keeps the space, with or without an icon token.
                self.assertIn(
                    "ลบล้าง [ตราบาป] {{icon:bufficon_415}} ของตนเอง 1 ขั้น", fmt_function(fn("self", [2951], 1))
                )
                self.assertIn("ลบล้าง [บัฟอาโอโกะ (ปกติ)] ของตนเอง", fmt_function(fn("self", [2911])))
                # Multi-item and inner-spaced labels keep the space too.
                self.assertIn("ลบล้างพิษ, คำสาป ของศัตรูทั้งหมด", fmt_function(fn("enemyAll", [3011, 3026])))
                self.assertIn("ลบล้างหลบหลีก หรือ อมตะ ของตนเอง", fmt_function(fn("self", [3018])))
                # Trait 2122 (Debuff, < 3000) must stay unbracketed in TH for both skills and NPs.
                self.assertIn("ลบล้างดีบัฟของตนเอง", fmt_function(fn("self", [2122])))
                self.assertIn("ลบล้างดีบัฟของตนเอง", fmt_np_function(fn("self", [2122])))
            with use_locale("en"):
                self.assertIn("Remove 1 Debuff for yourself", fmt_function(fn("self", [3005], 1)))
                self.assertIn("Remove 1 [Mark of Sin] {{icon:bufficon_415}} for yourself", fmt_function(fn("self", [2951], 1)))
                # Multi-trait EN skill removals must use ", " commas just like NPs.
                self.assertEqual(
                    fmt_function(fn("enemyAll", [3011, 3026, 3015])),
                    "Remove Poison, Curse, Burn for all enemies",
                )
                self.assertEqual(
                    fmt_np_function(fn("enemyAll", [3011, 3026, 3015])),
                    "Remove Poison, Curse, Burn for all enemies",
                )
                self.assertEqual(fmt_function(fn("self", [2122])), "Remove Debuffs for yourself")
                self.assertEqual(fmt_np_function(fn("self", [2122])), "Remove Debuffs for yourself")
                self.assertEqual(fmt_function(fn("self", [2122], 1)), "Remove 1 Debuff for yourself")
                self.assertEqual(fmt_np_function(fn("self", [2122], 1)), "Remove 1 Debuff for yourself")
            # NP subState must honor HideNoEffect and ignore custom traits >= 10000.
            hidden_fn = fn("self", [3005])
            hidden_fn["svals"][0]["HideNoEffect"] = 1
            self.assertIsNone(fmt_np_function(hidden_fn))
            self.assertIsNone(fmt_np_function(fn("self", [10001])))
        finally:
            TRAIT_ICON_MAP.clear()
            TRAIT_ICON_MAP.update(icon_before)

    def test_converter_fallback_phrases_localized_in_en_and_th(self):
        from scripts.servant_info_converter.function_formatter import fmt_function
        from scripts.servant_info_converter.np_formatter import fmt_np_function

        shorten_fn = {
            "funcId": 1,
            "funcType": "shortenBuffcount",
            "funcTargetType": "enemyOne",
            "svals": [{"Value": 1}],
        }
        transform_fn = {
            "funcId": 2,
            "funcType": "transformServant",
            "funcTargetType": "self",
            "svals": [{"SetLimitCount": 5}],
        }
        bp_np_fn = {
            "funcId": 3,
            "funcType": "damageNpBattlePointPhase",
            "funcTargetType": "enemyAll",
            "svals": [{"Value": 6000, "Value2": 1000, "Correction": 100, "Target": 9999999}],
        }
        counter_fn = {
            "funcId": 4,
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "counterFunction", "name": "", "script": {}}],
            "svals": [{"Value": 0, "Turn": 1, "Count": 1}],
        }
        with use_locale("en"):
            self.assertIn("Decrease Counter by 1", fmt_function(shorten_fn))
            self.assertIn("Transform to 5th Ascension", fmt_function(transform_fn))
            self.assertIn("Battle Point Level", fmt_np_function(bp_np_fn))
            self.assertIn("Apply [Counter]", fmt_function(counter_fn))
        with use_locale("th"):
            self.assertIn("เคาน์เตอร์", fmt_function(shorten_fn))
            self.assertNotIn("Counter", fmt_function(shorten_fn))
            self.assertIn("ยกระดับร่างวิญญาณขั้นที่ 5", fmt_function(transform_fn))
            self.assertNotIn("Ascension", fmt_function(transform_fn))
            self.assertIn("ระดับแต้มต่อสู้", fmt_np_function(bp_np_fn))
            self.assertNotIn("Battle Point", fmt_np_function(bp_np_fn))
            self.assertIn("สวนกลับ", fmt_function(counter_fn))
            self.assertNotIn("Counter", fmt_function(counter_fn))

    def test_th_status_count_scaling_uses_stack_unit(self):
        from scripts.servant_info_converter.np_formatter import fmt_np_function

        fn = {
            "funcId": 1,
            "funcType": "damageNpIndividualSum",
            "funcTargetType": "enemyOne",
            "svals": [
                {"Value": 8000, "Target": 0, "TargetList": [2827], "Correction": 50, "ParamAddMaxCount": 10},
                {"Value": 12000, "Target": 0, "TargetList": [2827], "Correction": 50, "ParamAddMaxCount": 10},
            ],
        }
        with use_locale("th"):
            th = fmt_np_function(fn)
            self.assertIn("(สูงสุด 10 ขั้น)", th)
            self.assertNotIn("(สูงสุด 10)", th)
        with use_locale("en"):
            self.assertIn("(Max 10)", fmt_np_function(fn))

    def test_th_cooldown_templates_no_extra_spacing(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        def shorten(target_type, slot=None):
            sv = {"Rate": 1000, "Turn": -1, "Count": -1, "Value": 1}
            if slot:
                sv["Value2"] = slot
            return {"funcId": 1, "funcType": "shortenSkill", "funcTargetType": target_type, "svals": [sv]}

        with use_locale("th"):
            self.assertEqual(fmt_function(shorten("self")), "ลดคูลดาวน์สกิลของตนเองลง 1 เทิร์น")
            self.assertEqual(fmt_function(shorten("self", 3)), "ลดคูลดาวน์สกิล 3 ของตนเองลง 1 เทิร์น")
            self.assertEqual(
                fmt_function(shorten("ptAll")), "ลดคูลดาวน์สกิลของพันธมิตรทั้งหมดลง 1 เทิร์น"
            )
            for target in ("self", "ptAll"):
                self.assertNotIn("  ", fmt_function(shorten(target)))
        with use_locale("en"):
            self.assertIn("Reduce Skill Cooldown by 1 for Skill 3", fmt_function(shorten("self", 3)))

    def test_th_append5_reload_no_extra_spacing(self):
        import types

        from scripts.servant_info_converter.function_formatter import _handle_shorten_skill_after_use

        core = types.SimpleNamespace(
            val0=1,
            val9=1,
            sv0={"Count": 1, "ShortenMaxCountEachSkill": [1, 1, 1]},
            sv9={"Count": 3, "ShortenMaxCountEachSkill": [1, 1, 1]},
            cond_str="",
            invert=False,
            target_for=lambda role: "ของตนเอง",
        )
        with use_locale("th"):
            out = _handle_shorten_skill_after_use(core, {})
        self.assertEqual(
            out,
            "ลดคูลดาวน์ของสกิลที่ใช้ของตนเองลง 1 เทิร์นหลังใช้สกิล (1-3 ครั้ง, สูงสุด 1 ครั้งต่อสกิล)",
        )

    def test_th_multi_trait_state_removal_joins_with_comma(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        fn = {
            "funcId": 1,
            "funcType": "subState",
            "funcTargetType": "self",
            "traitVals": [{"id": 2386}, {"id": 2387}, {"id": 2664}],
            "svals": [{"Rate": 1000, "Value2": 0, "Turn": -1, "Count": -1}],
        }
        with use_locale("th"):
            th = fmt_function(fn)
            self.assertIn("], [", th)
            self.assertNotIn("] [", th)
            self.assertIn("ลบล้าง [การเติบโต], [การเติบโตไร้ขีดจำกัด], [ต้านทานความเสียหายโฮกุ [การเติบโต]] ของตนเอง", th)
        with use_locale("en"):
            self.assertIn("], [", fmt_function(fn))

    def test_th_negative_trait_polish(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        def fn(target_type, neg_tid, extra=None):
            tvals = [{"id": extra}] if extra else []
            tvals.append({"id": neg_tid, "negative": True})
            return {
                "funcId": 1, "funcType": "addState", "funcTargetType": target_type,
                "functvals": tvals,
                "buffs": [{"id": 1, "type": "upAtk", "icon": "https://x/bufficon_300.png", "vals": []}],
                "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 30}],
            }

        with use_locale("th"):
            self.assertIn("[ไม่มีอมตะ]", fmt_function(fn("self", 3022)))
            self.assertIn("[ที่ไม่ใช่ชินเซ็นกุมิ]", fmt_function(fn("ptAll", 10009)))
            self.assertIn("[ยังมี Robin]", fmt_function(fn("self", 2887, extra=2913)))
        with use_locale("en"):
            self.assertIn("[not Invincible]", fmt_function(fn("self", 3022)))
            self.assertIn("[not Shinsengumi]", fmt_function(fn("ptAll", 10009)))

    def test_th_buff_cond_suffix_preserves_inner_demerit(self):
        import types

        from scripts.servant_info_converter.function_formatter import _with_buff_cond_suffix

        buff = {"type": "upAtk", "script": {"INDIVIDUALITIE": {"id": 2039}}}
        core = types.SimpleNamespace(target_type="self", ctx=None, target="")
        with use_locale("th"):
            res = 'มอบสถานะ "[Demerit]" ให้ตนเอง [Demerit]'
            out = _with_buff_cond_suffix(res, core, buff)
            self.assertTrue(out.endswith(" ขณะอยู่ในสนาม [ริมน้ำ] [Demerit]"), out)
            self.assertEqual(out.count("[Demerit]"), 2)
        with use_locale("en"):
            self.assertEqual(
                _with_buff_cond_suffix("x [Demerit]", core, buff),
                "x while on a [Near Water] field [Demerit]",
            )

    def test_np_gain_star_field_prefix_single(self):
        from scripts.servant_info_converter.np_formatter import fmt_np_function

        fn = {
            "funcId": 1, "funcType": "gainStar", "funcTargetType": "self",
            "funcquestTvals": [2038],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 10},
                      {"Rate": 1000, "Turn": -1, "Count": -1, "Value": 30}],
        }
        with use_locale("th"):
            out = fmt_np_function(fn)
            self.assertTrue(out.startswith("เฉพาะเมื่ออยู่ในสนาม [แสงแดด] "), out)
            self.assertEqual(out.count("เฉพาะเมื่ออยู่ในสนาม"), 1)
        with use_locale("en"):
            out = fmt_np_function(fn)
            self.assertTrue(out.startswith("Only when on a [Sunlight] field, "), out)
            self.assertEqual(out.count("Only when on a"), 1)

    def test_th_type1_front_field_prefix(self):
        from scripts.servant_info_converter.function_formatter import fmt_function
        from scripts.servant_info_converter.np_formatter import fmt_np_function

        fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "funcquestTvals": [2038],
            "buffs": [{"id": 1, "type": "upAtk", "icon": "https://x/bufficon_301.png", "vals": []}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 30}],
        }
        with use_locale("th"):
            th = fmt_function(fn)
            self.assertTrue(th.startswith("เฉพาะเมื่ออยู่ในสนาม [แสงแดด] "), th)
            self.assertEqual(th.count("เฉพาะเมื่ออยู่ในสนาม"), 1)
        with use_locale("en"):
            en = fmt_function(fn)
            self.assertTrue(en.startswith("Only when on a [Sunlight] field, "), en)
            self.assertEqual(en.count("Only when on a"), 1)

        np_sub = {
            "funcId": 1, "funcType": "subState", "funcTargetType": "enemy",
            "funcquestTvals": [2038], "traitVals": [{"id": 3022}],
            "svals": [{"Rate": 1000, "Value2": 1, "Turn": -1, "Count": -1}],
        }
        np_death = {
            "funcId": 1, "funcType": "instantDeath", "funcTargetType": "enemy",
            "funcquestTvals": [2038], "svals": [{"Rate": 500}, {"Rate": 1000}],
        }
        with use_locale("th"):
            for np_fn in (np_sub, np_death):
                out = fmt_np_function(np_fn)
                self.assertTrue(out.startswith("เฉพาะเมื่ออยู่ในสนาม [แสงแดด] "), out)
                self.assertEqual(out.count("เฉพาะเมื่ออยู่ในสนาม"), 1)
        with use_locale("en"):
            for np_fn in (np_sub, np_death):
                out = fmt_np_function(np_fn)
                self.assertTrue(out.startswith("Only when on a [Sunlight] field, "), out)
                self.assertEqual(out.count("Only when on a"), 1)

    def test_th_type2_back_disable_suffix(self):
        from scripts.servant_info_converter.function_formatter import (
            fmt_function,
            _fmt_buff_script_indv_suffix,
        )
        from scripts.servant_info_converter.context import FetchContext

        def field_fn(tid, negative=False, on_field=False):
            return {
                "funcId": 1, "funcType": "addState", "funcTargetType": "self",
                "buffs": [{"id": 1, "type": "upAtk", "icon": "https://x/bufficon_301.png", "vals": [],
                           "script": {"INDIVIDUALITIE": {"id": tid, "negative": negative}}}],
                "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 30, "OnField": 1 if on_field else 0}],
            }

        with use_locale("th"):
            self.assertTrue(fmt_function(field_fn(2039)).endswith(" ขณะอยู่ในสนาม [ริมน้ำ]"))
            self.assertTrue(fmt_function(field_fn(2884)).endswith(" ขณะอยู่ในสนาม [ความมืด]"))
            self.assertTrue(fmt_function(field_fn(2039, negative=True)).endswith(" ขณะไม่อยู่ในสนาม [ริมน้ำ]"))
            self.assertIn(
                " ขณะอยู่ในสนาม [ริมน้ำ] ระหว่างที่ตนเองอยู่ในสนาม",
                fmt_function(field_fn(2039, on_field=True)),
            )
        with use_locale("en"):
            self.assertIn("while on a [Darkness] field for yourself", fmt_function(field_fn(2884)))
            self.assertIn(
                "while on a [Near Water] field for yourself when you are on the field",
                fmt_function(field_fn(2039, on_field=True)),
            )

        animal = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "upAtk", "icon": "https://x/bufficon_301.png", "vals": [],
                       "script": {"INDIVIDUALITIE_OR": [{"id": 2005}, {"id": 2632}, {"id": 2821}]}}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 30}],
        }
        invincible = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "invincible", "icon": "https://x/bufficon_311.png",
                       "script": {"INDIVIDUALITIE": {"id": 3022}}}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1}],
        }
        robin = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "upAtk", "icon": "https://x/bufficon_301.png", "vals": [],
                       "script": {"INDIVIDUALITIE": {"id": 2886, "negative": True}}}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 30}],
        }
        with use_locale("th"):
            self.assertTrue(fmt_function(animal).endswith("(3 เทิร์น) ขณะมี [สัตว์] อยู่ในสนาม"))
            self.assertTrue(fmt_function(invincible).endswith("(3 เทิร์น) ขณะมีสถานะ [อมตะ]"))
            self.assertTrue(fmt_function(robin).endswith(" ขณะไม่มีสถานะ [Robin Counter]"))
        with use_locale("en"):
            self.assertIn("while [Animal] is on field for yourself", fmt_function(animal))
            self.assertIn("(3 turns) while [Invincible] for yourself", fmt_function(invincible))
            self.assertIn("while not [Robin Counter] for yourself", fmt_function(robin))

        seal = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "donotSkillSelect", "icon": "https://x/bufficon_511.png", "vals": [],
                       "script": {"INDIVIDUALITIE": {"id": 2887}}}],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 3}],
        }
        with use_locale("th"):
            out = fmt_function(seal)
            self.assertTrue(out.startswith("ผนึกสกิล 3 "), out)
            self.assertTrue(out.endswith("ให้ตนเอง ขณะมีสถานะ [ไม่มี Robin]"), out)

        evil = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "ptFull",
            "buffs": [{"id": 1, "type": "upAtk", "icon": "https://x/bufficon_301.png", "vals": [],
                       "script": {"INDIVIDUALITIE": {"id": 304}}}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 30}],
        }
        with use_locale("th"):
            out = fmt_function(evil)
            self.assertIn("ของพันธมิตร [ชั่วร้าย] ทั้งหมด", out)
            self.assertNotIn("ขณะอยู่ในสนาม", out)
        with use_locale("en"):
            out = fmt_function(evil)
            self.assertIn("for all [Evil] allies", out)
            self.assertNotIn("while", out)

        # fieldIndividualityChangedFunction: no duplicate field suffix (3300200 shape)
        with use_locale("th"):
            self.assertEqual(
                _fmt_buff_script_indv_suffix(
                    {"type": "fieldIndividualityChangedFunction", "script": {"INDIVIDUALITIE": {"id": 2039}}},
                    "self", None, target="ให้ตนเอง",
                ),
                "",
            )
            inner_ctx = FetchContext(
                fetch_inner_skill=lambda sid: {
                    "id": 999999,
                    "functions": [{
                        "funcId": 10, "funcType": "addState", "funcTargetType": "self",
                        "buffs": [{"id": 1, "type": "upAtk", "icon": "https://x/bufficon_301.png", "vals": []}],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 10}],
                    }],
                } if sid == 999999 else None
            )
            bp_fn = {
                "funcId": 1, "funcType": "addState", "funcTargetType": "self",
                "buffs": [{"id": 1, "type": "fieldIndividualityChangedFunction", "icon": "https://x/bufficon_331.png",
                           "vals": [], "script": {"INDIVIDUALITIE": {"id": 2039}}}],
                "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 999999}],
            }
            out = fmt_function(bp_fn, ctx=inner_ctx)
            self.assertIn("เมื่อเข้าสู่สนาม [ริมน้ำ]", out)
            self.assertNotIn("เฉพาะเมื่ออยู่ในสนาม", out)
            self.assertNotIn("ขณะอยู่ในสนาม [ริมน้ำ]", out)

    def test_built_th_servant_info_quality_gate(self):
        import glob
        import json
        import re
        from pathlib import Path

        root = Path(__file__).resolve().parent.parent
        th_dir = root / "public" / "servant_info_th"
        if not th_dir.is_dir():
            self.skipTest("public/servant_info_th not built")

        skip_keys = {"name", "saintGraphs", "cleanTitle", "rawTitle", "equipLine"}
        trait_leak = re.compile(r"\b\d+:[A-Za-z_]+\b")
        space_leak = re.compile(r"[\u0E00-\u0E7F][A-Za-z]|[A-Za-z][\u0E00-\u0E7F]")
        class_leak = re.compile(r"ได้เปรียบคลาสต่อ\s*\([^)]*\b\d+\b")
        icon_re = re.compile(r"\{\{icon:[^}]*\}\}")
        leak_keys = {
            "trait_id": trait_leak,
            "ampersand": re.compile(r" & "),
            "beast_roman": re.compile(r"Beast I I"),
            "class_id": class_leak,
            "np_state": re.compile(r"เมื่อมีสถานะ \[NP\]"),
            "extra_card": re.compile(r"โจมตีปกติด้วยการ์ด Extra"),
            "tolerance_icon": re.compile(
                r"(bufficon_506[^\"]*เพิ่มความต้านทานดีบัฟ|เพิ่มความต้านทานดีบัฟ[^\"]*bufficon_506)"
            ),
            "type1_mid_field": re.compile(r'(?:ตนเอง|พันธมิตร|ศัตรู)[^"\n]*เฉพาะเมื่อ(?:อยู่ในสนาม|มี \[)'),
            "type2_mid_status": re.compile(r'(?:ตนเอง|พันธมิตร|ศัตรู)[^"\n]*หาก(?:มี|ไม่มี)สถานะ \['),
            "seal_slot": re.compile(r"ผนึกสกิล\s*\{\{icon:[^}]+\}\}\s*ให้ตนเอง\s*\d"),
            "darkness_status": re.compile(r"ขณะมีสถานะ \[ความมืด\]"),
        }
        # Effect-text guards applied only to built effect strings ("effects"/"bondCE"
        # paths, excluding "originalName").
        effect_leak_keys = {
            "jp_char": re.compile(r"[\u3040-\u30FF\u4E00-\u9FFF]"),
            "en_grammar_leak": re.compile(
                r"\b(for yourself|for all |for one |to a single |to all |turns?\)|times?\)|"
                r"Increase |Decrease |Apply |Inflict |Remove |Restore |Chance to|when attacking|"
                r"when damaged|trigger: no inner_skill_id)\b"
            ),
            "raw_placeholder": re.compile(r"(?<!\{)\{[a-zA-Z_]\w*\}(?!\})"),
            "double_space": re.compile(r"  +"),
            "dup_field_cond": re.compile(r"(เฉพาะเมื่ออยู่ในสนาม.*เฉพาะเมื่ออยู่ในสนาม|ขณะอยู่ในสนาม.*ขณะอยู่ในสนาม)"),
            "no_space_before_icon": re.compile(r"[\u0E00-\u0E7F]\{\{icon:"),
            "remove_space_gap": re.compile(r"ลบล้าง\s+(?:บัฟ|ดีบัฟ|คำสาป|พิษ|เผาไหม้)"),
            "buff_resistance": re.compile(r"เพิ่มความต้านทานบัฟ"),
            "awkward_neg_trait": re.compile(r"\[ไม่ใช่ [^\]]+\]"),
            "unmatched_bracket_tag": re.compile(r"\[[^\]]*$|^[^\[]*\]"),
            "double_wrapped_state": re.compile(r"\[([^\]]+)\] <[^<\"]*?\[\1\] \{\{icon:"),
            "remove_space_joined_traits": re.compile(r"ลบล้าง \[[^\]]+\] \[[^\]]+\]"),
            "cooldown_space_before_target": re.compile(r"ลดคูลดาวน์(?:สกิล|ของสกิลที่ใช้)\s+ของ"),
            "cooldown_space_before_down": re.compile(r"ลดคูลดาวน์[^\n\"]*?\s+ลง\s+\d"),
        }

        failures = []
        files = sorted(glob.glob(str(th_dir / "*.json")))
        self.assertGreater(len(files), 0)

        def walk(node, path):
            if isinstance(node, dict):
                for k, v in node.items():
                    if k in skip_keys:
                        continue
                    walk(v, f"{path}.{k}" if path else k)
            elif isinstance(node, list):
                for i, v in enumerate(node):
                    walk(v, f"{path}[{i}]")
            elif isinstance(node, str):
                if path.rsplit(".", 1)[-1] in skip_keys:
                    return
                for name, rx in leak_keys.items():
                    if rx.search(node):
                        failures.append(f"{name} @ {path}: {node[:120]}")
                if ("effects" in path or "bondCE" in path) and "originalName" not in path:
                    for name, rx in effect_leak_keys.items():
                        if rx.search(node):
                            failures.append(f"{name} @ {path}: {node[:120]}")
                if "unknown buff type" in node.lower():
                    failures.append(f"unknown_buff @ {path}: {node[:120]}")
                if ("มอบสถานะ" in node or "ติดสถานะ" in node) and '"[' in node:
                    failures.append(f"bracket_inner @ {path}: {node[:120]}")
                if space_leak.search(icon_re.sub("", node)):
                    failures.append(f"space @ {path}: {node[:120]}")

        for f in files:
            walk(json.loads(Path(f).read_text(encoding="utf-8")), "")

        self.assertEqual(failures, [], f"{len(failures)} leak(s) across {len(files)} TH files:\n" + "\n".join(failures[:40]))


class EnBatch6Tests(unittest.TestCase):
    """Focused EN fixes for Batch 6 (buff templates, trigger grammar, spot bugs)."""

    def test_up_chagetd_singular_and_plural(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        def fn(vals):
            return {
                "funcId": 1, "funcType": "addState", "funcTargetType": "self",
                "buffs": [{"id": 1, "type": "upChagetd", "name": "", "ckSelfIndv": []}],
                "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": v} for v in vals],
            }

        with use_locale("en"):
            self.assertIn("Increase Overcharge by 1 stage when using NP", fmt_function(fn([1])))
            self.assertIn("Increase Overcharge by 2 stages when using NP", fmt_function(fn([2])))
            self.assertIn("Increase Overcharge by 1-2 stages when using NP", fmt_function(fn([1, 2])))
            self.assertNotIn("1 stages", fmt_function(fn([1])))

    def test_up_damagedropnp_when_damaged_once(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "upDamagedropnp", "name": "", "icon": "https://x/bufficon_335.png"}],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 200}],
        }
        with use_locale("en"):
            out = fmt_function(fn)
        self.assertEqual(out.count("when damaged"), 1)

    def test_up_grant_instant_death_has_by(self):
        from scripts.servant_info_converter.function_formatter import fmt_function

        fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "upGrantInstantdeath", "name": "", "icon": "https://x/bufficon_337.png"}],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 1000}],
        }
        with use_locale("en"):
            self.assertIn("Increase Death Success Rate", fmt_function(fn))
            self.assertIn("by 100%", fmt_function(fn))

    def test_fmt_trigger_phrase_en_attack_variants(self):
        from scripts.servant_info_converter.function_formatter import _fmt_trigger_phrase

        with use_locale("en"):
            def ph(tids, normal=False):
                b = {
                    "type": "commandattackAfterFunction" if normal else "attackAfterFunction",
                    "ckSelfIndv": [{"id": t} for t in tids],
                }
                return _fmt_trigger_phrase(b, ("attacking", "after damage", normal))

            self.assertEqual(ph([4004]), "when attacking with an Extra Attack after damage")
            self.assertEqual(ph([4007]), "when attacking with NP after damage")
            self.assertEqual(ph([4001, 4002]), "when Arts or Buster attacking after damage")
            self.assertEqual(ph([2951]), "when attacking with [Mark of Sin] after damage")
            self.assertEqual(ph([4003]), "when Quick attacking after damage")
            self.assertEqual(ph([4100], True), "when Critical Normal attacking after damage")

    def test_en_bracket_that_verb(self):
        from scripts.servant_info_converter.function_formatter import _en_bracket_that_verb
        from scripts.servant_info_converter.locale import get_active_locale

        with use_locale("en"):
            loc = get_active_locale()
            self.assertEqual(_en_bracket_that_verb(["[X] <y>"], {"functions": []}, loc), "applies ")
            self.assertEqual(
                _en_bracket_that_verb(["[X] <y>"], {"functions": [{"funcTargetType": "enemy"}]}, loc),
                "inflicts ",
            )
            self.assertEqual(_en_bracket_that_verb(["plain"], {"functions": []}, loc), "")

    def test_trigger_apply_state_tag_en_bracketed_inner(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import fmt_trigger_function

        inner = {
            "id": 999903,
            "functions": [{
                "funcId": 21212, "funcType": "addState", "funcTargetType": "self",
                "buffs": [{"id": 159, "type": "upGrantstate", "name": "Buff Chance Up",
                           "icon": "https://x/bufficon_307.png", "ckSelfIndv": [{"id": 3004}],
                           "vals": [{"id": 3004}, {"id": 10052}], "tvals": [{"id": 3004}]}],
                "svals": [{"Rate": 1000, "Turn": 5, "Count": -1, "Value": 150}],
            }],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner if str(sid) == "999903" else None)
        fn = {
            "funcId": 1, "funcType": "addState", "funcTargetType": "self",
            "buffs": [{"id": 5484, "type": "selfturnendFunction", "name": "Triggers Each Turn",
                       "icon": "https://x/bufficon_343.png", "vals": [{"id": 3004}]}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 999903}],
        }
        with use_locale("en"):
            out = fmt_trigger_function(fn, fn["svals"], ctx=ctx)
        self.assertIn('that applies "[', out)

    def test_inner_state_wrap_not_redundant(self):
        from scripts.servant_info_converter.context import FetchContext
        from scripts.servant_info_converter.function_formatter import _format_inner_skill_parts

        def upgrantstate(vals):
            return {
                "id": 999901,
                "functions": [{
                    "funcId": 21212, "funcType": "addState", "funcTargetType": "self",
                    "buffs": [{"id": 159, "type": "upGrantstate", "name": "Buff Chance Up",
                               "icon": "https://x/bufficon_307.png", "ckSelfIndv": [{"id": 3004}],
                               "vals": vals, "tvals": [{"id": 3004}]}],
                    "svals": [{"Rate": 1000, "Turn": 5, "Count": -1, "Value": 150}],
                }],
            }

        def td_type(trait_id):
            return {
                "id": 999904,
                "functions": [{
                    "funcId": 1, "funcType": "addStateShort", "funcTargetType": "self",
                    "buffs": [{"id": 5910, "type": "tdTypeChangeArts", "name": "日輪",
                               "icon": "https://x/bufficon_703.png",
                               "vals": [{"id": 3004}, {"id": trait_id}],
                               "script": {"INDIVIDUALITIE": {"id": 999904}}}],
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1}],
                }],
            }

        outer = {"funcTargetType": "self", "buffs": [{"type": "continueFunction", "name": ""}]}
        sv0 = {"Turn": -1, "Count": -1}

        def render(inner):
            parts, _ = _format_inner_skill_parts(
                inner, outer, sv0, sv0, ctx=FetchContext(), inherit_team=True, invert_perspective=False
            )
            return parts[0]

        cases = {
            "en": {
                "sure_hit": "[Sure Hit]",
                "buff_succ": "[Buff Success Rate Up]",
                "electro": "[Electrolytic Corrosion]",
                "sunlight": "[Under the Sunlight]",
                "sunlight_prefix": "Apply [Under the Sunlight]",
            },
            "th": {
                "sure_hit": "[โจมตีแม่นยำ]",
                "buff_succ": "[เพิ่มอัตราสำเร็จบัฟ]",
                "electro": "[กัดกร่อนไฟฟ้า]",
                "sunlight": "[ใต้แสงตะวัน]",
                "sunlight_prefix": "มอบสถานะ [ใต้แสงตะวัน]",
            },
        }
        for loc, c in cases.items():
            with use_locale(loc):
                self.assertNotIn(c["sure_hit"], render(upgrantstate([{"id": 3019}])))
                self.assertNotIn(c["buff_succ"], render(upgrantstate([{"id": 3090}])))
                self.assertIn(c["electro"], render(upgrantstate([{"id": 10052}])))
                sun = render(td_type(3122))
                self.assertTrue(sun.startswith(c["sunlight_prefix"]), sun)
                self.assertEqual(sun.count(c["sunlight"]), 1, sun)

    def test_field_individuality_no_dup_condition(self):
        from scripts.servant_info_converter.function_formatter import _resolve_buff_script_indv

        buff = {
            "type": "fieldIndividualityChangedFunction",
            "script": {"INDIVIDUALITIE": {"id": 2039, "name": "fieldShore", "negative": False}},
        }
        self.assertEqual(_resolve_buff_script_indv(buff, "for yourself", "self", None), ("", ""))


class EnBuiltQualityGateTests(unittest.TestCase):
    def test_built_en_servant_info_quality_gate(self):
        import glob
        import json
        import re
        from pathlib import Path

        root = Path(__file__).resolve().parent.parent
        en_dir = root / "public" / "servant_info"
        if not en_dir.is_dir():
            self.skipTest("public/servant_info not built")

        skip_keys = {
            "name", "originalName", "saintGraphs", "cleanTitle",
            "rawTitle", "equipLine", "cardDeck", "metaLines",
        }
        rules = {
            "raw_trait_id": re.compile(r"\b\d+:[A-Za-z_]+\b"),
            "unknown_or_trigger_err": re.compile(
                r"unknown buff type|trigger: no inner_skill_id", re.IGNORECASE
            ),
            "jp_char": re.compile(r"[\u3040-\u30FF\u4E00-\u9FFF]"),
            "raw_placeholder": re.compile(r"(?<!\{)\{[a-zA-Z_]\w*\}(?!\})"),
            "double_space": re.compile(r"  +"),
            "no_space_before_icon": re.compile(r"[A-Za-z0-9\]]\{\{icon:"),
            "plural_1_bug": re.compile(r"\b1 (?:levels|stages|turns|times|stacks|hits)\b"),
            "singular_gt1_bug": re.compile(r"\b(?:[2-9]|\d{2,}) (?:level|stage|turn|time)\b"),
            "buff_resist_confusing": re.compile(r"Increase (?:ATK )?Buffs? Resist"),
            "enemy_trigger_for_yourself": re.compile(
                r'"[^"]*for yourself[^"]*"[^"]*for (?:all|one|a single) (?:\[[^\]]+\] )?enem'
            ),
            "awkward_when_attacking": re.compile(
                r'when (?:Arts|Buster|Quick) (?:Arts|Buster|Quick) attacking|'
                r'when Extra Normal attacking|when NP attacking|'
                r'when (?!Normal |Quick |Arts |Buster |Critical |Non-Critical |attacking|defeating|'
                r'using|damaged|entering|battle|Guts|a \[|targeted|countdown|you |HP |Master |'
                r'Bond |in Starting|receiving|selecting|an ally)[A-Z][^"]*? attacking'
            ),
            "missing_that_verb_bracket": re.compile(r'that "\['),
            "dup_field_en": re.compile(
                r"(?:only when on a|when entering a|while on a) \[[^\]]+\] field.*(?:only when on a|while on a)"
                r"|Only when on a \[[^\]]+\] field,.*Only when on a"
            ),
            "type1_mid_field_en": re.compile(r"only when (?:not )?on a \[[^\]]+\] field"),
            "type2_only_when_on_field_en": re.compile(r"only when \[[^\]]+\] is on field"),
            "type2_if_self_back_en": re.compile(r" if (?:not )?\[[^\]]+\] for "),
            "awkward_for_trait_yourself": re.compile(r"for \[[^\]]+\] yourself"),
            "missing_by_rate": re.compile(r"Increase Death Success Rate (?:\{\{icon:[^}]+\}\} )?\d"),
            "dup_when_damaged": re.compile(r'when damaged by [^"]*when damaged'),
            "beast_roman": re.compile(r"Beast I I"),
            "unmatched_bracket": re.compile(r"\[[^\]]*$|^[^\[]*\]"),
            "double_wrapped_state": re.compile(r"\[([^\]]+)\] <[^<\"]*?\[\1\] \{\{icon:"),
        }

        failures = []
        files = sorted(glob.glob(str(en_dir / "*.json")))
        self.assertGreater(len(files), 0)

        def walk(node, path):
            if isinstance(node, dict):
                for k, v in node.items():
                    if k in skip_keys:
                        continue
                    walk(v, f"{path}.{k}" if path else k)
            elif isinstance(node, list):
                for i, v in enumerate(node):
                    walk(v, f"{path}[{i}]")
            elif isinstance(node, str):
                if path.rsplit(".", 1)[-1] in skip_keys:
                    return
                if ("effects" in path or "bondCE" in path) and "originalName" not in path:
                    for name, rx in rules.items():
                        if rx.search(node):
                            failures.append(f"{name} @ {path}: {node[:120]}")

        for f in files:
            walk(json.loads(Path(f).read_text(encoding="utf-8")), "")

        self.assertEqual(failures, [], f"{len(failures)} EN leak(s) across {len(files)} files:\n" + "\n".join(failures[:40]))


class ProfileTraitsTests(unittest.TestCase):
    """fmt_profile_traits: localized profile trait badges, single source of truth = TRAIT_ID_LABELS."""

    @staticmethod
    def _svt(traits, ascension=None, costume=None):
        indv = {}
        if ascension is not None:
            indv["ascension"] = {k: [{"id": t} for t in v] for k, v in ascension.items()}
        if costume is not None:
            indv["costume"] = {k: [{"id": t} for t in v] for k, v in costume.items()}
        return {"traits": [{"id": t} for t in traits], "ascensionAdd": {"individuality": indv}}

    def test_standard_base_traits_filter_and_localize(self):
        from scripts.servant_info_converter.effect_map import TRAIT_ID_LABELS
        from scripts.servant_info_converter.utils import fmt_profile_traits

        # gender/class/attribute/alignment/rarity (< 1000), redundant 1000/2011,
        # internal gates 2875/2876, no-label 5000, out-of-range id, servant own id.
        svt = self._svt([2, 100, 201, 405, 1000, 2001, 2002, 2011, 2875, 2876, 5000, 10009, 800999999])
        with use_locale("en"):
            out = fmt_profile_traits(svt)
            self.assertEqual(out, [TRAIT_ID_LABELS[t] for t in (2001, 2002, 10009)])
            self.assertIn("Humanoid", out)
            self.assertIn("Shinsengumi", out)
            self.assertNotIn("Servants", out)
            self.assertNotIn("Servant", out)
            self.assertNotIn("1st or 2nd Ascension", out)
            self.assertNotIn("3rd Ascension", out)
        with use_locale("th"):
            out = fmt_profile_traits(svt)
            self.assertEqual(out, [TRAIT_ID_LABELS[t] for t in (2001, 2002, 10009)])
            self.assertIn("ชินเซ็นกุมิ", out)
        for label in out:
            self.assertNotRegex(label, r"^\d+:")

    def test_ascension_conditional_stage_suffix(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        # Kama-like: base lacks childServant; only ascension key "0" adds it (1st stage).
        svt = self._svt([2000, 2001], ascension={"0": [2000, 2001, 2667], "1": [], "2": []})
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(svt), ["Divine", "Humanoid", "Child Servant (1st)"])
        with use_locale("th"):
            self.assertEqual(fmt_profile_traits(svt), ["เทพเจ้า", "ร่างมนุษย์", "เซอร์แวนต์เด็ก (ขั้น 1)"])

    def test_base_trait_removed_in_first_stage(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        # Dragon present in battle stages 2 and 3 only (keys 1 and 3).
        svt = self._svt([2000, 2002], ascension={"0": [2000], "1": [2000, 2002], "3": [2000, 2002]})
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(svt), ["Divine", "Dragon (2nd-3rd)"])
        with use_locale("th"):
            self.assertEqual(fmt_profile_traits(svt), ["เทพเจ้า", "มังกร (ขั้น 2-3)"])

    def test_costume_only_trait_and_bound_costume(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        # Mash-like: summer costume adds 2838, absent from every battle stage.
        svt = self._svt([2000], costume={"800130": [2000, 2838]})
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(svt), ["Divine", "Summer Mode Servant (Spiritron Dress)"])
            self.assertEqual(fmt_profile_traits(svt, costume_id="800130"), ["Divine", "Summer Mode Servant"])
        with use_locale("th"):
            self.assertEqual(fmt_profile_traits(svt), ["เทพเจ้า", "เซอร์แวนต์โหมดฤดูร้อน (ชุดวิญญาณ)"])
            self.assertEqual(fmt_profile_traits(svt, costume_id="800130"), ["เทพเจ้า", "เซอร์แวนต์โหมดฤดูร้อน"])

    def test_stage_and_costume_qualifiers_combine(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        svt = self._svt([2000], ascension={"0": [2000], "1": [2000], "3": [2000, 2002]}, costume={"800130": [2000, 2002]})
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(svt), ["Divine", "Dragon (3rd, Spiritron Dress)"])
        with use_locale("th"):
            self.assertEqual(fmt_profile_traits(svt), ["เทพเจ้า", "มังกร (ขั้น 3, ชุดวิญญาณ)"])

    def test_each_form_gets_its_own_traits(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        form1 = self._svt([2000])
        form2 = self._svt([2000, 2667])
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(form1), ["Divine"])
            self.assertEqual(fmt_profile_traits(form2), ["Divine", "Child Servant"])

    def test_newly_excluded_ids_never_render(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        svt = self._svt([2000, 2008, 2018, 2037, 2040, 2075, 2858])
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(svt), ["Divine"])

    def test_non_contiguous_stages_join_with_comma(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        svt = self._svt([2000, 2002], ascension={"0": [2000, 2002], "1": [2000], "3": [2000, 2002]})
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(svt), ["Divine", "Dragon (1st, 3rd)"])
        with use_locale("th"):
            self.assertEqual(fmt_profile_traits(svt), ["เทพเจ้า", "มังกร (ขั้น 1, 3)"])

    def test_bound_costume_ignores_ascension_overrides(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        svt = self._svt([2000], ascension={"0": [2000, 2667]}, costume={"800130": [2000]})
        with use_locale("en"):
            self.assertEqual(fmt_profile_traits(svt), ["Divine", "Child Servant (1st)"])
            self.assertEqual(fmt_profile_traits(svt, costume_id="800130"), ["Divine"])

    def test_newly_translated_profile_traits_render_thai(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits

        svt = self._svt([2883, 2925, 2355, 2837, 10049, 10062])
        with use_locale("en"):
            self.assertIn("Santa", fmt_profile_traits(svt))
        with use_locale("th"):
            self.assertEqual(
                fmt_profile_traits(svt),
                ["อิลิยา", "วาลคีรี", "เซอร์แวนต์ Fate/stay night", "ซีรีส์ซากุระ", "ฌาน", "ซานต้า"],
            )

    def test_proper_noun_traits_match_servant_name_spellings(self):
        from scripts.servant_info_converter.utils import fmt_profile_traits, fmt_trait_name

        svt = self._svt([2010, 2355, 2721, 2734, 2833, 2837])
        with use_locale("th"):
            self.assertEqual(
                fmt_profile_traits(svt),
                ["อาร์เธอร์", "อิลิยา", "โนบุนากะ", "ชูเท็น โดจิ", "อวี๋เหม่ยเหริน", "วาลคีรี"],
            )
            self.assertEqual(fmt_trait_name({"id": 304400}), "อวี๋เหม่ยเหริน")
            self.assertEqual(fmt_trait_name({"id": 603500}), "อวี๋เหม่ยเหริน")


if __name__ == "__main__":
    unittest.main()
