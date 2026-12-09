// Pure helpers for the UI. No React or Forge imports here, so they run under vitest.

export const STATUS_ORDER = ['approved', 'pending', 'draft', 'stale', 'expired', 'retired'];
export const STATUS_LABEL = {
  approved: 'Approved', pending: 'Waiting for approval', draft: 'Draft', stale: 'Stale', expired: 'Expired', retired: 'Retired',
};
// Chart colour tokens, one per status, so every chart reads the same way.
export const STATUS_CHART_COLOR = {
  approved: '#22A06B',
  pending: '#388BFF',
  draft: '#8590A2',
  stale: '#E2483D',
  expired: '#E56910',
  retired: '#626F86',
};
export const CATEGORIES = [
  'certification', 'security', 'privacy', 'performance', 'availability', 'pricing',
  'social_proof', 'superlative', 'environmental', 'ai', 'other',
];

const DAY = 24 * 60 * 60 * 1000;

export function prettyCategory(c) {
  const s = String(c || 'other').replace(/_/g, ' ').trim();
  if (s.toLowerCase() === 'ai') return 'AI';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function statusLabel(s) { return STATUS_LABEL[s] || prettyCategory(s); }

// Same shape as the getOverview resolver, computed from getRegister claims when that call fails.
export function overviewFromClaims(claims, now = new Date()) {
  const list = Array.isArray(claims) ? claims : [];
  const t = now.getTime();
  const counts = {};
  const cat = new Map();
  for (const c of list) {
    const status = String(c.status || 'draft').toLowerCase();
    counts[status] = (counts[status] || 0) + 1;
    const k = `${c.category || 'other'}|${status}`;
    cat.set(k, (cat.get(k) || 0) + 1);
  }
  const byCategory = [...cat.entries()].map(([k, n]) => {
    const [category, status] = k.split('|');
    return { category, status, n };
  });
  const expiringSoon = list
    .filter((c) => c.status === 'approved' && c.expiresAt)
    .filter((c) => { const e = Date.parse(c.expiresAt); return e > t && e - t <= 30 * DAY; })
    .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))
    .map((c) => ({ key: c.key, canonical: c.canonical, expiresAt: c.expiresAt }));
  const recentStale = list
    .filter((c) => c.status === 'stale' || c.status === 'expired')
    .map((c) => ({
      claimKey: c.key,
      canonical: c.canonical,
      status: c.status,
      reason: (c.evidence && c.evidence.staleReason) || (c.status === 'expired' ? `expired ${String(c.expiresAt || '').slice(0, 10)}` : null),
      since: (c.evidence && c.evidence.staleAt) || c.updatedAt || null,
      recallIssue: null,
    }))
    .sort((a, b) => String(b.since || '').localeCompare(String(a.since || '')));
  // Recall tasks live in the audit events, which the register does not carry: unknown here.
  return { counts, byCategory, expiringSoon, recentStale, openRecalls: null, fallback: true };
}

// Defensive defaults so a partial payload never breaks the screen.
// openRecalls stays null when it is unknown (browser fallback), so the tile does not guess.
export function normalizeOverview(ov) {
  const o = ov || {};
  return {
    counts: o.counts || {},
    byCategory: Array.isArray(o.byCategory) ? o.byCategory : [],
    expiringSoon: Array.isArray(o.expiringSoon) ? o.expiringSoon : [],
    recentStale: Array.isArray(o.recentStale) ? o.recentStale : [],
    openRecalls: o.openRecalls === null ? null : Number(o.openRecalls) || 0,
    fallback: !!o.fallback,
  };
}

// Use the getOverview result when it has the expected shape, else compute from the register.
export function pickOverview(r, claims, now = new Date()) {
  const ok = r && typeof r === 'object' && r.counts && typeof r.counts === 'object' && Array.isArray(r.byCategory);
  return normalizeOverview(ok ? { ...r, fallback: false } : overviewFromClaims(claims, now));
}

