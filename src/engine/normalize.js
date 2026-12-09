// Text normalization and similarity helpers for the claims engine.
// Pure functions, no platform dependencies, so they run in tests and in Forge alike.

const SYNONYMS = [
  [/\bcertifications?\b|\bcertified\b|\baccredited\b|\baccreditation\b/g, 'certified'],
  [/\bcompliant\b|\bcompliance\b|\bconforms?\b|\bconformant\b/g, 'compliant'],
  [/\baudited\b|\baudit\b|\battested\b|\battestation\b/g, 'audited'],
  [/\bencrypted\b|\bencryption\b|\bencrypts?\b/g, 'encrypted'],
  [/\bfaster\b|\bquicker\b|\bspeedier\b/g, 'faster'],
  [/\btwice\b|\b2x\b|\b2 times\b|\bdouble\b/g, '2x'],
  [/\bthree times\b|\b3x\b|\b3 times\b|\btriple\b/g, '3x'],
  [/\bper cent\b|\bpercent\b/g, '%'],
  [/\bcarbon[- ]?neutral\b/g, 'carbonneutral'],
  // "No. 1", "number one" and "# 1" are the same ranking claim as "#1".
  [/\bnumber one\b|\bno\. ?1\b|#\s+1\b/g, '#1'],
  [/\bsoc[\s-]?(?:2|ii)\b/g, 'soc2'],
  [/\bsoc[\s-]?1\b/g, 'soc1'],
  [/\biso(?:[ /-]?iec)?[ /-]?27001\b/g, 'iso27001'],
  [/\biso(?:[ /-]?iec)?[ /-]?9001\b/g, 'iso9001'],
  [/\bpci[ -]?dss\b|\bpci\b/g, 'pcidss'],
  [/\btype (ii|2)\b/g, 'type2'],
  [/\btype (i|1)\b/g, 'type1'],
  [/\bfed ?ramp\b/g, 'fedramp'],
  [/\bup[- ]?time\b/g, 'uptime'],
  [/\baes[- ]?256\b/g, 'aes256'],
  [/\bend[- ]to[- ]end\b/g, 'e2e'],
  [/\breal[- ]time\b/g, 'realtime'],
  [/\b(?:customers|businesses|companies|merchants|clients)\b/g, 'customers'],
  // "No hidden charges" and "zero hidden costs" are the same promise as "no hidden fees".
  [/\bhidden (?:charges|costs)\b/g, 'hidden fees'],
  [/\b(?:zero|without(?: any)?) hidden fees\b/g, 'no hidden fees'],
];

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'for', 'in', 'on', 'at', 'by', 'with', 'is', 'are', 'was', 'were',
  'be', 'been', 'our', 'we', 'us', 'your', 'you', 'its', 'it', 'this', 'that', 'these', 'those', 'as', 'all',
  'from', 'than', 'has', 'have', 'had', 'will', 'can', 'now', 'fully', 'proud', 'today', 'which', 'who',
]);

// Small bounded caches. The engine scores every sentence against every claim, so the same strings
// are normalized many times per check.
function memo(fn, max = 4000) {
  const cache = new Map();
  return (key) => {
    let v = cache.get(key);
    if (v === undefined) {
      if (cache.size >= max) cache.clear();
      v = fn(key);
      cache.set(key, v);
    }
    return v;
  };
}

// ---------- Folding: undo characters that hide a claim from the matcher ----------
// Copy pasted from a CMS, a design tool or an HTML source can carry invisible characters
// ("S\u200bOC 2"), look-alike letters from other scripts (Cyrillic "\u043e" in "SOC"), typographic
// hyphens, footnote marks ("certified\u00b9"), emoji between words, Markdown emphasis
// ("__carbon neutral__"), HTML entities and doubled spaces. A reader sees the claim; the matcher
// would not. foldText rewrites those and keeps, for every output character, the span of the
// original text it came from, so findings can still point at what the user wrote.

