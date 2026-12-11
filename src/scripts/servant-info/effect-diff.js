import { DOMFactory } from "../presentation.js";
import { getEffectDiffPatterns, t } from "../i18n.js";
import { SCALING_NOTE_REGEX } from "./formatters.js";

export function findBalancedAngleEnd(str, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === "<") depth += 1;
    else if (str[i] === ">") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function appendHighlightedEffect(container, text) {
  const str = String(text || "");
  let i = 0;
  let textStart = 0;

  const flushText = (end) => {
    if (end > textStart) {
      container.appendChild(document.createTextNode(str.slice(textStart, end)));
    }
  };

  while (i < str.length) {
    if (str.startsWith("[Demerit]", i)) {
      flushText(i);
      const tag = DOMFactory.el("span", "f-demerit-tag");
      tag.textContent = t("servantInfo.modal.demerit");
      container.appendChild(tag);
      i += "[Demerit]".length;
      textStart = i;
      continue;
    }
    if (str.startsWith("[\u25b21]", i) || str.startsWith("[\u25b22]", i)) {
      flushText(i);
      const tier = str[i + 2] === "2" ? "2" : "1";
      const mark = DOMFactory.el("span", ["f-rankup-mark", `f-rankup-mark--${tier}`]);
      mark.textContent = "\u25b2";
      container.appendChild(mark);
      i += 4;
      textStart = i;
      continue;
    }
    if (str.startsWith("{{icon:", i)) {
      const closeIdx = str.indexOf("}}", i + 7);
      if (closeIdx > i + 7) {
        const stem = str.slice(i + 7, closeIdx);
        if (/^[A-Za-z0-9_-]+$/.test(stem)) {
          flushText(i);
          const img = DOMFactory.el("img", "f-buff-icon", {
            src: `buff_icons/${stem}.webp`,
            alt: "",
            width: "24",
            height: "24",
            loading: "lazy",
            decoding: "async",
          });
          img.addEventListener("error", () => {
            img.hidden = true;
          });
          container.appendChild(img);
          i = closeIdx + 2;
          textStart = i;
          continue;
        }
      }
    }
    if (str.startsWith("<<", i)) {
      const closeIdx = str.indexOf(">>", i + 2);
      if (closeIdx > i + 2) {
        flushText(i);
        const note = DOMFactory.el("em", "f-overcharge-note");
        const inner = str.slice(i + 2, closeIdx);
        note.appendChild(document.createTextNode("<"));
        appendHighlightedEffect(note, inner);
        note.appendChild(document.createTextNode(">"));
        container.appendChild(note);
        i = closeIdx + 2;
        textStart = i;
        continue;
      }
    }
    if (str[i] === "<") {
      const closeIdx = findBalancedAngleEnd(str, i);
      if (closeIdx > i + 1) {
        flushText(i);
        const token = str.slice(i, closeIdx + 1);
        if (SCALING_NOTE_REGEX.test(token)) {
          const note = DOMFactory.el("em", "f-overcharge-note");
          const inner = str.slice(i + 1, closeIdx);
          if (inner.includes("{{icon:")) {
            note.appendChild(document.createTextNode("<"));
            appendHighlightedEffect(note, inner);
            note.appendChild(document.createTextNode(">"));
          } else {
            note.textContent = token;
          }
          container.appendChild(note);
        } else {
          const note = DOMFactory.el("span", "f-effect-note");
          note.appendChild(document.createTextNode("<"));
          appendHighlightedEffect(note, str.slice(i + 1, closeIdx));
          note.appendChild(document.createTextNode(">"));
          container.appendChild(note);
        }
        i = closeIdx + 1;
        textStart = i;
        continue;
      }
    }
    i += 1;
  }

  flushText(str.length);
}

const TARGET_PHRASE_REGEX =
  /\b(?:for|to)\s+(?:yourself|one ally|a single ally|all allies(?:\s+excluding yourself)?|one enemy|a single enemy|that enemy|all enemies)\b/gi;
const VALUE_TOKEN_REGEX =
  /\bby\s+(\d+(?:\.\d+)?(?:\s+to\s+\d+(?:\.\d+)?)?(?:-\d+(?:\.\d+)?)?%?)|(\b\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?%)|(\b\d+(?:-\d+)?\s+\[[^\]]+\])/gi;
