#!/usr/bin/env python3
"""Unit and integration tests for scripts/servant_info_converter and sync_servant_info."""

import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from servant_info_converter.export_servant_info import (  # noqa: E402
    extract_saint_graphs,
    extract_skill_icons,
    build_bond_ces,
    build_servant_info_payload,
    build_skill_by_id,
    build_svt_by_id,
    collect_bond_equip_ids,
    collect_missing_inner_skill_ids,
    compute_servant_input_fingerprint,
    export_all_servant_info,
)
from servant_info_converter import export_servant_info as export_mod  # noqa: E402
from servant_info_converter.context import FetchContext  # noqa: E402
from servant_info_converter.effect_map import BUFF_TYPE_MAP, TRAIT_ID_LABELS  # noqa: E402
from servant_info_converter.function_formatter import (  # noqa: E402
    _resolve_traits_from_config,
    fmt_function,
)
from servant_info_converter.np_formatter import (  # noqa: E402
    _extract_single_np_data,
    fmt_np_function,
    format_np_structured,
)
from servant_info_converter.skill_formatter import (  # noqa: E402
    format_passives_structured,
    format_skills_structured,
)
from servant_info_converter.utils import (  # noqa: E402
    apply_tvals_target,
    classify_costume_forms,
    fmt_trait_name,
    group_and_label_items,
    has_separate_saint_graph,
    is_costume_form_servant,
)
import sync_atlas_data  # noqa: E402


def _make_standard_servant():
    return {
        "id": 100100,
        "collectionNo": 2,
        "type": "normal",
        "name": "Altria Pendragon",
        "originalName": "アルトリア・ペンドラゴン",
        "className": "saber",
        "attribute": "earth",
        "rarity": 5,
        "cost": 16,
        "hpBase": 2222,
        "hpMax": 15150,
        "atkBase": 1734,
        "atkMax": 11221,
        "cards": ["1", "1", "2", "2", "3"],
        "hitsDistribution": {
            "1": [33, 67],
            "2": [100],
            "3": [50, 50],
            "4": [25, 25, 50],
        },
        "traits": [
            {"id": 2, "name": "genderFemale"},
            {"id": 100, "name": "classSaber"},
            {"id": 201, "name": "attributeEarth"},
            {"id": 300, "name": "alignmentLawful"},
            {"id": 303, "name": "alignmentGood"},
        ],
        "extraAssets": {
            "faces": {"ascension": {"1": "https://static.atlasacademy.io/JP/Faces/f_1001000.png"}},
            "charaGraph": {"ascension": {"1": "https://static.atlasacademy.io/JP/CharaGraph/100100a@1.png"}},
        },
        "skills": [
            {
                "id": 1001,
                "num": 1,
                "name": "Charisma B",
                "strengthStatus": 0,
                "coolDown": [7, 6, 5],
                "functions": [
                    {
                        "funcId": 101,
                        "funcType": "addState",
                        "funcTargetType": "ptAll",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 1, "type": "upAtk", "name": "ATK Up", "vals": []}],
                        "svals": [{"Value": 90, "Turn": 3}, {"Value": 180, "Turn": 3}],
                    }
                ],
                "skillSvts": [],
            },
            {
                "id": 1002,
                "num": 1,
                "name": "Charisma of Dragon A",
                "strengthStatus": 1,
                "coolDown": [7, 6, 5],
                "functions": [
                    {
                        "funcId": 102,
                        "funcType": "addState",
                        "funcTargetType": "ptAll",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 1, "type": "upAtk", "name": "ATK Up", "vals": []}],
                        "svals": [{"Value": 100, "Turn": 3}, {"Value": 200, "Turn": 3}],
                    }
                ],
                "skillSvts": [],
            },
            {
                "id": 2001,
                "num": 2,
                "name": "Mana Burst A",
                "strengthStatus": 0,
                "coolDown": [7, 6, 5],
                "functions": [
                    {
                        "funcId": 201,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [
                            {
                                "id": 2,
                                "type": "upCommandall",
                                "name": "Buster Up",
                                "ckSelfIndv": [{"id": 4002, "name": "cardBuster"}],
                                "vals": [],
                            }
                        ],
                        "svals": [{"Value": 300, "Turn": 1}, {"Value": 500, "Turn": 1}],
                    },
                    {
                        "funcId": 202,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [
                            {
                                "id": 202,
                                "type": "commandattackBeforeFunction",
                                "name": "Trigger",
                                "vals": [],
                            }
                        ],
                        "svals": [{"Value": 990001, "Turn": 1, "Count": 1}],
                    },
                ],
                "skillSvts": [],
            },
            {
                "id": 3001,
                "num": 3,
                "name": "Radiant Road EX",
                "strengthStatus": 0,
                "coolDown": [7, 6, 5],
                "script": {
                    "SelectAddInfo": [
                        {"btn": [{"name": "消費しない"}, {"name": "10個消費する"}]}
                    ]
                },
                "functions": [
                    {
                        "funcId": 301,
                        "funcType": "gainNp",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [],
                        "svals": [{"Value": 2000, "ActSelectIndex": 0}, {"Value": 3000, "ActSelectIndex": 0}],
                    },
                    {
                        "funcId": 302,
                        "funcType": "gainStar",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [],
                        "svals": [{"Value": 15, "ActSelectIndex": 1}, {"Value": 25, "ActSelectIndex": 1}],
                    },
                ],
                "skillSvts": [],
            },
        ],
        "noblePhantasms": [
            {
                "id": 100101,
                "num": 1,
                "name": "Excalibur",
                "card": "2",
                "strengthStatus": 0,
                "effectFlags": ["attackEnemyAll"],
                "npDistribution": [100],
                "npGain": {"buster": [86]},
                "functions": [
                    {
                        "funcId": 501,
                        "funcType": "damageNp",
                        "funcTargetType": "enemyAll",
                        "funcTargetTeam": "enemy",
                        "buffs": [],
                        "svals": [{"Value": 3000}, {"Value": 5000}],
                    }
                ],
            },
            {
                "id": 100102,
                "num": 1,
                "name": "Excalibur",
                "card": "2",
                "strengthStatus": 1,
                "effectFlags": ["attackEnemyAll"],
                "npDistribution": [100],
                "npGain": {"buster": [86]},
                "functions": [
                    {
                        "funcId": 502,
                        "funcType": "damageNp",
                        "funcTargetType": "enemyAll",
                        "funcTargetTeam": "enemy",
                        "buffs": [],
                        "svals": [{"Value": 4000}, {"Value": 6000}],
                    }
                ],
            },
        ],
        "classPassive": [
            {
                "id": 9001,
                "name": "Magic Resistance A",
                "functions": [
                    {
                        "funcId": 901,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 90, "type": "upTolerance", "name": "Debuff Resist", "vals": []}],
                        "svals": [{"Value": 200}],
                    }
                ],
            }
        ],
    }


def _make_transform_pair():
    main_svt = {
        "id": 505600,
        "collectionNo": 467,
        "type": "normal",
        "name": "François Prélati",
        "originalName": "フランソワ・プレラーティ",
        "className": "caster",
        "attribute": "human",
        "rarity": 5,
        "cost": 16,
        "hpBase": 2000,
        "hpMax": 14000,
        "atkBase": 1600,
        "atkMax": 10800,
        "cards": ["1", "1", "1", "2", "3"],
        "hitsDistribution": {"1": [33, 67], "2": [100], "3": [50, 50], "4": [25, 25, 50]},
        "traits": [
            {"id": 1, "name": "genderMale"},
            {"id": 301, "name": "alignmentChaotic"},
            {"id": 304, "name": "alignmentEvil"},
        ],
        "relateId": {"transform": [505700]},
        "skills": [
            {
                "id": 505601,
                "num": 1,
                "name": "Illusionism",
                "strengthStatus": 0,
                "coolDown": [7, 6, 5],
                "functions": [
                    {
                        "funcId": 601,
                        "funcType": "gainNp",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [],
                        "svals": [{"Value": 3000}, {"Value": 5000}],
                    }
                ],
                "skillSvts": [],
            }
        ],
        "noblePhantasms": [
            {
                "id": 505690,
                "num": 1,
                "name": "Grand Illusion",
                "card": "1",
                "strengthStatus": 0,
                "effectFlags": ["attackEnemyAll"],
                "npDistribution": [50, 50],
                "npGain": {"arts": [50]},
                "functions": [
                    {
                        "funcId": 602,
                        "funcType": "damageNp",
                        "funcTargetType": "enemyAll",
                        "funcTargetTeam": "enemy",
                        "buffs": [],
                        "svals": [{"Value": 4500}, {"Value": 7500}],
                    }
                ],
            }
        ],
        "classPassive": [
            {
                "id": 9101,
                "name": "Territory Creation",
                "functions": [
                    {
                        "funcId": 911,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [
                            {
                                "id": 91,
                                "type": "upCommandall",
                                "name": "Arts Up",
                                "ckSelfIndv": [{"id": 4001, "name": "cardArts"}],
                                "vals": [],
                            }
                        ],
                        "svals": [{"Value": 100}],
                    }
                ],
            }
        ],
    }

    trans_svt = {
        "id": 505700,
        "collectionNo": 0,
        "type": "enemyCollectionDetail",
        "name": "Francesca Prélati",
        "originalName": "フランチェスカ・プレラーティ",
        "className": "caster",
        "attribute": "earth",
        "rarity": 5,
        "cost": 16,
        "hpBase": 2000,
        "hpMax": 14000,
        "atkBase": 1600,
        "atkMax": 10800,
        "cards": ["1", "1", "2", "2", "3"],
        "hitsDistribution": {"1": [33, 67], "2": [100], "3": [50, 50], "4": [25, 25, 50]},
        "traits": [
            {"id": 2, "name": "genderFemale"},
            {"id": 301, "name": "alignmentChaotic"},
            {"id": 304, "name": "alignmentEvil"},
        ],
        "skills": [
            {
                "id": 505701,
                "num": 1,
                "name": "Chaos Phantasms",
                "strengthStatus": 0,
                "coolDown": [7, 6, 5],
                "functions": [
                    {
                        "funcId": 603,
                        "funcType": "gainStar",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [],
                        "svals": [{"Value": 10}, {"Value": 20}],
                    }
                ],
                "skillSvts": [],
            }
        ],
        "noblePhantasms": [
            {
                "id": 505790,
                "num": 1,
                "name": "Nightmare Spiral",
                "card": "2",
                "strengthStatus": 0,
                "effectFlags": ["attackEnemyAll"],
                "npDistribution": [33, 33, 34],
                "npGain": {"buster": [50]},
                "functions": [
                    {
                        "funcId": 604,
                        "funcType": "damageNp",
                        "funcTargetType": "enemyAll",
                        "funcTargetTeam": "enemy",
                        "buffs": [],
                        "svals": [{"Value": 3000}, {"Value": 5000}],
                    }
                ],
            }
        ],
        "classPassive": [
            {
                "id": 9102,
                "name": "Item Construction",
                "functions": [
                    {
                        "funcId": 912,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 92, "type": "upGrantstate", "name": "Debuff Success", "vals": []}],
                        "svals": [{"Value": 100}],
                    }
                ],
            }
        ],
    }
    return main_svt, trans_svt


def _make_mash():
    return {
        "id": 800100,
        "collectionNo": 1,
        "type": "heroine",
        "name": "Mash Kyrielight",
        "originalName": "マシュ・キリエライト",
        "className": "shielder",
        "attribute": "earth",
        "rarity": 3,
        "cost": 0,
        "hpBase": 1854,
        "hpMax": 10302,
        "atkBase": 1261,
        "atkMax": 6791,
        "cards": ["1", "1", "2", "3", "3"],
        "hitsDistribution": {"1": [50, 50], "2": [100], "3": [50, 50], "4": [33, 33, 34]},
        "traits": [
            {"id": 2, "name": "genderFemale"},
            {"id": 300, "name": "alignmentLawful"},
            {"id": 303, "name": "alignmentGood"},
        ],
        "extraAssets": {
            "faces": {
                "ascension": {"1": "https://static.atlasacademy.io/JP/Faces/f_8001000.png"},
                "costume": {
                    "800140": "https://static.atlasacademy.io/JP/Faces/f_8001400.png",
                    "800190": "https://static.atlasacademy.io/JP/Faces/f_8001900.png",
                },
            }
        },
        "ascensionAdd": {
            "attribute": {"costume": {"800190": "human"}},
            "overwriteHpBase": {"costume": {"800190": 2100}},
            "overwriteHpMax": {"costume": {"800190": 14500}},
            "overwriteAtkBase": {"costume": {"800190": 1500}},
            "overwriteAtkMax": {"costume": {"800190": 9900}},
            "overwriteRarity": {"costume": {"800190": 5}},
        },
        "script": {"SkillRankUp": {"2477350": [2477450]}},
        "skills": [
            {
                "id": 80011,
                "num": 1,
                "name": "Transient Wall of Snowflakes",
                "strengthStatus": 0,
                "coolDown": [7, 6, 5],
                "functions": [
                    {
                        "funcId": 701,
                        "funcType": "addState",
                        "funcTargetType": "ptAll",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 71, "type": "upDefence", "name": "DEF Up", "vals": []}],
                        "svals": [{"Value": 150, "Turn": 3}, {"Value": 200, "Turn": 3}],
                    }
                ],
                "skillSvts": [],
            },
            {
                "id": 2477350,
                "num": 2,
                "name": "Obscurant Wall of Chalk A",
                "strengthStatus": 0,
                "coolDown": [9, 8, 7],
                "functions": [
                    {
                        "funcId": 702,
                        "funcType": "addState",
                        "funcTargetType": "ptOne",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 72, "type": "invincible", "name": "Invincible", "vals": []}],
                        "svals": [{"Turn": 1}],
                    }
                ],
                "skillSvts": [{"svtId": 800100, "releaseConditions": [{"condType": "equipWithTargetCostume", "condNum": 19}]}],
            },
        ],
        "noblePhantasms": [
            {
                "id": 800101,
                "num": 1,
                "name": "Lord Chaldeas",
                "card": "1",
                "strengthStatus": 0,
                "effectFlags": [],
                "npDistribution": [],
                "npGain": {"arts": [84]},
                "functions": [
                    {
                        "funcId": 711,
                        "funcType": "addState",
                        "funcTargetType": "ptAll",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 73, "type": "upDefence", "name": "DEF Up", "vals": []}],
                        "svals": [{"Value": 300, "Turn": 3}],
                    }
                ],
            },
            {
                "id": 800104,
                "num": 1,
                "name": "Lord Camelot",
                "card": "1",
                "strengthStatus": 1,
                "effectFlags": [],
                "npDistribution": [],
                "npGain": {"arts": [84]},
                "functions": [
                    {
                        "funcId": 712,
                        "funcType": "addState",
                        "funcTargetType": "ptAll",
                        "funcTargetTeam": "player",
                        "buffs": [{"id": 74, "type": "upAtk", "name": "ATK Up", "vals": []}],
                        "svals": [{"Value": 300, "Turn": 3}],
                    }
                ],
            },
            {
                "id": 800107,
                "num": 1,
                "name": "Lord Chaldeas",
                "card": "1",
                "strengthStatus": 0,
                "effectFlags": [],
                "npDistribution": [],
                "npGain": {"arts": [84]},
                "script": {"tdTypeChangeIDs": [800107, 800108]},
                "functions": [],
            },
            {
                "id": 800108,
                "num": 1,
                "name": "Rayproof Kyrielight",
                "card": "2",
                "strengthStatus": 0,
                "effectFlags": ["attackEnemyAll"],
                "npDistribution": [33, 33, 34],
                "npGain": {"buster": [84]},
                "script": {"tdTypeChangeIDs": [800107, 800108]},
                "functions": [
                    {
                        "funcId": 713,
                        "funcType": "damageNp",
                        "funcTargetType": "enemyAll",
                        "funcTargetTeam": "enemy",
                        "buffs": [],
                        "svals": [{"Value": 3000}, {"Value": 5000}],
                    }
                ],
            },
        ],
        "classPassive": [],
    }


def _make_future_costume_servant():
    u = "https://static.atlasacademy.io/JP/CharaGraph/%s/%sa@%s.png"
    costumes = {
        "990091": (11, "Summer", 1),
        "990092": (12, "Ortinax", 1),
        "990093": (13, "Ortinax", 0),
        "990094": (14, "Paladin", 1),
        "990095": (15, "Paladin", 0),
    }
    return {
        "id": 9900900,
        "collectionNo": 9001,
        "type": "normal",
        "name": "Future",
        "originalName": "フューチャー",
        "className": "shielder",
        "attribute": "earth",
        "rarity": 3,
        "hpBase": 1000,
        "hpMax": 10000,
        "atkBase": 1000,
        "atkMax": 9000,
        "cards": ["1", "1", "2", "3", "3"],
        "hitsDistribution": {"1": [33, 67], "2": [100], "3": [50, 50], "4": [25, 25, 50]},
        "ascensionAdd": {
            "attribute": {"costume": {"990094": "human"}},
            "overwriteHpBase": {"costume": {"14": 2100}},
            "overwriteHpMax": {"costume": {"14": 14500}},
            "overwriteAtkBase": {"costume": {"14": 1500}},
            "overwriteAtkMax": {"costume": {"14": 9900}},
            "overwriteRarity": {"costume": {"14": 5}},
        },
        "extraAssets": {
            "charaGraph": {
                "ascension": {"1": u % ("9900900", "9900900", "1")},
                "costume": {k: u % (k, k, k) for k in costumes},
            }
        },
        "profile": {
            "costume": {k: {"id": i, "shortName": n, "costumeCollectionNo": cc} for k, (i, n, cc) in costumes.items()}
        },
    }


def _make_sample_skills():
    return [
        {
            "id": 990001,
            "name": "Trigger Inner",
            "functions": [
                {
                    "funcId": 9901,
                    "funcType": "gainStar",
                    "funcTargetType": "self",
                    "funcTargetTeam": "player",
                    "buffs": [],
                    "svals": [{"Value": 10}],
                }
            ],
        },
        {
            "id": 2477450,
            "name": "Timeworn Bullet Kindling of Amethyst B",
            "functions": [
                {
                    "funcId": 9902,
                    "funcType": "gainNp",
                    "funcTargetType": "self",
                    "funcTargetTeam": "player",
                    "buffs": [],
                    "svals": [{"Value": 3000}],
                }
            ],
        },
    ]


