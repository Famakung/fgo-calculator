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