const TURN_TOKEN_REGEX = /\b\d+(?:-\d+)?\s+turns?\b/gi;
const TIME_TOKEN_REGEX = /\b\d+(?:-\d+)?\s+times?\b/gi;

// EN NP Special Attack clause: `Special Attack [Trait]( or [Trait])* [by N%] [damage] [<scaling note>]`
// immediately followed by the base-damage `by N%`. Kept non-global by consumers so `.exec()` stays stateless.
const SPECIAL_ATTACK_CLAUSE_REGEX =
  /\bSpecial Attack(?:\s+(?:or\s+)?\[[^\]]+\](?:\s*\{\{icon:[^}]+\}\})?)+(?:\s+by\s+\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?%?)?(?:\s+damage)?(?:\s*<[^<>]*>)?(?=\s+by\s+\d)/gi;
// The clause replaces the base-damage keyword in the EN signature ("Deal heavy damage by..." == "Deal heavy Special Attack ... by...").
const SPECIAL_ATTACK_CLAUSE_REPLACEMENT = "damage";

function getSpecialAttackPattern() {
  const custom = getEffectDiffPatterns();
  const base = (custom && custom.specialAttackClause) || SPECIAL_ATTACK_CLAUSE_REGEX;
  const replacement =
    custom && custom.specialAttackReplacement !== undefined
      ? custom.specialAttackReplacement
      : SPECIAL_ATTACK_CLAUSE_REPLACEMENT;
  return { regex: new RegExp(base.source, base.flags.replace(/g/g, "")), replacement };
}

/** Span of the Special Attack clause in `text`, or null when the line has none. */
function getSpecialAttackSpan(text) {
  const match = getSpecialAttackPattern().regex.exec(String(text || ""));
  return match ? [match.index, match.index + match[0].length] : null;
}

function specialAttackClauseChanged(prevText, currText) {
  const { regex } = getSpecialAttackPattern();
  const prev = regex.exec(String(prevText || ""));
  const curr = regex.exec(String(currText || ""));
  if (!prev || !curr) return false;
  const maskValues = (s) => s.replace(/\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?%?/g, "#N");
  return maskValues(prev[0]) !== maskValues(curr[0]);
}

/**
 * Compute non-nested top-level character spans (outside `<...>` and `"..."`).
 * Prevents inner state descriptions or scaling notes from being misidentified as outer stat tokens.
 */
function getTopLevelSpans(text) {
  const spans = [];
  let depth = 0;
  let inQuotes = false;
  let spanStart = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && depth === 0) {
      if (!inQuotes) {
        if (i > spanStart) spans.push([spanStart, i]);
        inQuotes = true;
      } else {
        inQuotes = false;
        spanStart = i + 1;
      }
    } else if (!inQuotes && ch === "<") {
      if (depth === 0 && i > spanStart) spans.push([spanStart, i]);
      depth += 1;
    } else if (!inQuotes && ch === ">" && depth > 0) {
      depth -= 1;
      if (depth === 0) spanStart = i + 1;
    }
  }
  if (depth === 0 && !inQuotes && spanStart < text.length) {
    spans.push([spanStart, text.length]);
  }
  return spans;
}

function collectTopLevelMatches(text, regex) {
  const matches = [];
  const spans = getTopLevelSpans(text);
  for (const [start, end] of spans) {
    const slice = text.slice(start, end);
    const re = new RegExp(regex.source, regex.flags);
    let m;
    while ((m = re.exec(slice)) !== null) {
      const value = (m[1] || m[2] || m[3] || m[0]).trim().toLowerCase();
      matches.push({
        start: start + m.index,
        end: start + m.index + m[0].length,
        value,
      });
    }
  }
  return matches;
}

function extractQuotedInnerSpan(text) {
  const s = String(text || "");
  const openIdx = s.indexOf('"');
  const closeIdx = s.lastIndexOf('"');
  if (openIdx >= 0 && closeIdx > openIdx) {
    return { openIdx, closeIdx, inner: s.slice(openIdx + 1, closeIdx) };
  }
  return null;
}

function getInnerClauseSeparator() {
  const custom = getEffectDiffPatterns();
  return (custom && custom.clauseSeparator) || " & ";
}

