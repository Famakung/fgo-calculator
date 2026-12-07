import unittest

from scripts.servant_info_converter import effect_map as em
from scripts.servant_info_converter.locale import (
    apply_servant_override,
    load_locale,
    register_locale_data,
    use_locale,
)
from scripts.servant_info_converter.utils import fmt_condition


class ConverterLocaleTests(unittest.TestCase):
    def test_en_locale_covers_all_specs(self):
        en = load_locale("en")
        func_no_buff = en.section("func_no_buff")
        buff_templates = en.section("buff_templates")

        for key in em.FUNC_TYPE_NO_BUFF_SPEC:
            self.assertIn(key, func_no_buff, f"Missing func_no_buff key in en.json: {key}")
            self.assertIsInstance(em.FUNC_TYPE_NO_BUFF[key], em.FuncTypeEntry)

        for key in em.BUFF_TYPE_SPEC:
            self.assertIn(key, buff_templates, f"Missing buff_templates key in en.json: {key}")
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
        from scripts.servant_info_converter.locale import load_servant_override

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

        from scripts.servant_info_converter.locale import postprocess_th_effect
        from scripts.servant_info_converter.skill_formatter import _skill_name
        from scripts.servant_info_converter.np_formatter import _extract_single_np_data

        self.assertEqual(
            postprocess_th_effect("เพิ่มพลังป้องกัน {{icon:bufficon_301}} 15-20% (3 เทิร์น) ให้พันธมิตรทั้งหมด"),
            "เพิ่มพลังป้องกัน {{icon:bufficon_301}} ของพันธมิตรทั้งหมด 15-20% (3 เทิร์น)",
        )
        self.assertEqual(
            postprocess_th_effect("มอบสถานะอมตะ {{icon:bufficon_311}} (1 เทิร์น) ให้พันธมิตรหนึ่งคน"),
            "มอบสถานะอมตะ {{icon:bufficon_311}} ให้พันธมิตรหนึ่งคน (1 เทิร์น)",
        )
        self.assertEqual(
            postprocess_th_effect(
                "มอบสถานะ {{icon:bufficon_331}} \"ได้รับดาวคริติคอล 5-10 ดวง\" (3 เทิร์น) ให้ตนเอง"
            ),
            "มอบสถานะ {{icon:bufficon_331}} \"ได้รับดาวคริติคอล 5-10 ดวง\" ให้ตนเอง (3 เทิร์น)",
        )
        self.assertEqual(
            postprocess_th_effect("โจมตีอย่างรุนแรง 400-600% <<ผลเพิ่มขึ้นตามเลเวล>> ใส่ศัตรูทั้งหมด"),
            "โจมตีอย่างรุนแรง 400-600% <<ผลเพิ่มขึ้นตามเลเวล>> ใส่ศัตรูทั้งหมด",
        )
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
        synced = i18n_tool._merge_sync({"a": "One", "b": "Two"}, {"a": "หนึ่ง"})
        self.assertEqual(synced, {"a": "หนึ่ง", "b": ""})
        self.assertEqual(i18n_tool._merge_pair("Hello", {"en": "Old", "th": "สวัสดี"}, "th"), {"en": "Hello", "th": "สวัสดี"})

    def test_postprocess_th_effect_edge_cases(self):
        from scripts.servant_info_converter.locale import postprocess_th_effect
        from scripts.servant_info_converter.utils import apply_card_prefix

        # Preserve Select N Options wire header and protect leading [Option] prefixes
        self.assertEqual(
            postprocess_th_effect("Select 2 Options ([สวรรค์ (เสริมพลัง Arts)] / [นรก (เสริมพลัง Buster)])"),
            "Select 2 Options ([สวรรค์ (เสริมพลัง Arts)] / [นรก (เสริมพลัง Buster)])",
        )
        self.assertEqual(
            postprocess_th_effect("[สวรรค์ (เสริมพลัง Arts)] เปลี่ยนสนามเป็น [สวรรค์] {{icon:bufficon_416}} (5 เทิร์น) ให้ตนเอง"),
            "[สวรรค์ (เสริมพลัง Arts)] เปลี่ยนสนามเป็น [สวรรค์] {{icon:bufficon_416}} ของตนเอง (5 เทิร์น)",
        )
        self.assertEqual(
            postprocess_th_effect("[กัทส์ (ฟื้นฟู HP 50%)] มอบสถานะกัทส์ {{icon:bufficon_304}} 50% (1 ครั้ง, 6 เทิร์น) ให้ตนเอง"),
            "[กัทส์ (ฟื้นฟู HP 50%)] มอบสถานะกัทส์ {{icon:bufficon_304}} ให้ตนเอง 50% (1 ครั้ง, 6 เทิร์น)",
        )
        # Condition/delay prefixes, non-duration parens, and ranges never swallow target
        self.assertEqual(
            postprocess_th_effect("เมื่อมีดาวคริติคอล 10 ดวงขึ้นไป เพิ่มพลังโจมตี {{icon:bufficon_300}} 20% (3 เทิร์น) ให้ตนเอง"),
            "เมื่อมีดาวคริติคอล 10 ดวงขึ้นไป เพิ่มพลังโจมตี {{icon:bufficon_300}} ของตนเอง 20% (3 เทิร์น)",
        )
        self.assertEqual(
            postprocess_th_effect('หลังผ่านไป 1 เทิร์น {{icon:bufficon_331}} "เพิ่มความแรงโฮกุ {{icon:bufficon_310}} 20% (1 เทิร์น) ให้ตนเอง" (1 เทิร์น) ให้ตนเอง'),
            'หลังผ่านไป 1 เทิร์น {{icon:bufficon_331}} "เพิ่มความแรงโฮกุ {{icon:bufficon_310}} ของตนเอง 20% (1 เทิร์น)" ให้ตนเอง (1 เทิร์น)',
        )
        self.assertEqual(
            postprocess_th_effect("เพิ่มพลังโจมตี {{icon:bufficon_300}} 0 to 30-50% <effect increases when HP is low> (3 เทิร์น) ให้ตนเอง"),
            "เพิ่มพลังโจมตี {{icon:bufficon_300}} ของตนเอง 0 ถึง 30-50% <ผลเพิ่มขึ้นเมื่อ HP ต่ำ> (3 เทิร์น)",
        )
        self.assertEqual(
            postprocess_th_effect("Gain advantage against (Caster) class {{icon:bufficon_520}} (3 เทิร์น) ให้ตนเอง"),
            "ได้รับความได้เปรียบคลาสต่อ (Caster) {{icon:bufficon_520}} ของตนเอง (3 เทิร์น)",
        )
        # Dual-clause NP & HP drain preserve each clause's own target
        self.assertEqual(
            postprocess_th_effect(
                "Decrease NP Gauge by 20-30% ให้พันธมิตรทั้งหมดยกเว้นตนเอง and Increase NP Gauge by 20-30% corresponding to the amount decreased ให้ตนเอง"
            ),
            "ลด NP ของพันธมิตรทั้งหมดยกเว้นตนเอง 20-30% และเพิ่ม NP ของตนเอง 20-30% ตามจำนวนที่ลดลง",
        )
        self.assertEqual(
            postprocess_th_effect(
                "Decrease HP by 2000-3000 ใส่ศัตรูหนึ่งตัว and Restore HP by 2000-3000 corresponding to the amount decreased ให้ตนเอง"
            ),
            "ลด HP ของศัตรูหนึ่งตัว 2000-3000 หน่วย และฟื้นฟู HP ของตนเอง 2000-3000 หน่วย ตามจำนวนที่ลดลง",
        )
        # [Demerit] stays at line end; inner DoTs keep หน่วย without backtracking corruption
        self.assertEqual(
            postprocess_th_effect("ลดความแรงโฮกุ {{icon:bufficon_508}} 50% (1 เทิร์น) ให้พันธมิตรทั้งหมดยกเว้นตนเอง [Demerit]"),
            "ลดความแรงโฮกุ {{icon:bufficon_508}} ของพันธมิตรทั้งหมดยกเว้นตนเอง 50% (1 เทิร์น) [Demerit]",
        )
        self.assertEqual(
            postprocess_th_effect(
                'มอบสถานะ {{icon:bufficon_528}} "Inflict พิษ {{icon:bufficon_500}} by 300-500 (3 turns) ใส่ศัตรูหนึ่งตัว" หลังโจมตี (3 เทิร์น) ให้ตนเอง'
            ),
            'มอบสถานะ {{icon:bufficon_528}} "ใส่สถานะพิษ {{icon:bufficon_500}} ใส่ศัตรูหนึ่งตัว 300-500 หน่วย (3 เทิร์น)" หลังโจมตี ให้ตนเอง (3 เทิร์น)',
        )
        # Thai card/trait prefixes in apply_card_prefix
        with use_locale("th"):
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


if __name__ == "__main__":
    unittest.main()