class ServantInfoConverterTests(unittest.TestCase):
    def _assert_clean_schema(self, data):
        required_top = {
            "id",
            "collectionNo",
            "name",
            "originalName",
            "className",
            "rarity",
            "cost",
            "hpBase",
            "hpMax",
            "atkBase",
            "atkMax",
            "formatted",
        }
        self.assertTrue(required_top.issubset(data.keys()))
        for forbidden in ("convertedText", "charaGraphs", "faceUrl", "borderedFaceUrl"):
            self.assertNotIn(forbidden, data)

        serialized = json.dumps(data, ensure_ascii=False)
        self.assertNotIn("https://", serialized)
        self.assertNotIn("http://", serialized)
        self.assertNotIn("convertedText", serialized)
        self.assertNotIn("faceUrl", serialized)
        self.assertNotIn("borderedFaceUrl", serialized)

        fmt = data["formatted"]
        self.assertIn("profile", fmt)
        self.assertIn("slots", fmt)
        self.assertIn("formConfig", fmt)
        for dup_key in ("skills", "noblePhantasms", "passives", "appendSkills"):
            self.assertNotIn(dup_key, fmt)
        self.assertIsInstance(fmt["profile"]["forms"], list)
        self.assertGreater(len(fmt["profile"]["forms"]), 0)
        for slot in fmt["slots"]:
            self.assertIn("slotKey", slot)
            self.assertIn("type", slot)
            self.assertIn("tiers", slot)
            self.assertIn("maxTier", slot)
            self.assertIn("activeTier", slot)
            self.assertIn("variantsByTier", slot)

    def test_standard_servant_multi_tier_skills_np_passives(self):
        svt = _make_standard_servant()
        skills = _make_sample_skills()
        svt_by_id = build_svt_by_id([svt])
        skill_by_id = build_skill_by_id([svt], skills)

        payload = build_servant_info_payload(svt, svt_by_id=svt_by_id, skill_by_id=skill_by_id)
        self._assert_clean_schema(payload)

        self.assertEqual(payload["className"], "Saber")
        self.assertEqual(payload["formatted"]["profile"]["forms"][0]["cardDeck"], "AABBQ")

        slots_by_key = {s["slotKey"]: s for s in payload["formatted"]["slots"]}
        # Skill 1 has 2 tiers (0 and 1)
        sk1 = slots_by_key["skill_1"]
        self.assertEqual(sk1["slotNum"], 1)
        self.assertEqual(sk1["tiers"], [0, 1])
        self.assertEqual(sk1["maxTier"], 1)
        self.assertEqual(sk1["activeTier"], 1)
        self.assertIn("Increase ATK by 9-18%", sk1["variantsByTier"][0]["effects"][0])
        self.assertIn("Increase ATK by 10-20%", sk1["variantsByTier"][1]["effects"][0])

        # Skill 2 resolved inner skill 990001 from skill_by_id
        sk2 = slots_by_key["skill_2"]
        self.assertTrue(any("Gain Critical Stars by 10" in eff for eff in sk2["variantsByTier"][0]["effects"]))

        # Skill 3 preserves ActSelectIndex option header
        sk3 = slots_by_key["skill_3"]
        self.assertIn("Select 2 Options", sk3["variantsByTier"][0]["effects"][0])

        # NP has 2 tiers (0 and 1)
        np1 = slots_by_key["np_1"]
        self.assertEqual(np1["tiers"], [0, 1])
        self.assertIn("300-500%", np1["variantsByTier"][0]["effects"][0])
        self.assertIn("400-600%", np1["variantsByTier"][1]["effects"][0])

        # Passives exist in formatted.slots (duplicate formatted.passives is stripped)
        self.assertIn("passive_1", slots_by_key)

    def test_transform_servant_uses_in_memory_svt_by_id(self):
        main_svt, trans_svt = _make_transform_pair()
        svt_by_id = build_svt_by_id([main_svt, trans_svt])
        payload = build_servant_info_payload(main_svt, svt_by_id=svt_by_id, skill_by_id={})
        self._assert_clean_schema(payload)

        fmt = payload["formatted"]
        self.assertTrue(fmt["profile"]["isMultiForm"])
        self.assertEqual(len(fmt["profile"]["forms"]), 2)
        self.assertEqual(fmt["profile"]["forms"][0]["cardDeck"], "AAABQ")
        self.assertEqual(fmt["profile"]["forms"][1]["cardDeck"], "AABBQ")

        # formConfig contains both forms without any faceUrl / https://
        self.assertIsNotNone(fmt["formConfig"])
        self.assertIn("0", fmt["formConfig"])
        self.assertIn("1", fmt["formConfig"])
        self.assertTrue(fmt["formConfig"]["1"]["changeName"])

        # Passives split into 2 forms because they differ
        passive_slot = next(s for s in fmt["slots"] if s["slotKey"] == "passive_1")
        passive_var = passive_slot["variantsByTier"][0]
        self.assertEqual(len(passive_var["forms"]), 2)

    def test_mash_costume_forms_and_offline_graceful_fallback(self):
        mash = _make_mash()
        skills = _make_sample_skills()
        svt_by_id = build_svt_by_id([mash])

        # Online-equivalent bulk skill dict present
        skill_by_id = build_skill_by_id([mash], skills)
        payload = build_servant_info_payload(mash, svt_by_id=svt_by_id, skill_by_id=skill_by_id)
        self._assert_clean_schema(payload)

        fmt = payload["formatted"]
        self.assertEqual(len(fmt["profile"]["forms"]), 2)
        self.assertIsNotNone(fmt["formConfig"])
        self.assertEqual(set(fmt["formConfig"].keys()), {0, 1, 2})

        slots_by_key = {s["slotKey"]: s for s in fmt["slots"]}
        sk2_forms = slots_by_key["skill_2"]["variantsByTier"][0]["forms"]
        self.assertTrue(any("[When loaded with the Holy Sword]" in eff for eff in sk2_forms[0]["effects"]))

        # Offline fallback: empty skill_by_id still formats cleanly without crashing
        offline_payload = build_servant_info_payload(mash, svt_by_id=svt_by_id, skill_by_id={})
        self._assert_clean_schema(offline_payload)

    def test_offline_missing_inner_skill_trigger_does_not_crash(self):
        svt = _make_standard_servant()
        payload = build_servant_info_payload(svt, svt_by_id={100100: svt}, skill_by_id={})
        self._assert_clean_schema(payload)
        sk2 = next(s for s in payload["formatted"]["slots"] if s["slotKey"] == "skill_2")
        self.assertTrue(len(sk2["variantsByTier"][0]["effects"]) >= 1)

    def test_payload_strips_duplicate_formatted_arrays(self):
        svt = _make_standard_servant()
        payload = build_servant_info_payload(svt, svt_by_id={100100: svt}, skill_by_id={})
        fmt = payload["formatted"]
        self.assertEqual(set(fmt.keys()), {"profile", "slots", "formConfig"})
        for dup_key in ("skills", "noblePhantasms", "passives", "appendSkills"):
            self.assertNotIn(dup_key, fmt)

    def _make_bond_equip(self, equip_id=9309050):
        equip_fn = {
            "funcId": 100,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 128,
                    "type": "upDefence",
                    "name": "DEF Up",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_301.png",
                    "vals": [],
                }
            ],
            "svals": [
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 30},
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 50},
            ],
        }
        return {
            "id": equip_id,
            "collectionNo": 1893,
            "name": "Bond CE (JP-EN)",
            "originalName": "\u7d46\u793c\u88c5",
            "skills": [{"id": 9930001, "functions": [equip_fn]}],
        }

    def test_bond_ce_payload_na_name_multiword_class_and_icons(self):
        svt = _make_standard_servant()
        svt["className"] = "alterEgo"
        svt["bondEquip"] = 9309050
        equip = self._make_bond_equip()

        payload = build_servant_info_payload(
            svt,
            svt_by_id={100100: svt},
            skill_by_id={},
            equip_by_id={9309050: equip},
            equip_na_names={"9309050": "NA Bond CE Name"},
        )
        self._assert_clean_schema(payload)
        bce = payload["bondCEs"][0]
        self.assertEqual(bce["id"], 9309050)
        self.assertEqual(bce["name"], "NA Bond CE Name")
        self.assertEqual(bce["originalName"], "\u7d46\u793c\u88c5")
        self.assertEqual(bce["equipLine"], "Only when equipped on Altria Pendragon (Alter Ego)")
        self.assertTrue(any("Increase DEF" in eff for eff in bce["effects"]))
        self.assertTrue(any("{{icon:bufficon_301}}" in eff for eff in bce["effects"]))

    def test_bond_ce_payload_multiple_equips_ordered(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9309050
        svt["bondEquips"] = [9309050, 9311670]
        equip_a = self._make_bond_equip(9309050)
        equip_b = self._make_bond_equip(9311670)
        equip_b["name"] = "Second Bond CE"
        payload = build_servant_info_payload(
            svt,
            svt_by_id={100100: svt},
            skill_by_id={},
            equip_by_id={9309050: equip_a, 9311670: equip_b},
            equip_na_names={},
        )
        ces = payload["bondCEs"]
        self.assertEqual([c["id"] for c in ces], [9309050, 9311670])
        self.assertEqual(ces[1]["name"], "Second Bond CE")
        self.assertTrue(any("Increase DEF" in eff for eff in ces[1]["effects"]))

    def test_bond_ce_payload_jp_only_equip_falls_back(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9309051
        equip = self._make_bond_equip(9309051)
        payload = build_servant_info_payload(
            svt,
            svt_by_id={100100: svt},
            skill_by_id={},
            equip_by_id={9309051: equip},
            equip_na_names={},
        )
        bce = payload["bondCEs"][0]
        self.assertEqual(bce["name"], "Bond CE (JP-EN)")
        self.assertEqual(bce["originalName"], "\u7d46\u793c\u88c5")
        self.assertEqual(bce["equipLine"], "Only when equipped on Altria Pendragon (Saber)")

    def test_bond_ce_omitted_without_bond_equip(self):
        svt = _make_standard_servant()
        payload = build_servant_info_payload(svt, svt_by_id={100100: svt}, skill_by_id={})
        self.assertNotIn("bondCEs", payload)

    def test_bond_ce_omitted_when_equip_missing_from_map(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9309099
        payload = build_servant_info_payload(
            svt, svt_by_id={100100: svt}, skill_by_id={}, equip_by_id={}
        )
        self.assertNotIn("bondCEs", payload)

    def test_collect_bond_equip_ids_only_playable(self):
        std = _make_standard_servant()
        std["bondEquip"] = 9309050
        multi = _make_standard_servant()
        multi["id"] = 800100
        multi["bondEquip"] = 9309050
        multi["bondEquips"] = [9309050, 9311670]
        enemy = {"id": 999, "collectionNo": 0, "type": "enemyCollectionDetail", "bondEquip": 1}
        self.assertEqual(collect_bond_equip_ids([std, multi, enemy]), {"9309050", "9311670"})

    def _make_alt_bond_equip(self, equip_id=9310440, alt_id=9310450):
        equip = self._make_bond_equip(equip_id)
        equip["script"] = {
            "maleImage": {
                "faces": {
                    "equip": {str(alt_id): f"https://static.atlasacademy.io/JP/Faces/f_{alt_id}0.png"}
                }
            }
        }
        return equip

    def test_bond_ce_alt_id_read_from_script_dict_key(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9310440
        equip = self._make_alt_bond_equip()
        bce = build_bond_ces(svt, {9310440: equip}, {}, FetchContext(), "U-Olga Marie")[0]
        # alt id is the dict key (9310450), never the 8-digit face filename (93104500)
        self.assertEqual(bce["altId"], 9310450)

    def test_bond_ce_omits_alt_id_without_male_image(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9309050
        equip = self._make_bond_equip()
        bce = build_bond_ces(svt, {9309050: equip}, {}, FetchContext(), "Arash")[0]
        self.assertNotIn("altId", bce)

    def test_bond_ce_ignores_valentine_script_male_image(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9310440
        equip = self._make_bond_equip(9310440)
        equip["valentineScript"] = {
            "maleImage": {
                "faces": {"equip": {"9310451": "https://static.atlasacademy.io/JP/Faces/f_93104510.png"}}
            }
        }
        bce = build_bond_ces(svt, {9310440: equip}, {}, FetchContext(), "X")[0]
        self.assertNotIn("altId", bce)

    def test_collect_bond_equip_ids_includes_male_alt_ids_for_playable(self):
        std = _make_standard_servant()
        std["bondEquip"] = 9310440
        equip = self._make_alt_bond_equip()
        ids = collect_bond_equip_ids([std], equip_by_id={9310440: equip})
        self.assertEqual(ids, {"9310440", "9310450"})

    def test_collect_bond_equip_ids_skips_alt_for_non_playable(self):
        enemy = {"id": 999, "collectionNo": 0, "type": "enemyCollectionDetail", "bondEquip": 9310440}
        equip = self._make_alt_bond_equip()
        ids = collect_bond_equip_ids([enemy], equip_by_id={9310440: equip})
        self.assertEqual(ids, set())

    def test_extract_buff_icons_includes_bond_equip_skills(self):
        from servant_info_converter.export_servant_info import extract_buff_icons

        svt = _make_standard_servant()
        svt["bondEquip"] = 9309050
        equip = self._make_bond_equip()
        urls = extract_buff_icons(svt, None, None, equip_by_id={9309050: equip})
        self.assertEqual(
            urls["bufficon_301.webp"],
            "https://static.atlasacademy.io/JP/BuffIcons/bufficon_301.png",
        )

    def _make_dead_function_equip(self, equip_id=9309200, inner_id=990364):
        return {
            "id": equip_id,
            "collectionNo": 210,
            "name": "Sacred Devotion",
            "originalName": "\u8056\u306a\u308b\u732e\u8eab",
            "skills": [
                {
                    "id": 990363,
                    "functions": [
                        {
                            "funcId": 3415,
                            "funcType": "addState",
                            "funcTargetType": "self",
                            "buffs": [
                                {
                                    "id": 196,
                                    "type": "deadFunction",
                                    "name": "Activate on Defeat (Buff)",
                                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_306.png",
                                    "vals": [{"id": 3004, "name": "buffPositiveEffect"}],
                                }
                            ],
                            "svals": [
                                {"Rate": 1000, "Turn": -1, "Count": -1, "Value": inner_id, "Value2": 1}
                            ],
                        }
                    ],
                }
            ],
        }

    def test_bond_ce_dead_function_inner_skill_discovered_and_expanded(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9309200
        equip = self._make_dead_function_equip()
        inner_skill = {
            "id": 990364,
            "functions": [
                {
                    "funcId": 100,
                    "funcType": "gainHp",
                    "funcTargetType": "ptOther",
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 5000}],
                },
                {
                    "funcId": 101,
                    "funcType": "subState",
                    "funcTargetType": "ptOther",
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 0}],
                },
            ],
        }

        # The on-defeat inner skill id must be discovered for the fetch pipeline.
        missing = collect_missing_inner_skill_ids(
            [svt], svt_by_id={100100: svt}, skill_by_id={}, equip_by_id={9309200: equip}
        )
        self.assertIn("990364", missing)

        # With the inner skill available, the bond CE expands it instead of the bare fallback.
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_skill if str(sid) == "990364" else None)
        bce = build_bond_ces(svt, {9309200: equip}, {}, ctx, "Arash")[0]
        joined = " ".join(bce["effects"])
        self.assertNotIn("[Activate on Defeat]", joined)
        self.assertIn("when defeated", joined)
        self.assertIn("Restore HP by 5000", joined)
        self.assertIn("Remove Debuffs", joined)

    def test_servant_fingerprint_tracks_referenced_inner_skill_changes(self):
        svt = _make_standard_servant()
        svt["bondEquip"] = 9309200
        equip = self._make_dead_function_equip()
        inner_skill = {
            "id": 990364,
            "functions": [
                {
                    "funcId": 100,
                    "funcType": "gainHp",
                    "funcTargetType": "ptOther",
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 5000}],
                },
            ],
        }
        svt_by_id = {100100: svt}
        equip_by_id = {9309200: equip}
        base = compute_servant_input_fingerprint(svt, svt_by_id, equip_by_id, {}, {990364: inner_skill})

        # Editing an inner skill the payload expands must move the fingerprint, or incremental sync
        # would skip re-exporting the servant that renders it.
        edited = json.loads(json.dumps(inner_skill))
        edited["functions"][0]["svals"][0]["Value"] = 6000
        self.assertNotEqual(
            base,
            compute_servant_input_fingerprint(svt, svt_by_id, equip_by_id, {}, {990364: edited}),
        )

        # An inner skill this servant never resolves must not.
        self.assertEqual(
            base,
            compute_servant_input_fingerprint(
                svt, svt_by_id, equip_by_id, {}, {990364: inner_skill, 555: {"id": 555, "functions": []}}
            ),
        )

        # With no skill map there is nothing to reference: the legacy payload-only hash.
        self.assertNotEqual(base, compute_servant_input_fingerprint(svt, svt_by_id, equip_by_id, {}))

    def test_servant_fingerprint_slims_unused_blobs_and_tracks_all_inner_skill_paths(self):
        # Unused raw Atlas lore/material/extraPassive blobs must not alter the fingerprint,
        # while converter-relevant fields (including profile.costume and battlePoints) must.
        svt = _make_standard_servant()
        svt["profile"] = {"comments": [{"comment": "v1"}], "costume": {"11": {"shortName": "Summer"}}}
        svt["extraPassive"] = [{"id": 1}]
        svt["skillMaterials"] = {"1": {"qp": 100}}
        svt["battlePoints"] = [{"id": 1, "phases": [{"phase": 1}]}]
        base = compute_servant_input_fingerprint(svt, {100100: svt})

        svt_unused = json.loads(json.dumps(svt))
        svt_unused["profile"]["comments"][0]["comment"] = "v2"
        svt_unused["extraPassive"].append({"id": 2})
        svt_unused["skillMaterials"]["1"]["qp"] = 999
        self.assertEqual(base, compute_servant_input_fingerprint(svt_unused, {100100: svt_unused}))

        svt_costume = json.loads(json.dumps(svt))
        svt_costume["profile"]["costume"]["11"]["shortName"] = "Winter"
        self.assertNotEqual(base, compute_servant_input_fingerprint(svt_costume, {100100: svt_costume}))

        svt_bp = json.loads(json.dumps(svt))
        svt_bp["battlePoints"][0]["phases"].append({"phase": 2})
        self.assertNotEqual(base, compute_servant_input_fingerprint(svt_bp, {100100: svt_bp}))

        # Structural inner-skill walker covers SkillID, *Function / MainOnly Value,
        # delayFunction + additionalSkillId, CounterId (NP & skill), SkillRankUp,
        # condBranchSkillInfo, passive guts pair, and bond CE.
        svt_rich = _make_standard_servant()
        svt_rich["bondEquip"] = 9309200
        svt_rich["script"] = {"SkillRankUp": {"1001": [9001]}}
        svt_rich["skills"] = [
            {
                "id": 1001,
                "num": 1,
                "script": {"condBranchSkillInfo": [{"skillId": 9002, "condValue": [1]}]},
                "functions": [
                    {"funcType": "addStateShort", "buffs": [{"type": "attackAfterFunctionMainOnly"}], "svals": [{"Value": 9003}]},
                    {"funcType": "addStateShort", "buffs": [{"type": "delayFunction"}], "svals": [{"Value": 9004}]},
                    {"funcType": "addStateShort", "buffs": [{"type": "counterFunction"}], "svals": [{"CounterId": 9005, "UseTreasureDevice": 1}]},
                    {"funcType": "addStateShort", "buffs": [], "svals": [{"SkillID": 9006}]},
                ],
            }
        ]
        svt_rich["classPassive"] = [
            {
                "id": 2001,
                "functions": [
                    {"funcType": "addState", "buffs": [{"type": "guts"}], "svals": [{"Value": 1000}]},
                    {"funcType": "addState", "buffs": [{"type": "guts"}], "svals": [{"Value": 9007}]},
                ],
            }
        ]
        skill_map = {
            9001: {"id": 9001, "functions": []},
            9002: {"id": 9002, "functions": []},
            9003: {"id": 9003, "functions": []},
            9004: {"id": 9004, "script": {"additionalSkillId": [9008]}, "functions": []},
            "np:9005": {"id": 9005, "functions": []},
            9006: {"id": 9006, "functions": []},
            9007: {"id": 9007, "functions": []},
            9008: {"id": 9008, "functions": []},
            990364: {"id": 990364, "functions": []},
            999999: {"id": 999999, "functions": []},
        }
        equip_map = {9309200: self._make_dead_function_equip()}
        refs = export_mod.collect_referenced_inner_skills(
            svt_rich, svt_by_id={100100: svt_rich}, skill_by_id=skill_map, equip_by_id=equip_map
        )
        self.assertEqual(
            {r["id"] for r in refs},
            {9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008, 990364},
        )

    def test_class_display_name_covers_nonstandard_beasts(self):
        self.assertEqual(export_mod._class_display_name("beastEresh"), "Beast")
        self.assertEqual(export_mod._class_display_name("beastFuture"), "Beast")
        self.assertEqual(export_mod._class_display_name("unBeastOlgaMarie"), "UnBeast")
        self.assertEqual(export_mod._class_display_name("unBeastFuture"), "UnBeast")
        for raw_cls, expected in (
            ("beastEresh", "Beast"),
            ("unBeastOlgaMarie", "UnBeast"),
            ("alterEgo", "Alter Ego"),
        ):
            svt = _make_standard_servant()
            svt["className"] = raw_cls
            payload = build_servant_info_payload(svt, svt_by_id={100100: svt}, skill_by_id={})
            self.assertEqual(payload["className"], expected)
            self.assertEqual(payload["formatted"]["profile"]["forms"][0]["className"], expected)

    def test_export_all_writes_only_playable_servants_and_sync_integration(self):
        std = _make_standard_servant()
        main_svt, trans_svt = _make_transform_pair()
        mash = _make_mash()
        nice_servants = [std, main_svt, trans_svt, mash]
        nice_skills = _make_sample_skills()

        with tempfile.TemporaryDirectory() as tmpdir:
            res = export_all_servant_info(
                nice_servants,
                output_dir=tmpdir,
                nice_skills=nice_skills,
                name_overrides={"100100": "Altria Pendragon"},
            )
            self.assertEqual(res["exported"], 3)
            self.assertEqual(res["errors"], [])

            written_files = sorted(p.name for p in Path(tmpdir).glob("*.json"))
            self.assertEqual(written_files, ["100100.json", "505600.json", "800100.json"])
            self.assertFalse((Path(tmpdir) / "505700.json").exists())

            for fname in written_files:
                raw = (Path(tmpdir) / fname).read_text(encoding="utf-8")
                self.assertNotIn("https://", raw)
                self.assertNotIn("convertedText", raw)
                self.assertNotIn("faceUrl", raw)
                self.assertNotIn("borderedFaceUrl", raw)
                parsed = json.loads(raw)
                self._assert_clean_schema(parsed)

    def test_sync_atlas_data_servant_info_only_with_mocked_cache(self):
        std = _make_standard_servant()
        nice_servants = [std]

        with tempfile.TemporaryDirectory() as tmpdir:
            out_dir = Path(tmpdir) / "public" / "servant_info"
            out_dir_th = Path(tmpdir) / "public" / "servant_info_th"
            cache_dir = Path(tmpdir) / ".cache" / "atlas"
            args = SimpleNamespace(
                cache_dir=str(cache_dir),
                ids=None,
                force=False,
                dry_run=False,
                servant_info_only=True,
            )

            def fake_get_cached_json(cdir, filename, url, force=False):
                if filename == "nice_servant_lore_lang_en.json":
                    return nice_servants
                raise AssertionError(f"Unexpected fetch: {filename} ({url})")

            sample_inner = _make_sample_skills()[0]

            def fake_fetch_url(url, **kwargs):
                return json.dumps(sample_inner).encode("utf-8"), None

            with (
                patch.object(sync_atlas_data, "PUBLIC_SERVANT_INFO_DIR", str(out_dir)),
                patch.object(sync_atlas_data, "PUBLIC_SERVANT_INFO_TH_DIR", str(out_dir_th)),
                patch.object(sync_atlas_data, "PUBLIC_SAINT_GRAPHS_DIR", str(Path(tmpdir) / "public" / "saint_graphs")),
                patch.object(sync_atlas_data, "get_cached_json", side_effect=fake_get_cached_json),
                patch.object(sync_atlas_data, "fetch_url", side_effect=fake_fetch_url),
            ):
                args.skip_saint_graphs = True
                args.skip_faces = True
                args.skip_skill_icons = True
                sync_atlas_data.sync_servant_info(args)

            expected = out_dir / "100100.json"
            expected_th = out_dir_th / "100100.json"
            self.assertTrue(expected.exists())
            self.assertTrue(expected_th.exists())
            self.assertTrue((cache_dir / "inner_skills.json").exists())
            data = json.loads(expected.read_text(encoding="utf-8"))
            self._assert_clean_schema(data)
            data_th = json.loads(expected_th.read_text(encoding="utf-8"))
            self._assert_clean_schema(data_th)

    def test_extract_saint_graphs(self):
        u = "https://static.atlasacademy.io/JP/CharaGraph/100100/100100%s@%s.png"
        svt = {
            "id": 100100,
            "relateId": {"transform": [100200]},
            "extraAssets": {"charaGraph": {
                "ascension": {"2": u % ("a", "2"), "1": u % ("a", "1"), "10": u % ("a", "1")},
                "costume": {"11": u % ("b", "11")},
            }},
            "profile": {"costume": {"11": {"shortName": "Summer"}}},
        }
        partner = {"id": 100200, "name": "Alt", "extraAssets": {"charaGraph": {"ascension": {"1": u % ("c", "1")}}}}
        entries, urls = extract_saint_graphs(svt, {100100: svt, 100200: partner})
        self.assertEqual(
            [(e["key"], e["label"], e["file"], e["kind"]) for e in entries],
            [
                ("1", "1st Ascension", "100100a@1.webp", "ascension"),
                ("2", "2nd Ascension", "100100a@2.webp", "ascension"),
                ("11", "Summer", "100100b@11.webp", "costume"),
                ("1", "1st Ascension", "100100c@1.webp", "form"),
            ],
        )
        self.assertEqual(len(urls), 4)
        self.assertNotIn("https://", json.dumps(entries))
        svt2 = dict(svt, id=600710, name="Alt", relateId={"transform": [100200]})
        self.assertNotIn("form", [e["kind"] for e in extract_saint_graphs(svt2, {100200: partner})[0]])
        svt3 = dict(svt, name="Alt", relateId={"transform": [600710]})
        p710 = dict(partner, id=600710)
        self.assertNotIn("form", [e["kind"] for e in extract_saint_graphs(svt3, {600710: p710})[0]])

    def test_saint_graph_special_metadata(self):
        u = "https://static.atlasacademy.io/JP/CharaGraph/%s/%sa.png"
        mash_costumes = {
            "800140": (12, "Ortinax", 1),
            "800151": (18, "Ortinax", 0),
            "800190": (17, "Paladin", 1),
            "800200": (19, "Paladin", 0),
        }
        mash = {
            "id": 800100,
            "name": "Mash",
            "ascensionAdd": {
                "overwriteRarity": {"costume": {"800190": 5}},
                "attribute": {"costume": {"800190": "human"}},
            },
            "extraAssets": {"charaGraph": {"ascension": {"1": u % (800100, 800100)}, "costume": {k: u % (k, k) for k in mash_costumes}}},
            "profile": {"costume": {k: {"id": i, "shortName": n, "costumeCollectionNo": cc} for k, (i, n, cc) in mash_costumes.items()}},
        }
        entries, _ = extract_saint_graphs(mash)
        self.assertEqual([e["key"] for e in entries], ["1", "800140", "800190"])
        self.assertEqual([e["form"] for e in entries], [0, 1, 2])

        mel = {
            "id": 304800,
            "name": "Melusine",
            "originalName": "M",
            "ascensionAdd": {"overWriteServantName": {"ascension": {"0": "Tam Lin"}, "costume": {"11": "Tam Lin"}}},
            "extraAssets": {"charaGraph": {"ascension": {"1": u % (304800, "a"), "4": u % (304800, "d")}, "costume": {k: u % (k, k) for k in ("304830", "304840", "304850")}}},
            "profile": {"costume": {
                "304830": {"id": 11, "shortName": "X (First Ascension)"},
                "304840": {"id": 12, "shortName": "X (Second Ascension)"},
                "304850": {"id": 13, "shortName": "Red Hot"},
            }},
            "skills": [
                {"num": 3, "releaseConditions": [{"condType": "svtLimit", "condNum": 3}]},
                {"num": 3, "releaseConditions": [{"condType": "equipWithTargetCostume", "condNum": 13}]},
            ],
        }
        entries, _ = extract_saint_graphs(mel)
        self.assertEqual([e["label"] for e in entries[:2]], ["1st Ascension", "Final Ascension"])
        self.assertEqual([e.get("ascensionStage") for e in entries], ["1", "4", "1", "2", "3"])
        self.assertEqual(entries[0]["name"], "Tam Lin")
        self.assertEqual(entries[2]["name"], "Tam Lin")
        self.assertNotIn("name", entries[3])

        hassan = {
            "id": 605300,
            "name": "Hassan-i Sabbah",
            "originalName": "ハサン",
            "ascensionAdd": {"overWriteServantName": {"ascension": {"1": "Azrael", "2": "Azrael", "3": "Sidra Azrael", "4": "Azrael the Pale"}}},
            "extraAssets": {"charaGraph": {"ascension": {str(i): u % (605300, i) for i in range(1, 5)}}},
        }
        h_entries, _ = extract_saint_graphs(hassan)
        self.assertEqual([e["label"] for e in h_entries], ["1st Ascension", "2nd Ascension", "3rd Ascension", "Final Ascension"])
        self.assertEqual([e.get("name") for e in h_entries], [None, "Azrael", "Sidra Azrael", "Azrael the Pale"])

        nobu = {
            "id": 1100700,
            "name": "Demon King Nobunaga",
            "ascensionAdd": {"overWriteServantName": {"ascension": {"0": "Oda Nobunaga", "1": "Oda Kippoushi", "2": "Oda Kippoushi"}}},
            "extraAssets": {"charaGraph": {"ascension": {str(i): u % (1100700, i) for i in range(1, 5)}}},
        }
        n_entries, _ = extract_saint_graphs(nobu)
        self.assertEqual([e.get("name") for e in n_entries], ["Oda Nobunaga", "Oda Kippoushi", None, None])

        ody = {
            "id": 403800,
            "name": "Odysseus",
            "extraAssets": {"charaGraph": {"ascension": {"1": u % (403800, 1)}, "costume": {k: u % (k, k) for k in ("403830", "403840", "403850")}}},
            "profile": {"costume": {
                "403830": {"id": 11, "shortName": "Aegis (Second Ascension)"},
                "403840": {"id": 12, "shortName": "Aegis (Third Ascension)"},
                "403850": {"id": 13, "shortName": "Sabazios"},
            }},
        }
        o_entries, _ = extract_saint_graphs(ody)
        self.assertEqual([e.get("ascensionStage") for e in o_entries], ["1", "2", "3", None])

        ody["extraAssets"]["faces"] = {
            "ascension": {"1": "https://static.atlasacademy.io/JP/Faces/f_4038000.png"},
            "costume": {
                "403830": "https://static.atlasacademy.io/JP/Faces/f_4038300.png",
                "403840": "https://static.atlasacademy.io/JP/Faces/f_4038400.png",
            },
        }
        c_entries, _ = extract_saint_graphs(ody)
        self.assertEqual([e.get("face") for e in c_entries], ["403800/000.webp", "403800/c_403830.webp", "403800/c_403840.webp", None])

        partner = {
            "id": 505700,
            "name": "Francesca Prelati",
            "originalName": "フランチェスカ・プレラーティ",
            "extraAssets": {
                "charaGraph": {
                    "ascension": {"1": u % (505700, 505700)},
                    "costume": {"505730": u % (505730, 505730)},
                },
                "faces": {
                    "ascension": {"1": "https://static.atlasacademy.io/JP/Faces/f_5057000.png"},
                    "costume": {"505730": "https://static.atlasacademy.io/JP/Faces/f_5057300.png"},
                },
            },
            "profile": {"costume": {"505730": {"id": 11, "name": "簡易霊衣：ストレンジドレス", "shortName": "ストレンジドレス"}}},
        }
        main = {
            "id": 505600,
            "relateId": {"transform": [505700]},
            "extraAssets": {
                "charaGraph": {"ascension": {"1": u % (505600, 505600)}},
                "faces": {"ascension": {"1": "https://static.atlasacademy.io/JP/Faces/f_5056000.png"}},
            },
        }
        entries, url_by_filename, face_urls, _ = extract_saint_graphs(main, {505700: partner}, include_faces=True)
        self.assertEqual(entries[0]["form"], 0)
        self.assertEqual(entries[0]["face"], "505600/000.webp")
        self.assertEqual(entries[1]["form"], 1)
        self.assertEqual(entries[1]["kind"], "form")
        self.assertEqual(entries[1]["label"], "1st Ascension")
        self.assertEqual(entries[1]["name"], "Francesca Prelati")
        self.assertEqual(entries[1]["originalName"], "フランチェスカ・プレラーティ")
        self.assertEqual(entries[1]["face"], "505700/000.webp")
        self.assertEqual(entries[2]["key"], "505730")
        self.assertEqual(entries[2]["label"], "ストレンジドレス")
        self.assertEqual(entries[2]["file"], "505730a.webp")
        self.assertEqual(entries[2]["kind"], "costume")
        self.assertEqual(entries[2]["form"], 1)
        self.assertEqual(entries[2]["name"], "Francesca Prelati")
        self.assertEqual(entries[2]["originalName"], "フランチェスカ・プレラーティ")
        self.assertEqual(entries[2]["face"], "505700/c_505730.webp")
        self.assertEqual(url_by_filename["505730a.webp"], u % (505730, 505730))
        self.assertEqual(face_urls["505700/c_505730.webp"], "https://static.atlasacademy.io/JP/Faces/f_5057300_bordered.png")
        self.assertNotIn("https://", json.dumps(entries))

    def test_flora_same_name_transform_form_config(self):
        main_svt, trans_svt = _make_transform_pair()
        flora = dict(main_svt, id=1002000, collectionNo=464, name="Flora", originalName="フローラ", relateId={"transform": [1002100]})
        flora2 = dict(trans_svt, id=1002100, collectionNo=0, name="Flora", originalName="フローラ")
        payload = build_servant_info_payload(flora, svt_by_id=build_svt_by_id([flora, flora2]), skill_by_id={})
        self._assert_clean_schema(payload)
        fc = payload["formatted"]["formConfig"]
        self.assertEqual(fc["0"]["label"], "Flora (Normal)")
        self.assertEqual(fc["1"]["label"], "Flora (Underworld Garden)")
        self.assertFalse(fc["0"]["changeName"])
        self.assertFalse(fc["1"]["changeName"])
        self.assertEqual(
            [f["label"] for f in payload["formatted"]["profile"]["forms"]],
            ["Flora (Normal)", "Flora (Underworld Garden)"],
        )

    def test_future_transform_form_identity_derivation(self):
        base = {
            "id": 9900100,
            "collectionNo": 9000,
            "type": "normal",
            "name": "Alpha",
            "originalName": "アルファ",
            "className": "saber",
            "attribute": "human",
            "rarity": 4,
            "cost": 12,
            "hpBase": 1000,
            "hpMax": 10000,
            "atkBase": 1000,
            "atkMax": 9000,
            "cards": ["1", "2", "2", "3", "3"],
            "hitsDistribution": {"1": [33, 67], "2": [100], "3": [50, 50], "4": [25, 25, 50]},
            "traits": [],
            "relateId": {"transform": [9900200]},
            "skills": [],
            "noblePhantasms": [],
            "classPassive": [],
            "script": {},
        }

        # Distinct partner name -> renamed form + separate art on the CDN.
        renamed = dict(base, name="Alpha")
        partner_renamed = dict(base, id=9900200, collectionNo=0, name="Beta", originalName="ベータ", relateId={})
        self.assertTrue(has_separate_saint_graph(renamed, partner_renamed))
        payload = build_servant_info_payload(renamed, svt_by_id=build_svt_by_id([renamed, partner_renamed]), skill_by_id={})
        fc = payload["formatted"]["formConfig"]
        self.assertTrue(fc["1"]["changeName"])
        self.assertTrue(fc["1"]["changeIcon"])
        self.assertEqual(fc["1"]["name"], "Beta")
        self.assertEqual(fc["1"]["originalName"], "ベータ")

        # Same name + different class + no collection number -> icon-only, base art fallback.
        same_name_diff_class = dict(base, name="Gamma", className="saber")
        partner_diff_class = dict(base, id=9900200, collectionNo=0, name="Gamma", className="archer", relateId={})
        self.assertFalse(has_separate_saint_graph(same_name_diff_class, partner_diff_class))
        payload2 = build_servant_info_payload(
            same_name_diff_class, svt_by_id=build_svt_by_id([same_name_diff_class, partner_diff_class]), skill_by_id={}
        )
        fc2 = payload2["formatted"]["formConfig"]
        self.assertFalse(fc2["1"]["changeName"])
        self.assertTrue(fc2["1"]["changeIcon"])
        self.assertTrue(fc2["1"]["fallbackBaseImage"])

        # Same name + same class -> no identity override at all.
        same_all = dict(base, name="Delta", className="caster")
        partner_same_all = dict(base, id=9900200, collectionNo=0, name="Delta", className="caster", relateId={})
        self.assertFalse(has_separate_saint_graph(same_all, partner_same_all))
        payload3 = build_servant_info_payload(
            same_all, svt_by_id=build_svt_by_id([same_all, partner_same_all]), skill_by_id={}
        )
        fc3 = payload3["formatted"]["formConfig"]
        self.assertFalse(fc3["1"]["changeName"])
        self.assertNotIn("fallbackBaseImage", fc3["1"])

    def test_future_costume_form_classification(self):
        svt = _make_future_costume_servant()
        self.assertTrue(is_costume_form_servant(svt))
        info = classify_costume_forms(svt)
        self.assertIsNotNone(info)
        self.assertEqual(info["skipped_keys"], {"990093", "990095"})
        self.assertEqual(info["skipped_ids"], {13, 15})
        self.assertEqual(info["index_by_costume_id"][12], 1)
        self.assertEqual(info["index_by_costume_id"][14], 2)
        self.assertEqual(info["label_by_index"][1], "Spiritron Dress: Ortinax")
        self.assertEqual(info["label_by_index"][2], "Spiritron Dress: Paladin")
        self.assertEqual(sorted(info["forms"]), [0, 1, 2])
        self.assertEqual(info["forms"][2]["rarity"], 5)
        self.assertEqual(info["forms"][2]["hpBase"], 2100)
        self.assertEqual(info["forms"][2]["attribute"], "Human")
        self.assertFalse(is_costume_form_servant({"id": 9900999, "ascensionAdd": {}}))

    def test_classify_costume_forms_uses_attr_labels(self):
        from servant_info_converter.locale import load_locale_data, use_locale
        from servant_info_converter.servant_formatter import format_profile_structured

        sky_svt = _make_future_costume_servant()
        sky_svt["attribute"] = "sky"
        with use_locale("en"):
            sky_info = classify_costume_forms(sky_svt)
            self.assertEqual(sky_info["forms"][0]["attribute"], "Heaven")

        th_attrs = load_locale_data("th")["attr_labels"]
        mash_like = _make_future_costume_servant()
        with use_locale("th"):
            th_info = classify_costume_forms(mash_like)
            self.assertEqual(th_info["forms"][0]["attribute"], th_attrs["earth"])
            self.assertEqual(th_info["forms"][2]["attribute"], th_attrs["human"])
            profile = format_profile_structured(mash_like)
            self.assertEqual(profile["forms"][0]["subAttr"], th_attrs["earth"])
            self.assertEqual(profile["forms"][1]["subAttr"], th_attrs["human"])

    def _future_np(self, np_id, name, conds, script=None):
        np = {
            "id": np_id,
            "num": 1,
            "name": name,
            "card": "1",
            "strengthStatus": 0,
            "effectFlags": [],
            "npDistribution": [],
            "npGain": {"arts": [84]},
            "functions": [
                {
                    "funcId": 720,
                    "funcType": "addState",
                    "funcTargetType": "ptAll",
                    "funcTargetTeam": "player",
                    "buffs": [{"id": 80, "type": "upDefence", "name": "DEF Up", "vals": []}],
                    "svals": [{"Value": 300, "Turn": 3}],
                }
            ],
            "releaseConditions": conds,
        }
        if script:
            np["script"] = script
        return np

    def test_future_costume_form_np_grouping(self):
        svt = _make_future_costume_servant()
        ctx = FetchContext(svt_data=svt)
        nps = [
            self._future_np(9900901, "Base NP", []),
            self._future_np(9900902, "Ortinax NP", [{"condType": "equipWithTargetCostume", "condNum": 12}]),
            self._future_np(
                9900903,
                "Paladin NP",
                [{"condType": "equipWithTargetCostume", "condNum": 14}],
                {"tdTypeChangeIDs": [9900903, 9900904]},
            ),
            self._future_np(9900904, "Rayproof", [], {"tdTypeChangeIDs": [9900903, 9900904]}),
        ]
        slots = format_np_structured(nps, 9900900, ctx=ctx)
        self.assertEqual(len(slots), 1)
        forms_t0 = {f["formIndex"]: f for f in slots[0]["variantsByTier"][0]["forms"]}
        self.assertEqual(sorted(forms_t0), [0, 1, 2])
        self.assertEqual(forms_t0[1]["label"], "Spiritron Dress: Ortinax")
        self.assertEqual(forms_t0[2]["label"], "Spiritron Dress: Paladin")
        self.assertEqual(len(forms_t0[2]["options"]), 2)

    def test_face_urls_and_hyde_form_config_faces(self):
        main_svt, trans_svt = _make_transform_pair()
        f_base = "https://static.atlasacademy.io/JP/Faces/f_%s.png"
        sg_base = "https://static.atlasacademy.io/JP/CharaGraph/%s/%sa@%s.png"
        jekyll = dict(
            main_svt,
            id=600700,
            collectionNo=81,
            name="Henry Jekyll & Hyde",
            originalName="ヘンリー・ジキル＆ハイド",
            relateId={"transform": [600710]},
            extraAssets={
                "charaGraph": {
                    "ascension": {str(i): sg_base % (600700, 600700, i) for i in range(1, 5)},
                    "costume": {"600730": sg_base % (600700, 600730, 1)},
                },
                "faces": {
                    "ascension": {str(i): f_base % f"600700{i - 1}" for i in range(1, 5)},
                    "costume": {"600730": f_base % "6007300"},
                },
            },
        )
        hyde = dict(
            trans_svt,
            id=600710,
            collectionNo=0,
            name="Henry Jekyll & Hyde",
            originalName="ヘンリー・ジキル＆ハイド",
            extraAssets={
                "charaGraph": {"ascension": {str(i): sg_base % (600710, 600710, i) for i in range(1, 5)}},
                "faces": {"ascension": {str(i): f_base % f"600710{i - 1}" for i in range(1, 5)}},
            },
        )
        svt_by_id = build_svt_by_id([jekyll, hyde])
        entries, _, face_urls, partner_faces = extract_saint_graphs(jekyll, svt_by_id, include_faces=True)

        self.assertEqual(
            [e.get("face") for e in entries],
            ["600700/000.webp", "600700/001.webp", "600700/002.webp", "600700/003.webp", "600700/c_600730.webp"],
        )
        self.assertEqual(
            partner_faces,
            {
                "1": "600710/000.webp",
                "2": "600710/001.webp",
                "3": "600710/002.webp",
                "4": "600710/003.webp",
            },
        )
        self.assertEqual(face_urls["600700/000.webp"], "https://static.atlasacademy.io/JP/Faces/f_6007000_bordered.png")
        self.assertEqual(face_urls["600700/003.webp"], "https://static.atlasacademy.io/JP/Faces/f_6007003_bordered.png")
        self.assertEqual(face_urls["600700/c_600730.webp"], "https://static.atlasacademy.io/JP/Faces/f_6007300_bordered.png")
        self.assertEqual(face_urls["600710/002.webp"], "https://static.atlasacademy.io/JP/Faces/f_6007102_bordered.png")

        payload = build_servant_info_payload(jekyll, svt_by_id=svt_by_id, skill_by_id={})
        self._assert_clean_schema(payload)
        self.assertEqual(payload["formatted"]["formConfig"]["1"]["faces"], partner_faces)

        with tempfile.TemporaryDirectory() as tmpdir:
            res = export_all_servant_info([jekyll, hyde], output_dir=tmpdir)
            self.assertEqual(res["exported"], 1)
            self.assertEqual(set(res["face_urls"].keys()), set(face_urls.keys()))

    def test_sync_servant_faces_bordered_retry_self_heal_and_resize(self):
        bordered_img = Image.new("RGBA", (200, 200), (10, 20, 30, 255))
        for cx in range(6):
            for cy in range(6):
                for px, py in ((cx, cy), (199 - cx, cy), (cx, 199 - cy), (199 - cx, 199 - cy)):
                    bordered_img.putpixel((px, py), (0, 0, 0, 0))
        buf = io.BytesIO()
        bordered_img.save(buf, format="PNG")
        png_bytes = buf.getvalue()

        with tempfile.TemporaryDirectory() as tmpdir:
            servants_dir = Path(tmpdir) / "servants"
            existing = servants_dir / "100100" / "000.webp"
            existing.parent.mkdir(parents=True, exist_ok=True)
            existing.write_bytes(b"already-here")
            # An existing stretched opaque-corner WebP must be healed even when force=False.
            stretched = servants_dir / "100100" / "002.webp"
            Image.new("RGBA", (142, 155), (104, 86, 172, 255)).save(stretched, "WEBP", quality=90, method=6)

            fetched = []
            seen_001 = 0

            def fake_fetch_url(url, **kwargs):
                nonlocal seen_001
                fetched.append(url)
                if url.endswith("f_1001001_bordered.png"):
                    seen_001 += 1
                    if seen_001 == 1:
                        raise RuntimeError("404 Not Found")
                return png_bytes, None

            face_urls = {
                "100100/000.webp": "https://static.atlasacademy.io/JP/Faces/f_1001000_bordered.png",
                "100100/001.webp": "https://static.atlasacademy.io/JP/Faces/f_1001001_bordered.png",
                "100100/002.webp": "https://static.atlasacademy.io/JP/Faces/f_1001002_bordered.png",
                "100100/c_100130.webp": "https://static.atlasacademy.io/JP/Faces/f_1001300_bordered.png",
            }
            with (
                patch.object(sync_atlas_data, "PUBLIC_SERVANTS_DIR", str(servants_dir)),
                patch.object(sync_atlas_data, "fetch_url", side_effect=fake_fetch_url),
                patch.object(sync_atlas_data, "BORDERED_RETRY_INTERVAL", 0),
            ):
                saved = sync_atlas_data.sync_servant_faces(face_urls)

            self.assertEqual(saved, 3)
            self.assertEqual(existing.read_bytes(), b"already-here")
            self.assertNotIn("https://static.atlasacademy.io/JP/Faces/f_1001000_bordered.png", fetched)
            self.assertNotIn("https://static.atlasacademy.io/JP/Faces/f_1001001.png", fetched)
            self.assertEqual(fetched.count("https://static.atlasacademy.io/JP/Faces/f_1001001_bordered.png"), 2)
            self.assertIn("https://static.atlasacademy.io/JP/Faces/f_1001002_bordered.png", fetched)

            for rel in ("100100/001.webp", "100100/002.webp", "100100/c_100130.webp"):
                dest = servants_dir / rel
                self.assertTrue(dest.exists())
                self.assertFalse((servants_dir / (rel + ".tmp")).exists())
                with Image.open(dest) as img:
                    self.assertEqual(img.format, "WEBP")
                    self.assertEqual(img.size, sync_atlas_data.FACE_ICON_SIZE)
                self.assertTrue(sync_atlas_data._is_valid_bordered_face(str(dest)))

    def test_single_skill_clean_title_includes_name(self):
        svt = _make_standard_servant()
        payload = build_servant_info_payload(svt)
        skills = [s for s in payload["formatted"]["slots"] if s["type"] == "skill"]
        self.assertEqual(skills[0]["variantsByTier"][0]["cleanTitle"], "Skill 1 (Charisma B)")
        self.assertEqual(skills[0]["variantsByTier"][1]["cleanTitle"], "Skill 1 (Charisma of Dragon A)")
        self.assertEqual(skills[1]["variantsByTier"][0]["cleanTitle"], "Skill 2 (Mana Burst A)")

    def test_multi_rank_up_tier_order_skills_and_nps(self):
        skills = [
            {"id": 136550, "num": 1, "name": "Galvanism A", "strengthStatus": 2, "priority": 1, "coolDown": [7], "functions": []},
            {"id": 685551, "num": 1, "name": "Tesla Coil A+", "strengthStatus": 1, "priority": 2, "coolDown": [7], "functions": []},
            {"id": 685552, "num": 1, "name": "Tesla Coil A++", "strengthStatus": 99, "priority": 3, "coolDown": [7], "functions": []},
        ]
        slot = format_skills_structured(skills, 201100)[0]
        self.assertEqual(slot["tiers"], [0, 1, 2])
        self.assertEqual(slot["variantsByTier"][0]["cleanTitle"], "Skill 1 (Galvanism A)")
        self.assertEqual(slot["variantsByTier"][1]["cleanTitle"], "Skill 1 (Tesla Coil A+)")
        self.assertEqual(slot["variantsByTier"][2]["cleanTitle"], "Skill 1 (Tesla Coil A++)")

        nps = [
            {"id": 700701, "num": 1, "name": "Kazikli Bey", "rank": "C", "type": "Single Target", "card": "arts", "strengthStatus": 2, "priority": 101, "functions": []},
            {"id": 700702, "num": 1, "name": "Kazikli Bey+", "rank": "C+", "type": "Single Target", "card": "arts", "strengthStatus": 1, "priority": 102, "functions": []},
            {"id": 700703, "num": 1, "name": "Kazikli Bey++", "rank": "B", "type": "Single Target", "card": "arts", "strengthStatus": 99, "priority": 103, "functions": []},
        ]
        np_slot = format_np_structured(nps, 700700)[0]
        self.assertEqual(np_slot["tiers"], [0, 1, 2])
        self.assertEqual(np_slot["variantsByTier"][0]["name"], "Kazikli Bey")
        self.assertEqual(np_slot["variantsByTier"][1]["name"], "Kazikli Bey+")
        self.assertEqual(np_slot["variantsByTier"][2]["name"], "Kazikli Bey++")

        # Fallback ordering without priority when strengthStatus=99 is present
        no_prio = [
            {"id": 10, "num": 1, "name": "Base", "strengthStatus": 2},
            {"id": 11, "num": 1, "name": "Rank1", "strengthStatus": 1},
            {"id": 12, "num": 1, "name": "Rank2", "strengthStatus": 99},
        ]
        grouped = group_and_label_items(no_prio, 1, "Skill")
        self.assertEqual([it["name"] for it, _ in grouped], ["Base", "Rank1", "Rank2"])

    def test_add_individuality_9999_does_not_fallback_to_robin_counter(self):
        self.assertNotIn(9999, TRAIT_ID_LABELS)
        inner_magic_bullet = {
            "id": 970499,
            "functions": [
                {
                    "funcId": 21660,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 5586, "name": "Magic Bullets", "type": "addIndividuality", "vals": [{"id": 3004}, {"id": 2885}]}],
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 9999}],
                },
                {
                    "funcId": 21660,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 5586, "name": "Magic Bullets", "type": "addIndividuality", "vals": [{"id": 3004}, {"id": 2885}]}],
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 9999}],
                },
            ],
        }
        inner_empty_name = {
            "id": 970739,
            "functions": [
                {
                    "funcId": 22893,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 5918, "name": "", "type": "addIndividuality", "vals": [{"id": 2999, "name": "unknown"}]}],
                    "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 9999}],
                }
            ],
        }
        passives = [
            {
                "id": 2353650,
                "name": "Deploy Magic Bullet EX",
                "functions": [
                    {
                        "funcId": 21661,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "buffs": [{"id": 5594, "name": "Triggers Each Turn", "type": "selfturnendFunction", "vals": [{"id": 3004}]}],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 970499}],
                    }
                ],
            },
            {
                "id": 2537551,
                "name": "Territory Creation",
                "functions": [
                    {
                        "funcId": 22894,
                        "funcType": "addStateShort",
                        "funcTargetType": "self",
                        "buffs": [{"id": 5916, "name": "", "type": "commandattackBeforeFunction", "vals": []}],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 970739}],
                    }
                ],
            },
        ]
        skill_by_id = {970499: inner_magic_bullet, 970739: inner_empty_name}
        ctx = FetchContext(fetch_inner_skill=lambda sid: skill_by_id.get(int(sid)))
        res = format_passives_structured(passives, ctx=ctx)
        effects_text = "\n".join(res[0]["variantsByTier"][0]["effects"])
        self.assertIn("Magic Bullets", effects_text)
        self.assertNotIn("Robin Counter", effects_text)

    def test_skill_icons_extraction_formatting_and_sync(self):
        std = _make_standard_servant()
        std["skills"][0]["icon"] = "https://static.atlasacademy.io/JP/SkillIcons/skill_00300.png"
        std["skills"][1]["icon"] = "https://static.atlasacademy.io/JP/SkillIcons/skill_00301.png"
        std["skills"][2]["icon"] = "https://static.atlasacademy.io/JP/SkillIcons/skill_00306.png"

        payload = build_servant_info_payload(std, svt_by_id={100100: std}, skill_by_id={})
        self._assert_clean_schema(payload)
        skills = {s["slotKey"]: s for s in payload["formatted"]["slots"] if s["type"] == "skill"}
        self.assertEqual(skills["skill_1"]["variantsByTier"][0]["icon"], "skill_icons/skill_00300.webp")
        self.assertEqual(skills["skill_1"]["variantsByTier"][1]["icon"], "skill_icons/skill_00301.webp")
        self.assertEqual(skills["skill_2"]["variantsByTier"][0]["icon"], "skill_icons/skill_00306.webp")
        self.assertNotIn("icon", skills["skill_3"]["variantsByTier"][0])

        main_svt, trans_svt = _make_transform_pair()
        main_svt["skills"][0]["icon"] = "https://static.atlasacademy.io/JP/SkillIcons/skill_00400.png"
        trans_svt["skills"][0]["icon"] = "https://static.atlasacademy.io/JP/SkillIcons/skill_00601.png"
        svt_by_id = build_svt_by_id([main_svt, trans_svt])
        t_payload = build_servant_info_payload(main_svt, svt_by_id=svt_by_id, skill_by_id={})
        self._assert_clean_schema(t_payload)
        t_var = next(s for s in t_payload["formatted"]["slots"] if s["type"] == "skill")["variantsByTier"][0]
        self.assertEqual(t_var["icon"], "skill_icons/skill_00400.webp")
        self.assertEqual(t_var["forms"][0]["icon"], "skill_icons/skill_00400.webp")
        self.assertEqual(t_var["forms"][1]["icon"], "skill_icons/skill_00601.webp")

        mash = _make_mash()
        mash["skills"][0]["icon"] = "https://static.atlasacademy.io/JP/SkillIcons/skill_00402.png"
        mash["skills"][1]["icon"] = "https://static.atlasacademy.io/JP/SkillIcons/skill_00404.png"
        m_payload = build_servant_info_payload(mash, svt_by_id={800100: mash}, skill_by_id={})
        self._assert_clean_schema(m_payload)
        m_skills = {s["slotKey"]: s for s in m_payload["formatted"]["slots"] if s["type"] == "skill"}
        self.assertEqual(m_skills["skill_1"]["variantsByTier"][0]["icon"], "skill_icons/skill_00402.webp")
        self.assertEqual(m_skills["skill_1"]["variantsByTier"][0]["forms"][0]["icon"], "skill_icons/skill_00402.webp")
        self.assertEqual(m_skills["skill_2"]["variantsByTier"][0]["icon"], "skill_icons/skill_00404.webp")

        urls = extract_skill_icons(main_svt, svt_by_id)
        self.assertEqual(
            urls,
            {
                "skill_00400.webp": "https://static.atlasacademy.io/JP/SkillIcons/skill_00400.png",
                "skill_00601.webp": "https://static.atlasacademy.io/JP/SkillIcons/skill_00601.png",
            },
        )

        buf = io.BytesIO()
        Image.new("RGBA", (128, 128), (40, 80, 120, 255)).save(buf, format="PNG")
        png_bytes = buf.getvalue()

        with tempfile.TemporaryDirectory() as tmpdir:
            icons_dir = Path(tmpdir) / "skill_icons"
            existing = icons_dir / "skill_00400.webp"
            existing.parent.mkdir(parents=True, exist_ok=True)
            existing.write_bytes(b"already-here")
            fetched = []

            def fake_fetch_url(url, **kwargs):
                fetched.append(url)
                return png_bytes, None

            with (
                patch.object(sync_atlas_data, "PUBLIC_SKILL_ICONS_DIR", str(icons_dir)),
                patch.object(sync_atlas_data, "fetch_url", side_effect=fake_fetch_url),
            ):
                saved = sync_atlas_data.sync_skill_icons(urls)

            self.assertEqual(saved, 1)
            self.assertEqual(existing.read_bytes(), b"already-here")
            self.assertEqual(fetched, ["https://static.atlasacademy.io/JP/SkillIcons/skill_00601.png"])
            dest = icons_dir / "skill_00601.webp"
            self.assertTrue(dest.exists())
            with Image.open(dest) as img:
                self.assertEqual(img.format, "WEBP")
                self.assertEqual(img.size, (128, 128))

    def test_uncovered_effect_texts_categories_a_through_l(self):
        from servant_info_converter.function_formatter import fmt_function
        from servant_info_converter.np_formatter import fmt_np_function
        from servant_info_converter.skill_formatter import format_skills_structured

        ctx = FetchContext(
            fetch_inner_skill=lambda sid: {
                967346: {
                    "id": 967346,
                    "functions": [
                        {
                            "funcType": "gainNpFromTargets",
                            "funcTargetType": "self",
                            "svals": [
                                {
                                    "Rate": 1000,
                                    "DependFunc": {"funcType": "lossNp", "funcTargetType": "enemy"},
                                    "DependFuncVals": {"Rate": 1000, "Value": 1000},
                                }
                            ],
                        }
                    ],
                },
                969850: {
                    "id": 969850,
                    "functions": [
                        {
                            "funcType": "addStateShort",
                            "funcTargetType": "ptAll",
                            "buffs": [{"id": 5112, "type": "upFuncHpReduce", "ckSelfIndv": [{"id": 3015}]}],
                            "svals": [{"Rate": 1000, "Turn": 5, "Value": 1000}],
                        }
                    ],
                },
                966580: {
                    "id": 966580,
                    "functions": [
                        {
                            "funcType": "subState",
                            "funcTargetType": "enemy",
                            "svals": [{"Rate": 1000, "Value": 1}],
                            "functvals": [{"id": 3004, "name": "Offensive Buff"}],
                        }
                    ],
                },
            }.get(int(sid))
        )

        # Category A & J: newly mapped funcTypes & gainNpFromTargets Value fallback
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "gainNpTargetSum",
                    "funcTargetType": "self",
                    "traitVals": [{"id": 5000}],
                    "svals": [{"Value": i * 1000} for i in range(1, 11)],
                }
            ),
            "Increase NP Gauge by 10-100% for yourself depending on number of enemies",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "gainNpBuffIndividualSum",
                    "funcTargetType": "self",
                    "traitVals": [{"id": 10047}],
                    "svals": [{"Value": 1000}],
                }
            ),
            "Increase NP Gauge by 10% per [Thirst for death] state for yourself",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "gainHpFromTargets",
                    "funcTargetType": "self",
                    "svals": [
                        {
                            "DependFunc": {"funcType": "lossHpSafe", "funcTargetType": "enemyAll"},
                            "DependFuncVals": {"Value": i * 100, "Value2": i * 100},
                        }
                        for i in range(1, 11)
                    ],
                }
            ),
            "Decrease HP by 100-1000 for all enemies and Restore HP by 100-1000 corresponding to the amount decreased for yourself",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "extendBuffturn",
                    "funcTargetType": "ptOne",
                    "svals": [{"Value": 1, "TargetList": [4001]}],
                }
            ),
            "Extend duration of [Arts] effects by 1 turns for a single ally",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "moveState",
                    "funcTargetType": "self",
                    "svals": [
                        {
                            "DependFunc": {
                                "funcTargetType": "enemyOne",
                                "traitVals": [{"id": 3026}],
                            }
                        }
                    ],
                }
            ),
            "Absorb [Curse] from one enemy for yourself [Demerit]",
        )
        self.assertEqual(
            fmt_function({"funcType": "extendUserEquipSkill", "funcTargetType": "self", "svals": [{"Value": 1}]}),
            "Increase Master Skill cooldown by 1 turns for yourself [Demerit]",
        )
        self.assertEqual(
            fmt_np_function(
                {
                    "funcType": "damageNpRare",
                    "funcTargetType": "enemyAll",
                    "svals": [{"Value": i * 1000, "Correction": 1500} for i in range(1, 6)],
                    "svals2": [{"Value": i * 1000, "Correction": 2000} for i in range(1, 6)],
                }
            ),
            "Deal heavy Special Attack [Low Rarity] by 150-200% damage <Special Attack damage increases with Overcharge> by 100-500% <effect increases with Level> to all enemies",
        )

        # Category B, C, E, F, G, H, I, J: buffTypes, trigger functions, traits, targets, Rank Up Skill, Spreading Fire
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 5379, "name": "呪い滲出", "type": "commandattackAfterFunction"}],
                    "svals": [{"Turn": 3, "Value": 967346}],
                },
                ctx=ctx,
            ),
            'Apply a state that "Decrease NP Gauge by 10% for one enemy and Increase NP Gauge by 10% corresponding to the amount decreased for yourself" when Normal attacking after damage (3 turns) for yourself',
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addStateShort",
                    "funcTargetType": "ptAll",
                    "buffs": [{"id": 5112, "type": "upFuncHpReduce", "ckSelfIndv": [{"id": 3015}]}],
                    "svals": [{"Turn": 5, "Value": i * 100} for i in range(1, 11)],
                },
                ctx=ctx,
            ),
            "Inflict Spreading Fire by 10-100% (5 turns) for all allies",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "buffs": [{"id": 6250, "type": "skillRankUp"}],
                    "svals": [{"Turn": 3, "Value": 1}],
                }
            ),
            "Apply [Skill Rank Up] (3 turns) for yourself",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addStateShort",
                    "funcTargetType": "noTarget",
                    "buffs": [{"id": 6887, "type": "downDefence"}],
                    "svals": [{"Turn": 3, "Value": 200, "FieldBuffApplyTarget": 2}],
                }
            ),
            "Decrease DEF by 20% (3 turns) for all enemies on the field",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addState",
                    "funcTargetType": "ptOne",
                    "buffs": [{"id": 3437, "type": "addIndividuality", "vals": [{"id": 10058}]}],
                    "svals": [{"Turn": 3, "Value": 2355}],
                }
            ),
            "Apply [Illya] (3 turns) for a single ally",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [
                        {"id": 6666, "type": "upHate", "ckOpIndv": [{"id": 100}, {"id": 101}]},
                    ],
                    "svals": [{"Turn": 3, "Value": 3000}],
                }
            ),
            "Apply Target Focus against [Saber] and [Lancer] (3 turns) for yourself",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addState",
                    "funcTargetType": "ptAll",
                    "buffs": [{"id": 9999, "type": "upCriticaldamage"}],
                    "svals": [{"Turn": 3, "Value": 200}],
                    "functvals": [{"id": 3}],
                }
            ),
            "Increase Critical Strength by 20% (3 turns) for all [Genderless] allies",
        )
        # Silent drop regression check: Dantès/Ushiwakamaru enemy offensive/defensive buff removal on attack is preserved
        self.assertEqual(
            fmt_function(
                {
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "buffs": [{"id": 5066, "type": "commandattackBeforeFunction"}],
                    "svals": [{"Turn": 3, "Value": 966580}],
                },
                ctx=ctx,
            ),
            'Apply a state that "Remove Debuffs for one enemy" when Normal attacking before damage (3 turns) for yourself',
        )

        # Category K: SelectAddInfo JP option labels translated to English matching frontend OPTION_TRANSLATIONS
        select_skill = [
            {
                "id": 1001,
                "num": 1,
                "name": "Choice Skill",
                "coolDown": [7] * 10,
                "extraPassive": [],
                "script": {
                    "SelectAddInfo": [
                        {
                            "title": "選択",
                            "btn": [
                                {"name": "消費しない", "conds": []},
                                {"name": "10個消費する", "conds": []},
                            ],
                        }
                    ]
                },
                "functions": [
                    {
                        "funcType": "gainNp",
                        "funcTargetType": "ptOne",
                        "svals": [{"Value": 3000, "ActSelectIndex": 0}],
                    },
                    {
                        "funcType": "gainNp",
                        "funcTargetType": "ptAll",
                        "svals": [{"Value": 2000, "ActSelectIndex": 1}],
                    },
                ],
            }
        ]
        formatted_select = format_skills_structured(select_skill, svt_id=100100)
        self.assertEqual(
            formatted_select[0]["variantsByTier"][0]["effects"],
            [
                "Select 2 Options ([Do not expend] / [Expend 10 Critical Stars])",
                "[Do not expend] Increase NP Gauge by 30% for a single ally",
                "[Expend 10 Critical Stars] Increase NP Gauge by 20% for all allies",
            ],
        )

    def test_np_duplicate_effect_collapsing(self):
        fn_dmg = {
            "funcType": "damageNp",
            "funcTargetType": "enemy",
            "svals": [{"Value": 6000}, {"Value": 10000}],
        }
        fn_dmg_2 = {
            "funcType": "damageNp",
            "funcTargetType": "enemy",
            "svals": [{"Value": 7000}, {"Value": 11000}],
        }

        # 1. True Name Reveal (??? vs revealed name with identical effects) -> single variant, revealed name
        true_name_nps = [
            {
                "id": 202100,
                "num": 1,
                "strengthStatus": 0,
                "priority": 100,
                "name": "???",
                "card": "2",
                "effectFlags": ["attackEnemyOne"],
                "npDistribution": [100],
                "npGain": {"buster": [87]},
                "functions": [fn_dmg],
                "releaseConditions": [],
            },
            {
                "id": 202101,
                "num": 1,
                "strengthStatus": 0,
                "priority": 101,
                "name": "On Arorikya Sowaka",
                "card": "2",
                "effectFlags": ["attackEnemyOne"],
                "npDistribution": [100],
                "npGain": {"buster": [87]},
                "functions": [fn_dmg],
                "releaseConditions": [],
            },
        ]
        slot_tn = format_np_structured(true_name_nps, 202100)[0]
        var_tn = slot_tn["variantsByTier"][0]
        self.assertEqual(var_tn["forms"], [])
        self.assertEqual(var_tn["name"], "On Arorikya Sowaka")
        self.assertEqual(var_tn["cleanTitle"], "Noble Phantasm (On Arorikya Sowaka)")

        # 2. Identical duplicate NP variants (e.g. animation swap with same name and effects) -> single variant
        same_nps = [
            dict(true_name_nps[1], id=101701, priority=101, name="Kurikara Divine Blade"),
            dict(true_name_nps[1], id=101702, priority=102, name="Kurikara Divine Blade"),
        ]
        slot_same = format_np_structured(same_nps, 101700)[0]
        self.assertEqual(slot_same["variantsByTier"][0]["forms"], [])

        # 3. Empty-function ??? placeholder dropped (Miyamoto Iori pattern) -> single variant
        iori_nps = [
            dict(true_name_nps[1], id=106001, priority=101, name="Hidden Sword"),
            {
                "id": 106099,
                "num": 1,
                "strengthStatus": 0,
                "priority": 199,
                "name": "???",
                "card": "2",
                "effectFlags": [],
                "npDistribution": [],
                "npGain": {"buster": [42]},
                "functions": [],
                "releaseConditions": [],
            },
        ]
        slot_iori = format_np_structured(iori_nps, 106000)[0]
        self.assertEqual(slot_iori["variantsByTier"][0]["forms"], [])
        self.assertEqual(slot_iori["variantsByTier"][0]["name"], "Hidden Sword")

        # 4. Duplicate 3rd Ascension collapsed while keeping distinct 1st&2nd Ascension (Elisabeth pattern)
        elisabeth_nps = [
            dict(true_name_nps[1], id=306201, priority=103, name="Bathory", functions=[fn_dmg], releaseConditions=[]),
            dict(
                true_name_nps[1],
                id=306202,
                priority=102,
                name="Veilmarsh",
                functions=[fn_dmg_2],
                releaseConditions=[{"condType": "equipWithTargetCostume", "condNum": 3}],
            ),
            dict(
                true_name_nps[1],
                id=306204,
                priority=104,
                name="Veilmarsh",
                functions=[fn_dmg_2],
                releaseConditions=[{"condType": "equipWithTargetCostume", "condNum": 3}],
            ),
        ]
        slot_eli = format_np_structured(elisabeth_nps, 306200)[0]
        forms_eli = slot_eli["variantsByTier"][0]["forms"]
        self.assertEqual(len(forms_eli), 2)
        self.assertEqual([f["label"] for f in forms_eli], ["1st&2nd Ascension", "3rd Ascension"])
        self.assertEqual([f["formIndex"] for f in forms_eli], [0, 1])

    def test_skill_duplicate_effect_collapsing(self):
        fn_atk = {
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [{"id": 1, "type": "upAtk"}],
            "svals": [{"Turn": 3, "Value": 200}, {"Turn": 3, "Value": 300}],
        }
        dup_skills = [
            {
                "id": 99001,
                "num": 1,
                "strengthStatus": 0,
                "name": "???",
                "coolDown": [7, 6, 5],
                "functions": [fn_atk],
                "skillSvts": [{"svtId": 990000, "releaseConditions": [{"condType": "equipWithTargetCostume", "condNum": 1}]}],
            },
            {
                "id": 99002,
                "num": 1,
                "strengthStatus": 0,
                "name": "Real Skill Name A",
                "coolDown": [7, 6, 5],
                "functions": [fn_atk],
                "skillSvts": [{"svtId": 990000, "releaseConditions": [{"condType": "equipWithTargetCostume", "condNum": 3}]}],
            },
        ]
        slot = format_skills_structured(dup_skills, svt_id=990000)[0]
        var0 = slot["variantsByTier"][0]
        self.assertEqual(var0["forms"], [])
        self.assertEqual(var0["cleanTitle"], "Skill 1 (Real Skill Name A)")

    def test_extract_saint_graphs_np_and_skill_names(self):
        u = "https://static.atlasacademy.io/JP/CharaGraph/%s/%s.png"
        svt = {
            "id": 990000,
            "name": "Test Servant",
            "noblePhantasms": [{"id": 990001, "name": "Base NP"}],
            "skills": [
                {"id": 9901, "num": 1, "name": "Base Skill 1"},
                {"id": 9902, "num": 2, "name": "Base Skill 2"},
            ],
            "ascensionAdd": {
                "overWriteTDName": {
                    "ascension": {"0": "Base NP", "3": "Ascended NP", "4": "Ascended NP"},
                    "costume": {"11": "Costume NP"},
                },
                "overwriteSkillName": {
                    "ascension": {
                        "0": [{"id": 9901, "value": "Base Skill 1"}],  # no-op skipped
                        "3": [{"id": 9901, "value": "Ascended Skill 1"}],
                    },
                    "costume": {
                        "11": [{"id": 9902, "value": "Costume Skill 2"}],
                    },
                },
            },
            "extraAssets": {
                "charaGraph": {
                    "ascension": {
                        "1": u % ("990000", "a1"),
                        "3": u % ("990000", "a3"),
                        "4": u % ("990000", "a4"),
                    },
                    "costume": {
                        "990030": u % ("990030", "c1"),
                    },
                }
            },
            "profile": {
                "costume": {
                    "990030": {"id": 11, "shortName": "Dress"},
                }
            },
        }
        entries, _ = extract_saint_graphs(svt)
        by_key = {e["key"]: e for e in entries}
        self.assertNotIn("npName", by_key["1"])
        self.assertNotIn("skillNames", by_key["1"])
        self.assertEqual(by_key["3"].get("npName"), "Ascended NP")
        self.assertEqual(by_key["3"].get("skillNames"), {"skill_1": "Ascended Skill 1"})
        self.assertEqual(by_key["4"].get("npName"), "Ascended NP")
        self.assertEqual(by_key["990030"].get("npName"), "Costume NP")
        self.assertEqual(by_key["990030"].get("skillNames"), {"skill_2": "Costume Skill 2"})

    def test_np_act_set_weight_labels(self):
        np_data = {
            "id": 901200,
            "num": 1,
            "name": "Dinosaur Summer Goodbye",
            "card": "buster",
            "type": "buster",
            "effectFlags": ["attackEnemyOne"],
            "npDistribution": [33, 33, 34],
            "npGain": {"buster": [67, 67, 67, 67, 67]},
            "script": {},
            "functions": [
                {
                    "funcId": 1,
                    "funcType": "damageNp",
                    "funcTargetType": "enemy",
                    "funcTargetTeam": "enemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 600}],
                    "svals2": [{"Rate": 1000, "Value": 800}],
                    "svals3": [{"Rate": 1000, "Value": 900}],
                    "svals4": [{"Rate": 1000, "Value": 950}],
                    "svals5": [{"Rate": 1000, "Value": 1000}],
                },
                {
                    "funcId": 2,
                    "funcType": "gainStar",
                    "funcTargetType": "player",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 30, "ActSet": 1, "ActSetWeight": 33}],
                },
                {
                    "funcId": 3,
                    "funcType": "gainNp",
                    "funcTargetType": "ptAll",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 2000, "ActSet": 2, "ActSetWeight": 33}],
                },
                {
                    "funcId": 4,
                    "funcType": "addStateShort",
                    "funcTargetType": "ptAll",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 101, "type": "upAtk", "name": "ATK Up"}],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200, "ActSet": 3, "ActSetWeight": 33}],
                },
            ],
        }
        info = _extract_single_np_data(np_data)
        fx = info["effects"]
        self.assertEqual(fx.count("[33% Chance]"), 3)
        first_chance_idx = fx.index("[33% Chance]")
        self.assertGreater(first_chance_idx, 0)
        self.assertIn("Deal significant damage", fx[0])
        self.assertEqual(fx[first_chance_idx + 1], "Gain Critical Stars by 30")
        second_chance_idx = fx.index("[33% Chance]", first_chance_idx + 1)
        self.assertIn("NP Gauge", fx[second_chance_idx + 1])

    def test_append_skills_slot_and_formatting(self):
        svt = _make_standard_servant()
        svt["appendPassive"] = [
            {
                "num": 100,
                "priority": 1,
                "skill": {
                    "id": 3001000,
                    "name": "Extra Attack Boost",
                    "functions": [
                        {
                            "funcId": 30003,
                            "funcType": "addStateShort",
                            "funcTargetType": "self",
                            "funcTargetTeam": "playerAndEnemy",
                            "functvals": [],
                            "funcquestTvals": [],
                            "buffs": [{"id": 101, "type": "upCommandall", "name": "Extra Up", "ckSelfIndv": [{"id": 4004, "name": "cardExtra"}]}],
                            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 300}, {"Rate": 1000, "Turn": -1, "Count": -1, "Value": 500}],
                        }
                    ],
                },
            },
            {
                "num": 104,
                "priority": 1,
                "skill": {
                    "id": 3034000,
                    "name": "Skill Reload",
                    "functions": [
                        {
                            "funcId": 30170,
                            "funcType": "addState",
                            "funcTargetType": "self",
                            "funcTargetTeam": "playerAndEnemy",
                            "functvals": [],
                            "funcquestTvals": [],
                            "buffs": [{"id": 30059, "type": "shortenSkillAfterUseSkill", "name": "Reduce Cooldown after Skill Use"}],
                            "svals": [
                                {"Rate": 1000, "Turn": -1, "Count": 1, "Value": 1, "ShortenMaxCountEachSkill": [1, 1, 1]},
                                {"Rate": 1000, "Turn": -1, "Count": 3, "Value": 1, "ShortenMaxCountEachSkill": [1, 1, 1]},
                            ],
                        }
                    ],
                },
            },
        ]
        payload = build_servant_info_payload(svt, svt_by_id={svt["id"]: svt}, skill_by_id={})
        self._assert_clean_schema(payload)
        fmt = payload["formatted"]
        self.assertNotIn("appendSkills", fmt)
        self.assertEqual(fmt["slots"][-1]["slotKey"], "append_1")
        self.assertEqual(fmt["slots"][-2]["slotKey"], "passive_1")
        ap_slot = fmt["slots"][-1]
        self.assertEqual(ap_slot["slotKey"], "append_1")
        self.assertEqual(ap_slot["type"], "append")
        effects = ap_slot["variantsByTier"][0]["effects"]
        self.assertEqual(effects[0], "Increase Extra Card effectiveness by 30-50% for yourself")
        self.assertEqual(effects[1], "Reduce used skill's cooldown by 1 after Skill Use (1-3 times, max 1 time per skill) for yourself")

    def test_loss_np_enemy_targets_pruned(self):
        from servant_info_converter.function_formatter import fmt_function

        def loss_np(target_type, team="playerAndEnemy"):
            return {
                "funcId": 995,
                "funcType": "lossNp",
                "funcTargetType": target_type,
                "funcTargetTeam": team,
                "svals": [{"Rate": 1000, "Value": 2000}],
            }

        # Enemies have no NP gauge, only Charge: every enemy-side target is pruned.
        for target_type in ("enemy", "enemyOne", "enemyAll"):
            self.assertIsNone(fmt_function(loss_np(target_type)), target_type)

        # Player-side NP loss is a real demerit and still renders.
        self.assertEqual(fmt_function(loss_np("self")), "Decrease NP Gauge by 20% for yourself [Demerit]")

    def test_hide_miss_and_internal_dummy_exclusions(self):
        inner_death = {
            "id": 970911,
            "functions": [
                {
                    "funcId": 23451,
                    "funcType": "forceInstantDeath",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "script": {"funcIndividuality": [{"id": 3139, "name": "unknown"}]},
                    "buffs": [],
                    "svals": [{"Rate": 5000, "HideMiss": 1, "HideNoEffect": 1}],
                }
            ],
        }
        delay_fn = {
            "funcId": 23446,
            "funcType": "addStateShort",
            "funcTargetType": "ptOne",
                    "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 6081, "type": "delayFunction", "name": "Delayed Effect", "vals": [{"id": 3005}]}],
            "svals": [{"Rate": 5000, "Turn": 3, "Count": -1, "Value": 970911}],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_death if sid == 970911 else None)
        res = fmt_function(delay_fn, ctx=ctx)
        self.assertEqual(res, 'After 3 turns "Apply Death <Ignore Guts> for yourself [Demerit]" (3 turns) for a single ally')

        # Servant 353 Lady Avalon Skill 3: downNpturnval enemy-targeting debuff
        down_np_turn_val_fn = {
            "funcId": 9131,
            "funcType": "addState",
            "funcTargetType": "enemyAll",
            "funcTargetTeam": "enemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 4539, "type": "downNpturnval", "name": "Charge Down Each Turn"}],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": 1, "Value": 1}],
        }
        self.assertEqual(
            fmt_function(down_np_turn_val_fn),
            "Apply a state where Charge is decreased by 1 each turn (1 time) for all enemies",
        )

        # Internal dummy hooks remain suppressed
        dummy_indv = {
            "funcId": 20887,
            "funcType": "addState",
            "funcTargetType": "enemyAll",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 9999, "type": "addIndividuality", "name": ""}],
            "svals": [{"Rate": 5000, "Turn": 1, "Count": -1, "Value": 9999, "HideMiss": 1, "HideNoEffect": 1, "ShowState": -1}],
        }
        self.assertIsNone(fmt_function(dummy_indv))
        dummy_up_dmg = {
            "funcId": 1259,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 100, "type": "upDamage", "name": "Strength Up"}],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 0, "HideMiss": 1, "HideNoEffect": 1, "ShowState": -1}],
        }
        self.assertIsNone(fmt_function(dummy_up_dmg))
        dummy_sub = {
            "funcId": 20888,
            "funcType": "subState",
            "funcTargetType": "enemyAll",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "traitVals": [{"id": 2860, "name": "happyHalloweenCounter"}],
            "buffs": [],
            "svals": [{"Rate": 5000, "HideMiss": 1, "HideNoEffect": 1}],
        }
        self.assertIsNone(fmt_function(dummy_sub))

        # Genuine HideMiss effects render (e.g. Nobukatsu buff + Yamato Takeru deadFunction)
        nobukatsu_fn = {
            "funcId": 5880,
            "funcType": "addStateShort",
            "funcTargetType": "ptAll",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [{"id": 2721, "name": "nobunaga"}],
            "funcquestTvals": [],
            "buffs": [{"id": 142, "type": "upCriticaldamage", "name": "Critical Strength Up"}],
            "svals": [
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 300, "HideMiss": 1, "HideNoEffect": 1},
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 800, "HideMiss": 1, "HideNoEffect": 1},
            ],
        }
        self.assertEqual(
            fmt_function(nobukatsu_fn),
            "Increase Critical Strength by 30-80% (3 turns) for all [Nobunaga] allies",
        )
        dead_fn = {
            "funcId": 21302,
            "funcType": "addState",
            "funcTargetType": "ptFull",
            "funcTargetTeam": "player",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 5513, "type": "deadFunction", "name": ""}],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 970452, "HideMiss": 1, "HideNoEffect": 1, "ShowState": -1}],
        }
        dead_ctx = FetchContext(
            fetch_inner_skill=lambda sid: {
                "id": 970452,
                "functions": [
                    {
                        "funcId": 465,
                        "funcType": "gainNp",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "svals": [{"Rate": 1000, "Value": 2000}],
                    }
                ],
            }
            if sid == 970452
            else None
        )
        self.assertEqual(
            fmt_function(dead_fn, ctx=dead_ctx),
            'Apply a state that "Increase NP Gauge by 20% for yourself" when an ally is defeated for all allies',
        )

    def test_delay_fn_follows_additional_skill_id(self):
        inner_skills = {
            970409: {"id": 970409, "script": {"additionalSkillId": [970412]}, "functions": [{"funcId": 0, "funcType": "none", "funcTargetType": "self"}]},
            970412: {
                "id": 970412,
                "functions": [
                    {
                        "funcId": 7011,
                        "funcType": "moveToLastSubmember",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [],
                        "svals": [{"Rate": 1000}],
                    }
                ],
            },
        }
        fn = {
            "funcId": 21112,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 5447, "type": "delayFunction", "name": "Preparing Replacement"}],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": 1, "Value": 970409}],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_skills.get(sid))
        res = fmt_function(fn, ctx=ctx)
        self.assertEqual(
            res,
            'After 1 turn "Retreat to the sub-member slot <cannot retreat if there is only 1 allied Servant on the field>" (1 time, 1 turn) for yourself',
        )

    def test_consecutive_same_func_id_not_collapsed_and_passive_stacking(self):
        skills = [
            {
                "id": 25550,
                "num": 2,
                "name": "Morph A",
                "strengthStatus": 0,
                "coolDown": [7, 5],
                "script": {},
                "functions": [
                    {
                        "funcId": 176,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [{"id": 120, "type": "upDefence", "name": "DEF Up"}],
                        "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 300}, {"Rate": 1000, "Turn": 1, "Count": -1, "Value": 300}],
                    },
                    {
                        "funcId": 176,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [{"id": 120, "type": "upDefence", "name": "DEF Up"}],
                        "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 100}, {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 300}],
                    },
                ],
            }
        ]
        slots = format_skills_structured(skills, 500300)
        fx = slots[0]["variantsByTier"][0]["effects"]
        self.assertEqual(
            fx,
            ["Increase DEF by 30% (1 turn) for yourself", "Increase DEF by 10-30% (3 turns) for yourself"],
        )

        passives = [
            {
                "id": 34550,
                "name": "Magic Resistance A",
                "functions": [
                    {
                        "funcId": 388,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [{"id": 160, "type": "upTolerance", "name": "Debuff Resist Up"}],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 200}],
                    }
                ],
            },
            {
                "id": 30350,
                "name": "Core of the Goddess C",
                "functions": [
                    {
                        "funcId": 389,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [{"id": 160, "type": "upTolerance", "name": "Debuff Resist Up"}],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 200}],
                    }
                ],
            },
        ]
        p_slots = format_passives_structured({"id": 103900, "classPassive": passives})
        self.assertEqual(
            p_slots[0]["variantsByTier"][0]["effects"],
            ["Increase Debuff Resist by 20% for yourself", "Increase Debuff Resist by 20% for yourself"],
        )

    def test_skill_conditions_gates_userate_substate_and_prefixes(self):
        # QSH S3 Invincible condition
        qsh_fn = {
            "funcId": 23301,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 120, "type": "upDefence", "name": "DEF Up", "script": {"INDIVIDUALITIE": {"id": 3022, "name": "buffInvincible"}}}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 1000}],
        }
        self.assertEqual(fmt_function(qsh_fn), "Increase DEF by 100% (3 turns) while [Invincible] for yourself")

        # Target-trait filter: script INDIVIDUALITIE on a party target weaves into the target phrase
        evt_target_fn = {
            "funcId": 23301,
            "funcType": "addState",
            "funcTargetType": "ptFull",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 120, "type": "upDefence", "name": "DEF Up", "script": {"INDIVIDUALITIE": {"id": 304, "name": "alignmentEvil"}}}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 300}],
        }
        self.assertEqual(fmt_function(evt_target_fn), "Increase DEF by 30% (3 turns) for all [Evil] allies")

        # Same buff on self keeps the "if [Trait] for yourself" self-condition phrasing
        evt_self_fn = dict(evt_target_fn, funcTargetType="self")
        self.assertEqual(fmt_function(evt_self_fn), "Increase DEF by 30% (3 turns) while [Evil] for yourself")

        # Nemo/Noah ParamAddOpIndividualityAndCheck + INDIVIDUALITIE_OR
        nemo_crit = {
            "funcId": 201,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 142, "type": "upCriticaldamage", "name": "Crit Up"}],
            "svals": [
                {
                    "Rate": 1000,
                    "Turn": 3,
                    "Count": -1,
                    "Value": 500,
                    "ParamAddValue": 250,
                    "ParamAddIndividualityTargetType": 32,
                    "ParamAddOpIndividualityAndCheck": [[2005, 2632, 2821, -10000]],
                }
            ],
        }
        self.assertEqual(
            fmt_function(nemo_crit),
            "Increase Critical Strength by 50% <increases by 25% based on the number of [Animal] states> (3 turns) for yourself",
        )

        # skill.script gates
        gated_skills = [
            {"id": 1, "num": 1, "name": "HP High", "coolDown": [5, 5], "script": {"HP_VAL_HIGHER": [500, 500]}, "functions": []},
            {"id": 2, "num": 2, "name": "HP Low", "coolDown": [5, 5], "script": {"HP_PER_LOWER": [500, 500]}, "functions": []},
            {"id": 3, "num": 3, "name": "Init CD", "coolDown": [8, 8], "script": {"battleStartRemainingTurn": [5, 5]}, "functions": []},
            {"id": 4, "num": 4, "name": "Init CD 1", "coolDown": [6, 6], "script": {"battleStartRemainingTurn": [1, 1]}, "functions": []},
        ]
        g_slots = format_skills_structured(gated_skills, 103100)
        self.assertEqual(g_slots[0]["variantsByTier"][0]["effects"], ["[Usable only when HP is 500 or higher]"])
        self.assertEqual(g_slots[1]["variantsByTier"][0]["effects"], ["[Usable only when HP is 50% or lower]"])
        self.assertEqual(g_slots[2]["variantsByTier"][0]["effects"], ["[Cannot use at the start of battle. Requires 5 turns to Charge]"])
        self.assertEqual(g_slots[3]["variantsByTier"][0]["effects"], ["[Cannot use at the start of battle. Requires 1 turn to Charge]"])

        # UseRate, subState Value2, multi-trait get_card_prefix, passive guts prefix
        fionn_fn = {
            "funcId": 686,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 10, "type": "avoidance", "name": "Evade"}],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "UseRate": 600}, {"Rate": 1000, "Turn": 1, "Count": -1, "UseRate": 1000}],
        }
        self.assertEqual(fmt_function(fionn_fn), "60-100% Chance to Apply Evade (1 turn) for yourself")

        jason_fn = {
            "funcId": 3855,
            "funcType": "subState",
            "funcTargetType": "ptOne",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "traitVals": [{"id": 3005, "name": "buffNegativeEffect"}],
            "buffs": [],
            "svals": [{"Rate": 1000, "Value": 0, "Value2": 1}],
        }
        self.assertEqual(fmt_function(jason_fn), "Remove 1 Debuff for a single ally")

        muramasa_fn = {
            "funcId": 6511,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{
                "id": 142,
                "type": "upCriticaldamage",
                "name": "Crit Up",
                "ckOpIndv": [{"id": 3021}, {"id": 3022}, {"id": 3018}],
            }],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 500}, {"Rate": 1000, "Turn": 1, "Count": -1, "Value": 1000}],
        }
        self.assertEqual(
            fmt_function(muramasa_fn),
            "Increase Critical Strength against [Evade or Invincible] enemies by 50-100% (1 turn) for yourself",
        )

        alice_passive = [
            {
                "id": 2342350,
                "name": "Yumina C",
                "functions": [
                    {
                        "funcId": 21418,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [{"id": 200, "type": "guts", "name": "Guts", "ckOpIndv": [{"id": 3096}, {"id": 3097}]}],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": 5, "Value": 1000}],
                    }
                ],
            }
        ]
        alice_slots = format_passives_structured({"id": 505500, "classPassive": alice_passive})
        self.assertEqual(
            alice_slots[0]["variantsByTier"][0]["effects"],
            ["Apply Guts [On Instant Death] by 1000 (5 times) for yourself"],
        )

    def test_stackable_and_activation_chance_guts_formatting(self):
        # Non-stackable standard Guts (buffGroup 600): UseRate rendered inline, no stack label
        kirei_base = {
            "funcId": 21418,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 5248,
                    "type": "guts",
                    "name": "Guts <High Chance>",
                    "buffGroup": 600,
                    "detail": "HPが0になった時、高確率でHPを回復して耐える",
                }
            ],
            "svals": [
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 1, "UseRate": 600},
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 1, "UseRate": 800},
            ],
        }
        self.assertEqual(
            fmt_function(kirei_base),
            "Apply Guts by 1 with 60-80% activation chance (3 turns) for yourself",
        )

        # Stackable Guts (buffGroup 0): qualifier appended inside the duration/count parens
        kirei_stack = dict(
            kirei_base,
            buffs=[
                {
                    "id": 5246,
                    "type": "guts",
                    "name": "Guts",
                    "buffGroup": 0,
                    "detail": "HPが0になった時、HPを回復して耐える(他のガッツ状態と重複可能)",
                }
            ],
            svals=[{"Rate": 1000, "Turn": 3, "Count": 1, "Value": 1}],
        )
        self.assertEqual(
            fmt_function(kirei_stack),
            "Apply Guts by 1 (1 time, 3 turns, stackable with other Guts) for yourself",
        )

        # Kirei rank-up Guts: excludes activation-chance Guts; drop the leading
        # "If not [Chance-Based Guts], " prefix
        kirei_rank = dict(
            kirei_base,
            functvals=[{"id": 2941, "name": "unknown", "negative": True}],
            buffs=[
                {
                    "id": 5766,
                    "type": "guts",
                    "name": "Guts <High Chance>",
                    "buffGroup": 0,
                    "detail": "HPが0になった時、高確率でHPを回復して耐える(他の確率発動でないガッツ状態と重複可能)",
                }
            ],
        )
        self.assertEqual(
            fmt_function(kirei_rank),
            "Apply Guts by 1 with 60-80% activation chance "
            "(3 turns, stackable with Guts states other than those with an activation chance) for yourself",
        )

        # Harada: stackable + activation chance, multiple uses
        harada = {
            "funcId": 21418,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 5959,
                    "type": "guts",
                    "name": "ガッツ<低確率>",
                    "buffGroup": 0,
                    "detail": "HPが0になった時、低確率でHPを回復して耐える(他のガッツ状態と重複可能)",
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": 2, "Value": 1000, "UseRate": 400}],
        }
        self.assertEqual(
            fmt_function(harada),
            "Apply Guts by 1000 with 40% activation chance (2 times, 3 turns, stackable with other Guts) for yourself",
        )

        # Bond CE gutsRatio (id 2946): stackable label, no activation chance
        bond_guts = {
            "funcId": 21418,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 2946,
                    "type": "gutsRatio",
                    "name": "Guts",
                    "buffGroup": 0,
                    "detail": "HPが0になった時、HPを回復して耐える(他のガッツ状態と重複可能)",
                }
            ],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": 1, "Value": 1000}],
        }
        self.assertEqual(
            fmt_function(bond_guts),
            "Apply Guts by 100% (1 time, stackable with other Guts) for yourself",
        )

        # Passive paths: U-Olga stacks (buffGroup 5892 + 重複可能), Kuonji Alice does not
        u_olga = [
            {
                "id": 2163650,
                "functions": [
                    {
                        "funcId": 21418,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [
                            {
                                "id": 5892,
                                "type": "guts",
                                "name": "Guts",
                                "buffGroup": 5892,
                                "detail": "〔人類の脅威〕特性の攻撃によりHPが0になった時、HPを回復して耐える(他のガッツ状態と重複可能)",
                            }
                        ],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": 1, "Value": 5000}],
                    }
                ],
            }
        ]
        u_olga_slots = format_passives_structured({"id": 1000400, "classPassive": u_olga})
        self.assertEqual(
            u_olga_slots[0]["variantsByTier"][0]["effects"],
            ["Apply Guts by 5000 (1 time, stackable with other Guts) for yourself"],
        )

        alice_passive = [
            {
                "id": 2342350,
                "functions": [
                    {
                        "funcId": 21418,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [
                            {
                                "id": 5559,
                                "type": "guts",
                                "name": "Guts ([Death] Activated)",
                                "buffGroup": 5559,
                                "detail": "即死効果を受けた時、HPを回復して耐える",
                            }
                        ],
                        "svals": [{"Rate": 1000, "Turn": -1, "Count": 5, "Value": 1000}],
                    }
                ],
            }
        ]
        alice_slots = format_passives_structured({"id": 1001500, "classPassive": alice_passive})
        self.assertEqual(
            alice_slots[0]["variantsByTier"][0]["effects"],
            ["Apply Guts by 1000 (5 times) for yourself"],
        )

    def test_np_oc_scaling_correction_solo_crit_eresh_medb_chengong(self):
        # 1. Rate OC, gainStar OC, Value2 trigger OC, damageNp OC-bonus, Level-scaling Correction, solo downCriticalrate, Ereshkigal, Medb, Chen Gong, Kingprotea Alter
        inner_miyu = {
            962350: {
                "id": 962350,
                "functions": [
                    {
                        "funcId": 476,
                        "funcType": "gainStar",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [],
                        "svals": [{"Rate": 1000, "Value": 5}, {"Rate": 1000, "Value": 25}],
                    }
                ],
            }
        }
        np_data = {
            "id": 999901,
            "num": 1,
            "name": "Test NP",
            "card": "arts",
            "type": "arts",
            "effectFlags": ["attackEnemyAll"],
            "npDistribution": [50, 50],
            "npGain": {"arts": [50]},
            "script": {},
            "functions": [
                {
                    "funcId": 348,
                    "funcType": "addState",
                    "funcTargetType": "enemyAll",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 348, "type": "donotAct", "name": "Charm", "vals": [{"id": 3012, "name": "Charm"}]}],
                    "svals": [{"Rate": 100, "Turn": 1, "Count": -1}],
                    "svals5": [{"Rate": 500, "Turn": 1, "Count": -1}],
                },
                {
                    "funcId": 477,
                    "funcType": "gainStar",
                    "funcTargetType": "self",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 5}],
                    "svals5": [{"Rate": 1000, "Value": 25}],
                },
                {
                    "funcId": 3275,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 999, "type": "selfturnendFunction", "name": "Protection of Sakatsuki"}],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 962350, "Value2": 1}],
                    "svals5": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 962350, "Value2": 5}],
                },
                {
                    "funcId": 13,
                    "funcType": "damageNp",
                    "funcTargetType": "enemyAll",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 0}],
                    "svals2": [{"Rate": 1000, "Value": 1000}],
                    "svals5": [{"Rate": 1000, "Value": 4000}],
                },
                {
                    "funcId": 16,
                    "funcType": "damageNpIndividual",
                    "funcTargetType": "enemy",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 9000, "Target": 1, "Correction": 1500}, {"Rate": 1000, "Value": 9000, "Target": 1, "Correction": 2500}],
                    "svals5": [{"Rate": 1000, "Value": 9000, "Target": 1, "Correction": 1500}, {"Rate": 1000, "Value": 9000, "Target": 1, "Correction": 2500}],
                },
                {
                    "funcId": 228,
                    "funcType": "addState",
                    "funcTargetType": "enemyAll",
                    "funcTargetTeam": "enemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 228, "type": "downCriticalrate", "name": "Crit Rate Down"}],
                    "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 100}],
                    "svals5": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 500}],
                },
                {
                    "funcId": 21839,
                    "funcType": "displayBuffstring",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "CheckOverChargeStageRange": ["1<="]}],
                    "svals5": [{"Rate": 5000, "CheckOverChargeStageRange": ["1<="]}],
                },
                {
                    "funcId": 1588,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 1588, "type": "pierceDefence", "name": "Ignore DEF"}],
                    "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "HideMiss": 1, "HideNoEffect": 1, "CheckBattlePointPhaseRange": [{"battlePointId": 3300200, "range": ["7<="]}]}],
                },
                {
                    "funcId": 2571,
                    "funcType": "lossHp",
                    "funcTargetType": "enemy",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 0}],
                },
                {
                    "funcId": 2562,
                    "funcType": "addStateShort",
                    "funcTargetType": "enemy",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 148, "type": "downDefence", "name": "DEF Down"}],
                    "svals": [{"Rate": 600, "Turn": 3, "Count": -1, "Value": 100}],
                    "svals5": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 100}],
                },
                {
                    "funcId": 2562,
                    "funcType": "addStateShort",
                    "funcTargetType": "enemy",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 148, "type": "downDefence", "name": "DEF Down"}],
                    "svals": [{"Rate": 600, "Turn": 3, "Count": -1, "Value": 100}],
                    "svals5": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 100}],
                },
                {
                    "funcId": 3851,
                    "funcType": "forceInstantDeath",
                    "funcTargetType": "ptSelfAnotherFirst",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000}],
                },
                {
                    "funcId": 23468,
                    "funcType": "addStateShortUserEquipSkillAvailable",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [{"id": 138, "type": "upNpdamage", "name": "NP Strength Up"}],
                    "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 200, "ParamAddMaxCount": 3}],
                },
            ],
        }
        eresh_svt = {
            "id": 3300200,
            "classPassive": [
                {
                    "id": 2372650,
                    "functions": [
                        {
                            "funcId": 21816,
                            "funcType": "addStateShort",
                            "funcTargetType": "self",
                            "buffs": [{"id": 5659, "type": "treasureDeviceBeforeFunction", "name": ""}],
                            "svals": [{"Rate": 1000, "Value": 970541}],
                        }
                    ],
                }
            ],
        }
        inner_miyu[970541] = {
            "id": 970541,
            "functions": [
                {"funcId": 21806, "funcType": "addBattlePoint", "funcTargetType": "self", "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 5, "CheckOverChargeStageRange": ["1<=", "<=1"]}]},
                {"funcId": 21806, "funcType": "addBattlePoint", "funcTargetType": "self", "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 20, "CheckOverChargeStageRange": ["4<=", "<=4"]}]},
            ],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_miyu.get(sid), svt_data=eresh_svt)
        fx = _extract_single_np_data(np_data, ctx=ctx)["effects"]
        self.assertIn("10-50% Chance to Inflict Charm (1 turn) to all enemies <effect increases with Overcharge>", fx)
        self.assertIn("Gain Critical Stars by 5-25 <effect increases with Overcharge>", fx)
        self.assertIn('Apply [Protection of Sakatsuki] <Apply a state that "Gain Critical Stars by 5-25" at turn end> (3 turns) for yourself <effect increases with Overcharge>', fx)
        self.assertIn("Deal additional heavy damage by 100-400% (at OC2-5) <effect increases with Overcharge> to all enemies", fx)
        self.assertIn("Deal significant Special Attack [Male] by 150-250% damage <Special Attack damage increases with Level> by 900% <effect increases with Level> to a single enemy", fx)
        self.assertIn("Decrease Critical Rate by 10-50% (3 turns) for all enemies <effect increases with Overcharge>", fx)
        self.assertIn("Increases Master Affection Gauge by 5-20 <effect increases with Overcharge> for yourself", fx)
        self.assertIn("When Master Affection Level is 7 or higher, Apply Ignore DEF (1 turn) for yourself", fx)
        self.assertEqual(
            _extract_single_np_data(
                {
                    "id": 3300201,
                    "card": "arts",
                    "npDistribution": [1, 2, 3],
                    "effectFlags": ["attackEnemyAll"],
                    "functions": [
                        {
                            "funcId": 21836,
                            "funcType": "damageNpBattlePointPhase",
                            "funcTargetType": "enemyAll",
                            "funcTargetTeam": "playerAndEnemy",
                            "functvals": [],
                            "funcquestTvals": [],
                            "buffs": [],
                            "svals": [
                                {"Rate": 1000, "Value": 4500, "Value2": 1000, "Target": 3300200, "Correction": 100},
                                {"Rate": 1000, "Value": 7500, "Value2": 1000, "Target": 3300200, "Correction": 100},
                            ],
                        }
                    ],
                }
            )["effects"],
            ["Deal heavy damage <STR increases by 10% per Master Affection Level (Max 10, 110-200%)> by 450-750% <effect increases with Level> to all enemies"],
        )
        self.assertFalse(any("Reduce HP by 0" in line for line in fx))
        self.assertIn("60-100% Chance to Decrease DEF by 10% (3 turns) for one enemy <effect increases with Overcharge> (x2)", fx)
        self.assertIn("Apply Death for the front-most single ally, excluding yourself [Demerit]", fx)
        self.assertIn("Increase NP Strength by 20% per Master Skill drained (Max 3) (1 turn) for yourself", fx)

        # shortenSkill NP formatting: OC-scaling with Value2 (servant 385), OC-scaling without Value2, and fixed Value2 (Mash)
        shorten_oc_np = _extract_single_np_data(
            {
                "id": 505301,
                "card": "buster",
                "npDistribution": [1, 2, 3],
                "effectFlags": ["attackEnemyAll"],
                "functions": [
                    {
                        "funcId": 21032,
                        "funcType": "shortenSkill",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [],
                        "svals": [{"Rate": 1000, "Value": 1, "Value2": 3}],
                        "svals2": [{"Rate": 1000, "Value": 2, "Value2": 3}],
                        "svals3": [{"Rate": 1000, "Value": 3, "Value2": 3}],
                        "svals4": [{"Rate": 1000, "Value": 4, "Value2": 3}],
                        "svals5": [{"Rate": 1000, "Value": 5, "Value2": 3}],
                    },
                    {
                        "funcId": 502,
                        "funcType": "shortenSkill",
                        "funcTargetType": "ptAll",
                        "funcTargetTeam": "player",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [],
                        "svals": [{"Rate": 1000, "Value": 1}],
                        "svals5": [{"Rate": 1000, "Value": 3}],
                    },
                    {
                        "funcId": 99999,
                        "funcType": "shortenSkill",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [],
                        "svals": [{"Rate": 1000, "Value": 5, "Value2": 2}],
                    },
                ],
            }
        )["effects"]
        self.assertEqual(
            shorten_oc_np,
            [
                "Reduce Skill Cooldown by 1-5 for Skill 3 <cooldown turns reduced increase with Overcharge> for yourself",
                "Reduce Skill Cooldown by 1-3 <cooldown turns reduced increase with Overcharge> for all allies",
                "Reduce Skill Cooldown by 5 for Skill 2 for yourself",
            ],
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 502,
                    "funcType": "shortenSkill",
                    "funcTargetType": "ptAll",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 1}],
                }
            ),
            "Reduce Skill Cooldown by 1 for all allies",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 500,
                    "funcType": "shortenSkill",
                    "funcTargetType": "self",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 1, "Value2": 0}, {"Rate": 1000, "Value": 2, "Value2": 0}],
                }
            ),
            "Reduce Skill Cooldown by 1-2 for yourself",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 99998,
                    "funcType": "shortenSkill",
                    "funcTargetType": "self",
                    "funcTargetTeam": "player",
                    "functvals": [],
                    "funcquestTvals": [],
                    "buffs": [],
                    "svals": [{"Rate": 1000, "Value": 1, "Value2": 2}, {"Rate": 1000, "Value": 2, "Value2": 2}],
                }
            ),
            "Reduce Skill Cooldown by 1-2 for Skill 2 for yourself",
        )

    def test_master_affection_gauge_and_fullness_formatting(self):
        # Space Ereshkigal (BattlePointId 3300200) uses Master Affection Gauge
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 21806,
                    "funcType": "addBattlePoint",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 5}],
                }
            ),
            "Increases Master Affection Gauge by 5 for yourself",
        )
        # Beni-Enma (BattlePointId 705300) preserves Fullness gauge
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 23459,
                    "funcType": "addBattlePoint",
                    "funcTargetType": "ptAll",
                    "funcTargetTeam": "player",
                    "svals": [{"Rate": 1000, "BattlePointId": 705300, "BattlePointValue": 2}],
                }
            ),
            "Increases Fullness gauge by 2 for all allies",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 23460,
                    "funcType": "subBattlePoint",
                    "funcTargetType": "self",
                    "funcTargetTeam": "player",
                    "svals": [{"Rate": 1000, "BattlePointId": 705300, "BattlePointValue": 2}],
                }
            ),
            "Reduces the fullness gauge by 2",
        )
        # Inner treasureDeviceBeforeFunction (970541) uses Master Affection Gauge
        inner_ctx = FetchContext(
            fetch_inner_skill=lambda sid: (
                {
                    "id": 970541,
                    "functions": [
                        {
                            "funcId": 21806,
                            "funcType": "addBattlePoint",
                            "funcTargetType": "self",
                            "funcTargetTeam": "playerAndEnemy",
                            "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 5}],
                        },
                        {
                            "funcId": 21806,
                            "funcType": "addBattlePoint",
                            "funcTargetType": "self",
                            "funcTargetTeam": "playerAndEnemy",
                            "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 10}],
                        },
                    ],
                }
                if sid == 970541
                else None
            )
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 21816,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "buffs": [{"id": 5659, "type": "treasureDeviceBeforeFunction", "name": ""}],
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 970541, "Value2": 1}],
                },
                ctx=inner_ctx,
            ),
            'Apply a state that "Increases Master Affection Gauge by 5 for yourself & Increases Master Affection Gauge by 10 for yourself" when using NP for yourself',
        )
        # Passive trigger parsed from inner skill 970532
        bp_ctx = FetchContext(
            fetch_inner_skill=lambda sid: {
                "id": 970532,
                "functions": [
                    {
                        "funcId": 21806,
                        "funcType": "addBattlePoint",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 3}],
                    }
                ],
            }
            if sid == 970532
            else None
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 21811,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "buffs": [{"id": 5654, "type": "skillBeforeFunction", "name": ""}],
                    "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 970532, "Value2": 1}],
                },
                ctx=bp_ctx,
            ),
            'Apply a state that "Increases Master Affection Gauge by 3 for yourself" when using a skill for yourself',
        )
        # Phase boundaries: Level 1, 4, 10 (10<= collapses to exact Lv. 10 for 3300200)
        bp_phase_ctx = FetchContext(
            svt_data={
                "id": 3300200,
                "battlePoints": [{"id": 3300200, "phases": [{"phase": p} for p in range(11)]}],
            }
        )
        for lvl, expected_cond in (
            (1, "When Master Affection Level is 1 or higher"),
            (4, "When Master Affection Level is 4 or higher"),
            (10, "When Master Affection Level is 10"),
        ):
            res = fmt_function(
                {
                    "funcId": 878,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "buffs": [{"id": 248, "type": "upGrantInstantdeath", "name": "Death Chance Up"}],
                    "svals": [
                        {
                            "Rate": 1000,
                            "Turn": 1,
                            "Count": -1,
                            "Value": 1000,
                            "CheckBattlePointPhaseRange": [{"battlePointId": 3300200, "range": [f"{lvl}<="]}],
                        }
                    ],
                },
                ctx=bp_phase_ctx,
            )
            self.assertEqual(res, f"{expected_cond}, Increase Death Success Rate by 100% (1 turn) for yourself")
        # Exact phase and non-3300200 BattlePoint ID fallback
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 878,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "buffs": [{"id": 248, "type": "upGrantInstantdeath", "name": "Death Chance Up"}],
                    "svals": [
                        {
                            "Rate": 1000,
                            "Turn": 1,
                            "Count": -1,
                            "Value": 1000,
                            "CheckBattlePointPhaseRange": [{"battlePointId": 9999999, "range": ["10<="]}],
                        }
                    ],
                }
            ),
            "When Battle Point Level is 10 or higher, Increase Death Success Rate by 100% (1 turn) for yourself",
        )
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 878,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "buffs": [{"id": 248, "type": "upGrantInstantdeath", "name": "Death Chance Up"}],
                    "svals": [
                        {
                            "Rate": 1000,
                            "Turn": 1,
                            "Count": -1,
                            "Value": 1000,
                            "CheckBattlePointPhaseRange": [{"battlePointId": 3300200, "range": ["5"]}],
                        }
                    ],
                }
            ),
            "When Master Affection Level is 5, Increase Death Success Rate by 100% (1 turn) for yourself",
        )
        # Non-3300200 displayBuffstring + CheckOverChargeStageRange is ignored
        self.assertIsNone(
            fmt_function(
                {
                    "funcId": 99999,
                    "funcType": "displayBuffstring",
                    "funcTargetType": "self",
                    "funcTargetTeam": "playerAndEnemy",
                    "svals": [{"Rate": 1000, "CheckOverChargeStageRange": ["1<="]}],
                }
            )
        )
        # Non-3300200 damageNpBattlePointPhase falls back to Battle Point Level
        self.assertEqual(
            _extract_single_np_data(
                {
                    "id": 9999901,
                    "card": "arts",
                    "npDistribution": [1, 2, 3],
                    "effectFlags": ["attackEnemyAll"],
                    "functions": [
                        {
                            "funcId": 21836,
                            "funcType": "damageNpBattlePointPhase",
                            "funcTargetType": "enemyAll",
                            "funcTargetTeam": "playerAndEnemy",
                            "functvals": [],
                            "funcquestTvals": [],
                            "buffs": [],
                            "svals": [
                                {"Rate": 1000, "Value": 4500, "Value2": 1000, "Target": 9999999, "Correction": 100},
                                {"Rate": 1000, "Value": 7500, "Value2": 1000, "Target": 9999999, "Correction": 100},
                            ],
                        }
                    ],
                }
            )["effects"],
            ["Deal heavy damage <STR increases by 10% per Battle Point Level (Max 10, 110-200%)> by 450-750% <effect increases with Level> to all enemies"],
        )
        # Infinity Indicator EX passive parses FriendShipAbove & StartingPosition directly from API
        from servant_info_converter.skill_formatter import _fmt_passive_skill_list
        passive_lines = _fmt_passive_skill_list([
            {
                "id": 2372650,
                "functions": [
                    {
                        "funcId": 21806,
                        "funcType": "addBattlePoint",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 5, "FriendShipAbove": 5}],
                    },
                    {
                        "funcId": 21806,
                        "funcType": "addBattlePoint",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "svals": [{"Rate": 1000, "BattlePointId": 3300200, "BattlePointValue": 5, "StartingPosition": [1, 2, 3]}],
                    },
                ],
            }
        ])
        self.assertEqual(
            passive_lines,
            [
                "When Bond Lv. is 5 or higher, Increases Master Affection Gauge by 5 for yourself",
                "When in Starting Party, Increases Master Affection Gauge by 5 for yourself",
            ],
        )

    def test_sub_individuality_and_npattack_prev_buff(self):
        sub_indv_fn = {
            "funcId": 9620,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 5489, "type": "subIndividuality", "name": ""}],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 301, "HideMiss": 1, "HideNoEffect": 1, "ShowState": -1}],
        }
        self.assertEqual(fmt_function(sub_indv_fn), "Remove [Chaotic] trait for yourself")

        hokusai_inner = {
            961313: {
                "id": 961313,
                "functions": [
                    {
                        "funcId": 194,
                        "funcType": "addStateShort",
                        "funcTargetType": "enemy",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [{"id": 148, "type": "downDefence", "name": "DEF Down"}],
                        "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 100}, {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}],
                    }
                ],
            }
        }
        np_prev_fn = {
            "funcId": 2096,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 894, "type": "npattackPrevBuff", "name": 'Pseudonym "Iseidako"', "ckSelfIndv": [{"id": 4001, "name": "cardArts"}]}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 4, "SkillID": 961313, "HideMiss": 1, "HideNoEffect": 1}],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: hokusai_inner.get(sid))
        self.assertEqual(
            fmt_function(np_prev_fn, ctx=ctx),
            'Apply a state that "Decrease DEF by 10-20% (3 turns) for one enemy" when Arts attacking with NP before damage (3 turns) for yourself',
        )

    def test_lord_logres_and_oberon_s3_special_sleep(self):
        inner_skills = {
            970829: {
                "id": 970829,
                "functions": [
                    {
                        "funcId": 23177,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [
                            {
                                "id": 6011,
                                "type": "donotAct",
                                "name": "湖水の夢",
                                "vals": [
                                    {"id": 3005, "name": "buffNegativeEffect"},
                                    {"id": 3045, "name": "buffImmobilize"},
                                    {"id": 3010, "name": "buffMentalEffect"},
                                    {"id": 3066, "name": "buffSleep"},
                                    {"id": 3076, "name": "cantBeSacrificed"},
                                ],
                            }
                        ],
                        "svals": [{"Rate": 5000, "Turn": t, "Count": -1} for t in (6, 6, 6, 6, 6, 4, 4, 4, 4, 2)],
                    },
                    {
                        "funcId": 23178,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "enemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [
                            {
                                "id": 6012,
                                "type": "donotAct",
                                "name": "湖水の夢",
                                "vals": [
                                    {"id": 3005, "name": "buffNegativeEffect"},
                                    {"id": 3066, "name": "buffSleep"},
                                    {"id": 3076, "name": "cantBeSacrificed"},
                                ],
                            }
                        ],
                        "svals": [{"Rate": 5000, "Turn": t, "Count": -1} for t in (6, 6, 6, 6, 6, 4, 4, 4, 4, 2)],
                    },
                    {
                        "funcId": 7485,
                        "funcType": "addState",
                        "funcTargetType": "self",
                        "funcTargetTeam": "playerAndEnemy",
                        "functvals": [],
                        "funcquestTvals": [],
                        "buffs": [{"id": 3760, "type": "donotReplace", "name": ""}],
                        "svals": [
                            {
                                "Rate": 5000,
                                "Turn": t,
                                "Count": -1,
                                "HideMiss": 1,
                                "HideNoEffect": 1,
                                "ShowState": -1,
                            }
                            for t in (6, 6, 6, 6, 6, 4, 4, 4, 4, 2)
                        ],
                    },
                ],
            }
        }
        logres_delay_fn = {
            "funcId": 23146,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 6005, "type": "delayFunction", "name": "エニス・グイトリン"}],
            "svals": [{"Rate": 5000, "Turn": 3, "Count": -1, "Value": 970829, "Value2": i} for i in range(1, 11)],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_skills.get(sid))
        self.assertEqual(
            fmt_function(logres_delay_fn, ctx=ctx),
            'After 3 turns "500% Chance to Apply [Lake Water Dream] '
            "<nullify Resistance, unable to remove, unable to select Sacrifice, unable to Order Change> "
            '(6-2 turns) for yourself" (3 turns) for yourself',
        )

        inner_skills[966458] = {
            "id": 966458,
            "functions": [
                {"funcId": 803, "funcType": "subState", "funcTargetType": "self", "funcTargetTeam": "playerAndEnemy", "traitVals": [{"id": 3004}], "svals": [{"Rate": 10000}]},
                {
                    "funcId": 7481, "funcType": "addState", "funcTargetType": "self", "funcTargetTeam": "player",
                    "buffs": [{"id": 3757, "type": "donotAct", "name": "Eternal Slumber", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_558.png", "vals": [{"id": 3005}, {"id": 3066}, {"id": 3076}]}],
                    "svals": [{"Rate": 5000, "Turn": -1, "Count": -1, "ForceAddState": 1, "UnSubState": 1}],
                },
                {
                    "funcId": 9862, "funcType": "addState", "funcTargetType": "self", "funcTargetTeam": "player",
                    "buffs": [{"id": 181, "type": "upHate", "name": "Target Focused", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_323.png", "vals": [{"id": 3004}, {"id": 3023}]}],
                    "svals": [{"Rate": 5000, "Turn": 3, "Count": -1, "Value": 3000}],
                },
            ],
        }
        oberon_s3_fn = {
            "funcId": 7367,
            "funcType": "addState",
            "funcTargetType": "ptOne",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [{"id": 3712, "type": "selfturnendFunction", "name": "Ending of Dreams", "vals": [{"id": 3005}]}],
            "svals": [{"Rate": 5000, "Turn": -1, "Count": 1, "Value": 966458, "Value2": 1, "ForceAddState": 1, "UnSubState": 1}],
        }
        self.assertEqual(
            fmt_function(oberon_s3_fn, ctx=ctx),
            'Inflict Ending of Dreams <Apply a state that "Remove Buffs for yourself & Apply [Eternal Slumber] '
            "{{icon:bufficon_558}} <nullify Resistance, unable to remove, unable to select Sacrifice, unable to Order Change> for yourself "
            '& Apply Target Focus {{icon:bufficon_323}} (3 turns) for yourself" at turn end> (1 time) for a single ally '
            "<nullify Resistance, unable to remove> [Demerit]",
        )

    def test_trigger_inner_skill_filters_enemy_side_effects(self):
        inner_skills = {
            970480: {
                "id": 970480,
                "functions": [
                    {
                        "funcId": 467,
                        "funcType": "gainNp",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "svals": [{"Rate": 1000, "Value": 3000}],
                    },
                    {
                        "funcId": 470,
                        "funcType": "hastenNpturn",
                        "funcTargetType": "self",
                        "funcTargetTeam": "enemy",
                        "svals": [{"Rate": 1000, "Value": 1}],
                    },
                ],
            },
            970962: {
                "id": 970962,
                "functions": [
                    {
                        "funcId": 727,
                        "funcType": "gainStar",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "svals": [{"Rate": 1000, "Value": 5}],
                    },
                    {
                        "funcId": 214,
                        "funcType": "addStateShort",
                        "funcTargetType": "self",
                        "funcTargetTeam": "enemy",
                        "buffs": [{"id": 159, "type": "upCriticalrate", "name": "Critical Rate Up"}],
                        "svals": [{"Rate": 1000, "Turn": 2, "Count": -1, "Value": 100}],
                    },
                ],
            },
            966456: {
                "id": 966456,
                "functions": [
                    {
                        "funcId": 995,
                        "funcType": "lossNp",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "svals": [{"Rate": 1000, "Value": 2000}],
                    },
                    {
                        "funcId": 996,
                        "funcType": "delayNpturn",
                        "funcTargetType": "self",
                        "funcTargetTeam": "enemy",
                        "svals": [{"Rate": 1000, "Value": 1}],
                    },
                ],
            },
            970545: {
                "id": 970545,
                "functions": [
                    {
                        "funcId": 473,
                        "funcType": "delayNpturn",
                        "funcTargetType": "enemy",
                        "funcTargetTeam": "enemy",
                        "svals": [{"Rate": 1000, "Value": 1}],
                    }
                ],
            },
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_skills.get(sid))

        cagliostro_s2_fn = {
            "funcId": 21385,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [{"id": 5525, "type": "gutsFunction", "name": "Triggers When Guts Activates"}],
            "svals": [{"Rate": 1000, "Turn": 5, "Count": 1, "Value": 970480}],
        }
        self.assertEqual(
            fmt_function(cagliostro_s2_fn, ctx=ctx),
            'Apply a state that "Increase NP Gauge by 30% for yourself" when Guts is activated (1 time, 5 turns) for yourself',
        )

        tamamo_cat_s1_fn = {
            "funcId": 23635,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [{"id": 159, "type": "attackAfterFunction", "name": "Triggers When Attacking"}],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 970962}],
        }
        self.assertEqual(
            fmt_function(tamamo_cat_s1_fn, ctx=ctx),
            'Apply a state that "Gain Critical Stars by 5" when attacking after damage (3 turns) for yourself',
        )

        oberon_s2_fn = {
            "funcId": 21634,
            "funcType": "addState",
            "funcTargetType": "ptOne",
            "funcTargetTeam": "player",
            "buffs": [{"id": 3709, "type": "selfturnendFunction", "name": "Morning Lark"}],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": 1, "Value": 966456}],
        }
        self.assertEqual(
            fmt_function(oberon_s2_fn, ctx=ctx),
            'Apply [Morning Lark] <Apply a state that "Decrease NP Gauge by 20% for yourself [Demerit]" at turn end> (1 time) for a single ally',
        )

        ciel_s2_fn = {
            "funcId": 21924,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 5740,
                    "type": "attackAfterFunction",
                    "name": "Triggers When Attacking",
                    "ckSelfIndv": [{"id": 4001, "name": "cardArts"}],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 970545}],
        }
        self.assertEqual(
            fmt_function(ciel_s2_fn, ctx=ctx),
            'Apply a state that "Decrease Charge for one enemy" when Arts attacking after damage (3 turns) for yourself',
        )

    def test_sub_state_remove_buffs_pluralization(self):
        remove_all_buffs_fn = {
            "funcId": 1001,
            "funcType": "subState",
            "funcTargetType": "enemy",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "traitVals": [{"id": 3004, "name": "buffPositiveEffect"}],
            "buffs": [],
            "svals": [{"Rate": 1000}],
        }
        self.assertEqual(fmt_function(remove_all_buffs_fn), "Remove Buffs for one enemy")
        self.assertEqual(fmt_np_function(remove_all_buffs_fn), "Remove Buffs for one enemy")

        remove_one_buff_fn = {
            **remove_all_buffs_fn,
            "svals": [{"Rate": 1000, "Value2": 1}],
        }
        self.assertEqual(fmt_function(remove_one_buff_fn), "Remove 1 Buff for one enemy")
        self.assertEqual(fmt_np_function(remove_one_buff_fn), "Remove 1 Buff for one enemy")

        remove_atk_buffs_np_fn = {
            "funcId": 1002,
            "funcType": "subState",
            "funcTargetType": "enemyAll",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "traitVals": [{"id": 3006, "name": "buffAtkUp"}],
            "buffs": [],
            "svals": [{"Rate": 1000}],
        }
        self.assertEqual(fmt_np_function(remove_atk_buffs_np_fn), "Remove ATK Buffs for all enemies")

        remove_all_debuffs_fn = {
            "funcId": 1003,
            "funcType": "subState",
            "funcTargetType": "ptAll",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "traitVals": [{"id": 3005, "name": "buffNegativeEffect"}],
            "buffs": [],
            "svals": [{"Rate": 1000}],
        }
        self.assertEqual(fmt_function(remove_all_debuffs_fn), "Remove Debuffs for all allies")
        self.assertEqual(fmt_np_function(remove_all_debuffs_fn), "Remove Debuffs for all allies")

        remove_mental_debuffs_fn = {
            **remove_all_debuffs_fn,
            "traitVals": [{"id": 3010, "name": "buffMentalEffect"}],
        }
        self.assertEqual(fmt_function(remove_mental_debuffs_fn), "Remove Mental Debuffs for all allies")

        remove_one_def_buff_fn = {
            **remove_all_buffs_fn,
            "traitVals": [{"id": 3007, "name": "buffDefUp"}],
            "svals": [{"Rate": 1000, "Value2": 1}],
        }
        self.assertEqual(fmt_function(remove_one_def_buff_fn), "Remove 1 DEF Buff for one enemy")

        remove_def_debuffs_fn = {
            **remove_all_debuffs_fn,
            "traitVals": [{"id": 3009, "name": "buffDefDown"}],
        }
        self.assertEqual(fmt_function(remove_def_debuffs_fn), "Remove DEF Debuffs for all allies")

    def test_kingprotea_alter_skill_2_guardian_parry(self):
        from servant_info_converter.skill_formatter import _fmt_single_skill_functions

        fn_state = {
            "funcId": 23491,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 6096,
                    "name": "巨人の庇護",
                    "type": "addIndividuality",
                    "script": {},
                    "vals": [{"id": 3004}, {"id": 3007}],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": 3, "Value": 0, "AddIndividualityEx": 10048}],
        }
        fn_invincible = {
            "funcId": 23492,
            "funcType": "addState",
            "funcTargetType": "ptFull",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 6095,
                    "name": "巨人の庇護",
                    "type": "invincible",
                    "script": {},
                    "vals": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "ShowState": -2, "SameIndivBuffActorOnField": 10048}],
        }
        expected = (
            "Apply [Protection of the Giant] <Apply Invincible for all allies> "
            "(3 times, 3 turns) for yourself"
        )
        self.assertEqual(
            fmt_function(fn_state, ctx=FetchContext(functions=[fn_state, fn_invincible])),
            expected,
        )

        lines = []
        _fmt_single_skill_functions(lines, {"functions": [fn_state, fn_invincible]})
        self.assertEqual(lines, [expected])

        unpaired_lines = []
        _fmt_single_skill_functions(unpaired_lines, {"functions": [fn_invincible]})
        self.assertEqual(unpaired_lines, ["Apply Invincible for all allies"])

    def test_enemy_targeted_delay_function_perspective_inversion(self):
        inner_skills = {
            "963003": {
                "id": 963003,
                "functions": [
                    {"funcId": 3996, "funcType": "delayNpturn", "funcTargetType": "self", "funcTargetTeam": "enemy", "buffs": [], "svals": [{"Rate": 1000, "Value": 1}]},
                    {"funcId": 708, "funcType": "lossNp", "funcTargetType": "self", "funcTargetTeam": "player", "buffs": [], "svals": [{"Rate": 1000, "Value": 2000}]},
                    {"funcId": 3988, "funcType": "gainNp", "funcTargetType": "enemyAll", "funcTargetTeam": "player", "buffs": [], "svals": [{"Rate": 1000, "Value": 1500}, {"Rate": 1000, "Value": 2500}]},
                    {"funcId": 1309, "funcType": "hastenNpturn", "funcTargetType": "enemyAll", "funcTargetTeam": "enemy", "buffs": [], "svals": [{"Rate": 1000, "Value": 1}]},
                ],
            },
            "960914": {
                "id": 960914,
                "functions": [
                    {
                        "funcId": 1624,
                        "funcType": "addState",
                        "funcTargetType": "ptOther",
                        "funcTargetTeam": "playerAndEnemy",
                        "buffs": [{"id": 178, "name": "Stun", "type": "donotAct", "script": {}, "vals": [{"id": 3005}]}],
                        "svals": [{"Rate": 200, "Turn": 1, "Count": -1}],
                    }
                ],
            },
            "960001": {
                "id": 960001,
                "functions": [
                    {"funcId": 9901, "funcType": "lossNp", "funcTargetType": "enemyAll", "funcTargetTeam": "player", "buffs": [], "svals": [{"Rate": 1000, "Value": 1000}]},
                ],
            },
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_skills.get(str(sid)))

        carmilla_fn = {
            "funcId": 9001,
            "funcType": "addState",
            "funcTargetType": "enemy",
            "funcTargetTeam": "enemy",
            "buffs": [{"id": 5001, "type": "delayFunction", "script": {}, "vals": []}],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 963003}],
        }
        self.assertEqual(
            fmt_function(carmilla_fn, ctx=ctx),
            'After 1 turn "Decrease Charge for that enemy & Increase NP Gauge by 15-25% for all allies" (1 turn) for one enemy',
        )
        self.assertFalse(ctx.invert_perspective)
        self.assertIsNone(fmt_function({**carmilla_fn, "funcTargetTeam": "player"}, ctx=ctx))

        frank_fn = {
            "funcId": 9002,
            "funcType": "addState",
            "funcTargetType": "enemy",
            "funcTargetTeam": "playerAndEnemy",
            "buffs": [{"id": 5002, "type": "delayFunction", "script": {}, "vals": []}],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 960914}],
        }
        self.assertEqual(
            fmt_function(frank_fn, ctx=ctx),
            'After 1 turn "20% Chance to Inflict Stun (1 turn) for all other enemies" (1 turn) for one enemy',
        )

        ally_demerit_fn = {
            "funcId": 9003,
            "funcType": "addState",
            "funcTargetType": "enemy",
            "funcTargetTeam": "enemy",
            "buffs": [{"id": 5003, "type": "delayFunction", "script": {}, "vals": []}],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 960001}],
        }
        self.assertEqual(
            fmt_function(ally_demerit_fn, ctx=ctx),
            'After 1 turn "Decrease NP Gauge by 10% for all allies [Demerit]" (1 turn) for one enemy',
        )

        # enemyOther delayFunction and nested parent_invert=True
        inner_skills["960915"] = {
            "id": 960915,
            "functions": [
                {"funcId": 3996, "funcType": "delayNpturn", "funcTargetType": "self", "funcTargetTeam": "enemy", "buffs": [], "svals": [{"Rate": 1000, "Value": 1}]},
            ],
        }
        enemy_other_fn = {
            "funcId": 9004,
            "funcType": "addState",
            "funcTargetType": "enemyOther",
            "funcTargetTeam": "enemy",
            "buffs": [{"id": 5004, "type": "delayFunction", "script": {}, "vals": []}],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 960915}],
        }
        self.assertEqual(
            fmt_function(enemy_other_fn, ctx=ctx),
            'After 1 turn "Decrease Charge for that enemy" (1 turn) for enemyOther',
        )
        inverted_outer_ctx = ctx.with_perspective(True)
        self.assertEqual(
            fmt_function(
                {
                    "funcId": 9005,
                    "funcType": "addState",
                    "funcTargetType": "ptOther",
                    "funcTargetTeam": "enemy",
                    "buffs": [{"id": 5005, "type": "delayFunction", "script": {}, "vals": []}],
                    "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 960915}],
                },
                ctx=inverted_outer_ctx,
            ),
            'After 1 turn "Decrease Charge for that enemy" (1 turn) for all other enemies',
        )

    def test_buff_icon_tokens_and_extraction(self):
        from servant_info_converter.function_formatter import fmt_function
        from servant_info_converter.export_servant_info import extract_buff_icons

        def_up_fn = {
            "funcId": 100,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 128,
                    "type": "upDefence",
                    "name": "DEF Up",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_301.png",
                    "vals": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 150}, {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}],
        }
        self.assertEqual(
            fmt_function(def_up_fn),
            "Increase DEF {{icon:bufficon_301}} by 15-20% (3 turns) for yourself",
        )

        invinc_fn = {
            "funcId": 101,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 200,
                    "type": "invincible",
                    "name": "Invincible",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_307.png",
                    "vals": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 0}],
        }
        self.assertEqual(
            fmt_function(invinc_fn),
            "Apply Invincible {{icon:bufficon_307}} (1 turn) for yourself",
        )

        # Effect without buff icon skips token
        gain_star_fn = {
            "funcId": 476,
            "funcType": "gainStar",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [],
            "svals": [{"Rate": 1000, "Value": 10}],
        }
        self.assertEqual(fmt_function(gain_star_fn), "Gain Critical Stars by 10")

        urls = extract_buff_icons({"skills": [{"functions": [def_up_fn, invinc_fn, gain_star_fn]}]})
        self.assertEqual(
            urls,
            {
                "bufficon_301.webp": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_301.png",
                "bufficon_307.webp": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_307.png",
            },
        )

    def test_delay_and_inner_trigger_buff_icons(self):
        from servant_info_converter.context import FetchContext
        from servant_info_converter.function_formatter import fmt_delay_fn, fmt_function

        inner_skills = {
            9901: {
                "id": 9901,
                "functions": [
                    {
                        "funcId": 1,
                        "funcType": "addStateShort",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [
                            {
                                "id": 500,
                                "type": "donotAct",
                                "name": "Stun",
                                "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_401.png",
                                "vals": [{"id": 3005, "name": "debuff"}, {"id": 3011, "name": "buffStun"}],
                            }
                        ],
                        "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 0}],
                    }
                ],
            },
            9902: {
                "id": 9902,
                "functions": [
                    {
                        "funcId": 2,
                        "funcType": "addStateShort",
                        "funcTargetType": "self",
                        "funcTargetTeam": "player",
                        "buffs": [
                            {
                                "id": 128,
                                "type": "upDefence",
                                "name": "DEF Up",
                                "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_301.png",
                                "vals": [],
                            }
                        ],
                        "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}],
                    },
                    {
                        "funcId": 3,
                        "funcType": "addStateShort",
                        "funcTargetType": "enemy",
                        "funcTargetTeam": "playerAndEnemy",
                        "buffs": [
                            {
                                "id": 150,
                                "type": "reduceHp",
                                "name": "Burn",
                                "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_404.png",
                                "vals": [{"id": 3005, "name": "debuff"}, {"id": 3007, "name": "burn"}],
                            }
                        ],
                        "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 500}],
                    },
                ],
            },
        }
        ctx = FetchContext(fetch_inner_skill=inner_skills.get)

        delay_debuff_fn = {
            "funcId": 10,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 293,
                    "type": "delayFunction",
                    "name": "Stun After 1 Turn",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_525.png",
                    "vals": [{"id": 3005}],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 9901}],
        }
        self.assertEqual(
            fmt_delay_fn(delay_debuff_fn, ctx=ctx),
            'After 1 turn {{icon:bufficon_525}} "100% Chance to Inflict Poison {{icon:bufficon_401}} (1 turn) for yourself [Demerit]" (1 turn) for yourself',
        )

        # Delay buff with no icon emits no token and no double spaces
        delay_no_icon_fn = {
            **delay_debuff_fn,
            "buffs": [{"id": 6075, "type": "delayFunction", "name": "", "icon": "", "vals": []}],
        }
        self.assertEqual(
            fmt_delay_fn(delay_no_icon_fn, ctx=ctx),
            'After 1 turn "100% Chance to Inflict Poison {{icon:bufficon_401}} (1 turn) for yourself [Demerit]" (1 turn) for yourself',
        )

        # Trigger function inner BUFF_TYPE_MAP and reduceHp keep {{icon:...}} intact
        trig_fn = {
            "funcId": 20,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 600,
                    "type": "attackAfterFunction",
                    "name": "Trigger on Attack",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_333.png",
                    "vals": [],
                    "ckSelfIndv": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 9902}],
        }
        self.assertEqual(
            fmt_function(trig_fn, ctx=ctx),
            'Apply a state {{icon:bufficon_333}} that "Increase DEF {{icon:bufficon_301}} by 20% (3 turns) for yourself & Inflict Burn {{icon:bufficon_404}} by 500 (3 turns) for one enemy" when attacking after damage (3 turns) for yourself',
        )

        # Oberon Skill 3 Ending of Dreams (buff 3712) includes outer and inner Target Focus icons
        oberon_fn = {
            "funcId": 966457,
            "funcType": "addState",
            "funcTargetType": "ptOne",
            "buffs": [
                {
                    "id": 3712,
                    "type": "selfturnendFunction",
                    "name": "Ending of Dreams",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_525.png",
                    "vals": [{"id": 3005}],
                }
            ],
            "svals": [{"Rate": 5000, "Turn": -1, "Count": 1, "Value": 966458, "ForceAddState": 1, "UnSubState": 1}],
        }
        oberon_ctx = FetchContext(
            fetch_inner_skill=lambda sid: {
                "id": 966458,
                "functions": [
                    {"funcId": 803, "funcType": "subState", "funcTargetType": "self", "traitVals": [{"id": 3004}], "svals": [{"Rate": 10000}]},
                    {
                        "funcId": 7481, "funcType": "addState", "funcTargetType": "self", "funcTargetTeam": "player",
                        "buffs": [{"id": 3757, "type": "donotAct", "name": "Eternal Slumber", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_558.png", "vals": [{"id": 3005}, {"id": 3066}, {"id": 3076}]}],
                        "svals": [{"Rate": 5000, "Turn": -1, "Count": -1, "ForceAddState": 1, "UnSubState": 1}],
                    },
                    {
                        "funcId": 9862, "funcType": "addState", "funcTargetType": "self", "funcTargetTeam": "player",
                        "buffs": [{"id": 181, "type": "upHate", "name": "Target Focused", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_323.png", "vals": [{"id": 3004}, {"id": 3023}]}],
                        "svals": [{"Rate": 5000, "Turn": 3, "Count": -1, "Value": 3000}],
                    },
                ],
            }
            if sid == 966458
            else None
        )
        self.assertEqual(
            fmt_function(oberon_fn, ctx=oberon_ctx),
            'Inflict Ending of Dreams {{icon:bufficon_525}} <Apply a state that "Remove Buffs for yourself & Apply [Eternal Slumber] {{icon:bufficon_558}} <nullify Resistance, unable to remove, unable to select Sacrifice, unable to Order Change> for yourself & Apply Target Focus {{icon:bufficon_323}} (3 turns) for yourself" at turn end> (1 time) for a single ally <nullify Resistance, unable to remove> [Demerit]',
        )

        # NP addIndividuality emits buff icon token (e.g., Apply [Evil] / [Chaotic]) and skips empty icon
        from servant_info_converter.np_formatter import fmt_np_function
        np_align_fn = {
            "funcId": 1,
            "funcType": "addState",
            "funcTargetType": "enemy",
            "buffs": [
                {
                    "id": 1534,
                    "type": "addIndividuality",
                    "name": "Apply Trait [Evil]",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_520.png",
                    "vals": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 304}],
        }
        self.assertEqual(
            fmt_np_function(np_align_fn, ctx=ctx),
            "Apply [Evil] {{icon:bufficon_520}} (3 turns) for one enemy",
        )
        np_align_no_icon = {
            **np_align_fn,
            "buffs": [{"id": 5940, "type": "addIndividuality", "name": "", "icon": "", "vals": []}],
        }
        self.assertEqual(
            fmt_np_function(np_align_no_icon, ctx=ctx),
            "Apply [Evil] (3 turns) for one enemy",
        )

    def test_icon_precedes_explain_and_lord_logres_fixes(self):
        from servant_info_converter.export_servant_info import build_skill_by_id
        from servant_info_converter.function_formatter import (
            FetchContext,
            _insert_buff_icon_in_template,
            fmt_function,
        )

        # 1. _insert_buff_icon_in_template places {{icon:...}} before <explain>
        self.assertEqual(
            _insert_buff_icon_in_template(
                "Apply Anti-Enforcement DEF <disregard [Ignore Invincible] and reduce ATK damage received to 0>",
                {"icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_368.png"},
            ),
            "Apply Anti-Enforcement DEF {{icon:bufficon_368}} <disregard [Ignore Invincible] and reduce ATK damage received to 0>",
        )
        self.assertEqual(
            _insert_buff_icon_in_template(
                "Apply Damage Absorption <restore HP by {val} of damage taken>",
                {"icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_428.png"},
            ),
            "Apply Damage Absorption {{icon:bufficon_428}} <restore HP by {val} of damage taken>",
        )
        self.assertEqual(
            _insert_buff_icon_in_template(
                "Increase ATK by {val} <special condition>",
                {"icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_300.png"},
            ),
            "Increase ATK {{icon:bufficon_300}} by {val} <special condition>",
        )

        # 2. _handle_multi_guts_before (Lord Logres Passive 3) emits buff icon token
        guts_fn = {
            "funcId": 23132,
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [
                {
                    "id": 6002,
                    "type": "multiGutsBeforeFunction",
                    "name": "騎士叙勲",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_438.png",
                    "vals": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 970825, "FunctionTriggerActorTargetFlag": 2}],
        }
        logres_ctx = FetchContext(
            fetch_inner_skill=lambda sid: {
                "id": 970825,
                "functions": [
                    {"funcId": 23135, "funcType": "addState", "funcTargetType": "enemy", "buffs": [{"id": 5558, "type": "upGutsHp", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_438.png"}], "svals": [{"Rate": 1000, "Turn": -1, "Count": 1, "Value": 1000}]},
                    {"funcId": 158, "funcType": "addState", "funcTargetType": "enemy", "buffs": [{"id": 126, "type": "upAtk", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_300.png"}], "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}]},
                ],
            }
            if sid == 970825
            else None
        )
        self.assertEqual(
            fmt_function(guts_fn, ctx=logres_ctx),
            'Apply a state {{icon:bufficon_438}} that "Increase Guts HP recovery amount {{icon:bufficon_438}} by 1000 (1 time) for the triggered ally & Increase ATK {{icon:bufficon_300}} by 20% (3 turns) for the triggered ally" before Guts is activated on any ally excluding yourself for yourself',
        )

        # 3. build_skill_by_id accepts dict-shaped nice_skills (e.g. inner_skills.json)
        skills_dict = {
            "970829": {"id": 970829, "functions": []},
            "970825": None,
            "999": {"functions": []},
        }
        by_id = build_skill_by_id([], nice_skills=skills_dict)
        self.assertIn(970829, by_id)
        self.assertIn(999, by_id)
        self.assertNotIn(970825, by_id)

    def test_special_handlers_and_passive_guts_icons(self):
        from servant_info_converter.context import FetchContext
        from servant_info_converter.function_formatter import fmt_function
        from servant_info_converter.skill_formatter import fmt_passives, _fmt_single_skill_functions

        # Passive Guts emits icon token (e.g. U-Olga Marie Threat to Humanity Guts)
        passive_lines = fmt_passives(
            [
                {
                    "id": 2163650,
                    "functions": [
                        {
                            "funcId": 1,
                            "funcType": "addState",
                            "funcTargetType": "self",
                            "buffs": [
                                {
                                    "id": 5892,
                                    "type": "guts",
                                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_304.png",
                                    "ckOpIndv": [{"id": 1172, "name": "Threat to Humanity"}],
                                }
                            ],
                            "svals": [{"Value": 5000, "Turn": -1, "Count": 1}],
                        }
                    ],
                }
            ],
            ctx=FetchContext(),
        )
        self.assertEqual(
            passive_lines,
            ["", "Passives", "Apply Guts {{icon:bufficon_304}} [Threat to Humanity] by 5000 (1 time) for yourself"],
        )

        # tdTypeChange (single Mash via API tdTypeChangeIDs, grouped Emiya)
        mash_svt = {
            "id": 800100,
            "noblePhantasms": [
                {"id": 800107, "name": "Lord Chaldeas", "card": "1", "script": {"tdTypeChangeIDs": [800107, 800108]}},
                {"id": 800108, "name": "Rayproof Kyrielight", "card": "2", "script": {"tdTypeChangeIDs": [800107, 800108]}},
            ],
        }
        mash_td = {
            "funcId": 22584,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "buffs": [
                {
                    "id": 5825,
                    "type": "tdTypeChangeBuster",
                    "name": "聖剣装填",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_393.png",
                    "script": {"INDIVIDUALITIE_OR": [{"id": 800100}]},
                }
            ],
            "svals": [{"Turn": 3, "Count": -1}],
        }
        self.assertEqual(
            fmt_function(mash_td, ctx=FetchContext(svt_data=mash_svt)),
            "Apply [Holy Sword Loaded] {{icon:bufficon_393}} & Change Noble Phantasm to [Rayproof Kyrielight] (3 turns) for yourself",
        )

        grouped_lines = []
        _fmt_single_skill_functions(
            grouped_lines,
            {
                "id": 1,
                "functions": [
                    {
                        "funcId": 1,
                        "funcType": "addStateShort",
                        "funcTargetType": "self",
                        "buffs": [{"id": 2928, "type": "tdTypeChangeArts", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_361.png", "script": {"INDIVIDUALITIE": 200100}}],
                        "svals": [{"Turn": 3, "Count": -1, "Value": 1}],
                    },
                    {
                        "funcId": 2,
                        "funcType": "addStateShort",
                        "funcTargetType": "self",
                        "buffs": [{"id": 2929, "type": "tdTypeChangeBuster", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_361.png", "script": {"INDIVIDUALITIE": 200100}}],
                        "svals": [{"Turn": 3, "Count": -1, "Value": 2}],
                    },
                ],
            },
            ctx=FetchContext(),
        )
        self.assertEqual(
            grouped_lines,
            ["Change NP Card type to [Arts or Buster] {{icon:bufficon_361}} (3 turns) for yourself"],
        )

        # Special handlers parsed directly from API inner skills & counter NPs
        special_inner = {
            967508: {
                "id": 967508,
                "functions": [
                    {"funcId": 9926, "funcType": "addState", "funcTargetType": "ptAll", "buffs": [{"id": 148, "type": "downDefence"}], "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}]},
                    {"funcId": 9927, "funcType": "addState", "funcTargetType": "ptAll", "buffs": [{"id": 125, "type": "reduceHp", "name": "Curse", "vals": [{"id": 3026}]}], "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 1000}]},
                    {"funcId": 9928, "funcType": "addState", "funcTargetType": "ptAll", "buffs": [{"id": 1115, "type": "upFuncHpReduce", "ckSelfIndv": [{"id": 3026}]}], "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 1000}]},
                ],
            },
            970722: {
                "id": 970722,
                "functions": [{"funcId": 459, "funcType": "gainNp", "funcTargetType": "self", "funcTargetTeam": "player", "svals": [{"Rate": 1000, "Value": 1000}]}],
            },
            970810: {
                "id": 970810,
                "functions": [{"funcId": 23091, "funcType": "gainNpFromOtherUsedNpValue", "funcTargetType": "self", "funcTargetTeam": "player", "svals": [{"Rate": 1000, "Value": 300}, {"Rate": 1000, "Value": 500}]}],
            },
            "np:1001150": {
                "id": 1001150,
                "card": "3",
                "effectFlags": ["attackEnemyOne"],
                "functions": [
                    {"funcId": 12, "funcType": "damageNp", "funcTargetType": "enemy", "svals": [{"Rate": 1000, "Value": 6000}, {"Rate": 1000, "Value": 10000}]},
                    {"funcId": 8249, "funcType": "addState", "funcTargetType": "enemy", "buffs": [{"id": 504, "type": "downDefencecommandall", "ckOpIndv": [{"id": 4003}]}], "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 100}]},
                    {"funcId": 475, "funcType": "gainStar", "funcTargetType": "self", "svals": [{"Rate": 1000, "Value": 10}]},
                ],
            },
            930004: {
                "id": 930004,
                "functions": [{"funcId": 802, "funcType": "damageNpCounter", "funcTargetType": "enemyAll", "svals": [{"Rate": 1000, "Value": 2000}, {"Rate": 1000, "Value": 3000}]}],
            },
        }
        special_ctx = FetchContext(fetch_inner_skill=lambda sid: special_inner.get(sid))
        cases = [
            (
                {
                    "funcId": 1,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 2937, "type": "skillRankUp", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_367.png"}],
                    "svals": [{"Turn": 4, "Count": -1}],
                },
                "Apply [Skill Rank Up] {{icon:bufficon_367}} (4 turns) for yourself",
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addState",
                    "funcTargetType": "enemyAll",
                    "buffs": [{"id": 4213, "type": "deadFunction", "name": "Taisui's Calamity", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_543.png", "vals": [{"id": 3005}]}],
                    "svals": [{"Turn": 3, "Count": 1, "Value": 967508, "Value2": 1}],
                },
                'Inflict Taisui\'s Calamity {{icon:bufficon_543}} <Apply a state that "Decrease DEF by 20% (3 turns) for all enemies & Inflict Curse by 1000 (3 turns) for all enemies & Inflict Disastrous Curse by 100% (3 turns) for all enemies" when defeated> (1 time, 3 turns) for all enemies',
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 5874, "type": "functionedFunction", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_331.png"}],
                    "svals": [{"Turn": -1, "Count": -1, "Value": 970722, "TargetFunctionIndividuality": [2984, 2985], "TargetBuffIndividuality": [2986]}],
                },
                'Apply a state {{icon:bufficon_331}} that "Increase NP Gauge by 10% for yourself" when receiving HP recovery or Max HP Up for yourself',
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "buffs": [{"id": 5981, "type": "treasureDevicePostAfterFunction", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_436.png", "ckOpIndv": [{"id": 104}]}],
                    "svals": [{"Turn": 3, "Count": -1, "Value": 970810, "Value2": 1}, {"Turn": 3, "Count": -1, "Value": 970810, "Value2": 2}],
                },
                'Apply a state {{icon:bufficon_436}} that "Increase NP Gauge by 30-50% based on NP consumed for yourself" when a [Caster] ally excluding yourself uses NP (3 turns) for yourself',
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [{"id": 4081, "type": "counterFunction", "name": "Fragarach Counter", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_371.png"}],
                    "svals": [{"Turn": 1, "Count": -1, "CounterId": 1001150, "CounterLv": 1, "UseTreasureDevice": 1}, {"Turn": 1, "Count": -1, "CounterId": 1001150, "CounterLv": 2, "UseTreasureDevice": 1}],
                },
                'Apply [Fragarach Counter] {{icon:bufficon_371}} <Counterattack with "Quick: Deal significant damage by 600-1000% <effect increases with Level> to a single enemy & Decrease Quick Card resistance by 10% (3 turns) for one enemy & Gain Critical Stars by 10" when targeted by an enemy\'s normal action> (1 turn) for yourself',
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "buffs": [{"id": 233, "type": "reflectionFunction", "name": "Reflect Damage", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_520.png"}],
                    "svals": [{"Turn": 1, "Count": 1, "Value": 930004, "Value2": 1}, {"Turn": 1, "Count": 1, "Value": 930004, "Value2": 2}],
                },
                "Apply [Reflect Damage] {{icon:bufficon_520}} <Deal damage to all enemies at enemy turn end equal to 2-3x the damage taken during the turn> (1 time, 1 turn) for yourself",
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addStateShort",
                    "funcTargetType": "self",
                    "buffs": [{"id": 386, "type": "multiattack", "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_349.png"}],
                    "svals": [{"Turn": 1, "Count": -1}],
                },
                "Double the number of hits of normal attacks {{icon:bufficon_349}} (strength greatly decreases for each hit, but overall damage increases by 0-30%) (1 turn) for yourself",
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [
                        {
                            "id": 2590,
                            "type": "overwriteClassRelation",
                            "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_520.png",
                            "script": {"relationId": {"defSide": {"1": {"saber": 1, "archer": 1, "lancer": 1, "rider": 1, "caster": 1, "assassin": 1, "berserker": 1}}}},
                        }
                    ],
                    "svals": [{"Turn": 3, "Count": -1}],
                },
                "Negate the DEF disadvantage due to Class attributes {{icon:bufficon_520}} (3 turns) for yourself",
            ),
            (
                {
                    "funcId": 1,
                    "funcType": "addState",
                    "funcTargetType": "self",
                    "buffs": [
                        {
                            "id": 2436,
                            "type": "pierceSpecialInvincible",
                            "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_403.png",
                        }
                    ],
                    "svals": [{"Turn": 1, "Count": -1}],
                },
                "Apply Ignore Anti-Enforcement DEF {{icon:bufficon_403}} <Does not ignore Evade> (1 turn) for yourself",
            ),
        ]
        for fn, expected in cases:
            self.assertEqual(fmt_function(fn, ctx=special_ctx), expected)

    def test_np_damage_special_and_buff_scaling_icons(self):
        # damageNpStateIndividualFix with status debuff trait -> icon
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 1,
                    "funcType": "damageNpStateIndividualFix",
                    "funcTargetType": "enemyOne",
                    "svals": [{"Value": 9000, "Target": 3011, "Correction": 2000}, {"Value": 15000, "Target": 3011, "Correction": 2000}],
                    "svals5": [{"Value": 9000, "Target": 3011, "Correction": 2500}],
                }
            ),
            "Deal significant Special Attack [Poison] {{icon:bufficon_500}} by 200-250% damage <Special Attack damage increases with Overcharge> by 900-1500% <effect increases with Level> to a single enemy",
        )
        # damageNpIndividual with status trait vs innate trait
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 2,
                    "funcType": "damageNpIndividual",
                    "funcTargetType": "enemyOne",
                    "svals": [{"Value": 6000, "Target": 2467, "Correction": 1500}, {"Value": 10000, "Target": 2467, "Correction": 1500}],
                }
            ),
            "Deal significant Special Attack [Weakness Found] {{icon:bufficon_520}} by 150% damage by 600-1000% <effect increases with Level> to a single enemy",
        )
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 3,
                    "funcType": "damageNpIndividual",
                    "funcTargetType": "enemyAll",
                    "svals": [{"Value": 3000, "Target": 2002, "Correction": 1500}, {"Value": 5000, "Target": 2002, "Correction": 1500}],
                }
            ),
            "Deal heavy Special Attack [Dragon] by 150% damage by 300-500% <effect increases with Level> to all enemies",
        )
        # damageNpIndividualSum Target=0 (STR scaling on self buff)
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 4,
                    "funcType": "damageNpIndividualSum",
                    "funcTargetType": "enemyOne",
                    "svals": [{"Value": 8000, "Target": 0, "TargetList": [2827], "Correction": 50, "ParamAddMaxCount": 10}, {"Value": 12000, "Target": 0, "TargetList": [2827], "Correction": 50, "ParamAddMaxCount": 10}],
                }
            ),
            "Deal significant damage <STR increases by 5% based on the number of [Likes!] {{icon:bufficon_372}} states (Max 10) on yourself> by 800-1200% <effect increases with Level> to a single enemy",
        )
        # damageNpIndividualSum Target=1 (Special Attack on target status, icon only on leading clause)
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 5,
                    "funcType": "damageNpIndividualSum",
                    "funcTargetType": "enemyOne",
                    "svals": [{"Value": 9000, "Target": 1, "TargetList": [3026], "Correction": 100, "ParamAddMaxCount": 10}, {"Value": 15000, "Target": 1, "TargetList": [3026], "Correction": 100, "ParamAddMaxCount": 10}],
                }
            ),
            "Deal significant Special Attack [Curse] {{icon:bufficon_521}} damage <Special Attack damage increases by 10% with each [Curse] status (Maximum 10) on the target> by 900-1500% <effect increases with Level> to a single enemy",
        )
        # damageNpIndividualSum max_count=0 flat multi-trait
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 6,
                    "funcType": "damageNpIndividualSum",
                    "funcTargetType": "enemyOne",
                    "svals": [{"Value": 9000, "Target": 1, "TargetList": [3021, 3088], "Correction": 1500, "ParamAddMaxCount": 0}, {"Value": 15000, "Target": 1, "TargetList": [3021, 3088], "Correction": 1500, "ParamAddMaxCount": 0}],
                    "svals5": [{"Value": 9000, "Target": 1, "TargetList": [3021, 3088], "Correction": 2000, "ParamAddMaxCount": 0}],
                }
            ),
            "Deal significant Special Attack [Evade] {{icon:bufficon_305}} or [Marking] {{icon:bufficon_520}} by 150-200% damage <Special Attack damage increases with Overcharge> by 900-1500% <effect increases with Level> to a single enemy",
        )
        # Category traits without a single icon (Debuff / Mental Debuff) remain iconless
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 7,
                    "funcType": "damageNpIndividualSum",
                    "funcTargetType": "enemyAll",
                    "svals": [{"Value": 3000, "Target": 0, "TargetList": [3005], "Correction": 50, "ParamAddMaxCount": 10}],
                }
            ),
            "Deal heavy damage <STR increases by 5% based on the number of [Debuff] states (Max 10) on yourself> by 300% <effect increases with Level> to all enemies",
        )

    def test_na_full_text_trait_labels(self):
        # Official FGO NA Full Text labels; 3023 must not fall back to "3023:buffTargetFocus"
        self.assertEqual(fmt_trait_name({"id": 2009, "name": "riding"}), "Riding Skill")
        self.assertEqual(fmt_trait_name({"id": 2821, "name": "animalCharacteristics"}), "Beast Servant")
        self.assertEqual(fmt_trait_name({"id": 3023, "name": "buffTargetFocus"}), "Target Focus")
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 2,
                    "funcType": "damageNpIndividual",
                    "funcTargetType": "enemyOne",
                    "svals": [{"Value": 6000, "Target": 2009, "Correction": 1500}],
                }
            ),
            "Deal significant Special Attack [Riding Skill] by 150% damage by 600% <effect increases with Level> to a single enemy",
        )
        self.assertEqual(
            fmt_np_function(
                {
                    "funcId": 3,
                    "funcType": "damageNpIndividual",
                    "funcTargetType": "enemyOne",
                    "svals": [{"Value": 6000, "Target": 2821, "Correction": 1500}],
                }
            ),
            "Deal significant Special Attack [Beast Servant] by 150% damage by 600% <effect increases with Level> to a single enemy",
        )

    def test_named_status_gated_upcommandall_deaths_abyss(self):
        # First Hassan (#154) S1 2nd effect: named upCommandall gated by ignored status trait (3024 buffGuts)
        fn = {
            "funcId": 5182,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "playerAndEnemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 2724,
                    "type": "upCommandall",
                    "name": "Death's Abyss",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_314.png",
                    "ckSelfIndv": [{"id": 4002, "name": "cardBuster"}],
                    "script": {
                        "INDIVIDUALITIE": {"id": 3024, "name": "buffGuts"},
                        "ProgressSelfTurn": 1,
                    },
                }
            ],
            "svals": [
                {"Rate": 1000, "Turn": 5, "Count": -1, "Value": 200},
                {"Rate": 1000, "Turn": 5, "Count": -1, "Value": 300},
            ],
        }
        self.assertEqual(
            fmt_function(fn),
            "Apply [Death's Abyss] {{icon:bufficon_314}} <Increase Buster Card effectiveness by 20-30% while Guts is applied> (5 turns) for yourself",
        )

    def test_avoid_state_nullify_buff_and_regressions(self):
        nullify_buff = {
            "id": 230,
            "type": "avoidState",
            "name": "Nullify Buff",
            "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_531.png",
            "vals": [{"id": 3005, "name": "buffNegativeEffect"}],
            "ckOpIndv": [{"id": 3004, "name": "buffPositiveEffect"}],
        }
        self.assertEqual(
            fmt_function({
                "funcId": 778,
                "funcType": "addState",
                "funcTargetType": "enemy",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [nullify_buff],
                "svals": [{"Rate": 1000, "Turn": -1, "Count": 1}],
            }),
            "Inflict Nullify Buff {{icon:bufficon_531}} (1 time) for one enemy",
        )
        self.assertEqual(
            fmt_function({
                "funcId": 778,
                "funcType": "addState",
                "funcTargetType": "self",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [nullify_buff],
                "svals": [{"Rate": 1000, "Turn": -1, "Count": 1}],
            }),
            "Inflict Nullify Buff {{icon:bufficon_531}} (1 time) for yourself [Demerit]",
        )
        inner_skill = {
            "id": 999901,
            "functions": [{
                "funcId": 778,
                "funcType": "addState",
                "funcTargetType": "enemy",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [nullify_buff],
                "svals": [{"Rate": 1000, "Turn": 3, "Count": 1}],
            }],
        }
        ctx = FetchContext(fetch_inner_skill=lambda sid: inner_skill if sid == 999901 else None)
        self.assertEqual(
            fmt_function({
                "funcId": 999902,
                "funcType": "addState",
                "funcTargetType": "self",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [{
                    "id": 999903,
                    "type": "attackAfterFunction",
                    "name": "Trigger",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_528.png",
                    "vals": [{"id": 3004, "name": "buffPositiveEffect"}],
                }],
                "svals": [{"Rate": 1000, "Turn": -1, "Count": -1, "Value": 999901, "Value2": 200}],
            }, ctx=ctx),
            'Apply a state {{icon:bufficon_528}} that "Inflict Nullify Buff {{icon:bufficon_531}} (1 time, 3 turns) for one enemy" when attacking after damage for yourself',
        )
        self.assertEqual(
            fmt_function({
                "funcId": 628,
                "funcType": "addState",
                "funcTargetType": "ptOne",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [{
                    "id": 171,
                    "type": "avoidState",
                    "name": "Debuff Immune",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_322.png",
                    "vals": [{"id": 3004, "name": "buffPositiveEffect"}],
                    "ckOpIndv": [{"id": 3005, "name": "buffNegativeEffect"}],
                }],
                "svals": [{"Rate": 1000, "Turn": 1, "Count": -1}],
            }),
            "Apply Debuff Immune {{icon:bufficon_322}} (1 turn) for a single ally",
        )
        self.assertEqual(
            fmt_function({
                "funcId": 21607,
                "funcType": "addState",
                "funcTargetType": "ptAll",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [{
                    "id": 5324,
                    "type": "avoidState",
                    "name": "Invincible Immune",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_531.png",
                    "vals": [{"id": 3005, "name": "buffNegativeEffect"}],
                    "ckOpIndv": [{"id": 3022, "name": "buffInvincible"}],
                }],
                "svals": [{"Rate": 5000, "Turn": 3, "Count": 1}],
            }),
            "Apply Invincible Immune {{icon:bufficon_531}} (1 time, 3 turns) for all allies [Demerit]",
        )
        self.assertEqual(
            fmt_function({
                "funcId": 999904,
                "funcType": "addState",
                "funcTargetType": "enemyAll",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [{
                    "id": 999905,
                    "type": "upTolerance",
                    "name": "Buff Resist Up",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_506.png",
                    "ckOpIndv": [{"id": 3004, "name": "buffPositiveEffect"}],
                }],
                "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}],
            }),
            "Decrease Buff Success Rate when receiving a Buff {{icon:bufficon_506}} by 20% (3 turns) for all enemies",
        )
        self.assertEqual(
            fmt_function({
                "funcId": 999906,
                "funcType": "addState",
                "funcTargetType": "ptAll",
                "funcTargetTeam": "playerAndEnemy",
                "buffs": [{
                    "id": 999907,
                    "type": "downTolerance",
                    "name": "Buff Success Rate Up",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_306.png",
                    "ckOpIndv": [{"id": 3004, "name": "buffPositiveEffect"}],
                }],
                "svals": [
                    {"Rate": 1000, "Turn": 1, "Count": -1, "Value": 200},
                    {"Rate": 1000, "Turn": 1, "Count": -1, "Value": 400},
                ],
            }),
            "Increase Buff Success Rate when receiving a Buff {{icon:bufficon_306}} by 20-40% (1 turn) for all allies",
        )