function splitInnerClauses(inner) {
  const sep = getInnerClauseSeparator();
  const clauses = [];
  let depth = 0;
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '"' && depth === 0) {
      inQuotes = !inQuotes;
    } else if (!inQuotes && ch === "<") {
      depth += 1;
    } else if (!inQuotes && ch === ">" && depth > 0) {
      depth -= 1;
    } else if (
      !inQuotes &&
      depth === 0 &&
      inner.startsWith(sep, i) &&
      (sep.endsWith(" ") || inner[i + sep.length] !== " ")
    ) {
      clauses.push(inner.slice(start, i).trim());
      i += sep.length - 1;
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) clauses.push(tail);
  return clauses;
}

function maskQuotedInner(line) {
  const span = extractQuotedInnerSpan(line);
  if (!span) return String(line || "");
  return `${line.slice(0, span.openIdx)}"#INNER"${line.slice(span.closeIdx + 1)}`;
}

/**
 * Normalize an effect line into a comparison signature across Rank Up tiers.
 */
export function normalizeEffectSignature(line) {
  const custom = getEffectDiffPatterns();
  const durationRe = (custom && custom.duration) || /\([^)]*(?:turn|time)[^)]*\)/gi;
  const targetRe = (custom && custom.target) || TARGET_PHRASE_REGEX;
  const { regex: specialAttackRe, replacement: specialAttackReplacement } = getSpecialAttackPattern();
  return maskQuotedInner(line)
    .replace(/\{\{icon:[A-Za-z0-9_-]+\}\}/g, "")
    .replace(/\[Demerit\]/gi, "")
    .replace(specialAttackRe, specialAttackReplacement)
    .replace(durationRe, "(#D)")
    .replace(/\b\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?%?/g, "#N")
    .replace(targetRe, "#T")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function diffInlineTokens(prevText, currText, entry, tierIdx) {
  const custom = getEffectDiffPatterns();
  const valueRe = (custom && custom.value) || VALUE_TOKEN_REGEX;
  const turnRe = (custom && custom.turn) || TURN_TOKEN_REGEX;
  const timeRe = (custom && custom.time) || TIME_TOKEN_REGEX;
  const targetRe = (custom && custom.target) || TARGET_PHRASE_REGEX;
  const prevValues = collectTopLevelMatches(prevText, valueRe);
  const currValues = collectTopLevelMatches(currText, valueRe);
  const prevTurns = collectTopLevelMatches(prevText, turnRe);
  const currTurns = collectTopLevelMatches(currText, turnRe);
  const prevTimes = collectTopLevelMatches(prevText, timeRe);
  const currTimes = collectTopLevelMatches(currText, timeRe);
  const prevTargets = collectTopLevelMatches(prevText, targetRe);
  const currTargets = collectTopLevelMatches(currText, targetRe);

  let changedAnyInline = false;

  const prevSpecialAttack = getSpecialAttackSpan(prevText);
  const currSpecialAttack = getSpecialAttackSpan(currText);
  const splitValuesBySpan = (matches, span) => {
    if (!span) return { base: matches.map((_, i) => i), specialAttack: [] };
    const base = [];
    const specialAttack = [];
    matches.forEach((m, i) => {
      if (m.start >= span[0] && m.end <= span[1]) specialAttack.push(i);
      else base.push(i);
    });
    return { base, specialAttack };
  };
  const markValueTier = (idx) => {
    if (!entry.valueTiers[idx]) entry.valueTiers[idx] = [];
    entry.valueTiers[idx].push(tierIdx);
  };
  const diffValueBucket = (prevIdx, currIdx) => {
    let changed = false;
    if (prevIdx.length === currIdx.length) {
      for (let i = 0; i < currIdx.length; i++) {
        if (prevValues[prevIdx[i]].value !== currValues[currIdx[i]].value) {
          markValueTier(currIdx[i]);
          changed = true;
        }
      }
    } else if (
      currIdx.length > 0 &&
      prevIdx.map((i) => prevValues[i].value).join("|") !== currIdx.map((i) => currValues[i].value).join("|")
    ) {
      markValueTier(currIdx[currIdx.length - 1]);
      changed = true;
    }
    return changed;
  };

  const prevBuckets = splitValuesBySpan(prevValues, prevSpecialAttack);
  const currBuckets = splitValuesBySpan(currValues, currSpecialAttack);

  // An inserted Special Attack clause shifts every later value token one position to the right, so
  // remap the marks cloned from the previous tier before comparing bucket-by-bucket.
  if (prevValues.length !== currValues.length) {
    const pairs = [];
    if (prevBuckets.base.length === currBuckets.base.length) {
      prevBuckets.base.forEach((p, i) => pairs.push([p, currBuckets.base[i]]));
    }
    if (prevBuckets.specialAttack.length === currBuckets.specialAttack.length) {
      prevBuckets.specialAttack.forEach((p, i) => pairs.push([p, currBuckets.specialAttack[i]]));
    }
    const remapped = {};
    for (const [from, to] of pairs) {
      if (entry.valueTiers[from]) remapped[to] = entry.valueTiers[from];
    }
    entry.valueTiers = remapped;
  }

  let valueChanged = diffValueBucket(prevBuckets.base, currBuckets.base);

  // Special Attack is diffed independently from the base damage: a base line without the clause
  // still matches its upgraded line once the clause is stripped from the signature.
  if (currBuckets.specialAttack.length > 0) {
    if (prevBuckets.specialAttack.length === 0) {
      for (const idx of currBuckets.specialAttack) {
        markValueTier(idx);
        valueChanged = true;
      }
    } else if (diffValueBucket(prevBuckets.specialAttack, currBuckets.specialAttack)) {
      valueChanged = true;
    } else if (specialAttackClauseChanged(prevText, currText)) {
      for (const idx of currBuckets.specialAttack) {
        markValueTier(idx);
        valueChanged = true;
      }
    }
  } else if (currSpecialAttack && (!prevSpecialAttack || specialAttackClauseChanged(prevText, currText))) {
    // A value-less Special Attack clause (no numeric token inside it) still gets its own mark.
    entry.specialAttackEndTiers.push(tierIdx);
    valueChanged = true;
  }

  if (valueChanged) changedAnyInline = true;

  let turnChanged = false;
  if (prevTurns.length === currTurns.length) {
    for (let i = 0; i < currTurns.length; i++) {
      if (prevTurns[i].value !== currTurns[i].value) {
        if (!entry.turnTiers[i]) entry.turnTiers[i] = [];
        entry.turnTiers[i].push(tierIdx);
        changedAnyInline = true;
        turnChanged = true;
      }
    }
  } else if (
    currTurns.length > 0 &&
    prevTurns.map((t) => t.value).join("|") !== currTurns.map((t) => t.value).join("|")
  ) {
    const idx = currTurns.length - 1;
    if (!entry.turnTiers[idx]) entry.turnTiers[idx] = [];
    entry.turnTiers[idx].push(tierIdx);
    changedAnyInline = true;
    turnChanged = true;
  }

  if (!turnChanged) {
    if (prevTimes.length === currTimes.length) {
      for (let i = 0; i < currTimes.length; i++) {
        if (prevTimes[i].value !== currTimes[i].value) {
          if (!entry.timeTiers[i]) entry.timeTiers[i] = [];
          entry.timeTiers[i].push(tierIdx);
          changedAnyInline = true;
        }
      }
    } else if (
      currTimes.length > 0 &&
      prevTimes.map((t) => t.value).join("|") !== currTimes.map((t) => t.value).join("|")
    ) {
      const idx = currTimes.length - 1;
      if (!entry.timeTiers[idx]) entry.timeTiers[idx] = [];
      entry.timeTiers[idx].push(tierIdx);
      changedAnyInline = true;
    }
  }

  if (prevTargets.length === currTargets.length) {
    for (let i = 0; i < currTargets.length; i++) {
      if (prevTargets[i].value !== currTargets[i].value) {
        if (!entry.targetTiers[i]) entry.targetTiers[i] = [];
        entry.targetTiers[i].push(tierIdx);
        changedAnyInline = true;
      }
    }
  } else if (
    currTargets.length > 0 &&
    prevTargets.map((t) => t.value).join("|") !== currTargets.map((t) => t.value).join("|")
  ) {
    const idx = currTargets.length - 1;
    if (!entry.targetTiers[idx]) entry.targetTiers[idx] = [];
    entry.targetTiers[idx].push(tierIdx);
    changedAnyInline = true;
  }

  if (!changedAnyInline) {
    entry.fallbackTiers.push(tierIdx);
  }
}

