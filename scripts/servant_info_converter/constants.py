"""FGO engine protocol constants shared across the Servant Info converter.

These are language-neutral engine enums from Atlas Academy API data (buff-category
trait markers, target selectors, and buff wrapper types). Keeping them in one leaf
module removes magic numbers that were previously duplicated inline. No imports and
no regex live here on purpose.
"""

# Core buff/debuff/meta trait markers.
TRAIT_BUFF = 3004
TRAIT_DEBUFF = 3005
TRAIT_UNREMOVABLE = 3009
TRAIT_FORCED = 3066
TRAIT_UNREMOVABLE_FORCED = 3076
TRAIT_TARGET_ANY = 5000
TRAIT_PLACEHOLDER = 9999

# Trait group that Atlas uses to mark "animal-characteristic" enemies (the
# `trait_animal` field-condition marker, e.g. boars/wolves). Shared by the
# on-field and ParamAddOp individuality-and-check renderers.
ANIMAL_CHARACTERISTIC_TRAITS = frozenset((2005, 2632, 2821))


def is_custom_trait(trait_id) -> bool:
    """True for servant-authored trait IDs (custom traits), false for engine/quest IDs."""
    return isinstance(trait_id, int) and ((2000 <= trait_id < 3000) or trait_id >= 10000)


# Generic engine buff-category markers. These appear in buff `vals` as bookkeeping
# (buff vs debuff, unremovable, forced, card/ailment categories) and carry no
# servant-specific meaning, so they must never be surfaced as bracket tags.
GENERIC_BUFF_CATEGORY_TRAITS = frozenset(
    (
        3004, 3005, 3006, 3007, 3008, 3009, 3010,
        3011, 3012, 3013, 3014, 3015, 3018, 3019, 3021, 3022, 3023, 3024, 3025, 3026,
        3027, 3030, 3031, 3032, 3039, 3040, 3041, 3043, 3049, 3052, 3058,
        3067, 3083, 3086, 3089, 3090, 3099, 3102, 3103, 3110,
    )
)

# Trigger wrapper buff types dispatch through an inner skill; their bracketed
# state label belongs to the trigger handler, not to the shared buff template.
_TRIGGER_BUFF_TYPES = (
    "attackBeforeFunction",
    "attackBeforeFunctionMainOnly",
    "attackAfterFunction",
    "attackAfterFunctionMainOnly",
    "commandattackBeforeFunction",
    "commandattackBeforeFunctionMainOnly",
    "commandattackAfterFunction",
    "commandattackAfterFunctionMainOnly",
    "damageFunction",
    "deadattackFunction",
    "gutsFunction",
    "lastSelfturnprogressFunction",
    "selfturnendFunction",
    "selfturnstartFunction",
    "entryFunction",
    "continueFunction",
    "treasureDeviceAfterFunction",
    "treasureDeviceBeforeFunction",
    "npattackPrevBuff",
)

# Buff wrapper types that must never receive a bracket tag through the shared
# buff-template renderer (they are states, field markers, or trigger wrappers).
NON_TAGGABLE_BUFF_TYPES = frozenset(
    (
        "addIndividuality",
        "fieldIndividuality",
        "toFieldChangeField",
        "guts",
        "gutsRatio",
        "reduceHp",
        "tdTypeChange",
        "tdTypeChangeArts",
        "tdTypeChangeBuster",
        "tdTypeChangeQuick",
    )
) | frozenset(_TRIGGER_BUFF_TYPES)