class MultiTraitTargetTests(unittest.TestCase):
    """apply_tvals_target: multi-trait functvals render as FGO NA unions/exclusions."""

    def test_two_positive_traits_repeat_target_noun(self):
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 115}, {"id": 2654}]),
            "for all [Moon Cancer] allies and [Modern Human] allies",
        )
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 1}, {"id": 1177}]),
            "for all [Male] allies and [Fae] allies",
        )
        self.assertEqual(
            apply_tvals_target("for all enemies", [{"id": 1002}, {"id": 1119}]),
            "for all [Undead] enemies and [Demon] enemies",
        )
        # The combined "Undead or Demon" trait (2018) is dropped when its parts are present.
        self.assertEqual(
            apply_tvals_target("for all enemies", [{"id": 2018}, {"id": 1002}, {"id": 1119}]),
            "for all [Undead] enemies and [Demon] enemies",
        )

    def test_two_positive_traits_preserve_trailing_modifier(self):
        self.assertEqual(
            apply_tvals_target("for all allies excluding yourself", [{"id": 1110}, {"id": 2002}]),
            "for all [Serpent] allies and [Dragon] allies excluding yourself",
        )
        # Singular targets do not repeat the noun; the traits join inside one slot.
        self.assertEqual(
            apply_tvals_target("for one enemy", [{"id": 1002}, {"id": 1119}]),
            "for one [Undead] and [Demon] enemy",
        )

    def test_three_positive_traits_use_oxford_comma(self):
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 202}, {"id": 203}, {"id": 2654}]),
            "for all [Human Attribute], [Star Attribute], and [Modern Human] allies",
        )

    def test_two_trait_servant_collapse(self):
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 2011}, {"id": 304}]),
            "for all [Evil Servant] allies",
        )
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 304}, {"id": 2011}]),
            "for all [Evil Servant] allies",
        )
        # Do not emit "Servant Servant" when the trait already ends in "Servant".
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 2011}, {"id": 2821}]),
            "for all [Beast Servant] allies",
        )
        # Three or more traits are never collapsed by the Servant rule.
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 303}, {"id": 304}, {"id": 2011}]),
            "for all [Good], [Evil], and [Servant] allies",
        )

    def test_multi_negative_uses_trailing_except(self):
        self.assertEqual(
            apply_tvals_target(
                "for all allies",
                [
                    {"id": 303, "negative": True},
                    {"id": 305, "negative": True},
                    {"id": 304, "negative": True},
                ],
            ),
            "for all allies except [Good], [Balanced], and [Evil]",
        )
        self.assertEqual(
            apply_tvals_target(
                "for all allies",
                [
                    {"id": 704700, "negative": True},
                    {"id": 504500, "negative": True},
                    {"id": 2501200, "negative": True},
                ],
            ),
            "for all allies except [Altria Caster] and [Cnoc na Riabh]",
        )

    def test_mixed_positive_and_prephrased_exclusion(self):
        nemo = [
            {"id": 2005},
            {"id": 2632},
            {"id": 2821},
            {"id": 10000, "negative": True},
        ]
        self.assertEqual(
            apply_tvals_target("for all allies", nemo),
            "for all [Wild Beasts], [Demonic Beast Servant], and [Beast Servant] allies "
            "(excluding certain Servants)",
        )
        self.assertEqual(
            apply_tvals_target("for all allies excluding yourself", nemo),
            "for all [Wild Beasts], [Demonic Beast Servant], and [Beast Servant] allies "
            "excluding yourself (excluding certain Servants)",
        )

    def test_single_trait_label_containing_with_is_untouched(self):
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 2008}]),
            "for all [Servant excluding servants with Power of the Star] allies",
        )

    def test_base_servants_trait_keeps_with_join(self):
        # overWriteTvalsList pairs the base "Servants" trait (1000) with one
        # restriction; that stays a single "Servants with X" concept.
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 1000}, {"id": 10009}]),
            "for all [Servants with Shinsengumi] allies",
        )
        self.assertEqual(
            apply_tvals_target("for all allies", [{"id": 1000}, {"id": 200}]),
            "for all [Servants with Heaven Attribute] allies",
        )