function advancePastEffectNote(text, pos) {
  let outPos = pos;
  let progressed = true;
  while (progressed) {
    progressed = false;
    const chanceMatch = text.slice(outPos).match(/^\s+chance\b/i);
    if (chanceMatch) {
      outPos += chanceMatch[0].length;
      progressed = true;
      continue;
    }
    const iconMatch = text.slice(outPos).match(/^\s*\{\{icon:[A-Za-z0-9_-]+\}\}/);
    if (iconMatch) {
      outPos += iconMatch[0].length;
      progressed = true;
      continue;
    }
    const damageNoteMatch = text.slice(outPos).match(/^\s+damage\s+(?=<)/i);
    if (damageNoteMatch) {
      const angleStart = outPos + damageNoteMatch[0].length;
      const closeIdx = findBalancedAngleEnd(text, angleStart);
      if (closeIdx > angleStart && SCALING_NOTE_REGEX.test(text.slice(angleStart, closeIdx + 1))) {
        outPos = closeIdx + 1;
        progressed = true;
        continue;
      }
    }
    let idx = outPos;
    while (idx < text.length && text[idx] === " ") idx += 1;
    if (text[idx] === "<") {
      if (text.startsWith("<<", idx)) {
        const closeDouble = text.indexOf(">>", idx + 2);
        if (closeDouble > idx + 2) {
          outPos = closeDouble + 2;
          progressed = true;
          continue;
        }
      }
      const closeIdx = findBalancedAngleEnd(text, idx);
      if (closeIdx > idx && SCALING_NOTE_REGEX.test(text.slice(idx, closeIdx + 1))) {
        outPos = closeIdx + 1;
        progressed = true;
        continue;
      }
    }
  }
  return outPos;
}

