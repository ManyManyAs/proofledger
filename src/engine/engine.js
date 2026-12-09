// ProofLedger claims engine: deterministic verdicts for marketing / sales copy
// against a register of approved claims. No platform dependencies.
//
// Claim shape (see store for persistence):
// {
//   key: 'CLM-7', canonical: 'Lumora Pay is SOC 2 Type II audited',
//   aliases: [...], prohibitedVariants: [{ text: 'SOC 2 certified', replacement: '...' }],
//   channels: ['web','sales','social','pr'] | [] (= any), status: 'approved'|'stale'|'expired'|'retired'|'draft',
//   expiresAt: ISO | null, numbers: [{ value, unit, qualifier: 'up_to'|'at_least'|'approx'|'exact', tolerance, direction?: 'lower_is_better' }],
//   evidence: { url, label, pageId, version, quote, staleReason }, approver, owner, category
// }

import { normalize, tokens, containment, trigramSimilarity, containsNormalized, splitSentences, extractNumbers, unitsCompatible, baseValue, lowerIsBetter, unitDim, maskUrls, foldText } from './normalize.js';
import { findRiskTerms, entitiesIn, guidanceFor, insideDenied } from './lexicon.js';

// Figures with a unit, minus those inside a phrase the sentence denies ("we do not guarantee 100%
// uptime" states no figure). `risks` is the findRiskTerms result for the same text.
function claimFigures(text, risks) {
  return extractNumbers(text).filter((n) => n.unit && !insideDenied(risks, n.start, n.end));
}
function withRisks(seg, extraTerms) {
  const risks = findRiskTerms(seg.text, extraTerms);
  return { ...seg, risks, hasNumber: claimFigures(seg.text, risks).length > 0 };
}

export const VERDICTS = {
  APPROVED: { severity: 0, status: 'PASS' },
  APPROVED_CHANNEL_MISMATCH: { severity: 2, status: 'FIX' },
  NEEDS_QUALIFIER: { severity: 2, status: 'FIX' },
  NUMBER_MISMATCH: { severity: 3, status: 'FIX' },
  NEEDS_REVIEW: { severity: 2, status: 'FIX' },
  UNREGISTERED: { severity: 3, status: 'FIX' },
  STALE: { severity: 4, status: 'BLOCKED' },
  EXPIRED: { severity: 4, status: 'BLOCKED' },
  PROHIBITED: { severity: 5, status: 'BLOCKED' },
};

const STATUS_RANK = { PASS: 0, FIX: 1, BLOCKED: 2 };
const MATCH_THRESHOLD = 0.75;
// Between REVIEW_THRESHOLD and MATCH_THRESHOLD a sentence is close to a registered claim but not a
// confident match. The engine does not guess: it hands the sentence to a person (NEEDS_REVIEW).
const REVIEW_THRESHOLD = 0.55;

// How sure the engine is about a finding: exact wording rules are high, fuzzy matches lower.
export function confidenceOf(verdict, score) {
  if (verdict === 'NEEDS_REVIEW') return 'low';
  if (verdict === 'PROHIBITED') return 'high';
  if (score === undefined || score === null) return 'medium';
  return score >= 0.9 ? 'high' : score >= MATCH_THRESHOLD ? 'medium' : 'low';
}

function claimPhrases(claim) {
  return [claim.canonical, ...(claim.aliases || [])].filter(Boolean);
}

function claimEntities(claim) {
  if (!claim._entities) {
    const s = new Set();
    for (const p of claimPhrases(claim)) for (const e of entitiesIn(p)) s.add(e);
    for (const e of claim.entities || []) s.add(e);
    Object.defineProperty(claim, '_entities', { value: s, enumerable: false });
  }
  return claim._entities;
}