class OpIndvTraitBracketTests(unittest.TestCase):
    """ckOpIndv/ckSelfIndv brackets: AND-only Servant collapse and the negative flag."""

    def _render(
        self,
        traits,
        check_indv_type=None,
        trait_template="Increase ATK against {traits} for yourself",
    ):
        config = {
            "trait_source": "ckOpIndv",
            "trait_template": trait_template,
        }
        buff = {"ckOpIndv": traits}
        if check_indv_type is not None:
            buff["script"] = {"checkIndvType": check_indv_type}
        template, _, _, _, _ = _resolve_traits_from_config(
            SimpleNamespace(), buff, config, config["trait_template"], 1, False
        )
        return template

    def test_and_servant_pair_collapses_to_compound(self):
        self.assertEqual(
            self._render([{"id": 302}, {"id": 1000}], check_indv_type=1),
            "Increase ATK against [Neutral Servant] for yourself",
        )
        self.assertEqual(
            self._render([{"id": 300}, {"id": 1000}], check_indv_type=1),
            "Increase ATK against [Lawful Servant] for yourself",
        )
        self.assertEqual(
            self._render([{"id": 1000}, {"id": 201}], check_indv_type=1),
            "Increase ATK against [Earth Attribute Servant] for yourself",
        )

    def test_and_shadow_servants_pair_has_no_duplicate_servant(self):
        self.assertEqual(
            self._render([{"id": 1122}, {"id": 1000}], check_indv_type=1),
            "Increase ATK against [Shadow Servants] for yourself",
        )

    def test_and_non_servant_pair_unchanged(self):
        self.assertEqual(
            self._render([{"id": 300}, {"id": 303}], check_indv_type=1),
            "Increase ATK against [Lawful and Good] for yourself",
        )

    def test_or_pair_splits_into_separate_brackets(self):
        self.assertEqual(
            self._render([{"id": 1002}, {"id": 1110}]),
            "Increase ATK against [Undead] and [Serpent] for yourself",
        )
        self.assertEqual(
            self._render([{"id": 1110}, {"id": 2002}]),
            "Increase ATK against [Serpent] and [Dragon] for yourself",
        )
        # A Servant trait in an OR pair stays its own bracket, never collapsed.
        self.assertEqual(
            self._render([{"id": 1002}, {"id": 1000}]),
            "Increase ATK against [Undead] and [Servant] for yourself",
        )

    def test_or_three_traits_use_oxford_comma(self):
        self.assertEqual(
            self._render([{"id": 2000}, {"id": 1002}, {"id": 1119}]),
            "Increase ATK against [Divine], [Undead], and [Demon] for yourself",
        )

    def test_long_or_class_union_stays_in_one_bracket(self):
        self.assertEqual(
            self._render(
                [
                    {"id": 100},
                    {"id": 101},
                    {"id": 102},
                    {"id": 103},
                    {"id": 104},
                    {"id": 105},
                    {"id": 106},
                ]
            ),
            "Increase ATK against [Saber, Lancer, Archer, Rider, Caster, Assassin, and Berserker] for yourself",
        )

    def test_bb_dubai_atk_passive(self):
        self.assertEqual(
            self._render(
                [
                    {"id": 304},
                    {"id": 2920},
                    {"id": 2922},
                    {"id": 1000, "negative": True},
                ],
                check_indv_type=4,
            ),
            "Increase ATK against [Evil], [Targets with Special Attack: Good], and [Non-Servant] for yourself",
        )

    def test_bb_dubai_def_passive_uses_increase_def(self):
        self.assertEqual(
            self._render(
                [{"id": 300}, {"id": 2921}, {"id": 2923}, {"id": 1000}],
                trait_template="Increase DEF against {traits} by 20% for yourself",
            ),
            "Increase DEF against [Lawful], [Targets with Special Attack: Evil], and [Servant] by 20% for yourself",
        )

    def test_and_three_traits_stay_in_one_bracket(self):
        self.assertEqual(
            self._render([{"id": 1000}, {"id": 300}, {"id": 303}], check_indv_type=1),
            "Increase ATK against [Servant, Lawful, and Good] for yourself",
        )