function formatTierMarks(tiers) {
  return tiers.map((t) => `[\u25b2${t >= 2 ? 2 : 1}]`).join("");
}

function formatAnnotatedEffectLine(entry) {
  const { upgradeTiers, origin } = entry;
  if (upgradeTiers.length === 0) return entry.text;
  if (origin === "new") {
    return `${entry.text} ${formatTierMarks(upgradeTiers)}`;
  }

  let text = entry.text;
  if (entry.innerChanged && entry.innerHistory && entry.innerHistory.length > 1) {
    const span = extractQuotedInnerSpan(text);
    if (span) {
      const maxInnerTier = entry.innerHistory[entry.innerHistory.length - 1].tierIdx;
      const denseLists = [];
      let prevClauses = entry.innerHistory[0].clauses;
      let hIdx = 0;
      for (let t = 0; t <= maxInnerTier; t++) {
        if (hIdx < entry.innerHistory.length && entry.innerHistory[hIdx].tierIdx === t) {
          prevClauses = entry.innerHistory[hIdx].clauses;
          hIdx += 1;
        }
        denseLists.push(prevClauses);
      }
      const annotatedInner = annotateRankUpEffects(denseLists).join(getInnerClauseSeparator());
      text = `${text.slice(0, span.openIdx + 1)}${annotatedInner}${text.slice(span.closeIdx)}`;
    }
  }

  const insertions = [];
  const pushMarks = (matches, tiersMap) => {
    for (const [idxStr, tiers] of Object.entries(tiersMap)) {
      const idx = Number(idxStr);
      if (tiers.length > 0 && matches[idx]) {
        insertions.push({ pos: advancePastEffectNote(text, matches[idx].end), mark: ` ${formatTierMarks(tiers)}` });
      }
    }
  };

  const custom = getEffectDiffPatterns();
  pushMarks(collectTopLevelMatches(text, (custom && custom.value) || VALUE_TOKEN_REGEX), entry.valueTiers);
  pushMarks(collectTopLevelMatches(text, (custom && custom.turn) || TURN_TOKEN_REGEX), entry.turnTiers);
  pushMarks(collectTopLevelMatches(text, (custom && custom.time) || TIME_TOKEN_REGEX), entry.timeTiers);
  pushMarks(collectTopLevelMatches(text, (custom && custom.target) || TARGET_PHRASE_REGEX), entry.targetTiers);

  if (entry.specialAttackEndTiers?.length > 0) {
    const currSa = getSpecialAttackSpan(text);
    if (currSa) {
      insertions.push({
        pos: advancePastEffectNote(text, currSa[1]),
        mark: ` ${formatTierMarks(entry.specialAttackEndTiers)}`,
      });
    }
  }

  if (insertions.length === 0) {
    if (entry.innerChanged) return text;
    const fallback = entry.fallbackTiers.length > 0 ? entry.fallbackTiers : upgradeTiers;
    return `${text} ${formatTierMarks(fallback)}`;
  }

  insertions.sort((a, b) => b.pos - a.pos);
  let out = text;
  for (const ins of insertions) {
    out = out.slice(0, ins.pos) + ins.mark + out.slice(ins.pos);
  }
  return out;
}