export function totalClaims(counts) {
  return Object.values(counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);
}

export function kpis(ov) {
  const c = ov.counts || {};
  const attention = (c.stale || 0) + (c.expired || 0);
  const r = ov.openRecalls;
  const recalls = r == null
    ? { key: 'recalls', label: 'Open recalls', value: '-', hint: 'see the Recall tab', tone: 'neutral' }
    : { key: 'recalls', label: 'Open recalls', value: r, hint: r ? `${r} recall task${r === 1 ? '' : 's'} open` : 'no open recall tasks', tone: r ? 'warning' : 'neutral' };
  return [
    { key: 'approved', label: 'Approved', value: c.approved || 0, hint: 'ready to reuse', tone: 'success' },
    { key: 'attention', label: 'Stale or expired', value: attention, hint: attention ? 'do not publish these' : 'nothing to fix', tone: attention ? 'danger' : 'neutral' },
    { key: 'pending', label: 'Waiting for approval', value: c.pending || 0, hint: c.pending ? 'needs a second person' : 'queue is clear', tone: c.pending ? 'information' : 'neutral' },
    recalls,
  ];
}

export function donutData(counts) {
  const keys = [...STATUS_ORDER, ...Object.keys(counts || {}).filter((k) => !STATUS_ORDER.includes(k))];
  return keys
    .filter((k) => (counts || {})[k] > 0)
    .map((k) => ({ status: k, label: statusLabel(k), value: counts[k] }));
}

// Rows for a stacked bar chart, biggest categories first, statuses in a fixed order.
export function categoryBarData(byCategory) {
  const totals = new Map();
  for (const r of byCategory || []) totals.set(r.category || 'other', (totals.get(r.category || 'other') || 0) + (Number(r.n) || 0));
  const order = (s) => { const i = STATUS_ORDER.indexOf(s); return i < 0 ? 99 : i; };
  return [...(byCategory || [])]
    .filter((r) => Number(r.n) > 0)
    .sort((a, b) => (totals.get(b.category || 'other') - totals.get(a.category || 'other'))
      || String(a.category).localeCompare(String(b.category))
      || order(a.status) - order(b.status))
    .map((r) => ({ category: prettyCategory(r.category), status: statusLabel(r.status), n: Number(r.n) }));
}

export function statusPalette(statuses) {
  return statuses.map((s) => ({ key: statusLabel(s), value: STATUS_CHART_COLOR[s] || '#B3B9C4' }));
}

export function daysUntil(iso, now = new Date()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - now.getTime()) / DAY);
}

// Two-person rule, mirrored from service.approve so the button can explain itself up front.
export function approvalBlock({ claim, me, settings }) {
  if (!claim) return null;
  if (settings && settings.separationOfDuties === false) return null;
  if (!me) return null;
  const requester = claim.approvalRequest && claim.approvalRequest.by;
  if (me === requester || me === claim.createdBy) return 'Two-person rule: someone else must approve this claim.';
  return null;
}

// getClaim answers { ...claim-or-null, me }, so a deleted claim still comes back truthy without `claim`.
export const CLAIM_GONE = 'This claim is no longer in the register.';
export function claimMissing(d) { return !d || !d.claim; }

// Which parts of the claim modal to show. The two-person rule only hides approve and reject.
// A stale claim is never approved directly: its evidence is fixed or re-pinned, then it is sent for approval.
const APPROVABLE = ['pending', 'expired'];
const REQUESTABLE = ['draft', 'stale'];
export function claimControls({ claim, blocked }) {
  const s = claim && claim.status;
  const canApprove = APPROVABLE.includes(s);
  const canRequest = REQUESTABLE.includes(s);
  return {
    canApprove,
    canRequest,
    canReject: s === 'pending' && !blocked,
    showBlockedWarning: !!blocked && canApprove,
    showNote: canRequest || (canApprove && !blocked),
    showExpiry: s === 'expired' && !blocked,
  };
}

