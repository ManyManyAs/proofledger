// Evidence diff: when a pinned quote is no longer on its Confluence page, find the sentence on the
// new version that is closest to it, so a person can re-pin the claim instead of starting over.
// Pure functions only; the cascade and the service call them.

import { splitSentences, trigramSimilarity, containsNormalized } from './engine/normalize.js';

// Below this trigram similarity the closest sentence is a different fact, not an edited quote.
export const MIN_SUGGESTION_SCORE = 0.5;

// Numbers as written ("99.95%", "4,000", "$12", "3x", "2026"), with a key that ignores formatting.
const NUMBER_RE = /(?<![\w.])\$?\d+(?:[.,]\d+)*(?:\s?%|x\b)?/gi;

export function numbersIn(text) {
  const out = [];
  const src = String(text || '');
  let m;
  NUMBER_RE.lastIndex = 0;
  while ((m = NUMBER_RE.exec(src)) !== null) {
    const raw = m[0].trim();
    out.push({ raw, key: raw.toLowerCase().replace(/[,\s]/g, '') });
  }
  return out;
}

// Did a number in the old quote change in the new sentence? Same count: compare in order.
// Otherwise: the first old number that is gone, and the first new number that was not there.
export function numberChange(oldText, newText) {
  const a = numbersIn(oldText);
  if (!a.length) return null;
  const b = numbersIn(newText);
  if (a.length === b.length) {
    const i = a.findIndex((x, k) => x.key !== b[k].key);
    return i < 0 ? null : { from: a[i].raw, to: b[i].raw };
  }
  const bKeys = new Set(b.map((x) => x.key));
  const aKeys = new Set(a.map((x) => x.key));
  const gone = a.find((x) => !bKeys.has(x.key));
  if (!gone) return null;
  const added = b.find((x) => !aKeys.has(x.key));
  return { from: gone.raw, to: added ? added.raw : null };
}

// The sentence in `text` closest to `quote`, or null. Sentences that hold another claim's quote are
// evidence for that claim, so they are never offered as the new home of this one.
export function closestSentence(quote, text, { otherQuotes = [] } = {}) {
  if (!quote || !text) return null;
  let best = null;
  for (const s of splitSentences(text)) {
    const sentence = s.text;
    if (sentence.length < 8) continue;
    if (otherQuotes.some((q) => q && containsNormalized(sentence, q))) continue;
    const score = trigramSimilarity(quote, sentence);
    if (!best || score > best.score) best = { sentence, score };
  }
  return best;
}

// Suggestion to store on claim.evidence, or null when nothing on the page is close enough.
export function evidenceSuggestion({ quote, text, version = null, otherQuotes = [], minScore = MIN_SUGGESTION_SCORE }) {
  const best = closestSentence(quote, text, { otherQuotes });
  if (!best || best.score < minScore) return null;
  const out = { sentence: best.sentence, score: Math.round(best.score * 100) / 100, version: version || null };
  const change = numberChange(quote, best.sentence);
  if (change) {
    out.numberChanged = true;
    out.numberFrom = change.from;
    out.numberTo = change.to;
  }
  return out;
}

// One line for the recall task description, or null.
export function suggestionLine(suggestion) {
  if (!suggestion || !suggestion.sentence) return null;
  const n = suggestion.numberChanged && suggestion.numberFrom && suggestion.numberTo
    ? ` (the number changed from ${suggestion.numberFrom} to ${suggestion.numberTo})` : '';
  return `Closest sentence on the new version: "${suggestion.sentence}"${n}`;
}
