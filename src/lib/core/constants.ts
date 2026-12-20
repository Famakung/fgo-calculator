/* i18n-dependent constants (the chip rows whose labels resolve through `t`) live here, because
   only the app needs them. The plain shared values are re-exported from the Node-loadable
   `src/scripts/constants.js` so the app and the build/validate scripts share ONE source. */
import { t } from "./i18n";
import { GRAND_EXTRA_I, GRAND_EXTRA_II } from "../../scripts/constants.js";

export * from "../../scripts/constants.js";

/* Longest search string the servant pickers accept; names top out well under this. */
export const MAX_SEARCH = 40;

const chip = (props, labelKey) => ({
  ...props,
  labelKey,
  get label() {
    return t(labelKey);
  },
});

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
  {
    key: "all",
    get name() {
      return t("bond.classAll");
    },
    classes: null,
  },
  ...CLASS_FILTERS.standard.map((c) => ({
    key: c.id,
    get name() {
      return c.label;
    },
    classes: [c.id],
  })),
  {
    key: "extra1",
    get name() {
      return t("term.group.extra1");
    },
    classes: GRAND_EXTRA_I,
  },
  {
    key: "extra2",
    get name() {
      return t("term.group.extra2");
    },
    classes: GRAND_EXTRA_II,
  },
  {
    key: "extra",
    get name() {
      return t("bond.classExtra");
    },
    classes: [...GRAND_EXTRA_I, ...GRAND_EXTRA_II],
  },
];