// The approver field may hold a typed name or, when none was given, the approving account ID.
export function approverDisplay(claim) {
  const c = claim || {};
  const a = c.approver;
  if (!a) return { kind: 'name', text: '-' };
  if ((c.approval && a === c.approval.by) || isAccountId(a)) return { kind: 'user', id: String(a) };
  return { kind: 'name', text: String(a) };
}

export function hasEvidence(ev) {
  return !!(ev && (ev.pageId || ev.jiraVersion || ev.url || ev.quote));
}

export function requesterName(claim) {
  const c = claim || {};
  return (c.approvalRequest && c.approvalRequest.byName) || c.createdByName || null;
}

export function isAccountId(id) { return !!id && /^[\w:-]{20,}$/.test(String(id)); }

// What the Who component should show: a User card, a readable name, or "system".
export function whoDisplay(id, fallbackName) {
  if (fallbackName) return { kind: 'name', text: String(fallbackName) };
  if (isAccountId(id)) return { kind: 'user', id: String(id) };
  return { kind: 'name', text: id ? String(id) : 'system' };
}

export function onboardingSteps({ claims, settings }) {
  const list = claims || [];
  const s = settings || {};
  return [
    { key: 'register', label: 'Load a claims register', done: list.length > 0 },
    { key: 'project', label: 'Pick a Jira project for recall tasks', done: !!s.recallProjectKey },
    { key: 'evidence', label: 'Pin claims to a Confluence evidence page', done: list.some((c) => c.evidence && c.evidence.pageId) },
  ];
}

export function evidencePage(claims) {
  const c = (claims || []).find((x) => x.evidence && x.evidence.pageId);
  if (!c) return null;
  return { pageId: String(c.evidence.pageId), url: c.evidence.url || null, label: c.evidence.label || 'Evidence page' };
}

// Jira global page URL from the module's localId (ari:cloud:ecosystem::extension/<app>/<env>/static/<module>).
export function globalPageUrl(localId) {
  const m = /extension\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//i.exec(String(localId || ''));
  return m ? `/jira/apps/${m[1]}/${m[2]}` : null;
}

// One line under the "Find unrecorded copies" button: what was searched and what came back.
export function blastRadiusSummary(data) {
  if (!data) return '';
  const searched = (data.phrases || []).map((p) => `"${p}"`).join(', ');
  const n = (data.results || []).length;
  const un = data.unrecordedCount !== undefined ? data.unrecordedCount : (data.results || []).filter((r) => !r.recorded).length;
  if (!searched) return 'This claim has no wording to search for.';
  if (!n) return `No other pages or issues contain ${searched}.`;
  return `${n} ${n === 1 ? 'place contains' : 'places contain'} ${searched}; ${un} not recorded as a publication.`;
}

export function issuePath(key) { return key ? `/browse/${encodeURIComponent(key)}` : null; }

export function isoFromDate(d) {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(String(d))) return null;
  return `${d}T00:00:00Z`;
}

export function isFutureDate(d, now = new Date()) {
  const iso = isoFromDate(d);
  return !!iso && Date.parse(iso) > now.getTime();
}

export function todayPlus(days, now = new Date()) {
  return new Date(now.getTime() + days * DAY).toISOString().slice(0, 10);
}

export function validateProposal(form) {
  const f = form || {};
  const errors = {};
  const text = String(f.text || '').trim();
  if (!text) errors.text = 'Write the exact wording you want approved.';
  else if (text.length < 8) errors.text = 'That is too short to be a claim.';
  const url = String(f.evidenceUrl || '').trim();
  if (url && !/^https?:\/\/\S+$/i.test(url)) errors.evidenceUrl = 'Use a full link that starts with https://';
  return errors;
}

export function proposalPayload(form) {
  const f = form || {};
  const channels = (f.channels || []).map((o) => (typeof o === 'string' ? o : o && o.value)).filter(Boolean);
  const category = f.category && typeof f.category === 'object' ? f.category.value : f.category;
  return {
    text: String(f.text || '').trim().replace(/[.!]+$/, ''),
    evidenceUrl: String(f.evidenceUrl || '').trim() || null,
    rationale: String(f.rationale || '').trim() || null,
    category: category || null,
    channels,
  };
}