class TraitConditionIconTests(unittest.TestCase):
    """Condition-qualified buffs put their effect icon before the trait
    condition and tag each bracketed trait with its own icon, NP-style."""

    ICON = "https://static.atlasacademy.io/JP/BuffIcons/"

    def _fn(self, buff_type, icon_stem, ck=(), ck_key="ckOpIndv", value=300):
        buff = {
            "id": 1,
            "type": buff_type,
            "name": buff_type,
            "icon": f"{self.ICON}{icon_stem}.png",
        }
        if ck:
            buff[ck_key] = list(ck)
        return {
            "funcId": 1,
            "funcType": "addState",
            "funcTargetType": "self",
            "buffs": [buff],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": value}],
        }

    def test_against_moves_effect_icon_only(self):
        # Category A: upAtk against [Curse]. Not a trait_condition buff, so the
        # effect icon moves but the trait itself gets no icon.
        self.assertEqual(
            fmt_function(self._fn("upAtk", "bufficon_300", [{"id": 3026}])),
            "Increase ATK {{icon:bufficon_300}} against [Curse] by 30% (3 turns) for yourself",
        )

    def test_against_without_mapped_trait_keeps_bracket_bare(self):
        self.assertEqual(
            fmt_function(self._fn("upAtk", "bufficon_300", [{"id": 104}])),
            "Increase ATK {{icon:bufficon_300}} against [Caster] by 30% (3 turns) for yourself",
        )

    def test_special_attack_moves_icon_before_bracket(self):
        # Category B: upDamage {traits}
        self.assertEqual(
            fmt_function(self._fn("upDamage", "bufficon_302", [{"id": 3012}])),
            "Apply Special Attack {{icon:bufficon_302}} [Charm] {{icon:bufficon_502}} by 30% (3 turns) for yourself",
        )

    def test_that_excludes_moves_icon_before_phrase(self):
        # Category D3: subSelfdamage excludes [NP]
        self.assertEqual(
            fmt_function(
                self._fn(
                    "subSelfdamage",
                    "bufficon_301",
                    [{"id": 4007, "negative": True}],
                    value=400,
                )
            ),
            "Apply Damage Cut {{icon:bufficon_301}} that excludes [NP] by 400 (3 turns) for yourself",
        )

    def test_and_single_bracket_gets_no_per_trait_icons(self):
        fn = self._fn("upDamage", "bufficon_302", [{"id": 3011}, {"id": 3015}])
        fn["buffs"][0]["script"] = {"checkIndvType": 1}
        self.assertEqual(
            fmt_function(fn),
            "Apply Special Attack {{icon:bufficon_302}} [Poison and Burn] by 30% (3 turns) for yourself",
        )

    def test_unbracketed_condition_icon_stays_put(self):
        # upTolerance is brackets:False; the icon stays after the trait phrase.
        self.assertEqual(
            fmt_function(self._fn("upTolerance", "bufficon_506", [{"id": 3004}])),
            "Decrease Buff Success Rate when receiving a Buff {{icon:bufficon_506}} by 30% (3 turns) for yourself",
        )

    def test_insert_buff_icon_is_idempotent(self):
        from servant_info_converter.function_formatter import _insert_buff_icon_in_template

        template = "Increase ATK {{icon:bufficon_300}} against [Caster] by {val}"
        self.assertEqual(
            _insert_buff_icon_in_template(
                template, {"icon": f"{self.ICON}bufficon_300.png"}
            ),
            template,
        )

    def test_generic_trait_bracket_moves_icon_only(self):
        # Generic apply_card_prefix [Trait] branch (downAtk); not flagged, so the
        # effect icon moves but no trait icon is appended.
        self.assertEqual(
            fmt_function(self._fn("downAtk", "bufficon_503", [{"id": 3025}])),
            "Decrease ATK {{icon:bufficon_503}} [Skill Seal] by 30% (3 turns) for yourself",
        )

    def test_critical_strength_against_moves_icon(self):
        # apply_card_prefix upCriticaldamage branch; not flagged.
        self.assertEqual(
            fmt_function(self._fn("upCriticaldamage", "bufficon_324", [{"id": 3012}])),
            "Increase Critical Strength {{icon:bufficon_324}} against [Charm] enemies by 30% (3 turns) for yourself",
        )


