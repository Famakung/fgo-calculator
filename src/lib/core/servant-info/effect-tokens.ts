import { findBalancedAngleEnd } from "./effect-diff";
import { SCALING_NOTE_REGEX } from "./formatters";

/**
 * A parsed effect line. The legacy `appendHighlightedEffect` built DOM nodes directly; the Svelte
 * rewrite renders this token tree instead, so no HTML sink is ever needed.
 */
export type EffectToken =
  | { t: "text"; v: string }
  | { t: "demerit" }
  | { t: "rankup"; tier: "1" | "2" }
  | { t: "icon"; stem: string }
  | { t: "overcharge"; kids: EffectToken[] }
  | { t: "scaling"; token: string; kids: EffectToken[]; hasIcon: boolean }
  | { t: "note"; kids: EffectToken[] };

const DEMERIT = "[Demerit]";

/** Tokenize one effect line: `[Demerit]`, `[▲1]`/`[▲2]`, `{{icon:stem}}`, `<<...>>`, and `<...>` notes. */
export function parseEffectTokens(text: unknown): EffectToken[] {
  const str = String(text ?? "");
  const out: EffectToken[] = [];
  let i = 0;
  let textStart = 0;

  const flush = (end: number): void => {
    if (end > textStart) out.push({ t: "text", v: str.slice(textStart, end) });
  };

  while (i < str.length) {
    if (str.startsWith(DEMERIT, i)) {
      flush(i);
      out.push({ t: "demerit" });
      i += DEMERIT.length;
      textStart = i;
      continue;
    }
    if (str.startsWith("[\u25b21]", i) || str.startsWith("[\u25b22]", i)) {
      flush(i);
      out.push({ t: "rankup", tier: str[i + 2] === "2" ? "2" : "1" });
      i += 4;
      textStart = i;
      continue;
    }
    if (str.startsWith("{{icon:", i)) {
      const closeIdx = str.indexOf("}}", i + 7);
      if (closeIdx > i + 7) {
        const stem = str.slice(i + 7, closeIdx);
        if (/^[A-Za-z0-9_-]+$/.test(stem)) {
          flush(i);
          out.push({ t: "icon", stem });
          i = closeIdx + 2;
          textStart = i;
          continue;
        }
      }
    }
    if (str.startsWith("<<", i)) {
      const closeIdx = str.indexOf(">>", i + 2);
      if (closeIdx > i + 2) {
        flush(i);
        out.push({ t: "overcharge", kids: parseEffectTokens(str.slice(i + 2, closeIdx)) });
        i = closeIdx + 2;
        textStart = i;
        continue;
      }
    }
    if (str[i] === "<") {
      const closeIdx = findBalancedAngleEnd(str, i);
      if (closeIdx > i + 1) {
        flush(i);
        const token = str.slice(i, closeIdx + 1);
        const inner = str.slice(i + 1, closeIdx);
        const kids = parseEffectTokens(inner);
        if (SCALING_NOTE_REGEX.test(token)) {
          out.push({ t: "scaling", token, kids, hasIcon: inner.includes("{{icon:") });
        } else {
          out.push({ t: "note", kids });
        }
        i = closeIdx + 1;
        textStart = i;
        continue;
      }
    }
    i += 1;
  }

  flush(str.length);
  return out;
}
