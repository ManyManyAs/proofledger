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
  [/\bsoc[\s-]?(?:2|ii)\b/g, 'soc2'],
  [/\bsoc[\s-]?1\b/g, 'soc1'],
  [/\biso(?:[ /-]?iec)?[ /-]?27001\b/g, 'iso27001'],
  [/\biso(?:[ /-]?iec)?[ /-]?9001\b/g, 'iso9001'],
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

const normalizeCached = memo(normalizeUncached);
export function normalize(text) {
  return normalizeCached(String(text || ''));
}

function normalizeUncached(text) {
  let t = String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-');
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
const MAGNITUDE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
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
  const re = new RegExp(QUALIFIER_RE + String.raw`\s*(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(\+?)\s*(?:(k|thousand|mn|m|million|bn|b|billion)\b)?(\+?)\s*` + UNIT_RE, 'gi');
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
