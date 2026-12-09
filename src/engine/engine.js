// ProofLedger claims engine: deterministic verdicts for marketing / sales copy
// against a register of approved claims. No platform dependencies.
//
// Claim shape (see store for persistence):
// {
//   key: 'CLM-7', canonical: 'Lumora Pay is SOC 2 Type II audited',
//   aliases: [...], prohibitedVariants: [{ text: 'SOC 2 certified', replacement: '...' }],
//   channels: ['web','sales','social','pr'] | [] (= any), status: 'approved'|'stale'|'expired'|'retired'|'draft',
//   expiresAt: ISO | null, numbers: [{ value, unit, qualifier: 'up_to'|'at_least'|'approx'|'exact', tolerance }],
//   evidence: { url, label, pageId, version, quote, staleReason }, approver, owner, category
// }

import { normalize, tokens, containment, trigramSimilarity, containsNormalized, splitSentences, extractNumbers, unitsCompatible } from './normalize.js';
import { findRiskTerms, entitiesIn } from './lexicon.js';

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

// Score how well a sentence (or extracted claim) matches a registered claim.
export function scoreMatch(text, claim) {
  let best = 0;
  for (const p of claimPhrases(claim)) {
    const c = containment(p, text);
    const cm = numberAgnosticContainment(p, text);
    const t = trigramSimilarity(p, text);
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

// Compare numbers in the copy with numbers the claim allows.
function checkNumbers(text, claim) {
  const allowed = claim.numbers && claim.numbers.length ? claim.numbers
    : extractNumbers(claim.canonical).map((n) => ({ ...n, tolerance: 0 }));
  if (!allowed.length) return null;
  const found = extractNumbers(text);
  if (!found.length) return null;
  for (const f of found) {
    const candidates = allowed.filter((a) => sameUnit(a.unit, f.unit));
    if (!candidates.length) {
      // A number with a unit the claim doesn't know, e.g. "3x" where claim says "40%".
      if (f.unit && allowed.some((a) => ['%', 'x'].includes(a.unit)) && ['%', 'x'].includes(f.unit)) {
        return { verdict: 'NUMBER_MISMATCH', found: f, allowed: allowed[0] };
      }
      continue;
    }
    const a = candidates.reduce((x, y) => (Math.abs(y.value - f.value) < Math.abs(x.value - f.value) ? y : x));
    const tol = a.tolerance ?? 0;
    const tooHigh = f.value > a.value + tol;
    const tooLow = f.value < a.value - tol;
    // "up to 40%" allows smaller numbers; "at least 99.9%" allows larger.
    // Understating a floor is fine: "more than 3,000" when the evidence says 4,000+.
    if (a.qualifier === 'at_least' && f.qualifier === 'at_least' && !tooHigh) continue;
    if (a.qualifier === 'at_least' && f.qualifier === 'at_least' && tooHigh) {
      return { verdict: 'NUMBER_MISMATCH', found: f, allowed: a };
    }
    if ((a.qualifier === 'up_to' && tooHigh) || (a.qualifier === 'at_least' && tooLow)
      || (!['up_to', 'at_least'].includes(a.qualifier) && (tooHigh || tooLow))) {
      return { verdict: 'NUMBER_MISMATCH', found: f, allowed: a };
    }
    if (a.qualifier === 'up_to' && f.qualifier !== 'up_to' && f.value === a.value) {
      return { verdict: 'NEEDS_QUALIFIER', found: f, allowed: a };
    }
    if (a.qualifier === 'at_least' && f.qualifier === 'exact' && f.value > a.value) {
      return { verdict: 'NUMBER_MISMATCH', found: f, allowed: a };
    }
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
      why: `${claim.key} ${claim.status === 'retired' ? 'was retired' : `expired${claim.expiresAt ? ` on ${claim.expiresAt.slice(0, 10)}` : ''}`}.`,
      suggestedText: null,
    });
  }
  if (claim.status === 'draft' || claim.status === 'pending') {
    return buildFinding({ ...seg, verdict: 'UNREGISTERED' }, claim, {
      why: `${claim.key} is ${claim.status === 'pending' ? 'waiting for approval' : 'still a draft'} and has not been approved.`,
      suggestedText: null,
    });
  }
  const num = checkNumbers(seg.text, claim);
  if (num && num.verdict === 'NUMBER_MISMATCH') {
    return buildFinding({ ...seg, verdict: 'NUMBER_MISMATCH' }, claim, {
      why: `The copy says "${num.found.raw}" but ${claim.key} supports ${describeNumber(num.allowed)}.`,
      suggestedText: claim.canonical,
    });
  }
  if ((num && num.verdict === 'NEEDS_QUALIFIER') || requiredQualifierMissing(seg.text, claim)) {
    return buildFinding({ ...seg, verdict: 'NEEDS_QUALIFIER' }, claim, {
      why: num ? `${claim.key} only supports "${describeNumber(num.allowed)}"; the qualifier is missing.`
        : `${claim.key} must be stated with the qualifier "${claim.requiredQualifier}".`,
      suggestedText: claim.canonical,
    });
  }
  if (!channelOk(claim, channel)) {
    return buildFinding({ ...seg, verdict: 'APPROVED_CHANNEL_MISMATCH' }, claim, {
      why: `${claim.key} is approved for ${claim.channels.join(', ')}, not ${channel}.`,
      suggestedText: null,
    });
  }
  return buildFinding({ ...seg, verdict: 'APPROVED' }, claim, { why: `Matches ${claim.key}.`, suggestedText: null });
}

