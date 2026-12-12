import { t } from "./i18n";

const chip = (props, labelKey) => ({
  ...props,
  labelKey,
  get label() {
    return t(labelKey);
  },
});

export const TIERS = ["bronze", "silver", "gold"];
export const TIER_FIELDS = ["Need", "Have", "Bonus"];
export const MAX_ITERATIONS = 10000;
export const EPSILON = 0.01;
export const DEBOUNCE_MS = 100;
/* Longest search string the servant pickers accept; names top out well under this. */
export const MAX_SEARCH = 40;
export const SERVANT_MAX_SLOTS = 6;
export const STORAGE_KEY = "fgo_calculator_data";
export const BOND_STORAGE_KEY = "fgo_bond_calculator_data";
export const CEFILTER_STORAGE_KEY = "fgo_ce_filter_data";
export const EVENT_SHOP_STORAGE_KEY = "fgo_event_shop_data";
export const ACTIVE_TAB_KEY = "fgo_active_tab";
export const THEME_STORAGE_KEY = "fgo_theme";
export const LANG_STORAGE_KEY = "fgo_lang";
export const SUPPORTED_LANGS = ["en", "th"];
export const VALID_TABS = ["servantinfo", "cefilter", "bond", "event"];
export const EVENT_SERVERS = ["JP", "NA", "CN", "TW", "KR"];
export const DEFAULT_EVENT_SERVER = "JP";
export const IMAGE_VERSION = "4";

export const BOND_CONSTANTS = {
  MAX_BOND_NEEDED: 9999999,
  FRONTLINE_SIZE: 3,
  MAX_BOND_BONUS_PCT: 25,
  SUPPORT_BONUS_PCT: 4,
  FRONTLINE_BONUS_PCT: 20,
  FRONTLINE_BONUS_FRACTION: 0.2,
  MIN_BOND_LEVEL: 0,
  MAX_BOND_LEVEL: 16,
  /* Surplus bond points carry from one level to the next up to this level; past it the in-game
     bond cap throws the extra away, so every higher level needs its own whole runs. */
  BOND_CARRY_LIMIT: 10,
  /* The level at which a servant starts granting the +25% all-servant bond bonus. */
  BOND_BONUS_LEVEL: 15,
  /* Essences one slot can wear — two once the player ticks Grand Servant. */
  MAX_CE_SLOTS: 1,
  GRAND_MAX_CE_SLOTS: 2,
  /* Stargazer's Teapot: what one multiplies a run's bond by, and how many the player can hold.
     One teapot is spent per quest run, and a run pays every servant in the party. */
  TEAPOT_MULTIPLIER: 2,
  MAX_TEAPOT_COUNT: 9999,
  /* AP consumption and Free Quest REC Lv. -> Bond/run (`recLv * 10 + 15`). */
  FREE_QUEST_AP: 22,
  GRAND_DUEL_AP: 40,
  DEFAULT_CUSTOM_AP: 22,
  MAX_CUSTOM_AP: 999,
  MIN_REC_LV: 1,
  MAX_REC_LV: 90,
  DEFAULT_REC_LV: 84,
  FREE_QUEST_BOND_PER_LV: 10,
  FREE_QUEST_BOND_BASE: 15,
  DEFAULT_RAID_AP: 40,
  DEFAULT_RAID_REC_LV: 90,
  RAID_BOND_MULTIPLIER: 2,
  RAID_TIER_STEP_MULTIPLIER: 1.2,
  DEFAULT_MAX_AP: 152,
  MAX_PLAYER_AP: 999,
};

export const QUEST_DROPS = {
  bronze: { primary: "bronze", secondary: "silver" },
  silver: { primary: "silver", secondary: "gold" },
  gold: { primary: "gold", secondary: "bronze" },
};