// Company and product names appear in most claims and most copy, so they say nothing about which
// claim a sentence makes. They are removed before scoring ("Lumora Pay is SOX certified" must not
// ride on "Lumora Pay is ISO 27001 certified").
export const DEFAULT_BRAND_TERMS = ['Lumora Pay', 'Lumora'];
const brandReCache = new Map();
function brandRe(terms) {
  const list = (terms || []).map((t) => String(t || '').trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const k = list.join('|');
  if (!brandReCache.has(k)) {
    const esc = list.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
    brandReCache.set(k, esc.length ? new RegExp(`\\b(?:${esc.join('|')})(?:'s)?\\b`, 'gi') : null);
  }
  return brandReCache.get(k);
}
function stripBrand(text, terms) {
  const re = brandRe(terms);
  return re ? String(text || '').replace(re, ' ') : String(text || '');
}

// Score how well a sentence (or extracted claim) matches a registered claim.
export function scoreMatch(text, claim, opts = {}) {
  const terms = opts.brandTerms || DEFAULT_BRAND_TERMS;
  const t0 = stripBrand(text, terms);
  let best = 0;
  for (const p0 of claimPhrases(claim)) {
    const p = stripBrand(p0, terms);
    const c = containment(p, t0);
    const cm = numberAgnosticContainment(p, t0);
    const t = trigramSimilarity(p, t0);
    best = Math.max(best, c, cm, t * 1.4 > 1 ? 1 : t * 1.4);
  }
  // Entity agreement: if the claim is about SOC 2 and the text about ISO 27001, it is not a match.
  const ce = claimEntities(claim);
  if (ce.size) {
    const te = entitiesIn(text);
    const shared = [...ce].some((e) => te.has(e));
    const conflicting = [...te].some((e) => !ce.has(e) && ENTITY_FAMILY[e] && [...ce].some((x) => ENTITY_FAMILY[x] === ENTITY_FAMILY[e]));
    if (!shared && te.size) best *= 0.5;
    if (conflicting && !shared) best *= 0.3;
    if (shared) best = Math.min(1, best + 0.1);
  }
  return best;
}

const ENTITY_FAMILY = {
  soc2: 'attest', soc1: 'attest', iso27001: 'attest', iso27017: 'attest', iso27018: 'attest', iso27701: 'attest',
  iso9001: 'attest', iso42001: 'attest', hipaa: 'attest', hitrust: 'attest', pcidss: 'attest', fedramp: 'attest',
  csastar: 'attest', cyberessentials: 'attest',
  aes256: 'crypto', tls: 'crypto', e2e: 'crypto', encryption: 'crypto',
  uptime: 'perf', speed: 'perf', latency: 'perf', scale: 'perf',
  carbon: 'env', green: 'env', renewable: 'env',
};

function isExpired(claim, now) {
  return claim.expiresAt && new Date(claim.expiresAt).getTime() <= now.getTime();
}

function channelOk(claim, channel) {
  if (!channel || !claim.channels || !claim.channels.length) return true;
  return claim.channels.map((c) => c.toLowerCase()).includes(String(channel).toLowerCase());
}

function sameUnit(a, b) {
  return unitsCompatible(a, b);
}

// Compare wording with the numbers removed, so "Trusted by 10,000 customers" still finds the
// 4,000-customers claim (and then fails on the number). Only when both sides carry a number and
// the phrase keeps at least two real words.
const NUM_RE = /\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?\+?|\$?\d+(?:\.\d+)?\+?/g;
function numberAgnosticContainment(phrase, text) {
  if (!NUM_RE.test(phrase) || !(NUM_RE.lastIndex = 0, NUM_RE.test(text))) { NUM_RE.lastIndex = 0; return 0; }
  NUM_RE.lastIndex = 0;
  const QUAL = /\b(?:up to|as much as|more than|at least|over|under|below|less than|within|nearly|about|approximately|around)\b/gi;
  const p = phrase.replace(NUM_RE, ' ').replace(QUAL, ' ');
  const t = text.replace(NUM_RE, ' ').replace(QUAL, ' ');
  if (tokens(p).filter((w) => !/^[%x+]$/.test(w)).length < 2) return 0;
  return containment(p, t);
}

// Compare numbers in the copy with numbers the claim allows. A number that cannot be compared
// with the claim never passes silently: it goes to a person (NEEDS_REVIEW).
// A claim number without a unit takes the unit its own wording uses for the same value, so the
// 4,000 in "more than 4,000 businesses" counts businesses and is not compared with "32 countries".
function claimNumbers(claim) {
  if (claim._numbers) return claim._numbers;
  const fromText = claimPhrases(claim).flatMap((p) => extractNumbers(p, { keepSmall: true }));
  const list = claim.numbers && claim.numbers.length
    ? claim.numbers.map((n) => {
      if (n.unit) return n;
      const named = fromText.find((t) => t.unit && t.value === n.value);
      return named ? { ...n, unit: named.unit } : n;
    })
    : extractNumbers(claim.canonical, { keepSmall: true }).map((n) => ({ ...n, tolerance: 0 }));
  Object.defineProperty(claim, '_numbers', { value: list, enumerable: false, configurable: true });
  return list;
}

// A figure the matched claim cannot judge may still be approved by another claim in the register
// ("4,000 businesses ... in 32 countries" uses two approved figures). Units must match exactly.
function approvedElsewhere(f, claim, ctx) {
  if (!f.unit || !ctx || !ctx.register) return false;
  return ctx.register.some((c) => c !== claim && c.status === 'approved' && !isExpired(c, ctx.now)
    && claimNumbers(c).some((a) => unitDim(a.unit) === unitDim(f.unit) && Math.abs(baseValue(a) - baseValue(f)) <= 1e-9 * Math.max(1, Math.abs(baseValue(a)))
      && (a.qualifier === f.qualifier || (f.qualifier === 'exact' && a.qualifier !== 'at_least'))));
}

function checkNumbers(text, claim, ctx) {
  const allowed = claimNumbers(claim);
  if (!allowed.length) return null;
  const found = extractNumbers(text, { keepSmall: true });
  if (!found.length) return null;
  let qualifier = null;
  let review = null;
  const ratingScale = (allowed.find((a) => a.unit === 'rating') || {}).scale;
  for (const f0 of found) {
    // A bare "4.9" next to a rating claim is a rating on the claim's scale.
    const asRating = !f0.unit && allowed.some((a) => a.unit === 'rating') && f0.value <= (ratingScale || 5);
    const f = asRating ? { ...f0, unit: 'rating', scale: ratingScale || 5 } : f0;
    const candidates = allowed.filter((a) => sameUnit(a.unit, f.unit));
    if (!candidates.length) {
      // A number with a unit the claim doesn't know, e.g. "3x" where claim says "40%".
      if (f.unit && allowed.some((a) => ['%', 'x'].includes(a.unit)) && ['%', 'x'].includes(f.unit)) {
        return { verdict: 'NUMBER_MISMATCH', found: f, allowed: allowed[0] };
      }
      if (!review && !approvedElsewhere(f, claim, ctx)) review = { verdict: 'NEEDS_REVIEW', found: f, allowed: allowed[0] };
      continue;
    }
    const fv = baseValue(f);
    const a = candidates.reduce((x, y) => (Math.abs(baseValue(y) - fv) < Math.abs(baseValue(x) - fv) ? y : x));
    const av = baseValue(a);
    const tol = (a.tolerance ?? 0) * (a.value ? av / a.value : 1);
    const eps = Math.max(1e-9, Math.abs(av) * 1e-9);
    const tooHigh = fv > av + tol + eps;
    const tooLow = fv < av - tol - eps;
    const mismatch = { verdict: 'NUMBER_MISMATCH', found: f, allowed: a };
    // For durations a smaller ceiling is the stronger claim: "under 50 ms" is not "under 200 ms".
    if (lowerIsBetter(a)) {
      if (tooHigh || tooLow) return mismatch;
      if (a.qualifier === 'up_to' && f.qualifier !== 'up_to' && !qualifier) qualifier = { verdict: 'NEEDS_QUALIFIER', found: f, allowed: a };
      continue;
    }
    // "up to 40%" allows smaller numbers; "at least 99.9%" allows larger.
    // Understating a floor is fine: "more than 3,000" when the evidence says 4,000+.
    if (a.qualifier === 'at_least' && f.qualifier === 'at_least') {
      if (tooHigh) return mismatch;
      continue;
    }
    // "32+" or "more than 32" overstates an exact figure; "over 30" understates it and is fine.
    if (!['up_to', 'at_least'].includes(a.qualifier) && f.qualifier === 'at_least') {
      if (tooLow) continue;
      return mismatch;
    }
    if ((a.qualifier === 'up_to' && tooHigh) || (a.qualifier === 'at_least' && tooLow)
      || (!['up_to', 'at_least'].includes(a.qualifier) && (tooHigh || tooLow))) {
      return mismatch;
    }
    if (a.qualifier === 'up_to' && f.qualifier !== 'up_to' && !tooLow && !qualifier) {
      qualifier = { verdict: 'NEEDS_QUALIFIER', found: f, allowed: a };
    }
    if (a.qualifier === 'at_least' && f.qualifier === 'exact' && tooHigh) return mismatch;
  }
  return qualifier || review;
}

// Versions attached to a standard or algorithm ("AES-256", "TLS 1.2+", "ISO 27001"). extractNumbers
// skips them as part of the name, so they are compared here: "AES-128" or "TLS 1.0" is not the
// AES-256 / TLS 1.2+ claim. "1.2+" and "1.2 or higher" allow later versions.
// "PCI DSS Level 1" and "SOC 2 Type II" carry a level or type the same way ("Type II" is "Type 2").
const VERSION_RE = /\b(aes|tls|ssl|sha|rsa|fips|wcag|soc|iso(?:[\s/-]?iec)?|pci[\s-]?dss(?:\s+level)?|type)[\s/-]?(\d+(?:\.\d+)*)(\+|\s+or\s+(?:higher|later|above|newer|greater))?/gi;
function versionsIn(text) {
  const out = [];
  VERSION_RE.lastIndex = 0;
  const src = String(text || '').replace(/\btype\s+(iii|ii|i)\b/gi, (_, r) => `type ${r.length}`);
  let m;
  while ((m = VERSION_RE.exec(src)) !== null) {
    const family = m[1].toLowerCase().replace(/[\s/-]?iec$/, '').replace(/[\s-]/g, '');
    out.push({ family, version: m[2], atLeast: Boolean(m[3]), raw: m[0].trim() });
  }
  return out;
}
function compareVersions(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}
function versionAllowed(found, allowed) {
  return allowed.some((a) => a.family === found.family
    && (a.atLeast ? compareVersions(found.version, a.version) >= 0 : compareVersions(found.version, a.version) === 0 && (!found.atLeast || a.atLeast)));
}
function claimVersions(claim) {
  return claimPhrases(claim).flatMap(versionsIn);
}
// A version in the copy that the matched claim names in the same family with a different number,
// and that no other approved claim in the register supports.
function versionMismatch(text, claim, ctx) {
  const allowed = claimVersions(claim);
  if (!allowed.length) return null;
  for (const f of versionsIn(text)) {
    const same = allowed.filter((a) => a.family === f.family);
    if (!same.length || versionAllowed(f, same)) continue;
    const elsewhere = ctx && ctx.register && ctx.register.some((c) => c !== claim && c.status === 'approved' && !isExpired(c, ctx.now)
      && versionAllowed(f, claimVersions(c)));
    if (!elsewhere) return { found: f, allowed: same[0] };
  }
  return null;
}

function requiredQualifierMissing(text, claim) {
  if (!claim.requiredQualifier) return false;
  return !containsNormalized(text, claim.requiredQualifier);
}

function buildFinding(base, claim, extra = {}) {
  const v = VERDICTS[base.verdict];
  return {
    verdict: base.verdict,
    status: v.status,
    severity: v.severity,
    text: base.text,
    start: base.start,
    end: base.end,
    claimKey: claim ? claim.key : null,
    canonical: claim ? claim.canonical : null,
    evidenceUrl: claim && claim.evidence ? claim.evidence.url || null : null,
    approver: claim ? claim.approver || null : null,
    expiresAt: claim ? claim.expiresAt || null : null,
    ...extra,
  };
}

function judgeAgainstClaim(seg, claim, ctx) {
  const { channel, now } = ctx;
  if (claim.status === 'stale') {
    return buildFinding({ ...seg, verdict: 'STALE' }, claim, {
      why: `The evidence behind ${claim.key} changed${claim.evidence && claim.evidence.staleReason ? `: ${claim.evidence.staleReason}` : ''}. Do not publish until it is re-approved.`,
      suggestedText: null,
    });
  }
  if (claim.status === 'expired' || claim.status === 'retired' || isExpired(claim, now)) {
    return buildFinding({ ...seg, verdict: 'EXPIRED' }, claim, {
      why: `${claim.key} ${claim.status === 'retired' ? 'was retired' : `expired${claim.expiresAt ? ` on ${claim.expiresAt.slice(0, 10)}` : ''}`}, so it can no longer be published. ${claim.status === 'retired' ? 'Remove the sentence or use a current claim.' : 'Refresh the evidence and get it re-approved, or remove the sentence.'}`,
      suggestedText: null,
    });
  }
  if (claim.status === 'draft' || claim.status === 'pending') {
    return buildFinding({ ...seg, verdict: 'UNREGISTERED' }, claim, {
      why: `${claim.key} is ${claim.status === 'pending' ? 'waiting for approval' : 'still a draft'} and has not been approved yet. Hold the sentence until an approver signs it off.`,
      suggestedText: null,
    });
  }
  const ver = versionMismatch(seg.text, claim, ctx);
  if (ver) {
    return buildFinding({ ...seg, verdict: 'NUMBER_MISMATCH' }, claim, {
      why: `The copy says "${ver.found.raw}" but ${claim.key} supports ${ver.allowed.raw}. Use the approved version.`,
      suggestedText: claim.canonical,
    });
  }
  const num = checkNumbers(seg.text, claim, ctx);
  if (num && num.verdict === 'NUMBER_MISMATCH') {
    return buildFinding({ ...seg, verdict: 'NUMBER_MISMATCH' }, claim, {
      why: `The copy says "${num.found.raw}" but ${claim.key} supports ${describeNumber(num.allowed)}. Use the approved figure.`,
      suggestedText: claim.canonical,
    });
  }
  if (num && num.verdict === 'NEEDS_REVIEW') {
    return buildFinding({ ...seg, verdict: 'NEEDS_REVIEW' }, claim, {
      why: `The copy says "${num.found.raw}", which ${claim.key} cannot confirm: it supports ${describeNumber(num.allowed)}. A person should check the figure.`,
      suggestedText: null,
    });
  }
  if ((num && num.verdict === 'NEEDS_QUALIFIER') || requiredQualifierMissing(seg.text, claim)) {
    return buildFinding({ ...seg, verdict: 'NEEDS_QUALIFIER' }, claim, {
      why: num ? `${claim.key} only supports "${describeNumber(num.allowed)}". Add the qualifier back, as in the approved wording.`
        : `${claim.key} must be stated with the qualifier "${claim.requiredQualifier}". Without it the sentence promises more than the evidence shows.`,
      suggestedText: claim.canonical,
    });
  }
  if (!channelOk(claim, channel)) {
    return buildFinding({ ...seg, verdict: 'APPROVED_CHANNEL_MISMATCH' }, claim, {
      why: `${claim.key} is approved for ${claim.channels.join(', ')}, not ${channel}. Leave it out of this copy or ask the approver to add ${channel}.`,
      suggestedText: null,
    });
  }
  return buildFinding({ ...seg, verdict: 'APPROVED' }, claim, { why: `Matches ${claim.key}.`, suggestedText: null });
}

function describeNumber(n) {
  if (!n) return 'a different figure';
  const q = n.qualifier === 'up_to' ? 'up to ' : n.qualifier === 'at_least' ? 'at least ' : n.qualifier === 'approx' ? 'about ' : '';
  if (n.unit === 'usd') return `${q}$${compact(n.value)}`;
  if (n.unit === 'rating') return `${q}${n.value} out of ${n.scale || 5}`;
  const unit = n.unit === '%' ? '%' : n.unit === 'x' ? 'x' : n.unit ? ` ${n.unit}` : '';
  return `${q}${n.value}${unit}`;
}

function compact(v) {
  if (v >= 1e9) return `${+(v / 1e9).toFixed(2)} billion`;
  if (v >= 1e6) return `${+(v / 1e6).toFixed(2)} million`;
  return String(v);
}

const CLAIM_WORDS = new Set(['certified', 'compliant', 'audited']);
const NEGATORS = new Set(['not', 'never', 'no', 'without', 'cannot', 'isnt', 'arent', 'dont', 'doesnt', 'wasnt', 'havent', 'hasnt', 'wont']);

function rawTokens(text) {
  return normalize(String(text || '').replace(/n['\u2019]t\b/gi, 'nt')).split(' ').filter(Boolean);
}

// Words that end a gap: another claim word or another standard belongs to a different claim
// ("SOC 2 Type II audited, HIPAA compliant" is not "SOC 2 compliant").
function isBarrier(w) {
  return CLAIM_WORDS.has(w) || /^(?:soc\d|iso\d+|hipaa|hitrust|pcidss|fedramp|gdpr|ccpa|dora|nis2)$/.test(w);
}

// Where the variant's words occur in order in the sentence, with at most `gap` other words between
// each pair ("SOC 2 Type II certified" contains "SOC 2 certified"). Two-word variants such as
// "SOC 2 certified" also match reversed ("certified for SOC 2"). Returns the first index or -1.
function variantIndex(sentTokens, varTokens, gap = 3) {
  if (!varTokens.length) return -1;
  const seq = (vt, maxGap, noJoin) => {
    for (let i = 0; i < sentTokens.length; i++) {
      if (sentTokens[i] !== vt[0]) continue;
      let pos = i;
      let ok = true;
      for (let k = 1; k < vt.length && ok; k++) {
        let found = -1;
        for (let j = pos + 1; j <= Math.min(sentTokens.length - 1, pos + 1 + maxGap); j++) {
          if (sentTokens[j] === vt[k]) { found = j; break; }
          if (isBarrier(sentTokens[j]) || (noJoin && ['and', 'or', 'but'].includes(sentTokens[j]))) break;
        }
        if (found < 0) ok = false; else pos = found;
      }
      if (ok) return i;
    }
    return -1;
  };
  const fwd = seq(varTokens, gap, false);
  if (fwd >= 0) return fwd;
  if (varTokens.length === 2 && CLAIM_WORDS.has(varTokens[1])) return seq([varTokens[1], varTokens[0]], 2, true);
  return -1;
}

// All prohibited variants in a segment. A variant right after a negation ("we are not SOC 2
// certified") is flagged as negated: the copy denies the wording rather than claiming it.
// The negation must govern the variant: it sits in the same clause, within four words, and is not
// "not only" or "no other" (which strengthen the claim instead of denying it).
const DENIERS = new Set([...NEGATORS, 'nobody', 'nothing', 'none', 'neither', 'nor']);
const NEG_INTENSIFIERS = new Set(['only', 'just', 'merely', 'other', 'else', 'one']);
const CLAUSE_MARK = 'qqclauseqq';
function clauseTokens(text) {
  return rawTokens(String(text || '').replace(/[,;:!?()\u2022]|\s[-\u2013\u2014]\s|\b(?:but|while|unlike|whereas|however)\b/gi, ` ${CLAUSE_MARK} `));
}
function deniedAt(ct, idx) {
  let win = ct.slice(Math.max(0, idx - 4), idx);
  const cut = win.lastIndexOf(CLAUSE_MARK);
  if (cut >= 0) win = win.slice(cut + 1);
  return win.some((w, i) => DENIERS.has(w) && !NEG_INTENSIFIERS.has(win[i + 1]));
}
// "payments" and "payment" are the same word for a prohibited wording. Short words, numbers and
// words ending in "ss" ("access") are left as they are.
function singular(w) {
  return w.length > 3 && /[a-z][^s]s$/.test(w) && !/\d/.test(w) ? w.slice(0, -1) : w;
}
function findProhibited(seg, claims) {
  const st = rawTokens(seg.text);
  let ctCache = null;
  const clauseToks = () => (ctCache || (ctCache = clauseTokens(seg.text)));
  let looseCache = null;
  let looseRawCache = null;
  const looseRaw = () => (looseRawCache || (looseRawCache = rawTokens(String(seg.text || '').replace(/([A-Za-z])-(?=[A-Za-z])/g, '$1'))));
  const looseTokens = () => (looseCache || (looseCache = looseRaw().map(singular)));
  const hits = [];
  for (const claim of claims) {
    for (const pv of claim.prohibitedVariants || []) {
      const text = typeof pv === 'string' ? pv : pv.text;
      if (!text) continue;
      const vt = rawTokens(text);
      const exact = containsNormalized(seg.text, text);
      const idx = exact ? st.indexOf(vt[0]) : variantIndex(st, vt);
      if (idx < 0) {
        // Spelling variants of the same wording: "un-hackable" for "unhackable", "hallucinationfree"
        // for "hallucination-free", "best payment platform" for "best payments platform".
        // The words must be adjacent, and a plural last word does not stand for a singular one:
        // "best practices for payments platforms" and "the best payment platforms for your stack"
        // are not "best payments platform".
        const loose = looseTokens();
        const lv = vt.map(singular);
        let li = variantIndex(loose, lv, 0);
        let end = li + lv.length - 1;
        if (li < 0 && lv.length > 1) end = li = loose.indexOf(lv.join(''));
        if (li < 0) continue;
        const lastV = vt.length > 1 && li === end && lv.length > 1 ? vt.join('') : vt[vt.length - 1];
        if (singular(lastV) === lastV && looseRaw()[end] !== lastV && singular(looseRaw()[end]) !== looseRaw()[end]) continue;
        const negated = !vt.some((w) => NEGATORS.has(w)) && loose.slice(Math.max(0, li - 4), li).some((w) => NEGATORS.has(w));
        hits.push({ claim, variant: typeof pv === 'string' ? { text: pv } : pv, negated });
        continue;
      }
      const ct = clauseToks();
      const cidx = exact ? ct.indexOf(vt[0]) : variantIndex(ct, vt);
      const negated = !vt.some((w) => NEGATORS.has(w)) && (cidx >= 0
        ? deniedAt(ct, cidx)
        : st.slice(Math.max(0, idx - 4), idx).some((w) => NEGATORS.has(w)));
      hits.push({ claim, variant: typeof pv === 'string' ? { text: pv } : pv, negated });
    }
  }
  return hits;
}

// Negation and modality. "We sell customer data" shares every word with "We never sell customer
// data"; "our SOC 2 audit is in progress" shares the words of an approved SOC 2 claim. Neither is
// what was approved.
const MODALITY_RE = /\b(?:yet|soon|coming|upcoming|pending|in progress|underway|working (?:towards?|on)|plan(?:s|ned|ning)? to|aim(?:s|ing)? to|intend(?:s|ing)? to|expect(?:s|ed|ing)? to|on track|roadmap|preparing for|pursuing|in the process of|applied for|about to|going to|applying for|will (?:soon )?(?:be(?:come)?|have|get|achieve|obtain|receive|complete|launch|support|offer))\b/i;
const TENSE_MODALS = new Set(['will', 'was', 'were', 'had', 'would', 'could', 'might', 'may', 'should', 'shall', 'wont', 'wasnt', 'werent', 'hadnt']);
function negated(text) {
  return rawTokens(text).some((w) => NEGATORS.has(w) || w === 'zero' || w === 'none');
}
function polarityIssue(text, claim) {
  const canon = claim.canonical || '';
  if (negated(text) !== negated(canon)) return 'the sentence and the approved wording disagree on negation (not, never, no)';
  if (MODALITY_RE.test(text) && !MODALITY_RE.test(canon)) return 'the sentence talks about something planned or in progress, the approved wording states a fact';
  // Tense and modal verbs are stopwords for matching, so "was", "will" or "could" would not count as
  // new content. They still change what the sentence asserts.
  const ct = new Set(rawTokens(canon));
  const tw = rawTokens(text).find((w) => TENSE_MODALS.has(w) && !ct.has(w));
  if (tw) return `the sentence says "${tw}", so it does not state the approved fact as a present fact`;
  return null;
}

// A fuzzy match may drop a word of the approved wording, and that word is often the qualifier
// ("Customer data is stored in EU data centers" for "EU customer data ...", "No fees on any plan",
// "All payouts arrive ..." for "Instant payouts ..."). An approval needs one approved phrase whose
// every word (counted, so a repeated "EU" counts twice) is in the sentence. Figures and quantity
// words are left to the number checks. Returns the words left out, or null.
const QUANT_RE = /\b(?:up to|as much as|more than|at least|over|under|below|less than|within|nearly|about|approximately|around)\b/gi;
const UNIT_WORD_RE = /(?<![a-z])(?:ms|milliseconds?|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|percent)(?![a-z])/gi;
// Negation words are left to polarityIssue ("do not" and "never" agree).
const NEG_WORD_RE = /(?<![a-z])(?:not|never|no|do|does)(?![a-z])/gi;
function droppedWords(text, claim, terms) {
  const strip = (x) => stripBrand(x, terms).replace(NUM_RE, ' ').replace(QUANT_RE, ' ').replace(UNIT_WORD_RE, ' ').replace(/n['’]t(?![a-z])/gi, ' not').replace(NEG_WORD_RE, ' ');
  const have = new Map();
  for (const w of tokens(strip(text))) have.set(w, (have.get(w) || 0) + 1);
  let fewest = null;
  for (const p of claimPhrases(claim)) {
    const need = new Map();
    for (const w of tokens(strip(p))) need.set(w, (need.get(w) || 0) + 1);
    if (!need.size) continue;
    const gone = [...need].filter(([w, n]) => (have.get(w) || 0) < n).map(([w]) => w);
    if (!gone.length) return null;
    if (!fewest || gone.length < fewest.length) fewest = gone;
  }
  return fewest;
}

// Certification and standard names. A sentence that matches the words of an ISO 27001 claim but
// never names ISO 27001 is not that claim.
const CERT_ENTITIES = new Set(['soc2', 'soc1', 'iso27001', 'iso27017', 'iso27018', 'iso27701', 'iso9001', 'iso42001', 'hipaa', 'hitrust', 'pcidss', 'fedramp', 'gdpr', 'ccpa', 'dora', 'nis2', 'csastar', 'cyberessentials', 'accessibility']);
function missingCertEntity(text, claim) {
  const ce = [...claimEntities(claim)].filter((e) => CERT_ENTITIES.has(e));
  if (!ce.length) return null;
  const te = entitiesIn(text);
  return ce.some((e) => te.has(e)) ? null : ce;
}

// What a sentence says that its matched claims do not explain: standard or topic names (from the
// risk lexicon) and figures with a unit.
function unexplained(text, claims, ctx) {
  const known = new Set();
  for (const c of claims) for (const e of claimEntities(c)) known.add(e);
  const ents = [];
  for (const h of findRiskTerms(text)) {
    if (ents.includes(h.match)) continue;
    if (h.entity && !known.has(h.entity)) ents.push(h.match);
    // Puffery and absolutes have no entity, but they still say more than the matched claim does
    // ("ISO 27001 certified and industry-leading"), unless the approved wording itself uses them.
    else if (!h.entity && LOUD.has(h.category) && !claims.some((c) => claimPhrases(c).some((p) => containsNormalized(p, h.match)))) ents.push(h.match);
  }
  const allowed = claims.flatMap((c) => claimNumbers(c));
  const nums = extractNumbers(text).filter((n) => n.unit && !allowed.some((a) => unitsCompatible(a.unit, n.unit))
    && !approvedElsewhere(n, null, ctx));
  return { entities: ents, numbers: nums, any: ents.length > 0 || nums.length > 0 };
}

const LOUD = new Set(['superlative', 'comparative', 'absolute', 'environmental']);

function bestClaim(text, claims, opts) {
  let best = null;
  let bestScore = 0;
  for (const c of claims) {
    const s = scoreMatch(text, c, opts);
    if (s > bestScore) { best = c; bestScore = s; }
  }
  return bestScore >= MATCH_THRESHOLD ? { claim: best, score: bestScore } : null;
}

// The closest usable claim below the match threshold, if it is close enough to need a human look.
// Brand words count here: they cannot make a match, but they can make a sentence worth a look.
function nearMiss(text, claims, opts) {
  let best = null;
  let bestScore = 0;
  for (const c of claims) {
    if (!['approved', 'stale', 'expired'].includes(c.status)) continue;
    const s = Math.max(scoreMatch(text, c, opts), scoreMatch(text, c, { brandTerms: [] }));
    if (s > bestScore) { best = c; bestScore = s; }
  }
  return bestScore >= REVIEW_THRESHOLD ? { claim: best, score: Math.min(bestScore, MATCH_THRESHOLD - 0.01) } : null;
}

function locate(text, needle) {
  const n = String(needle || '').trim();
  if (!n) return -1;
  const i = text.indexOf(n);
  if (i >= 0) return i;
  return text.toLowerCase().indexOf(n.toLowerCase());
}

/**
 * Check copy against the register.
 * @param {string} text
 * @param {object[]} claims
 * @param {{channel?: string, extractedClaims?: string[], now?: Date|string, extraTerms?: object[]}} opts
 */
export function checkCopy(text, claims, opts = {}) {
  // Judge the folded text (invisible characters, look-alike letters, doubled spaces and the like
  // undone, see foldText), then point findings back at the words the user wrote.
  const src = String(text || '');
  const folded = foldText(src);
  if (folded.text === src) return markedUp(src, checkFolded(src, claims, opts), claims);
  const extractedClaims = (opts.extractedClaims || []).map((ec) => (typeof ec === 'string' ? foldText(ec).text : ec));
  const res = checkFolded(folded.text, claims, { ...opts, extractedClaims });
  const n = folded.text.length;
  for (const f of res.findings) {
    if (f.start == null || f.end == null) continue;
    const a = f.start < n ? folded.from[f.start] : src.length;
    const b = f.end > 0 ? folded.to[Math.min(f.end, n) - 1] : a;
    f.start = a;
    f.end = Math.max(a, b);
    f.text = src.slice(f.start, f.end);
  }
  return markedUp(src, res, claims);
}

// Marks that folding removes but a reader takes as a denial or a joke: a cross or "no entry" emoji,
// a laughing or winking face, Markdown strikethrough ("We ~~do not~~ sell ..."), a trailing "/s".
const UNSAYING_RE = /[❌❎✖✗✘⛔\u{1f6ab}\u{1f645}\u{1f923}\u{1f602}\u{1f644}\u{1f609}\u{1f61c}\u{1f92a}\u{1f921}]|~~[^~\n]+~~|(?:^|\s)\/s(?![a-z])/u;
function markedUp(src, res, claims) {
  let changed = false;
  res.findings = res.findings.map((f) => {
    if (f.verdict !== 'APPROVED' || f.start == null || f.end == null) return f;
    // The sentence as written, plus any marks trailing it before the next sentence starts.
    let end = f.end;
    if (!/[.!?]\s*$/.test(src.slice(f.start, end))) {
      const stop = src.slice(end).search(/[.!?\n]/);
      end = stop < 0 ? src.length : end + stop;
    }
    if (!UNSAYING_RE.test(src.slice(f.start, end))) return f;
    changed = true;
    return reviewInstead(f, 'the sentence carries a mark (an emoji, strikethrough or "/s") that may deny or mock it');
  });
  return changed ? summarize(res.findings, claims || []) : res;
}

function checkFolded(text, claims, opts = {}) {
  const src = String(text || '');
  const now = opts.now ? new Date(opts.now) : new Date();
  const register = (claims || []).filter(Boolean);
  const ctx = { channel: opts.channel || null, now, register };
  const scoreOpts = { brandTerms: opts.brandTerms || DEFAULT_BRAND_TERMS };
  const findings = [];

  // Segments = sentences that contain a risk term, a number with unit, or match a claim,
  // plus claims the caller's LLM extracted (it may catch paraphrases the lexicon misses).
  const segments = [];
  const scan = maskUrls(src);
  for (const s of splitSentences(scan)) {
    segments.push({ ...withRisks(s, opts.extraTerms || []), shown: src.slice(s.start, s.end), source: 'text' });
  }
  for (const ec of opts.extractedClaims || []) {
    if (!ec || typeof ec !== 'string') continue;
    const idx = locate(src, ec);
    const covered = idx >= 0 && segments.some((s) => s.start <= idx && s.end >= idx + ec.length);
    if (covered) {
      const seg = segments.find((s) => s.start <= idx && s.end >= idx + ec.length);
      seg.extracted = true;
      continue;
    }
    const ecScan = maskUrls(ec);
    segments.push({
      ...withRisks({ text: ecScan }, []), shown: ec, start: idx >= 0 ? idx : null, end: idx >= 0 ? idx + ec.length : null,
      source: 'extracted', extracted: true,
    });
  }

  const judge = (seg) => {
    // Judge the URL-masked text, but show the user the words they wrote.
    const shown = seg.shown != null ? seg.shown : (seg.start != null && seg.end != null ? src.slice(seg.start, seg.end) : seg.text);
    const base = { text: shown, start: seg.start, end: seg.end };
    const hits = findProhibited(seg, register);
    const live = hits.filter((h) => !h.negated);
    if (live.length) {
      const prohibited = live[0];
      return buildFinding({ ...base, verdict: 'PROHIBITED' }, prohibited.claim, {
        why: prohibitedWhy(prohibited.variant),
        suggestedText: prohibited.variant.replacement || prohibited.claim.canonical,
        matched: prohibited.variant.text,
        prohibitedMatches: live.map((h) => ({ claimKey: h.claim.key, text: h.variant.text })),
        confidence: 'high',
      });
    }
    if (hits.length) {
      const h = hits[0];
      return buildFinding({ ...base, verdict: 'NEEDS_REVIEW' }, h.claim, {
        why: `Negated mention of the prohibited wording "${h.variant.text}". Check that the sentence really denies it, or use: ${h.variant.replacement || h.claim.canonical}.`,
        suggestedText: null,
        matched: h.variant.text,
        confidence: 'low',
      });
    }
    const match = bestClaim(seg.text, register, scoreOpts);
    if (match) {
      let f = judgeAgainstClaim(base, match.claim, ctx);
      if (f.verdict === 'APPROVED') {
        const missing = missingCertEntity(seg.text, match.claim);
        const pol = polarityIssue(seg.text, match.claim);
        const dropped = !missing && !pol && droppedWords(seg.text, match.claim, scoreOpts.brandTerms);
        if (missing || pol || dropped) {
          f = buildFinding({ ...base, verdict: 'NEEDS_REVIEW' }, match.claim, {
            why: missing
              ? `The words are close to ${match.claim.key} ("${match.claim.canonical}") but the sentence does not name the standard it covers. A person should decide.`
              : pol ? `The words match ${match.claim.key} ("${match.claim.canonical}") but ${pol}. A person should decide.`
                : `The words are close to ${match.claim.key} ("${match.claim.canonical}") but leave out ${dropped.map((w) => `"${w}"`).join(', ')}, so the sentence may claim more or something else. A person should decide.`,
            suggestedText: null,
          });
          return { ...f, score: round(match.score), confidence: 'low' };
        }
      }
      return { ...f, score: round(match.score), confidence: confidenceOf(f.verdict, match.score) };
    }
    if (seg.risks.length || seg.hasNumber || seg.extracted) {
      // Something claim-like that the register does not cover.
      if (!seg.risks.length && !seg.extracted && !looksLikeClaim(seg.text)) return null;
      const close = nearMiss(seg.text, register, scoreOpts);
      if (close) {
        return buildFinding({ ...base, verdict: 'NEEDS_REVIEW' }, close.claim, {
          why: `Close to ${close.claim.key} ("${close.claim.canonical}") but not a confident match (${Math.round(close.score * 100)}%). A person should decide whether ${close.claim.key} covers this sentence.${noteFor(seg.risks)}`,
          suggestedText: null,
          nearest: [close.claim.key],
          score: round(close.score),
          confidence: 'low',
        });
      }
      const near = nearestClaims(seg.text, register, 2, scoreOpts);
      // Offer a replacement only when it is about the same thing; a far-off claim is noise.
      const closeEnough = near.length && scoreMatch(seg.text, near[0], scoreOpts) >= REVIEW_THRESHOLD;
      return buildFinding({ ...base, verdict: 'UNREGISTERED' }, null, {
        why: seg.risks.length
          ? unregisteredWhy(seg.risks)
          : 'This reads like a factual claim (a figure or a measurable result), but nothing in the register supports it. Register it with the data behind it, or remove the figure.',
        suggestedText: closeEnough ? near[0].canonical : null,
        nearest: near.map((c) => c.key),
        categories: unique(seg.risks.map((r) => r.category)),
        confidence: seg.risks.length || seg.extracted ? 'medium' : 'low',
      });
    }
    return null;
  };

  for (const seg of segments) {
    const whole = judge(seg);
    // A sentence can carry several claims ("3x faster, and FX hedging is live"). Judge its clauses
    // separately and keep them when they surface more than one finding.
    if (seg.source === 'text') {
      const parts = splitClauses(seg).map((c) => ({ ...withRisks(c, opts.extraTerms || []), source: 'clause', extracted: false }));
      if (parts.length > 1) {
        const partFindings = parts.map(judge).filter(Boolean);
        const weakOk = !parts[0].weak || (partFindings.length === parts.length
          && partFindings.every((f) => f.claimKey && f.verdict !== 'UNREGISTERED')
          && !(whole && whole.verdict === 'APPROVED'));
        if (weakOk && partFindings.length > 1 && new Set(partFindings.map((f) => `${f.verdict}|${f.claimKey}`)).size > 1) {
          findings.push(...partFindings);
          continue;
        }
      }
    }
    // An approved match can carry a second, unapproved claim along with it ("SOC 2 Type II report
    // and HIPAA compliant"). If the sentence names things the matched claim does not explain,
    // judge its parts and keep the worst news.
    if (whole && ['APPROVED', 'NEEDS_REVIEW'].includes(whole.verdict) && whole.claimKey) {
      const matched = register.find((c) => c.key === whole.claimKey);
      if (matched && unexplained(seg.text, [matched], ctx).any) {
        findings.push(...residualFindings(seg, whole, judge, register, opts, ctx));
        continue;
      }
      if (matched && whole.verdict === 'APPROVED') {
        const extra = extraClauses(seg, matched, judge, opts, register);
        if (extra.length) {
          findings.push({
            ...buildFinding({ text: whole.text, start: whole.start, end: whole.end, verdict: 'NEEDS_REVIEW' }, matched, {
              why: `Matches ${matched.key}, but the sentence also says ${extra.map((e) => `"${e}"`).join(', ')}, which ${matched.key} does not cover. A person should decide.`,
              suggestedText: null,
            }),
            score: whole.score,
            confidence: 'low',
          });
          continue;
        }
      }
    }
    if (whole) findings.push(whole);
  }

  // A claim taken back by the next sentence ("... certified. Not.", "... customer data. Except to
  // partners.", "... certified. Well, almost."). The approval does not stand on its own.
  const textSegs = segments.filter((s) => s.source === 'text' && s.start != null);
  for (let i = 0; i < findings.length; i++) {
    const f = findings[i];
    if (f.verdict !== 'APPROVED' || f.end == null) continue;
    const next = textSegs.find((s) => s.start >= f.end);
    if (!next || !TAKE_BACK_RE.test(next.text)) continue;
    if (findings.some((g) => g.verdict === 'APPROVED' && g.start != null && g.start >= next.start && g.start < next.end)) continue;
    findings[i] = reviewInstead(f, `the next sentence ("${next.text.trim()}") qualifies or takes it back`);
  }
  return summarize(findings, register);
}

const TAKE_BACK_RE = /^[\s"'(\[*_]*(?:not|no|nope|never|except|excluding|unless|but|or|well|actually|just kidding|kidding|jk|lol|only|almost|soon|someday|eventually|pending|allegedly|sort of|kind of|in theory|not yet)\b/i;
// An APPROVED finding turned into NEEDS_REVIEW, keeping where it points.
function reviewInstead(f, reason) {
  return {
    ...f,
    verdict: 'NEEDS_REVIEW',
    status: VERDICTS.NEEDS_REVIEW.status,
    severity: VERDICTS.NEEDS_REVIEW.severity,
    why: `Matches ${f.claimKey}, but ${reason}. A person should decide.`,
    suggestedText: null,
    confidence: 'low',
  };
}

function residualFindings(seg, whole, judge, register, opts, ctx) {
  if (whole.verdict === 'APPROVED') {
    const pair = approvedPair(seg, judge, register, opts, ctx);
    if (pair) return pair;
  }
  const parts = splitLoose(seg).map((c) => ({ ...withRisks(c, opts.extraTerms || []), source: 'clause', extracted: true }));
  const partFindings = parts.length > 1 ? parts.map(judge).filter(Boolean) : [];
  const bad = partFindings.filter((f) => f.verdict !== 'APPROVED');
  if (whole.verdict !== 'APPROVED') {
    return bad.some((f) => f.severity > whole.severity) ? partFindings : [whole];
  }
  if (bad.length) return partFindings;
  const keys = new Set(partFindings.map((f) => f.claimKey).filter(Boolean));
  keys.add(whole.claimKey);
  const rest = unexplained(seg.text, register.filter((c) => keys.has(c.key)), ctx);
  if (!rest.any) return partFindings.length > 1 && keys.size > 1 ? partFindings : [whole];
  const extra = [...rest.entities, ...rest.numbers.map((n) => n.raw)];
  return [{
    ...buildFinding({ text: seg.shown != null ? seg.shown : seg.text, start: seg.start, end: seg.end, verdict: 'NEEDS_REVIEW' }, register.find((c) => c.key === whole.claimKey), {
      why: `Matches ${whole.claimKey}, but the sentence also mentions ${extra.map((e) => `"${e}"`).join(', ')}, which ${whole.claimKey} does not cover. A person should decide.`,
      suggestedText: null,
    }),
    score: whole.score,
    confidence: 'low',
  }];
}

// Clauses an approved sentence adds on top of its claim ("... not used to train AI models and is
// sold to partners", "... in EU data centers and US data centers"). Every claim word may be present,
// so the match scores 1, yet the extra clause says something new. The claim ends at the first part
// where one of its phrases is fully covered; any later part with a content word the claim never
// uses, and that no other approved claim explains, is returned. Figures, one-letter tokens and a
// few filler words ("using", "or higher") are not new content. Lead-in context before the claim
// ("Our founder worked at N.A.S.A. and ...") is left alone.
// Pointers to a source ("see <link>", "learn more") are not claims either, nor stock marketing
// asides ("so you can focus on growth", "right out of the box", "as always", "backed by our team",
// "for teams large and small", "for you and your customers"). Stemmed forms.
const EXTRA_FILLER = new Set(['us', 'use', 'via', 'higher', 'later', 'above', 'newer', 'greater', 'also', 'see', 'visit', 'read', 'learn', 'more', 'detail', 'here',
  'so', 'focu', 'growth', 'just', 'start', 'back', 'team', 'right', 'out', 'box', 'mean', 'peace', 'mind', 'alway', 'verify', 'anytime',
  'large', 'small', 'alike', 'customer']);
// Stock marketing phrases that add nothing to a claim wherever they sit. Scope widenings
// ("for every customer", "on every plan", "worldwide") are not here: they still count.
const FILLER_PHRASES_RE = /\b(?:starting today|to keep you moving|for our customers|for businesses of every size)\b/gi;
function dropFiller(text) {
  return String(text || '').replace(FILLER_PHRASES_RE, ' ');
}
function contentTokens(text, terms) {
  // "US" (the country) is a stopword ("us") once lower-cased; keep it. ("using" stems to "us",
  // which is why "us" itself is filler.)
  return tokens(stripBrand(dropFiller(text), terms).replace(/\bU\.S\.(?:A\.)?|\bUSA?\b/g, ' usa '));
}
// Inside the claim's own words, units, quantity qualifiers and a few neutral words are not new content.
const SPAN_FILLER = new Set(['second', 'sec', 'secs', 'ms', 'millisecond', 'minute', 'min', 'mins', 'hour', 'hr', 'hrs', 'percent',
  'over', 'more', 'under', 'less', 'up', 'least', 'nearly', 'about', 'approximately', 'around', 'above', 'below', 'within', 'sub',
  'there', 'new', 'amp', 'trust', 'us', 'use', 'via', 'higher', 'later', 'newer', 'greater', 'also', 'join', 'come', 'proud', 'official', 'not', 'never', 'no', 'don', 'doesn', 'didn', 'isn', 'aren']);
// Aside words that still change a claim when they sit inside it ("always", "our customers are ...").
const SPAN_STRICT = new Set(['alway', 'customer', 'start']);
// Words every approved claim in the register uses (cached per register array).
const registerVocabCache = new WeakMap();
function registerVocab(register, terms) {
  if (!register) return new Set();
  if (!registerVocabCache.has(register)) {
    registerVocabCache.set(register, new Set(register.filter((c) => c.status === 'approved').flatMap((c) => claimPhrases(c).flatMap((p) => contentTokens(p, terms)))));
  }
  return registerVocabCache.get(register);
}
// Tokens for the claim's own span: figures with their unit ("32 countries") are left to the number
// checks, and dotted "U.S." stays a pair of one-letter tokens (only a capital "US" is the country).
function spanTokens(text, terms) {
  let t = stripBrand(dropFiller(text), terms);
  for (const n of extractNumbers(t, { keepSmall: true }).reverse()) t = t.slice(0, n.start) + ' ' + t.slice(n.end);
  return tokens(t.replace(/\bUSA?\b/g, ' usa '));
}
// A part before the claim that the claim does not need is lead-in context. It is left alone
// ("Our founder worked at N.A.S.A. and ...") unless it is set off by a comma (a condition or contrast
// on the claim: "In some regions, ...", "Unlike Stripe, ..."), names something the claim talks about
// ("We sell data to partners and customer data is not used ..."), or carries a risk term.
function extraClauses(seg, claim, judge, opts, register) {
  const terms = opts.brandTerms || DEFAULT_BRAND_TERMS;
  const phrases = claimPhrases(claim).map((p) => stripBrand(p, terms));
  const vocab = new Set(phrases.flatMap((p) => contentTokens(p, terms)));
  const fresh = (text, filler) => contentTokens(text, terms).filter((w) => !vocab.has(w) && w.length > 1 && !/\d/.test(w) && !EXTRA_FILLER.has(w) && !(filler && filler.has(w)));
  const parts = splitLoose(seg);
  if (!parts.length) return [];
  const join = (a, b) => parts.slice(a, b + 1).map((x) => x.text).join(' ');
  // The span the claim needs: for each phrase fully present, the shortest run of parts holding it.
  // The most lenient over the phrases wins. With no phrase fully present the whole sentence is the span.
  let claimStart = 0;
  let claimEnd = parts.length - 1;
  let best = null;
  for (const p of phrases) {
    if (containment(p, seg.text) < 1) continue;
    let end = -1;
    for (let j = 0; j < parts.length; j++) if (containment(p, join(0, j)) === 1) { end = j; break; }
    if (end < 0) continue;
    let start = 0;
    for (let i = end; i >= 0; i--) if (containment(p, join(i, end)) === 1) { start = i; break; }
    if (!best || end > best[1] || (end === best[1] && start < best[0])) best = [start, end];
  }
  if (best) [claimStart, claimEnd] = best;
  const out = [];
  // New words inside the claim's own span ("is likely ISO 27001 certified", "available in 32 cities",
  // "Standard payouts arrive ..."). A short label before a colon ("New:") is not part of the claim.
  for (let i = claimStart; i <= claimEnd; i++) {
    let t = parts[i].text;
    if (i === claimStart) t = t.replace(/^[^:]{1,40}:\s+/, (lab) => (phrases.some((p) => containment(p, join(i, claimEnd).slice(lab.length)) === 1) ? ' ' : lab));
    // A relative clause ("businesses that run payouts on Lumora") may reuse words the register knows.
    const rel = t.search(/\b(?:that|who|which)\b/i);
    const head = rel > 0 ? t.slice(0, rel) : t;
    const tail = rel > 0 ? t.slice(rel) : '';
    const reg = registerVocab(register, terms);
    const bad = (x, extra) => spanTokens(x, terms).filter((w) => !vocab.has(w) && w.length > 1 && !/\d/.test(w) && !SPAN_FILLER.has(w) && !(EXTRA_FILLER.has(w) && !SPAN_STRICT.has(w)) && !(extra && extra.has(w)));
    if (bad(head).length || bad(tail, reg).filter((w) => !['that', 'who', 'which', 'run'].includes(w)).length) out.push(parts[i].text.replace(/[.!?]+$/, ''));
  }
  // A year the approved wording does not name moves the claim in time ("in 2024", "starting 2028").
  const years = (x) => String(x).match(/\b(?:19|20)\d\d\b/g) || [];
  // The current year ("as of 2026", "in 2026") restates the present, so it is not a time shift.
  const claimYears = new Set([...phrases.flatMap(years), String(new Date(opts.now || Date.now()).getUTCFullYear())]);
  const newYear = years(seg.text).find((y) => !claimYears.has(y));
  if (newYear && !out.length) out.push(newYear);
  let cursor = 0;
  for (let i = 0; i < claimStart; i++) {
    const p = parts[i];
    const at = seg.text.indexOf(p.text, cursor);
    cursor = at < 0 ? cursor : at + p.text.length;
    if (!fresh(p.text).length) continue;
    const next = seg.text.indexOf(parts[i + 1].text, cursor);
    const sep = next < 0 ? '' : seg.text.slice(cursor, next);
    const shares = contentTokens(p.text, terms).some((w) => vocab.has(w));
    if (!/,/.test(sep) && !shares && !findRiskTerms(p.text).length) continue;
    const f = judge({ ...withRisks(p, opts.extraTerms || []), source: 'clause', extracted: true });
    if (f && f.verdict === 'APPROVED' && f.claimKey && f.claimKey !== claim.key) continue;
    out.push(p.text.replace(/[.!?,]+$/, ''));
  }
  parts.forEach((p, i) => {
    if (i <= claimEnd) return;
    if (!fresh(p.text).length) return;
    const f = judge({ ...withRisks(p, opts.extraTerms || []), source: 'clause', extracted: true });
    if (f && f.verdict === 'APPROVED' && f.claimKey && f.claimKey !== claim.key) return;
    out.push(p.text.replace(/[.!?]+$/, ''));
  });
  return out;
}

// Two approved claims joined by one "and" ("has a SOC 2 Type II report and protects your money
// with AES-256 encryption at rest and in transit"), where the second claim has an "and" of its own,
// so splitClauses cannot cut it. Try each "and" as the boundary; keep the cut only when both halves
// are confident approved matches for different claims and together explain the whole sentence.
function approvedPair(seg, judge, register, opts, ctx) {
  if (seg.start == null) return null;
  const text = seg.text;
  const re = /\s*,?\s+and\s+/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const cut = [[0, m.index], [m.index + m[0].length, text.length]];
    const parts = cut.map(([a, b]) => {
      const raw = text.slice(a, b);
      const lead = raw.length - raw.trimStart().length;
      const t = raw.trim();
      return { ...withRisks({ text: t, start: seg.start + a + lead, end: seg.start + a + lead + t.length }, opts.extraTerms || []), source: 'clause', extracted: false };
    });
    if (parts.some((p) => p.text.split(/\s+/).length < 3)) continue;
    const fs = parts.map(judge);
    if (!fs.every((f) => f && f.verdict === 'APPROVED' && f.claimKey && f.confidence === 'high')) continue;
    if (fs[0].claimKey === fs[1].claimKey) continue;
    // Each half must be explained by its own claim: otherwise a figure or standard from one half
    // excuses the other ("99.95% uptime SLA and ... encrypted ... 100% of the time").
    const own = fs.map((f) => register.filter((c) => c.key === f.claimKey));
    if (parts.some((p, i) => unexplained(p.text, own[i], ctx).any)) continue;
    return fs;
  }
  return null;
}

// Split on any "and", "with", "plus" or comma. Only used to look for a second claim inside a
// sentence that already matched one.
function splitLoose(seg) {
  const text = seg.text;
  const re = /\s*,\s+(?:and\s+|plus\s+)?|\s+(?:and|with|plus|while)\s+|;\s+/gi;
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push([last, m.index]);
    last = m.index + m[0].length;
  }
  out.push([last, text.length]);
  return out.map(([a, b]) => {
    const raw = text.slice(a, b);
    const lead = raw.length - raw.trimStart().length;
    const t = raw.trim();
    return { text: t, start: seg.start == null ? null : seg.start + a + lead, end: seg.start == null ? null : seg.start + a + lead + t.length };
  }).filter((c) => /[a-z0-9]/i.test(c.text));
}

// Split a sentence at clause boundaries that usually join independent claims.
export function splitClauses(seg) {
  const text = seg.text;
  const re = /,\s+(?:and|while|plus|but)\s+|;\s+|\s+[\u2014\u2013]\s+/gi;
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push([last, m.index]);
    last = m.index + m[0].length;
  }
  out.push([last, text.length]);
  // No punctuated boundary: fall back to a bare "and" joining two claims ("X certified and Y certified").
  // Such parts are marked weak; checkCopy only keeps them when every part matches the register.
  let weak = false;
  if (out.length === 1) {
    const and = /\s+and\s+/gi;
    const cuts = [];
    let k;
    while ((k = and.exec(text)) !== null) cuts.push([k.index, k.index + k[0].length]);
    if (cuts.length === 1) {
      const [i, j] = cuts[0];
      out.splice(0, 1, [0, i], [j, text.length]);
      weak = true;
    }
  }
  return out
    .map(([a, b]) => {
      const raw = text.slice(a, b);
      const lead = raw.length - raw.trimStart().length;
      const t = raw.trim();
      return { text: t, start: seg.start + a + lead, end: seg.start + a + lead + t.length, weak };
    })
    .filter((c) => c.text.split(/\s+/).length >= 3);
}

// A prohibited wording without a reason of its own borrows the lexicon's note for that phrase,
// so the user learns why it is not allowed, not only that it is not.
function prohibitedWhy(variant) {
  if (variant.reason) return `"${variant.text}" is a prohibited wording: ${variant.reason}.`;
  const hint = guidanceFor(findRiskTerms(variant.text));
  return `"${variant.text}" is a prohibited wording. ${hint || 'Use the approved wording instead.'}`;
}

// The first specific note among the hits, with a leading space, or ''.
function noteFor(risks) {
  const noted = (risks || []).filter((r) => r.note);
  return noted.length ? ` ${guidanceFor(noted)}` : '';
}

// What the user sees for a sentence with risk terms and no claim behind it: the phrases, then the
// most useful advice (a phrase's own note first, else advice for its category).
function unregisteredWhy(risks) {
  const phrases = unique(risks.map((r) => r.match.trim()));
  const quoted = phrases.slice(0, 3).map((m) => `"${m}"`).join(', ');
  return `Contains ${quoted} with no approved claim behind it. ${guidanceFor(risks)}`;
}

function looksLikeClaim(text) {
  return /\b(?:faster|more|less|fewer|reduce[sd]?|increase[sd]?|improve[sd]?|save[sd]?|cut[s]?|boost[s]?|uptime|customers|users)\b/i.test(text);
}

function nearestClaims(text, claims, n, opts) {
  return claims
    .map((c) => ({ c, s: scoreMatch(text, c, opts) }))
    .filter((x) => x.s >= 0.35)
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.c);
}

function unique(a) { return [...new Set(a)]; }
function round(x) { return Math.round(x * 100) / 100; }

export function summarize(findings, register = []) {
  let status = 'PASS';
  for (const f of findings) if (STATUS_RANK[f.status] > STATUS_RANK[status]) status = f.status;
  const counts = {};
  for (const f of findings) counts[f.verdict] = (counts[f.verdict] || 0) + 1;
  const worst = findings.reduce((w, f) => (!w || f.severity > w.severity ? f : w), null);
  const review = counts.NEEDS_REVIEW || 0;
  return {
    status,
    worstVerdict: worst ? worst.verdict : null,
    counts,
    findings: findings.sort((a, b) => (a.start ?? 1e9) - (b.start ?? 1e9)),
    registerSize: register.length,
    needsReview: review,
    summary: status === 'PASS'
      ? (findings.length ? `PASS: ${findings.length === 1 ? '1 claim, approved' : `${findings.length} claims, all approved`}.` : 'PASS: no claims recognised. ProofLedger only knows the claims in the register and its risk terms, so a person still owns the final read.')
      : `${status}: ${Object.entries(counts).filter(([k]) => k !== 'APPROVED').map(([k, v]) => `${v} ${k}`).join(', ')}.${review ? ` ${review === 1 ? '1 sentence needs' : `${review} sentences need`} a person to decide.` : ''}`,
  };
}

// Judge a single proposed claim sentence (used by the "propose" / "lookup" tools).
export function lookupClaim(text, claims, opts = {}) {
  const near = (claims || [])
    .map((c) => ({ claim: c, score: round(scoreMatch(text, c, opts)) }))
    .filter((x) => x.score >= (opts.minScore ?? 0.35))
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 5);
  return near;
}

export { normalize };