const EVENT_TONE = [
  [/^approval:rejected/, 'removed'],
  [/^status:stale/, 'removed'],
  [/^status:expired/, 'moved'],
  [/^recall/, 'moved'],
  [/^status:approved/, 'success'],
  [/^copy:applied/, 'success'],
  [/^settings:changed/, 'moved'],
  [/^approval/, 'inprogress'],
  [/^evidence/, 'new'],
];

export function eventAppearance(type) {
  const t = String(type || '');
  const hit = EVENT_TONE.find(([re]) => re.test(t));
  return hit ? hit[1] : 'default';
}

export function eventLabel(type) {
  const t = String(type || '');
  const map = {
    'status:approved': 'approved', 'status:stale': 'stale', 'status:expired': 'expired', 'status:retired': 'retired',
    'approval:requested': 'requested', 'approval:rejected': 'rejected', 'recall:opened': 'recall opened',
    'evidence:pinned': 'evidence pinned', 'evidence:repinned': 'evidence re-pinned', proposed: 'proposed', imported: 'imported', created: 'created', updated: 'edited',
    'copy:applied': 'fixed copy applied', 'settings:changed': 'settings changed', 'audit:exported': 'audit exported',
    'approval:voided': 'approval voided',
  };
  return map[t] || t.replace(/[:_]/g, ' ');
}

// Oldest to newest, last few only, for a compact timeline. Repeated steps (for example every demo
// reset re-importing a claim) collapse to their latest occurrence, and routine checks are left out.
const QUIET_EVENTS = new Set(['evidence:checked', 'evidence:unreadable', 'updated']);
export function timeline(events, max = 6) {
  const list = [...(events || [])]
    .filter((e) => e && !QUIET_EVENTS.has(e.type))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)) || (a.seq || 0) - (b.seq || 0));
  const latest = new Map();
  list.forEach((e, i) => latest.set(e.type, i));
  const kept = list.filter((e, i) => latest.get(e.type) === i);
  return kept.slice(-max).map((e) => ({ at: e.at, label: eventLabel(e.type), appearance: eventAppearance(e.type) }));
}

export const BYLINE_APPEARANCE = { PASS: 'success', FIX: 'moved', BLOCKED: 'removed' };

export function bylineSummary(data) {
  if (!data || !data.result) return null;
  const findings = Array.isArray(data.result.findings) ? data.result.findings : [];
  const issues = findings.filter((f) => f.verdict !== 'APPROVED');
  const approved = findings.length - issues.length;
  const parts = [];
  if (approved) parts.push(`${approved} approved`);
  if (issues.length) parts.push(`${issues.length} to review`);
  return {
    status: data.result.status || 'PASS',
    issues,
    countLine: findings.length ? `${findings.length} claim${findings.length === 1 ? '' : 's'} found: ${parts.join(', ')}.` : 'No objective claims found on this page.',
    evidenceFor: Array.isArray(data.evidenceFor) ? data.evidenceFor : [],
  };
}

export function simulateMessage(res) {
  const r = res || {};
  // The cascade returns one row per pinned claim: { claimKey, changed, reason }.
  const rows = Array.isArray(r.result) ? r.result : [].concat((r.result && r.result.items) || []);
  const stale = rows.filter((x) => x && x.changed).map((x) => x.claimKey).filter(Boolean);
  const quote = r.removedQuote ? `Removed "${String(r.removedQuote).slice(0, 90)}" from the evidence page.` : 'Edited the evidence page.';
  const tail = stale.length ? ` ${stale.join(', ')} ${stale.length === 1 ? 'is' : 'are'} now stale and recall tasks are open.` : ' Open the Recall tab to see what needs to be recalled.';
  return quote + tail;
}

