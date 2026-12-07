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

        mash_ov = load_servant_override("th", 800100)
        self.assertIsInstance(mash_ov, dict)
        self.assertEqual(mash_ov["name"]["th"], "มาชู คิริเอไลท์")
        self.assertEqual(mash_ov["jpRef"]["name"], "マシュ・キリエライト")
        self.assertEqual(mash_ov["slots"]["passive_1"]["0"]["title"]["th"], "สกิลประจำคลาส")
        self.assertEqual(mash_ov["slots"]["append_1"]["0"]["title"]["th"], "แอพเพนด์สกิล")
        for skey in ("skill_1", "skill_2", "skill_3", "np_1"):
            for tier_ov in mash_ov["slots"][skey].values():
                self.assertNotIn("title", tier_ov)
                for form_ov in (tier_ov.get("forms") or {}).values():
                    self.assertNotIn("name", form_ov)
                    self.assertNotIn("title", form_ov)
                    for opt_ov in (form_ov.get("options") or {}).values():
                        self.assertNotIn("name", opt_ov)
        for ce_ov in (mash_ov.get("bondCEs") or {}).values():
            self.assertNotIn("name", ce_ov)
        paladin_np_fx = mash_ov["slots"]["np_1"]["0"]["forms"]["2"]["options"]["0"]["effects"]
        self.assertIn(
            "เมื่อมีศัตรูที่มีคุณสมบัติ [ภัยคุกคามต่อมนุษยชาติ] อยู่ในสนาม",
            paladin_np_fx[4]["th"],
        )
        self.assertIn("[Rayproof Kyrielight]", paladin_np_fx[5]["th"])
        self.assertIn("[Timeworn Bullet Kindling of Amethyst B]", paladin_np_fx[6]["th"])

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
            self.assertEqual(out_data["name"], "มาชู คิริเอไลท์")

    def test_i18n_tool_helpers(self):
        from scripts import i18n_tool

        errors = []
        done, total = i18n_tool._count_leaf_strings("Deal {val}%", "สร้าง {typo}%", "np.test", errors)
        self.assertEqual((done, total), (1, 1))
        self.assertEqual(len(errors), 1)
        self.assertEqual(i18n_tool._count_leaf_strings("NONE", "", "buff.none", []), (0, 0))
        synced = i18n_tool._merge_sync({"a": "One", "b": "Two"}, {"a": "หนึ่ง"})
        self.assertEqual(synced, {"a": "หนึ่ง", "b": ""})
        merged = i18n_tool._merge_pair("Hello", {"en": "Old", "th": "สวัสดี"}, "th")
        self.assertEqual(merged, {"en": "Hello", "th": "สวัสดี"})


if __name__ == "__main__":
    unittest.main()