class DefenceWordingTests(unittest.TestCase):
    """Trait-scoped upDefence reads 'Increase DEF against', never 'Special Defense';
    true upSpecialdefence keeps its 'Increase Special Defense' wording."""

    def test_updefence_trait_template_is_increase_def(self):
        trait_template = BUFF_TYPE_MAP["upDefence"].config["trait_template"]
        self.assertEqual(trait_template, "Increase DEF against {traits} by {val}")
        self.assertNotIn("Special Defense", trait_template)
        self.assertEqual(BUFF_TYPE_MAP["upDefence"].template, "Increase DEF by {val}")

    def test_true_special_defence_template_unchanged(self):
        self.assertEqual(
            BUFF_TYPE_MAP["upSpecialdefence"].template,
            "Increase Special Defense by {val}",
        )

    def test_special_defence_buff_still_renders_special_defense(self):
        special_def_fn = {
            "funcId": 342,
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 332,
                    "type": "upSpecialdefence",
                    "name": "Special Defense Up",
                    "vals": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200}],
        }
        self.assertIn("Increase Special Defense", fmt_function(special_def_fn))


class EnemyTeamPerspectiveFilterTests(unittest.TestCase):
    """Side-based funcTargetTeam filtering across top-level and inner skills (EN + TH)."""

    def test_enemy_down_crit_pair_picks_down_criticalrate_and_icon(self):
        from servant_info_converter.locale import use_locale
        from servant_info_converter.skill_formatter import _fmt_single_skill_functions

        fn_rate = {
            "funcId": 227,
            "funcType": "addState",
            "funcTargetType": "enemyAll",
            "funcTargetTeam": "enemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 145,
                    "type": "downCriticalrate",
                    "name": "Critical Hit Rate Down",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_523.png",
                    "vals": [{"id": 3005}],
                }
            ],
            "svals": [
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200},
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 300},
            ],
        }
        fn_point = {
            "funcId": 308,
            "funcType": "addState",
            "funcTargetType": "enemyAll",
            "funcTargetTeam": "player",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 118,
                    "type": "downCriticalpoint",
                    "name": "C. Star Drop Rate Down",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_510.png",
                    "vals": [{"id": 3005}],
                }
            ],
            "svals": [
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200},
                {"Rate": 1000, "Turn": 3, "Count": -1, "Value": 200},
            ],
        }
        lines = []
        _fmt_single_skill_functions(lines, {"functions": [fn_rate, fn_point]})
        self.assertEqual(
            lines,
            ["Decrease Critical Rate {{icon:bufficon_523}} by 20-30% (3 turns) for all enemies"],
        )

        # Same pair inside a selfturnendFunction inner skill (Morgan S3 shape)
        inner = {966264: {"id": 966264, "functions": [fn_point, fn_rate]}}
        outer = {
            "funcId": 100,
            "funcType": "addStateShort",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "id": 3592,
                    "type": "selfturnendFunction",
                    "name": "Triggers Each Turn",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_343.png",
                    "vals": [],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 3, "Count": -1, "Value": 966264}],
        }
        out = fmt_function(outer, ctx=FetchContext(fetch_inner_skill=inner.get))
        self.assertIn("Decrease Critical Rate {{icon:bufficon_523}} by 20-30% (3 turns) for all enemies", out)
        self.assertNotIn("bufficon_510", out)

        # Player-side ally demerit keeps downCriticalpoint (bufficon_510) with Star Drop Rate wording
        ally_demerit = {**fn_point, "funcTargetType": "ptAll"}
        self.assertEqual(
            fmt_function(ally_demerit),
            "Decrease Critical Star Drop Rate {{icon:bufficon_510}} by 20% (3 turns) for all allies [Demerit]",
        )
        with use_locale("th"):
            self.assertEqual(
                fmt_function(ally_demerit),
                "ลดอัตราดรอปดาวคริติคอล {{icon:bufficon_510}} ของพันธมิตรทั้งหมด 20% (3 เทิร์น) [Demerit]",
            )

    def test_enemy_hasten_npturn_demerit_and_boss_only_down_dropnp(self):
        from servant_info_converter.locale import use_locale
        from servant_info_converter.skill_formatter import _fmt_single_skill_functions

        fn_hasten = {
            "funcId": 979,
            "funcType": "hastenNpturn",
            "funcTargetType": "enemy",
            "funcTargetTeam": "enemy",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [],
            "svals": [{"Rate": 1000, "Value": 1}],
        }
        fn_gain_boss = {
            "funcId": 981,
            "funcType": "gainNp",
            "funcTargetType": "enemy",
            "funcTargetTeam": "player",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [],
            "svals": [{"Rate": 1000, "Value": 1000}],
        }
        fn_hasten_self_boss = {**fn_hasten, "funcTargetType": "self"}
        fn_boss_down_dropnp = {
            "funcId": 725,
            "funcType": "addState",
            "funcTargetType": "enemy",
            "funcTargetTeam": "player",
            "functvals": [],
            "funcquestTvals": [],
            "buffs": [
                {
                    "id": 141,
                    "type": "downDropnp",
                    "name": "NP Gain Down",
                    "icon": "https://static.atlasacademy.io/JP/BuffIcons/bufficon_509.png",
                    "vals": [{"id": 3005}],
                }
            ],
            "svals": [{"Rate": 1000, "Turn": 1, "Count": -1, "Value": 200}],
        }

        lines = []
        _fmt_single_skill_functions(
            lines,
            {"functions": [fn_hasten, fn_gain_boss, fn_hasten_self_boss, fn_boss_down_dropnp]},
        )
        self.assertEqual(lines, ["Increase Charge for one enemy [Demerit]"])

        with use_locale("th"):
            th_lines = []
            _fmt_single_skill_functions(th_lines, {"functions": [fn_hasten, fn_gain_boss]})
            self.assertEqual(th_lines, ["เพิ่มชาร์จ ของศัตรูหนึ่งตัว [Demerit]"])

    def test_resolve_traits_from_config_ignored_individualitie_only(self):
        core = SimpleNamespace(sv0={}, oc_times_cond=False)
        config = {
            "trait_source": "ckOpIndv",
            "trait_template": "Increase ATK against {traits} by {val}%",
        }
        base_tmpl = "Increase ATK by {val}%"

        # (a) ckOpIndv containing only an INDIVIDUALITIE_IGNORE ID, no script.INDIVIDUALITIE
        buff_a = {"type": "upAtk", "ckOpIndv": [{"id": 3021, "name": "Evade"}], "script": {}}
        tmpl_a, div_a, pct_a, sc_a, ut_a = _resolve_traits_from_config(core, buff_a, config, base_tmpl, 10, True)
        self.assertEqual(tmpl_a, base_tmpl)
        self.assertNotIn("against", tmpl_a)
        self.assertEqual((div_a, pct_a, sc_a, ut_a), (10, True, 0, False))

        # (b) Same, with script.INDIVIDUALITIE in INDIVIDUALITIE_IGNORE -> base template + while_status_applied
        evade_label = TRAIT_ID_LABELS.get(3021, fmt_trait_name({"id": 3021, "name": "Evade"}))
        buff_b = {
            "type": "upAtk",
            "ckOpIndv": [{"id": 3021, "name": "Evade"}],
            "script": {"INDIVIDUALITIE": {"id": 3021, "name": "Evade"}},
        }
        tmpl_b, div_b, pct_b, sc_b, ut_b = _resolve_traits_from_config(core, buff_b, config, base_tmpl, 10, True)
        self.assertEqual(tmpl_b, f"{base_tmpl} while {evade_label} is applied")
        self.assertNotIn("against", tmpl_b)
        self.assertEqual((div_b, pct_b, sc_b, ut_b), (10, True, 0, False))

        # (c) Normal trait + script.INDIVIDUALITIE in INDIVIDUALITIE_IGNORE -> trait_template + while_status_applied
        buff_c = {
            "type": "upAtk",
            "ckOpIndv": [{"id": 2002, "name": "Dragon"}],
            "script": {"INDIVIDUALITIE": {"id": 3021, "name": "Evade"}},
        }
        tmpl_c, div_c, pct_c, sc_c, ut_c = _resolve_traits_from_config(core, buff_c, config, base_tmpl, 10, True)
        self.assertIn("against [Dragon]", tmpl_c)
        self.assertIn(f"while {evade_label} is applied", tmpl_c)
        self.assertEqual((div_c, pct_c, sc_c, ut_c), (10, True, 0, True))

    def test_up_damage_ignored_individualitie_uses_of_role_in_thai(self):
        from servant_info_converter.locale import use_locale

        fn_ignored = {
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "type": "upDamage",
                    "name": "Special Attack",
                    "ckOpIndv": [{"id": 3021, "name": "Evade"}],
                    "script": {"INDIVIDUALITIE": {"id": 3021, "name": "Evade"}},
                    "vals": [],
                }
            ],
            "svals": [{"Value": 300, "Turn": 3}],
        }
        fn_real_trait = {
            "funcType": "addState",
            "funcTargetType": "self",
            "funcTargetTeam": "player",
            "buffs": [
                {
                    "type": "upDamage",
                    "name": "Special Attack",
                    "ckOpIndv": [{"id": 2002, "name": "Dragon"}],
                    "script": {},
                    "vals": [],
                }
            ],
            "svals": [{"Value": 300, "Turn": 3}],
        }
        with use_locale("th"):
            ignored_text = fmt_function(fn_ignored)
            real_text = fmt_function(fn_real_trait)
        self.assertIn("ของตนเอง", ignored_text)
        self.assertNotIn("ให้ตนเอง", ignored_text)
        self.assertIn("ให้ตนเอง", real_text)
        self.assertNotIn("ของตนเอง", real_text)