function cloneTierMap(map) {
  const copy = {};
  for (const [k, v] of Object.entries(map)) {
    copy[k] = [...v];
  }
  return copy;
}

/**
 * Annotate an active tier's effect lines with official-NA-consistent Rank Up `[▲1]`/`[▲2]` markers
 * (always preceded by a single space), given `[tier0Effects, ..., activeTierEffects]`.
 */
export function annotateRankUpEffects(tierEffectLists) {
  if (!Array.isArray(tierEffectLists) || tierEffectLists.length === 0) return [];
  if (tierEffectLists.length === 1) return [...(tierEffectLists[0] || [])];
  const lastTier = tierEffectLists[tierEffectLists.length - 1] || [];
  if (lastTier.some((line) => /\[▲[12]\]/.test(String(line || "")))) {
    return [...lastTier];
  }

  let prevEntries = (tierEffectLists[0] || []).map((text) => {
    const span = extractQuotedInnerSpan(text);
    return {
      text,
      sig: normalizeEffectSignature(text),
      origin: "base",
      upgradeTiers: [],
      valueTiers: {},
      turnTiers: {},
      timeTiers: {},
      targetTiers: {},
      fallbackTiers: [],
      specialAttackEndTiers: [],
      innerHistory: span ? [{ tierIdx: 0, clauses: splitInnerClauses(span.inner) }] : null,
      innerChanged: false,
    };
  });

  for (let tierIdx = 1; tierIdx < tierEffectLists.length; tierIdx++) {
    const currLines = tierEffectLists[tierIdx] || [];
    const usedPrev = new Set();
    const currEntries = new Array(currLines.length);

    // Pass 1: exact text match carries state unchanged
    for (let i = 0; i < currLines.length; i++) {
      const line = currLines[i];
      const matchIdx = prevEntries.findIndex((p, idx) => !usedPrev.has(idx) && p.text === line);
      if (matchIdx >= 0) {
        usedPrev.add(matchIdx);
        currEntries[i] = { ...prevEntries[matchIdx] };
      }
    }

    // Pass 2: signature match tracks inline or new-effect upgrades
    for (let i = 0; i < currLines.length; i++) {
      if (currEntries[i]) continue;
      const line = currLines[i];
      const sig = normalizeEffectSignature(line);
      const matchIdx = prevEntries.findIndex((p, idx) => !usedPrev.has(idx) && p.sig === sig);
      if (matchIdx >= 0) {
        usedPrev.add(matchIdx);
        const prev = prevEntries[matchIdx];
        if (prev.origin === "new") {
          currEntries[i] = {
            ...prev,
            text: line,
            sig,
            upgradeTiers: [...prev.upgradeTiers, tierIdx],
          };
        } else {
          const prevSpan = extractQuotedInnerSpan(prev.text);
          const currSpan = extractQuotedInnerSpan(line);
          const innerChangedStep = Boolean(prevSpan && currSpan && prevSpan.inner !== currSpan.inner);
          const nextHistory = prev.innerHistory ? prev.innerHistory.map((h) => ({ ...h })) : null;
          if (innerChangedStep && nextHistory) {
            nextHistory.push({ tierIdx, clauses: splitInnerClauses(currSpan.inner) });
          }

          const nextEntry = {
            text: line,
            sig,
            origin: "base",
            upgradeTiers: [...prev.upgradeTiers, tierIdx],
            valueTiers: cloneTierMap(prev.valueTiers),
            turnTiers: cloneTierMap(prev.turnTiers),
            timeTiers: cloneTierMap(prev.timeTiers),
            targetTiers: cloneTierMap(prev.targetTiers),
            fallbackTiers: [...prev.fallbackTiers],
            specialAttackEndTiers: [...prev.specialAttackEndTiers],
            innerHistory: nextHistory,
            innerChanged: prev.innerChanged || innerChangedStep,
          };

          const outerChanged = maskQuotedInner(prev.text) !== maskQuotedInner(line);
          if (outerChanged || !innerChangedStep) {
            diffInlineTokens(prev.text, line, nextEntry, tierIdx);
          }
          currEntries[i] = nextEntry;
        }
      } else {
        currEntries[i] = {
          text: line,
          sig,
          origin: "new",
          upgradeTiers: [tierIdx],
          valueTiers: {},
          turnTiers: {},
          timeTiers: {},
          targetTiers: {},
          fallbackTiers: [],
          specialAttackEndTiers: [],
          innerHistory: null,
          innerChanged: false,
        };
      }
    }

    prevEntries = currEntries;
  }

  return prevEntries.map(formatAnnotatedEffectLine);
}