// "Apply fixed copy" on the issue panel. Copy is compared line by line, ignoring spacing and blank lines,
// the same way the server decides whether there is anything to write.
const copyLines = (t) => String(t || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
export const sameCopy = (a, b) => copyLines(a) === copyLines(b);

export const COPY_FORMATTED_MESSAGE = 'This description has formatting ProofLedger will not overwrite. Copy the fixed text instead.';

export const FIXED_EMPTY_MESSAGE = 'Nothing is left after removing the flagged sentences. Rewrite this copy by hand.';

// True when the fix removed every sentence: there is no fixed copy to show, use or apply.
export function fixedCopyEmpty(fixed) {
  return !!fixed && (!!fixed.empty || !String(fixed.text || '').trim());
}

// What the panel offers under the fixed copy: 'apply' (the button), 'formatted' (the refusal note) or null.
export function fixedCopyOffer(data, fixed) {
  if (!data || !fixed || data.managed || !data.hasDescription) return null;
  if (fixedCopyEmpty(fixed) || !fixed.text || !String(fixed.text).trim() || sameCopy(fixed.text, data.text)) return null;
  return data.descriptionFormatted ? 'formatted' : 'apply';
}

export function errorText(e) {
  const m = e && (e.message || e.error) ? (e.message || e.error) : String(e || 'Unknown error');
  return String(m).replace(/^Error:\s*/, '');
}

// Toast text after the demo is set up; a Confluence problem replaces the "evidence page ready" part.
export function demoSetupMessage(r) {
  if (!r) return '';
  const page = r.warning ? '' : `, evidence page ready${r.pinned && r.pinned.length ? ` (backs ${r.pinned.join(', ')})` : ''}`;
  return `${r.claims} claims loaded${page}, sample publication recorded${r.demoTask ? `, launch copy task ${r.demoTask} ready for the Claims check panel` : ''}.${r.warning ? ` ${r.warning}` : ''}`;
}

// "Evidence changed" box for a stale claim pinned to a Confluence quote. Input: the evidenceDiff
// resolver result. Returns null when there is nothing to show.
export const REPIN_LABEL = 'Pin to the new sentence and send for approval';
export const QUOTE_GONE = 'The quoted sentence is gone from the page.';
export const QUOTE_BACK = 'The pinned quote is back on the page. Re-check the evidence and send the claim for approval again. There is nothing to re-pin.';
export function showsEvidenceChange(claim) {
  return !!(claim && claim.status === 'stale' && claim.evidence && claim.evidence.pageId && claim.evidence.quote);
}
export function evidenceChangeView(diff) {
  if (!diff || !diff.oldQuote) return null;
  if (diff.quotePresent) {
    // A stale claim whose quote was put back: re-check and re-approve, nothing to re-pin.
    if (diff.status === 'stale') return { kind: 'quote-back', oldQuote: diff.oldQuote, message: QUOTE_BACK, canRepin: false };
    return null;
  }
  if (diff.pageMissing) {
    return { kind: 'page-missing', oldQuote: diff.oldQuote, message: 'The evidence page is gone, or ProofLedger can no longer read it.', canRepin: false };
  }
  const s = diff.suggestion;
  if (!s || !s.sentence) return { kind: 'gone', oldQuote: diff.oldQuote, message: QUOTE_GONE, canRepin: false };
  let numberLine = null;
  if (diff.numberChanged && diff.numberFrom && diff.numberTo) numberLine = `The number changed from ${diff.numberFrom} to ${diff.numberTo}.`;
  else if (diff.numberChanged && diff.numberFrom) numberLine = `The number ${diff.numberFrom} is not in the new sentence.`;
  return {
    kind: 'suggestion', oldQuote: diff.oldQuote, sentence: s.sentence, version: s.version || null,
    numberLine, canRepin: true, buttonLabel: REPIN_LABEL,
    help: 'An approver still has to approve the claim on the new sentence before anyone can use it.',
  };
}