function describeNumber(n) {
  if (!n) return 'a different figure';
  const q = n.qualifier === 'up_to' ? 'up to ' : n.qualifier === 'at_least' ? 'at least ' : n.qualifier === 'approx' ? 'about ' : '';
  const unit = n.unit === '%' ? '%' : n.unit === 'x' ? 'x' : n.unit ? ` ${n.unit}` : '';
  return `${q}${n.value}${unit}`;
}

function findProhibited(seg, claims) {
  for (const claim of claims) {
    for (const pv of claim.prohibitedVariants || []) {
      const text = typeof pv === 'string' ? pv : pv.text;
      if (text && containsNormalized(seg.text, text)) {
        return { claim, variant: typeof pv === 'string' ? { text: pv } : pv };
      }
    }
  }
  return null;
}

function bestClaim(text, claims) {
  let best = null;
  let bestScore = 0;
  for (const c of claims) {
    const s = scoreMatch(text, c);
    if (s > bestScore) { best = c; bestScore = s; }
  }
  return bestScore >= MATCH_THRESHOLD ? { claim: best, score: bestScore } : null;
}

// The closest usable claim below the match threshold, if it is close enough to need a human look.
function nearMiss(text, claims) {
  let best = null;
  let bestScore = 0;
  for (const c of claims) {
    if (!['approved', 'stale', 'expired'].includes(c.status)) continue;
    const s = scoreMatch(text, c);
    if (s > bestScore) { best = c; bestScore = s; }
  }
  return bestScore >= REVIEW_THRESHOLD && bestScore < MATCH_THRESHOLD ? { claim: best, score: bestScore } : null;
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
  const src = String(text || '');
  const now = opts.now ? new Date(opts.now) : new Date();
  const ctx = { channel: opts.channel || null, now };
  const register = (claims || []).filter(Boolean);
  const findings = [];

  // Segments = sentences that contain a risk term, a number with unit, or match a claim,
  // plus claims the caller's LLM extracted (it may catch paraphrases the lexicon misses).
  const segments = [];
  for (const s of splitSentences(src)) {
    const risks = findRiskTerms(s.text, opts.extraTerms || []);
    const nums = extractNumbers(s.text).filter((n) => n.unit);
    segments.push({ ...s, risks, hasNumber: nums.length > 0, source: 'text' });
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
    segments.push({
      text: ec, start: idx >= 0 ? idx : null, end: idx >= 0 ? idx + ec.length : null,
      risks: findRiskTerms(ec), hasNumber: extractNumbers(ec).some((n) => n.unit), source: 'extracted', extracted: true,
    });
  }

  const judge = (seg) => {
    const base = { text: seg.text, start: seg.start, end: seg.end };
    const prohibited = findProhibited(seg, register);
    if (prohibited) {
      return buildFinding({ ...base, verdict: 'PROHIBITED' }, prohibited.claim, {
        why: `"${prohibited.variant.text}" is a prohibited wording${prohibited.variant.reason ? `: ${prohibited.variant.reason}` : ''}.`,
        suggestedText: prohibited.variant.replacement || prohibited.claim.canonical,
        matched: prohibited.variant.text,
        confidence: 'high',
      });
    }
    const match = bestClaim(seg.text, register);
    if (match) {
      const f = judgeAgainstClaim(base, match.claim, ctx);
      return { ...f, score: round(match.score), confidence: confidenceOf(f.verdict, match.score) };
    }
    if (seg.risks.length || seg.hasNumber || seg.extracted) {
      // Something claim-like that the register does not cover.
      if (!seg.risks.length && !seg.extracted && !looksLikeClaim(seg.text)) return null;
      const close = nearMiss(seg.text, register);
      if (close) {
        return buildFinding({ ...base, verdict: 'NEEDS_REVIEW' }, close.claim, {
          why: `Close to ${close.claim.key} ("${close.claim.canonical}") but not a confident match (${Math.round(close.score * 100)}%). A person should decide whether ${close.claim.key} covers this sentence.`,
          suggestedText: null,
          nearest: [close.claim.key],
          score: round(close.score),
          confidence: 'low',
        });
      }
      const near = nearestClaims(seg.text, register, 2);
      // Offer a replacement only when it is about the same thing; a far-off claim is noise.
      const closeEnough = near.length && scoreMatch(seg.text, near[0]) >= REVIEW_THRESHOLD;
      return buildFinding({ ...base, verdict: 'UNREGISTERED' }, null, {
        why: seg.risks.length
          ? `Contains ${seg.risks.map((r) => `"${r.match}"`).slice(0, 3).join(', ')} (${unique(seg.risks.map((r) => r.category)).join(', ')}) with no approved claim behind it.`
          : 'Looks like a factual claim but nothing in the register supports it.',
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
      const parts = splitClauses(seg).map((c) => ({
        ...c, risks: findRiskTerms(c.text, opts.extraTerms || []),
        hasNumber: extractNumbers(c.text).some((n) => n.unit), source: 'clause', extracted: false,
      }));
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
    if (whole) findings.push(whole);
  }

  return summarize(findings, register);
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

function looksLikeClaim(text) {
  return /\b(?:faster|more|less|fewer|reduce[sd]?|increase[sd]?|improve[sd]?|save[sd]?|cut[s]?|boost[s]?|uptime|customers|users)\b/i.test(text);
}

function nearestClaims(text, claims, n) {
  return claims
    .map((c) => ({ c, s: scoreMatch(text, c) }))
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
      ? (findings.length ? `PASS: ${findings.length} claim(s), all approved.` : 'PASS: no claims recognised. ProofLedger only knows the claims in the register and its risk terms, so a person still owns the final read.')
      : `${status}: ${Object.entries(counts).filter(([k]) => k !== 'APPROVED').map(([k, v]) => `${v} ${k}`).join(', ')}.${review ? ` ${review} sentence(s) need a person to decide.` : ''}`,
  };
}

// Judge a single proposed claim sentence (used by the "propose" / "lookup" tools).
export function lookupClaim(text, claims, opts = {}) {
  const near = (claims || [])
    .map((c) => ({ claim: c, score: round(scoreMatch(text, c)) }))
    .filter((x) => x.score >= (opts.minScore ?? 0.35))
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 5);
  return near;
}

export { normalize };