export const CLASS_FILTERS = {
  standard: [
    chip({ id: "0100", icon: "saber" }, "term.class.saber"),
    chip({ id: "0102", icon: "archer" }, "term.class.archer"),
    chip({ id: "0101", icon: "lancer" }, "term.class.lancer"),
    chip({ id: "0103", icon: "rider" }, "term.class.rider"),
    chip({ id: "0104", icon: "caster" }, "term.class.caster"),
    chip({ id: "0105", icon: "assassin" }, "term.class.assassin"),
    chip({ id: "0106", icon: "berserker" }, "term.class.berserker"),
  ],
  extra: [
    chip({ id: "0107", icon: "shielder" }, "term.class.shielder"),
    chip({ id: "0108", icon: "ruler" }, "term.class.ruler"),
    chip({ id: "0110", icon: "avenger" }, "term.class.avenger"),
    chip({ id: "0115", icon: "mooncancer" }, "term.class.mooncancer"),
    chip({ id: "0109", icon: "alterego" }, "term.class.alterego"),
    chip({ id: "0117", icon: "foreigner" }, "term.class.foreigner"),
    chip({ id: "0120", icon: "pretender" }, "term.class.pretender"),
    chip({ id: "0124", icon: "beast" }, "term.class.beast"),
  ],
};

export const RARITY_FILTERS = [
  { id: "0400", label: "\u26050" },
  { id: "0401", label: "\u26051" },
  { id: "0402", label: "\u26052" },
  { id: "0403", label: "\u26053" },
  { id: "0404", label: "\u26054" },
  { id: "0405", label: "\u26055" },
];

/* The Filter Settings modal's trait chip rows, read by `filter-sections.js` and matched by
   `ServantFilters` (`domain.js`). One entry per axis value; a row with nothing selected is no filter. */
export const ALIGNMENT_LNC_FILTERS = [
  chip({ id: "0300" }, "term.align.lawful"),
  chip({ id: "0302" }, "term.align.neutral"),
  chip({ id: "0301" }, "term.align.chaotic"),
];

/* The second axis, Lawful/Neutral/Chaotic's counterpart. `other` is not a trait id: it is the row's
   complement, the servants with neither Good, Balanced nor Evil \u2014 which is where Madness (0306) and
   Summer (0308) land, because the modal offers no chip for a trait only three or twenty-eight have. */
export const ALIGNMENT_GBE_FILTERS = [
  chip({ id: "0303" }, "term.align.good"),
  chip({ id: "0305" }, "term.align.balanced"),
  chip({ id: "0304" }, "term.align.evil"),
  chip({ id: null, other: true }, "term.align.other"),
];

export const SUB_ATTR_FILTERS = [
  chip({ id: "0200" }, "term.attr.heaven"),
  chip({ id: "0201" }, "term.attr.earth"),
  chip({ id: "0202" }, "term.attr.human"),
  chip({ id: "0203" }, "term.attr.star"),
  chip({ id: "0204" }, "term.attr.beast"),
];

/* Gender, the row under Sub-Attribute: the `00xx` family every servant carries (164 male, 288 female, 23
   unknown), read by `filter-sections.js` and matched by `ServantFilters`. */
export const GENDER_FILTERS = [
  chip({ id: "0001" }, "term.gender.male"),
  chip({ id: "0002" }, "term.gender.female"),
  chip({ id: "0003" }, "term.gender.unknown"),
];

export const NP_TYPE_FILTERS = [
  chip({ id: "quick" }, "term.npType.quick"),
  chip({ id: "arts" }, "term.npType.arts"),
  chip({ id: "buster" }, "term.npType.buster"),
];

export const NP_EFFECT_FILTERS = [
  chip({ id: "aoe" }, "term.npEffect.aoe"),
  chip({ id: "st" }, "term.npEffect.st"),
  chip({ id: "support" }, "term.npEffect.support"),
];

/* The quest a Bond plan is priced on. The player picks a family first: Free Quest is priced from
   its AP/run and REC Lv. (`recLv * 10 + 15`), while Grand Duel names a class group and then the
   Rank-Up Training Battle level of that class. */
