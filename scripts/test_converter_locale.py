import unittest

from scripts.servant_info_converter import effect_map as em
from scripts.servant_info_converter.locale import (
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


if __name__ == "__main__":
    unittest.main()