const INVISIBLE_RE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]|\udb40[\udc00-\udc7f\udd00-\uddef]/g;
// Pictographs between words ("carbon \u{1f331} neutral"). Bullets the sentence splitter relies on stay.
const EMOJI_RE = /(?![\u2022\u2023\u25aa\u25e6\u00b7\u00a9\u00ae\u2122])[\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}\u{1f1e6}-\u{1f1ff}\u20e3]/gu;
const HYPHENS_RE = /[\u2010\u2011\u2012\u2212\ufe63\uff0d\u02d7]/g;
const HSPACE_RE = /[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]{2,}|[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
// Trademark signs and footnote superscripts after a word, number or percent sign ("SOC 2\u00b9",
// "certified\u2122", "99.95%\u00b9"). A superscript right after a capital stays: "SOC\u00b2" is SOC 2.
const MARKS_RE = /[\u2122\u2120\u00ae\u00a9]|(?<=[a-z0-9\u00b9\u00b2\u00b3\u2070-\u2079.,%)\]])[\u00b9\u00b2\u00b3\u2070\u2074-\u2079]+/g;
// Markdown emphasis markers touching a word. Between two letters they separate words ("carbon_neutral").
const EMPHASIS_RE = /[*_]+/g;
// Dotted acronyms of three or more letters ("S.O.C. 2", "P.C.I."). Two-letter ones ("U.S.") are left alone.
const DOTTED_RE = /(?<![A-Za-z.])((?:[A-Z]\.){2,}[A-Z])(\.)?(?![A-Za-z])/g;
const ENTITY_RE = /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}\d?));/gi;
const NAMED_ENTITIES = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', amp: '&', shy: '', zwj: '', zwnj: '', lrm: '', rlm: '', hyphen: '-', dash: '-',
  ndash: '-', mdash: '-', minus: '-', quot: '"', apos: "'", lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
  lt: '<', gt: '>', trade: '', reg: '', copy: '', sup1: '\u00b9', sup2: '\u00b2', sup3: '\u00b3', percnt: '%', num: '#',
};
// Latin look-alikes from Cyrillic and Greek. Only applied to words that mix them with Latin letters
// or consist of nothing but look-alikes, so real Cyrillic and Greek text is left alone.
const CONFUSABLES = {
  '\u0410': 'A', '\u0412': 'B', '\u0415': 'E', '\u041a': 'K', '\u041c': 'M', '\u041d': 'H', '\u041e': 'O', '\u0420': 'P', '\u0421': 'C', '\u0422': 'T',
  '\u0425': 'X', '\u0423': 'Y', '\u0405': 'S', '\u0406': 'I', '\u0408': 'J', '\u051a': 'Q', '\u051c': 'W',
  '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0443': 'y', '\u0445': 'x', '\u0455': 's', '\u0456': 'i',
  '\u0458': 'j', '\u04bb': 'h', '\u0501': 'd', '\u051b': 'q', '\u051d': 'w', '\u0461': 'w', '\u0475': 'v',
  '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0396': 'Z', '\u0397': 'H', '\u0399': 'I', '\u039a': 'K', '\u039c': 'M', '\u039d': 'N',
  '\u039f': 'O', '\u03a1': 'P', '\u03a4': 'T', '\u03a5': 'Y', '\u03a7': 'X', '\u03bf': 'o', '\u03b1': 'a', '\u03bd': 'v', '\u03b9': 'i',
  '\u03ba': 'k', '\u03c1': 'p', '\u03c5': 'u', '\u03c7': 'x',
};
const CONFUSABLE_CLASS = new RegExp(`[${Object.keys(CONFUSABLES).join('')}]`);
const WORD_RE = /[\p{L}\p{M}\p{N}]+/gu;

// Replace regex matches, carrying each output character's original span [from, to).
function foldPass(st, re, fn) {
  re.lastIndex = 0;
  if (!re.test(st.text)) return st;
  re.lastIndex = 0;
  let text = '';
  const from = [];
  const to = [];
  let last = 0;
  let m;
  const keep = (a, b) => {
    text += st.text.slice(a, b);
    for (let i = a; i < b; i++) { from.push(st.from[i]); to.push(st.to[i]); }
  };
  while ((m = re.exec(st.text)) !== null) {
    if (!m[0]) { re.lastIndex++; continue; }
    const a = m.index;
    const b = a + m[0].length;
    const rep = fn(m, st.text);
    if (rep === m[0]) continue;
    keep(last, a);
    text += rep;
    for (let k = 0; k < rep.length; k++) { from.push(st.from[a]); to.push(st.to[b - 1]); }
    last = b;
  }
  keep(last, st.text.length);
  return { text, from, to };
}