class ExportServantInfoCliTests(unittest.TestCase):
    """CLI contract for export_servant_info.main(): exit codes and stderr routing."""

    def _run_main(self, argv):
        out, err = io.StringIO(), io.StringIO()
        code = None
        with redirect_stdout(out), redirect_stderr(err):
            try:
                export_mod.main(argv)
            except SystemExit as e:
                code = e.code
        return code, out.getvalue(), err.getvalue()

    def test_unknown_flag_exits_64_with_empty_stdout(self):
        code, out, err = self._run_main(["--unknown-flag-xyz"])
        self.assertEqual(code, 64)
        self.assertEqual(out, "")
        self.assertIn("error", err.lower())

    def test_help_exits_zero(self):
        code, out, _ = self._run_main(["--help"])
        self.assertEqual(code, 0)
        self.assertIn("usage", out.lower())

    def test_export_errors_go_to_stderr_and_exit_1(self):
        with tempfile.TemporaryDirectory() as tmp:
            nice_path = os.path.join(tmp, "nice_servants.json")
            with open(nice_path, "w", encoding="utf-8") as f:
                json.dump([], f)
            fake_result = {"exported": 0, "errors": ["boom"], "output_dir": tmp}
            with patch.object(export_mod, "export_all_servant_info", return_value=fake_result):
                code, out, err = self._run_main(
                    ["--nice-servants", nice_path, "--output-dir", tmp]
                )
        self.assertEqual(code, 1)
        self.assertIn("Exported 0", out)
        self.assertNotIn("[ERROR]", out)
        self.assertIn("[ERROR] boom", err)


if __name__ == "__main__":
    unittest.main(verbosity=2)