export const QUEST_FAMILIES = [
  { key: "fq", name: "Free Quest" },
  { key: "rb", name: "Raid Boss/Bleached Earth" },
  { key: "gd", name: "Grand Duel/Raid" },
];

export const QUEST_TIERS = [
  { key: "", label: "None", steps: 0 },
  { key: "+", label: "+", steps: 1 },
  { key: "++", label: "++", steps: 2 },
  { key: "+++", label: "+++", steps: 3 },
  { key: "\u2605", label: "\u2605", steps: 3 },
  { key: "\u2605\u2605", label: "\u2605\u2605", steps: 4 },
  { key: "\u2605\u2605\u2605", label: "\u2605\u2605\u2605", steps: 5 },
];

/* Grand Duel party classes. `classes` is the set of class trait ids the party is limited to; null means
   every class is allowed, so the picker keeps its own class filter. The extra rows group the eight
   non-standard classes: Extra I and Extra II are the halves, Extra is both. */
export const GRAND_EXTRA_I = ["0107", "0108", "0110", "0115"]; // Shielder, Ruler, Avenger, Moon Cancer
export const GRAND_EXTRA_II = ["0109", "0117", "0120", "0124"]; // Alter Ego, Foreigner, Pretender, Beast

/* The Filter Settings modal's Class (Group) row, read by `ServantFilters.rowScope`. Four chips tile the
   fifteen classes: the three knight classes, the four cavalry classes, and Grand Duel's two Extra halves.
   Only the two Extra groups are the Grand Duel party groups — this row is a filter, not a quest. */
export const CLASS_GROUPS = [
  chip({ key: "knight", classes: ["0100", "0102", "0101"] }, "term.group.knight"), // Saber, Archer, Lancer
  chip({ key: "cavalry", classes: ["0103", "0104", "0105", "0106"] }, "term.group.cavalry"), // Rider…Berserker
  chip({ key: "extra1", classes: GRAND_EXTRA_I }, "term.group.extra1"),
  chip({ key: "extra2", classes: GRAND_EXTRA_II }, "term.group.extra2"),
];

export const GRAND_CLASSES = [
  { key: "all", name: "All", classes: null },
  ...CLASS_FILTERS.standard.map((c) => ({ key: c.id, name: c.label, classes: [c.id] })),
  { key: "extra1", name: "Extra I", classes: GRAND_EXTRA_I },
  { key: "extra2", name: "Extra II", classes: GRAND_EXTRA_II },
  { key: "extra", name: "Extra", classes: [...GRAND_EXTRA_I, ...GRAND_EXTRA_II] },
];

/* The seven Rank-Up Training Battle levels. Each pays more bond than the one below it, so the level is
   the only thing a Grand Duel plan needs besides the class. */
export const GRAND_DIFFICULTIES = [
  { key: "1", roman: "I", lv: "Lv.100", tier: "None", bond: 3164 },
  { key: "2", roman: "II", lv: "Lv.100+", tier: "+", bond: 3385 },
  { key: "3", roman: "III", lv: "Lv.100++", tier: "++", bond: 3622 },
  { key: "4", roman: "IV", lv: "Lv.100+++", tier: "+++", bond: 3876 },
  { key: "5", roman: "V", lv: "Lv.100\u2605", tier: "\u2605", bond: 4147 },
  { key: "6", roman: "VI", lv: "Lv.100\u2605\u2605", tier: "\u2605\u2605", bond: 4438 },
  { key: "7", roman: "VII", lv: "Lv.100\u2605\u2605\u2605", tier: "\u2605\u2605\u2605", bond: 4748 },
  { key: "8", roman: "VIII", lv: "Lv.110\u2605\u2605\u2605", tier: "\u2605\u2605\u2605", bond: 5081 },
  { key: "9", roman: "IX", lv: "Lv.120\u2605\u2605\u2605", tier: "\u2605\u2605\u2605", bond: 5436 },
];