function decodeEntity(m) {
  if (m[1] || m[2]) {
    const cp = m[1] ? parseInt(m[1], 10) : parseInt(m[2], 16);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m[0];
  }
  const v = NAMED_ENTITIES[m[3].toLowerCase()];
  return v === undefined ? m[0] : v;
}

// Compatibility forms one code point at a time: fullwidth "\uff13x", ligatures "certi\ufb01ed",
// superscripts. Forms that would add sentence punctuation ("\u2026" to "...") are kept as they are.
const COMPAT_RE = /[^\x00-\x7f]/gu;
function compat(m) {
  const n = m[0].normalize('NFKC');
  return /[.!?\n]/.test(n) ? m[0] : n;
}

function foldWord(m) {
  const w = m[0];
  if (!CONFUSABLE_CLASS.test(w)) return w;
  const letters = [...w].filter((c) => /\p{L}/u.test(c));
  const latin = letters.some((c) => /[A-Za-z]/.test(c));
  const allConfusable = letters.every((c) => CONFUSABLES[c] || /[A-Za-z]/.test(c));
  if (!latin && !allConfusable) return w;
  return [...w].map((c) => CONFUSABLES[c] || c).join('');
}

const URLISH_RE = /\S*(?:https?:\/\/|www\.|@|\.(?:com|io|co|net|org|dev|app|ai)\/)\S*/gi;
// Code the emphasis pass leaves alone: inline code spans ("`carbon_neutral`") and identifiers with
// two or more underscores ("best_payments_platform_score"), which no reader takes for prose.
const CODEISH_RE = /`[^`\n]*`|(?<![\p{L}\p{N}_])[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+){2,}(?![\p{L}\p{N}_])/gu;

/**
 * Fold text for claim matching. Returns { text, from, to }: for output character i, the original
 * text it came from is src.slice(from[i], to[i]). Plain ASCII text with nothing to fold comes back
 * as is, with from and to set to null.
 */
export function foldText(src) {
  const s = String(src || '');
  // Fast path: plain ASCII without entities, emphasis, dotted acronyms or doubled spaces.
  if (!/[^\x00-\x7f]|&|[*_]|[A-Z]\.[A-Z]|[ \t]{2}|\t/.test(s)) return { text: s, from: null, to: null };
  // One entry per UTF-16 code unit (Array.from over a string would count code points).
  let st = { text: s, from: Array.from({ length: s.length }, (_, i) => i), to: Array.from({ length: s.length }, (_, i) => i + 1) };
  if (s.includes('&')) st = foldPass(st, ENTITY_RE, decodeEntity);
  st = foldPass(st, INVISIBLE_RE, () => '');
  st = foldPass(st, MARKS_RE, () => '');
  st = foldPass(st, EMOJI_RE, () => ' ');
  st = foldPass(st, COMPAT_RE, compat);
  st = foldPass(st, HYPHENS_RE, () => '-');
  st = foldPass(st, WORD_RE, foldWord);
  if (/[*_]/.test(st.text)) {
    const urls = [];
    URLISH_RE.lastIndex = 0;
    let u;
    while ((u = URLISH_RE.exec(st.text)) !== null) urls.push([u.index, u.index + u[0].length]);
    CODEISH_RE.lastIndex = 0;
    while ((u = CODEISH_RE.exec(st.text)) !== null) urls.push([u.index, u.index + u[0].length]);
    const word = (c) => /[\p{L}\p{N}]/u.test(c || '');
    st = foldPass(st, EMPHASIS_RE, (m, t) => {
      if (urls.some(([a, b]) => m.index >= a && m.index < b)) return m[0];
      const before = t[m.index - 1];
      const after = t[m.index + m[0].length];
      if (word(before) && word(after)) return ' ';
      return word(before) || before === '%' || word(after) ? '' : m[0];
    });
  }
  st = foldPass(st, DOTTED_RE, (m, t) => {
    const letters = m[1].replace(/\./g, '');
    const after = t.slice(m.index + m[0].length).match(/^[ \t]*(\S?)/)[1];
    return letters + (m[2] && (!after || /[A-Z]/.test(after)) ? '.' : '');
  });
  st = foldPass(st, HSPACE_RE, () => ' ');
  return st;
}

const normalizeCached = memo(normalizeUncached);
export function normalize(text) {
  return normalizeCached(String(text || ''));
}

function normalizeUncached(text) {
  let t = foldText(String(text || '')).text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    // Collapse whitespace before the synonyms, so "carbon  neutral" is "carbon neutral".
    .replace(/\s+/g, ' ')
    // A spaced hyphen or dash between two words joins them like a plain one ("carbon - neutral").
    .replace(/([a-z]) - (?=[a-z])/g, '$1-');
  t = t.replace(/(\d),(?=\d{3}\b)/g, '$1');
  for (const [re, rep] of SYNONYMS) t = t.replace(re, rep);
  t = t.replace(/([a-z0-9])-(?=[a-z])/g, '$1 ');
  t = t.replace(/(\d)\s*%/g, '$1%');
  t = t.replace(/[^a-z0-9%.#+\s-]/g, ' ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

function stem(w) {
  if (w.length <= 4 || /\d/.test(w)) return w;
  return w.replace(/(ings?|edly|ed|es|s|ly)$/, '');
}

const tokensCached = memo((text) => normalize(text)
  .split(' ')
  .filter((w) => w && !STOPWORDS.has(w) && w !== '-')
  .map(stem));
export function tokens(text) {
  return tokensCached(String(text || ''));
}
const tokenSet = memo((text) => new Set(tokens(text)));
const trigramsOf = memo((text) => trigrams(normalize(text)));

function trigrams(s) {
  const t = `  ${s} `;
  const out = new Set();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

// Fraction of the phrase's tokens that appear in the sentence (order-free).
export function containment(phrase, sentence) {
  const p = tokens(phrase);
  if (!p.length) return 0;
  const s = tokenSet(String(sentence || ''));
  let hit = 0;
  for (const w of p) if (s.has(w)) hit++;
  return hit / p.length;
}

export function trigramSimilarity(a, b) {
  const A = trigramsOf(String(a || ''));
  const B = trigramsOf(String(b || ''));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

// Normalized substring check, used for prohibited variants and quote pinning.
export function containsNormalized(haystack, needle) {
  const n = normalize(needle);
  if (!n) return false;
  return ` ${normalize(haystack)} `.includes(` ${n} `);
}

// Web addresses. Dots, slashes and words inside a URL are not sentence ends or claims
// ("lumora.com/soc-2-certified" is a link, not a SOC 2 claim). Trailing punctuation stays outside.
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'()[\]]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|io|co|net|org|dev|app|ai|eu|uk|de|fr|so|me)\/[^\s<>"'()[\]]*/gi;
export function urlSpans(text) {
  const src = String(text || '');
  const out = [];
  URL_RE.lastIndex = 0;
  let m;
  while ((m = URL_RE.exec(src)) !== null) {
    const raw = m[0].replace(/[.,!?;:]+$/, '');
    if (raw) out.push([m.index, m.index + raw.length]);
  }
  return out;
}

// Replace URLs with spaces of the same length, so character offsets stay valid.
export function maskUrls(text) {
  const src = String(text || '');
  if (!/[./]/.test(src)) return src;
  const spans = urlSpans(src);
  if (!spans.length) return src;
  let out = '';
  let last = 0;
  for (const [a, b] of spans) { out += src.slice(last, a) + ' '.repeat(b - a); last = b; }
  return out + src.slice(last);
}

// Abbreviations that never end a sentence ("e.g. Stripe", "vs. manual", "Dr. Ortiz", "Fig. 2").
const ABBR_NEVER = new Set(['e.g', 'i.e', 'eg', 'ie', 'vs', 'approx', 'incl', 'excl', 'cf', 'viz', 'mr', 'mrs', 'dr', 'prof', 'fig', 'figs', 'ca', 'resp', 'dept', 'esp', 'min', 'max', 'avg', 'est', 'no', 'nos', 'vol', 'ref', 'p', 'pp']);
// Abbreviations that may end a sentence: split only when a capitalised word follows ("Acme Inc. is" stays whole).
const ABBR_SOFT = new Set(['etc', 'inc', 'ltd', 'corp', 'co', 'llc', 'plc', 'gmbh', 'al', 'jr', 'sr', 'st', 'bros']);
// Bullet, numbered-list, heading and quote markers at the start of a line. Typographic bullets
// ("\u2022Instant payouts") are markers even without a space after them; "-" and "*" need one.
const LINE_MARKER = /^(?:[ \t]*(?:#{1,6}[ \t]+|>[ \t]*|[-*+\u25aa\u2023\u2043\u2013][ \t]+|[\u2022\u25e6][ \t]*|\(?\d{1,3}[.)][ \t]+|\(?[a-z][.)][ \t]+|\[[ xX]\][ \t]+))+/;
const INLINE_BULLET = /[\u2022\u25aa\u25e6\u2023\u00b7]/;

function wordBefore(src, i) {
  let j = i;
  while (j > 0 && /[A-Za-z.]/.test(src[j - 1])) j--;
  return src.slice(j, i).replace(/^\.+/, '');
}

// Is the "." at i part of an abbreviation, a decimal, an initial or a list number, not a sentence end?
function abbreviationAt(src, i, lineStart) {
  const w = wordBefore(src, i);
  const lw = w.toLowerCase();
  let k = i + 1;
  while (k < src.length && /[ \t]/.test(src[k])) k++;
  const next = src[k] || '';
  // "1." or "a." alone at the start of a line is a list number, handled as a marker.
  if (/^\s*(?:\d{1,3}|[a-z])$/i.test(src.slice(lineStart, i))) return true;
  if (!w) return false;
  if (ABBR_NEVER.has(lw)) return lw === 'no' || lw === 'nos' || lw === 'p' || lw === 'pp' || lw === 'min' || lw === 'max' ? /\d/.test(next) : true;
  // Single capital initial ("J. Smith"), but not the pronoun "I".
  if (/^[A-Z]$/.test(w) && w !== 'I') return /[A-Z]/.test(next);
  // Dotted acronyms ("U.S.", "e.u."): keep going unless a capitalised word follows.
  if (/^(?:[a-z]\.)+[a-z]$/i.test(w)) return !/[A-Z]/.test(next);
  if (ABBR_SOFT.has(lw)) return !/[A-Z]/.test(next);
  return false;
}

// Split into sentences, keeping character offsets into the original text.
// A sentence ends at [.!?]+ followed by whitespace/end, at an inline bullet, or at a line break.
// "99.95%", "TLS 1.2+", URLs and abbreviations stay intact. Bullet, number and heading markers are
// left out of the sentence. A long line that stops mid-sentence and continues in lower case on the
// next line ("... is SOC 2\ncertified") is one sentence, as in hard-wrapped text pasted from docs.
export function splitSentences(text) {
  const src = String(text || '');
  const out = [];
  const urls = urlSpans(src);
  const inUrl = (i) => urls.some(([a, b]) => i >= a && i < b);
  let start = 0;
  let lineStart = 0;
  const push = (from, to) => {
    let raw = src.slice(from, to);
    const atLineStart = /^[ \t]*$/.test(src.slice(src.lastIndexOf('\n', from - 1) + 1, from));
    const marker = atLineStart ? raw.match(LINE_MARKER) : null;
    let off = 0;
    if (marker) { off = marker[0].length; raw = raw.slice(off); }
    const lead = raw.length - raw.trimStart().length;
    // The closing emphasis marker stays outside the sentence, like the opening one, so edits keep it.
    const trimmed = raw.trim().replace(/([.!?"')\]”’])[*_]+$/, '$1');
    if (trimmed.length >= 2 && /[A-Za-z0-9]/.test(trimmed)) out.push({ text: trimmed, start: from + off + lead, end: from + off + lead + trimmed.length });
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\n') {
      const before = src.slice(start, i).trimEnd();
      const nextLine = src.slice(i + 1).match(/^[ \t]*([^\n]*)/)[1];
      const line = src.slice(lineStart, i);
      // Short lines are usually list items or table cells, not wrapped prose, unless they end on a
      // word that cannot end a sentence ("... and", "... is").
      const wrapped = line.trim().length >= 40 || /\b(?:and|or|but|the|a|an|of|to|in|on|for|with|by|is|are|was|be|our|your|its|than|from|at)$/i.test(before);
      const joins = before && wrapped && !/[.!?:;]["')\]]*$/.test(before) && !/^\s*#/.test(line)
        && /^[a-z]/.test(nextLine) && !LINE_MARKER.test(nextLine);
      if (joins) { lineStart = i + 1; continue; }
      push(start, i);
      start = i + 1;
      lineStart = i + 1;
      continue;
    }
    if (INLINE_BULLET.test(ch) && i > start && !/^[ \t]*$/.test(src.slice(lineStart, i))) {
      push(start, i);
      start = i + 1;
      continue;
    }
    if (ch === '.' || ch === '!' || ch === '?') {
      if (inUrl(i)) continue;
      let j = i;
      while (j + 1 < src.length && /[.!?]/.test(src[j + 1])) j++;
      // Closing quotes, brackets and Markdown emphasis ("**Fast.**") belong to the sentence they end.
      while (j + 1 < src.length && /["')\]\u201d\u2019*_]/.test(src[j + 1])) j++;
      const next = src[j + 1];
      if (next === undefined || /\s/.test(next)) {
        if (ch === '.' && j === i && abbreviationAt(src, i, lineStart)) { continue; }
        push(start, j + 1);
        start = j + 1;
      }
      i = j;
    }
  }
  push(start, src.length);
  return out;
}

const UNIT_ALIASES = {
  '%': '%', percent: '%', x: 'x', times: 'x', ms: 'ms', millisecond: 'ms', milliseconds: 'ms',
  s: 's', sec: 's', secs: 's', seconds: 's', second: 's', min: 'min', mins: 'min', minute: 'min', minutes: 'min',
  h: 'h', hr: 'h', hrs: 'h', hours: 'h', hour: 'h', days: 'day', day: 'day',
  businesses: 'businesses', companies: 'companies', teams: 'teams', merchants: 'merchants', customers: 'customers', users: 'users',
  countries: 'countries', markets: 'countries', languages: 'languages', currencies: 'currencies',
  integrations: 'integrations', tools: 'integrations', apps: 'integrations', connectors: 'integrations',
  transactions: 'transactions', payments: 'transactions', reviews: 'reviews',
};

// Units that measure the same thing, so they can be compared after scaling.
const UNIT_DIM = {
  ms: 'time', s: 'time', min: 'time', h: 'time', day: 'time',
  customers: 'customers', users: 'customers', businesses: 'customers', companies: 'customers', teams: 'customers', merchants: 'customers',
  usd: 'usd', rating: 'rating', '%': '%', x: 'x',
};
const TIME_MS = { ms: 1, s: 1000, min: 60000, h: 3600000, day: 86400000 };
const MAGNITUDE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, tn: 1e12, trillion: 1e12 };
const NON_COUNT = new Set(['%', 'x', 'usd', 'rating', 'time']);

export function unitDim(unit) {
  const u = unit || '';
  return UNIT_DIM[u] || u;
}

// Units are compatible if they measure the same thing. A bare number ("4,000+") is compatible with
// any count ("4,000 businesses", "60 integrations") and with a rating ("4.9" next to "4.8 out of 5").
export function unitsCompatible(a, b) {
  const x = unitDim(a);
  const y = unitDim(b);
  if (x === y) return true;
  if (x === '' || y === '') {
    const other = x === '' ? y : x;
    return other === 'rating' || !NON_COUNT.has(other);
  }
  return false;
}

// A comparable value: time in ms, ratings as a share of the scale, everything else as is.
export function baseValue(n) {
  const u = n.unit || '';
  if (TIME_MS[u]) return n.value * TIME_MS[u];
  if (u === 'rating') return n.value / (n.scale || 5);
  return n.value;
}

// Lower is better for durations: "under 50 ms" claims more than "under 200 ms".
export function lowerIsBetter(n) {
  if (n.direction) return n.direction === 'lower_is_better';
  return unitDim(n.unit) === 'time';
}

const QUALIFIER_RE = String.raw`(up to|as much as|under|below|less than|within|at least|over|more than|nearly|about|approximately|around|~|sub-)?`;
const UNIT_RE = String.raw`(%|x\b|ms\b|milliseconds?\b|s\b|secs?\b|seconds?\b|mins?\b|minutes?\b|h\b|hrs?\b|hours?\b|days?\b|times\b|percent\b|customers\b|users\b|businesses\b|companies\b|teams\b|merchants\b|countries\b|markets\b|languages\b|currencies\b|integrations\b|tools\b|apps\b|connectors\b|transactions\b|payments\b|reviews\b)?`;

/**
 * Numbers with units, e.g. "40%", "2x", "99.95% uptime", "200 ms", "10,000 customers", "$12 billion",
 * "10k businesses", "4.8 out of 5". Money is unit 'usd' with the magnitude applied.
 * opts.keepSmall keeps bare numbers under 10 (used when comparing against a matched claim).
 */
export function extractNumbers(text, opts = {}) {
  const src = String(text || '');
  const out = [];
  const taken = [];
  // Ratings first: "4.8 out of 5", "4.8/5".
  const rating = new RegExp(QUALIFIER_RE.replace('(', '(?:') + String.raw`\s*(\d+(?:\.\d+)?)\s*(?:out of|/)\s*(\d+(?:\.\d+)?)\b`, 'gi');
  let r;
  while ((r = rating.exec(src)) !== null) {
    const value = parseFloat(r[1]);
    const scale = parseFloat(r[2]);
    if (!(scale > 0) || value > scale || scale > 10) continue;
    const start = r.index + (r[0].length - r[0].trimStart().length);
    out.push({ value, unit: 'rating', scale, qualifier: qualifierOf(r[0], ''), start, end: r.index + r[0].length, raw: r[0].trim() });
    taken.push([start, r.index + r[0].length]);
  }
  const re = new RegExp(QUALIFIER_RE + String.raw`\s*(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(\+?)\s*(?:(k|thousand|mn|m|million|bn|b|billion|tn|trillion)\b)?(\+?)\s*` + UNIT_RE, 'gi');
  let m;
  while ((m = re.exec(src)) !== null) {
    if (!m[3]) continue;
    let value = parseFloat(m[3].replace(/,/g, ''));
    if (Number.isNaN(value)) continue;
    const numStart = src.indexOf(m[3], m.index + (m[1] ? m[1].length : 0));
    if (taken.some(([a, b]) => numStart >= a && numStart < b)) continue;
    const prevCh = src[numStart - 1] || '';
    if (/[\d.]/.test(prevCh)) continue;
    const money = Boolean(m[2]);
    const magRaw = (m[5] || '').toLowerCase();
    let unitRaw = (m[7] || '').toLowerCase();
    // "5m" alone is ambiguous (minutes or million). Only money or a count noun makes it a magnitude.
    let mag = MAGNITUDE[magRaw] || 1;
    if (magRaw === 'm' && !money && !unitRaw) { mag = 1; unitRaw = 'min'; }
    value *= mag;
    let unit = money ? 'usd' : (UNIT_ALIASES[unitRaw] || unitRaw || '');
    if (money && unitRaw && unitRaw !== '%') unit = 'usd';
    // Skip bare small integers without a unit (list numbers) and years.
    if (!unit && mag === 1 && ((!opts.keepSmall && value < 10) || (Number.isInteger(value) && value >= 1900 && value <= 2100))) continue;
    // Skip numbers that are part of standard names: SOC 2, ISO 27001, AES-256, TLS 1.2, PCI DSS 4.0
    const before = src.slice(Math.max(0, numStart - 7), numStart).toLowerCase();
    if (!money && /(?<![a-z])(?:soc|iso|iec|aes|type|tls|dss|level|v|wcag|g)\s*[-/]?\s*$/.test(before) && unit !== '%') continue;
    const qualifier = qualifierOf(m[1] || '', m[4] || m[6]);
    const start = m.index + (m[0].length - m[0].trimStart().length);
    out.push({ value, unit, qualifier, start, end: m.index + m[0].length, raw: m[0].trim() });
  }
  return out.sort((a, b) => a.start - b.start);
}

function qualifierOf(raw, plus) {
  const q = String(raw || '').toLowerCase();
  return /up to|as much as|under|below|less than|within|sub-/.test(q) ? 'up_to'
    : (/at least|over|more than/.test(q) || plus === '+') ? 'at_least'
      : /nearly|about|approximately|around|~/.test(q) ? 'approx' : 'exact';
}