/**
 * Return the list of Rank Up tier indices (1, 2, ...) where cooldown decreased.
 */
export function getCooldownRankUpTiers(tierCooldowns) {
  if (!Array.isArray(tierCooldowns) || tierCooldowns.length <= 1) return [];
  const tiers = [];
  for (let i = 1; i < tierCooldowns.length; i++) {
    const prev = tierCooldowns[i - 1];
    const curr = tierCooldowns[i];
    if (prev && curr && prev !== curr) {
      tiers.push(i);
    }
  }
  return tiers;
}

/**
 * Count how many Rank Up steps reduced the skill cooldown up to the active tier.
 */
export function getCooldownRankUpCount(tierCooldowns) {
  return getCooldownRankUpTiers(tierCooldowns).length;
}

export function getTargetStageForAscensionForm(formLabel) {
  if (!formLabel) return "1";
  const lbl = formLabel.toLowerCase();
  if (/\b3rd\b/i.test(lbl) && !/\b1st\s*&\s*3rd\b/i.test(lbl)) return "3";
  if (/\b4th\b|\bfinal\b/i.test(lbl)) return "4";
  if (/\b2nd\b/i.test(lbl) && !/\b1st&2nd\b/i.test(lbl) && !/\b1st\s*&\s*2nd\b/i.test(lbl)) return "2";
  return "1";
}

export function getMatchingButtonForStage(buttonGroup, stageStr) {
  const btns = Array.from(buttonGroup.querySelectorAll(".f-option-btn"));
  if (btns.length === 0) return null;
  const stage = String(stageStr);

  for (const btn of btns) {
    const lbl = (btn.dataset.formLabel || btn.textContent || "").toLowerCase();
    if (stage === "1" && /\b1st\b/i.test(lbl)) return btn;
    if (stage === "2" && (/\b2nd\b/i.test(lbl) || /\b1st&2nd\b/i.test(lbl) || /\b1st\s*&\s*2nd\b/i.test(lbl))) {
      return btn;
    }
    if (stage === "3" && /\b3rd\b/i.test(lbl)) return btn;
    if (stage === "4" && /\b4th\b|\bfinal\b/i.test(lbl)) return btn;
  }

  if (stage === "4") {
    for (const btn of btns) {
      const lbl = (btn.dataset.formLabel || btn.textContent || "").toLowerCase();
      if (/\b3rd\b/i.test(lbl)) return btn;
    }
  }

  if (stage === "2") {
    for (const btn of btns) {
      const lbl = (btn.dataset.formLabel || btn.textContent || "").toLowerCase();
      if (/\b1st\b/i.test(lbl)) return btn;
    }
  }

  return btns[0];
}

export function getVariantByTier(slot, tier) {
  if (!slot || !slot.variantsByTier) return null;
  return (
    slot.variantsByTier[String(tier)] ||
    slot.variantsByTier[tier] ||
    slot.variantsByTier["0"] ||
    slot.variantsByTier[0] ||
    Object.values(slot.variantsByTier)[0]
  );
}
