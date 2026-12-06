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
  [/\bcarbon[- ]neutral\b/g, 'carbonneutral'],
  [/\bsoc ?2\b|\bsoc ii\b/g, 'soc2'],
  [/\bsoc ?1\b/g, 'soc1'],
  [/\biso[ /-]?27001\b/g, 'iso27001'],
  [/\biso[ /-]?9001\b/g, 'iso9001'],
  [/\bpci[ -]?dss\b|\bpci\b/g, 'pcidss'],
  [/\btype (ii|2)\b/g, 'type2'],
  [/\btype (i|1)\b/g, 'type1'],
  [/\bfed ?ramp\b/g, 'fedramp'],
  [/\bup ?time\b/g, 'uptime'],
  [/\baes[- ]?256\b/g, 'aes256'],
  [/\bend[- ]to[- ]end\b/g, 'e2e'],
  [/\breal[- ]time\b/g, 'realtime'],
  [/\b(?:customers|businesses|companies|merchants|clients)\b/g, 'customers'],
];

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'for', 'in', 'on', 'at', 'by', 'with', 'is', 'are', 'was', 'were',
  'be', 'been', 'our', 'we', 'us', 'your', 'you', 'its', 'it', 'this', 'that', 'these', 'those', 'as', 'all',
  'from', 'than', 'has', 'have', 'had', 'will', 'can', 'now', 'fully', 'proud', 'today', 'which', 'who',
]);

export function normalize(text) {
  let t = String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-');
  t = t.replace(/(\d),(?=\d{3}\b)/g, '$1');
  for (const [re, rep] of SYNONYMS) t = t.replace(re, rep);
  t = t.replace(/([a-z])-(?=[a-z])/g, '$1 ');
  t = t.replace(/(\d)\s*%/g, '$1%');
  t = t.replace(/[^a-z0-9%.#+\s-]/g, ' ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

function stem(w) {
  if (w.length <= 4 || /\d/.test(w)) return w;
  return w.replace(/(ings?|edly|ed|es|s|ly)$/, '');
}

export function tokens(text) {
  return normalize(text)
    .split(' ')
    .filter((w) => w && !STOPWORDS.has(w) && w !== '-')
    .map(stem);
}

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
  const s = new Set(tokens(sentence));
  let hit = 0;
  for (const w of p) if (s.has(w)) hit++;
  return hit / p.length;
}

export function trigramSimilarity(a, b) {
  const A = trigrams(normalize(a));
  const B = trigrams(normalize(b));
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

// Split into sentences, keeping character offsets into the original text.
// A sentence ends at [.!?]+ followed by whitespace/end, or at a newline. "99.95%" and "TLS 1.2+" stay intact.
export function splitSentences(text) {
  const src = String(text || '');
  const out = [];
  let start = 0;
  const push = (from, to) => {
    const raw = src.slice(from, to);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed.length >= 2) out.push({ text: trimmed, start: from + lead, end: from + lead + trimmed.length });
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\n') { push(start, i); start = i + 1; continue; }
    if (ch === '.' || ch === '!' || ch === '?') {
      let j = i;
      while (j + 1 < src.length && /[.!?]/.test(src[j + 1])) j++;
      const next = src[j + 1];
      if (next === undefined || /\s/.test(next)) {
        // Don't split after common abbreviations like "e.g." or "vs."
        const prev = src.slice(Math.max(start, i - 4), i).toLowerCase();
        if (ch === '.' && /(?:^|\s)(?:e\.g|i\.e|vs|no|inc|approx)$/.test(prev)) { i = j; continue; }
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
  s: 's', sec: 's', seconds: 's', second: 's', min: 'min', minutes: 'min', h: 'h', hours: 'h', hour: 'h',
  days: 'day', day: 'day', businesses: 'businesses', companies: 'companies', teams: 'teams', merchants: 'merchants', k: 'k', m: 'm', million: 'm', customers: 'customers', users: 'users',
  countries: 'countries', languages: 'languages', integrations: 'integrations',
};

const COUNT_UNITS = new Set(['', 'customers', 'users', 'businesses', 'companies', 'teams', 'merchants']);

// Units are compatible if equal, or both are plain counts ("4,000 businesses" vs "4,000+").
export function unitsCompatible(a, b) {
  const x = a || '';
  const y = b || '';
  return x === y || (COUNT_UNITS.has(x) && COUNT_UNITS.has(y));
}

// Numbers with units, e.g. "40%", "2x", "99.95% uptime", "200 ms", "10,000 customers".
export function extractNumbers(text) {
  const src = String(text || '');
  const re = /(up to|as much as|under|below|less than|within|at least|over|more than|nearly|about|approximately|around|~|sub-)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(\+?)\s*(%|x\b|ms\b|s\b|sec\b|seconds?\b|min\b|minutes\b|h\b|hours?\b|days?\b|k\b|million\b|m\b|times\b|percent\b|customers\b|users\b|businesses\b|companies\b|teams\b|merchants\b|countries\b|languages\b|integrations\b)?/gi;
  const out = [];
  let m;
  while ((m = re.exec(src)) !== null) {
    if (!m[2]) continue;
    const value = parseFloat(m[2].replace(/,/g, ''));
    if (Number.isNaN(value)) continue;
    const numStart = src.indexOf(m[2], m.index + (m[1] ? m[1].length : 0));
    const prevCh = src[numStart - 1] || '';
    if (/[\d.]/.test(prevCh)) continue;
    const unitRaw = (m[4] || '').toLowerCase();
    const unit = UNIT_ALIASES[unitRaw] || unitRaw || '';
    // Skip bare small integers without a unit (list numbers) and years.
    if (!unit && (value < 10 || (Number.isInteger(value) && value >= 1900 && value <= 2100))) continue;
    // Skip numbers that are part of standard names: SOC 2, ISO 27001, AES-256, TLS 1.2, PCI DSS 4.0
    const before = src.slice(Math.max(0, numStart - 7), numStart).toLowerCase();
    if (/(?:soc|iso|iec|aes|type|tls|dss|level|v|wcag|\$)\s*[-/]?\s*$/.test(before) && unit !== '%') continue;
    const qualRaw = (m[1] || '').toLowerCase();
    const qualifier = /up to|as much as|under|below|less than|within|sub-/.test(qualRaw) ? 'up_to'
      : (/at least|over|more than/.test(qualRaw) || m[3] === '+') ? 'at_least'
        : /nearly|about|approximately|around|~/.test(qualRaw) ? 'approx' : 'exact';
    const start = m.index + (m[0].length - m[0].trimStart().length);
    out.push({ value, unit, qualifier, start, end: m.index + m[0].length, raw: m[0].trim() });
  }
  return out;
}
