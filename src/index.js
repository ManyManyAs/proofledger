// Forge entry points: MCP / Rovo actions, UI resolvers, triggers, workflow validator, byline.
import * as ResolverModule from '@forge/resolver';

// @forge/resolver is CommonJS with `exports.default`; under ESM bundling the default import can be the
// whole module object, so unwrap it explicitly.
const Resolver = (ResolverModule.default && ResolverModule.default.default) || ResolverModule.default || ResolverModule;
import { createStore, createKvsBackend } from './store/store.js';
import { createService, cleanPageId } from './service.js';
import { createCascade } from './cascade.js';
import { createAtlassian, adfToText } from './atlassian.js';
import { demoClaims, DEMO_COPY, DEMO_TASK_SUMMARY } from './demo/lumora.js';
import { macroClaim, normalizeClaimKey } from './frontend/macro-logic.js';
import { sameCopy, COPY_FORMATTED_MESSAGE } from './frontend/logic.js';

import { readSnapshot, createSnapshotStore, publishSnapshot, drainOutbox, applyOutbox, findRegisterPage } from './snapshot.js';

// The register lives in the Jira installation's storage. Confluence-side invocations (byline, Rovo in
// Confluence) see their own, empty storage, so they read a snapshot the Jira side publishes to Confluence.
let localPromise;
function local() {
  if (!localPromise) {
    localPromise = (async () => {
      const store = createStore(await createKvsBackend());
      const atl = createAtlassian();
      const svc = createService({ store, atl });
      const cascade = createCascade({ store, atl, log: (m) => console.warn(m) });
      return { store, atl, svc, cascade, remote: false };
    })();
  }
  return localPromise;
}

function productOf(...objs) {
  for (const o of objs) {
    const ic = o && (o.installContext || (o.context && o.context.installContext));
    if (typeof ic === 'string') {
      if (ic.includes(':confluence:')) return 'confluence';
      if (ic.includes(':jira:')) return 'jira';
    }
  }
  return null;
}

async function app(...ctxs) {
  const base = await local();
  const product = productOf(...ctxs);
  if (product === 'jira') return base;
  if (product !== 'confluence' && (await base.store.listClaims()).length) return base;
  const snap = await readSnapshot(base.atl).catch((e) => { console.warn(`snapshot read failed: ${e.message}`); return null; });
  if (!snap) return base;
  const store = createSnapshotStore(snap, { atl: base.atl });
  return { ...base, store, svc: createService({ store, atl: base.atl }), cascade: null, remote: true };
}

// Jira side: mirror the register to Confluence (no-op when unchanged or when this installation is empty).
async function syncSnapshot({ force = false } = {}) {
  const { store, atl } = await local();
  if (!(await store.listClaims()).length) return null;
  const memo = { get: () => store.backend.get('meta', 'snapshot'), set: (v) => store.backend.set('meta', 'snapshot', v) };
  return publishSnapshot({ atl, store, memo, force });
}

const actorOf = (context) => (context && (context.accountId || (context.principal && context.principal.accountId))) || null;

// Every action returns JSON; errors become a readable message instead of a thrown 500.
const action = (fn) => async (payload = {}, context = {}) => {
  try {
    return await fn(payload, context, await app(context, payload));
  } catch (e) {
    console.error(e);
    return { error: String(e.message || e) };
  }
};

// ---------- MCP tools / Rovo actions ----------

export const checkCopyAction = action(async (p, c, { svc }) => svc.checkForAgent({
  text: p.text, channel: p.channel, extractedClaims: p.extracted_claims,
}));

// Fixing every sentence away leaves no copy: return no text and say so, so the agent never offers an
// empty string as the fix.
export const fixCopyAction = action(async (p, c, { svc }) => {
  const fixed = await svc.fixCopy({ text: p.text, channel: p.channel, extractedClaims: p.extracted_claims });
  if (!fixed.empty) return fixed;
  return {
    ...fixed,
    text: null,
    instruction: 'Nothing is left of the copy after removing the flagged sentences. There is no fixed version: tell the user to rewrite it by hand from approved claims (get-claims-kit can list them).',
  };
});

export const lookupClaimAction = action(async (p, c, { svc }) => ({ matches: await svc.lookup({ query: p.query, limit: p.limit }) }));

export const getClaimAction = action(async (p, c, { svc }) => {
  const r = await svc.getClaim(p.claim_key);
  if (!r) return { error: `No claim ${p.claim_key}` };
  const { claim } = r;
  return {
    claimKey: claim.key, canonical: claim.canonical, status: claim.status, category: claim.category,
    aliases: claim.aliases || [], prohibited: (claim.prohibitedVariants || []).map((v) => (typeof v === 'string' ? v : v.text)),
    mustInclude: claim.requiredQualifier || null, channels: claim.channels && claim.channels.length ? claim.channels : ['any'],
    expiresAt: claim.expiresAt || null, approver: claim.approver || null, owner: claim.owner || null,
    evidence: claim.evidence || null, publications: r.usages.length,
    approval: claim.approval ? { at: claim.approval.at, approver: claim.approval.name || claim.approver || null, note: claim.approval.note, wording: claim.approval.wording, evidence: claim.approval.evidence } : null,
    history: r.events.slice(0, 10).map((e) => ({ at: e.at, type: e.type })),
  };
});

export const listClaimsAction = action(async (p, c, { svc }) => ({ claims: await svc.listClaims({ status: p.status, category: p.category }) }));

export const listStaleAction = action(async (p, c, { svc }) => ({
  claims: (await svc.recallBoard()).map((x) => ({
    claimKey: x.claimKey, canonical: x.canonical, status: x.status, reason: x.reason, since: x.since,
    publications: x.usages.length, recallIssue: x.recallIssue,
  })),
}));

// Pages and issues that still use a claim's wording, recorded as publications or not.
// From Confluence the register is a snapshot without publications, so every copy would look unrecorded.
export const findCopiesAction = action(async (p, c, { svc, remote }) => {
  if (remote || typeof svc.blastRadius !== 'function') return { error: 'Copy search runs from ProofLedger in Jira, where the register lives.' };
  const r = await svc.blastRadius(String(p.claim_key || '').trim().toUpperCase());
  return {
    claimKey: r.claimKey || p.claim_key, searched: r.phrases || [],
    places: (r.results || []).map((x) => ({ kind: x.kind, key: x.key || null, title: x.title, matched: x.matched || [], recorded: Boolean(x.recorded) })),
    errors: r.errors || [],
  };
});

export const proposeClaimAction = action(async (p, c, { svc }) => svc.propose({
  text: p.text, evidenceUrl: p.evidence_url, category: p.category, channels: p.channels, rationale: p.rationale, actor: actorOf(c),
}));

export const recordPublicationAction = action(async (p, c, { svc }) => svc.recordPublication({
  text: p.text, channel: p.channel, url: p.url, title: p.title, actor: actorOf(c),
}));

export const getClaimsKitAction = action(async (p, c, { svc }) => svc.claimsKit({ channel: p.channel, topic: p.topic }));

// ---------- Issue copy: shared by the "Claims check" issue panel and the workflow gate ----------

// The copy an issue carries: its summary and description, as plain text.
export function issueText(issue) {
  const f = (issue && issue.fields) || {};
  return [f.summary, adfToText(f.description)].filter(Boolean).join('\n');
}

// Checks an issue's copy against the register. Returns what the panel shows and whether the gate would block.
// Tasks ProofLedger opened itself (recall and renewal) quote the claim on purpose: they are work
// items about a claim, not copy to publish, so they are not judged.
export function managedTaskKind(issue) {
  const labels = (issue && issue.fields && issue.fields.labels) || [];
  if (labels.includes('claim-recall')) return 'recall';
  if (labels.includes('claim-renewal')) return 'renewal';
  return null;
}

export async function buildIssueCheck(issue, svc) {
  let managed = managedTaskKind(issue);
  const m = managed ? /\b(CLM-\d+)\b/.exec((issue.fields && issue.fields.summary) || '') : null;
  // A label alone is not enough: anyone can add it. The task must be one ProofLedger opened.
  if (managed && svc && typeof svc.openedTask === 'function' && !(await svc.openedTask(m && m[1], issue && issue.key))) managed = null;
  if (managed) {
    return {
      issueKey: (issue && issue.key) || null, status: 'PASS', managed, claimKey: m ? m[1] : null,
      summary: managed === 'recall'
        ? 'This is a ProofLedger recall task. It quotes the claim on purpose, so its text is not checked.'
        : 'This is a ProofLedger renewal reminder. It quotes the claim on purpose, so its text is not checked.',
      text: '', findings: [], gateWouldBlock: false,
    };
  }
  const text = issueText(issue);
  const res = await svc.check({ text });
  const rawDescription = (issue && issue.fields && issue.fields.description) || null;
  const description = adfToText(rawDescription);
  return {
    issueKey: (issue && issue.key) || null,
    status: res.status,
    summary: res.summary,
    text: description || text,
    // For "Apply fixed copy": whether there is a description to replace, whether it carries formatting
    // ProofLedger will not overwrite, and a fingerprint so a concurrent edit is never overwritten.
    hasDescription: Boolean(description.trim()),
    descriptionFormatted: Boolean(description.trim()) && !isPlainAdf(rawDescription),
    descriptionHash: descriptionHash(rawDescription),
    findings: (res.findings || []).map((f) => ({
      verdict: f.verdict, status: f.status || null, claimKey: f.claimKey || null, text: f.text,
      why: f.why || null, suggestedText: f.suggestedText || null,
    })),
    // The fixed copy covers the description; say so when a flagged claim sits in the summary.
    summaryFlagged: Boolean(description) && (res.findings || []).some((f) => f.verdict !== 'APPROVED' && f.text
      && String((issue.fields && issue.fields.summary) || '').toLowerCase().includes(String(f.text).toLowerCase().slice(0, 40))),
    gateWouldBlock: res.status === 'BLOCKED',
  };
}

// ---------- Apply fixed copy (issue panel) ----------

// A short fingerprint of the stored description (FNV-1a over its JSON), so the panel can say which
// version it showed and the write can refuse if the description changed since.
export function descriptionHash(description) {
  const s = JSON.stringify(description === undefined ? null : description);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// True when the description is only paragraphs of unmarked text and hard breaks. Anything else
// (headings, lists, links, bold, tables, mentions, media) would be lost by a plain text rewrite.
const PLAIN_NODES = new Set(['doc', 'paragraph', 'text', 'hardBreak']);
export function isPlainAdf(node) {
  if (node === null || node === undefined || typeof node === 'string') return true;
  if (typeof node !== 'object' || !PLAIN_NODES.has(node.type)) return false;
  if (node.marks && node.marks.length) return false;
  return (node.content || []).every(isPlainAdf);
}

// Plain text to ADF: every non-empty line is its own paragraph.
export function paragraphsAdf(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return { type: 'doc', version: 1, content: lines.map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })) };
}

// Replaces the issue description with the fixed copy, as the viewing user. Re-reads the issue and
// re-runs the fix server-side; refuses when the description changed since the panel loaded, carries
// rich formatting, or has nothing to fix. Never touches the summary.
export async function applyFixedCopy({ key, hash, expected, actor }, { svc, atl, store }) {
  const refuse = (reason, error) => ({ applied: false, reason, error });
  if (!key) return refuse('no-issue', 'Open an issue to apply fixed copy.');
  const issue = await atl.getIssue(key);
  if (managedTaskKind(issue) && (await buildIssueCheck(issue, svc)).managed) {
    return refuse('managed', 'This is a ProofLedger task. Its text quotes the claim on purpose and is not rewritten.');
  }
  const raw = (issue.fields && issue.fields.description) || null;
  const text = adfToText(raw);
  if (!text.trim()) return refuse('no-description', 'This issue has no description to fix. Edit the summary by hand.');
  if (!hash || hash !== descriptionHash(raw)) {
    return refuse('changed', 'The description changed since this panel loaded, so ProofLedger did not overwrite it. Press Check again and review the new fixed copy.');
  }
  if (!isPlainAdf(raw)) return refuse('formatted', COPY_FORMATTED_MESSAGE);
  const fixed = await svc.fixCopy({ text });
  if (fixed.empty || !fixed.text || !fixed.text.trim()) {
    return refuse('empty', 'Nothing would be left of the description after removing the flagged sentences. Rewrite it by hand.');
  }
  if (sameCopy(fixed.text, text)) return refuse('nothing', 'Nothing to fix in the description. ProofLedger left it as it is.');
  // The register may have changed since the panel showed the fixed copy: never write text the viewer did not see.
  if (expected !== undefined && expected !== null && !sameCopy(expected, fixed.text)) {
    return refuse('fix-changed', 'The fixed copy changed since you opened it, because the register changed. Press Check again and review it.');
  }
  await atl.setIssueDescriptionAsUser(issue.key || key, paragraphsAdf(fixed.text));
  const claims = [...new Set((fixed.changes || []).map((c) => c.claimKey).filter(Boolean))];
  try {
    await store.logEvent('COPY', 'copy:applied', {
      issueKey: issue.key || key, changes: (fixed.changes || []).length, claims: claims.join(', ') || null,
      statusBefore: fixed.statusBefore, statusAfter: fixed.statusAfter,
    }, actor);
  } catch (e) {
    // The description is already replaced; a failed audit write must not report the edit as failed.
    console.warn(`copy:applied audit event not saved for ${issue.key || key}: ${e && e.message}`);
  }
  return { applied: true, issueKey: issue.key || key, changes: (fixed.changes || []).length, statusAfter: fixed.statusAfter };
}

// The workflow gate's message: the blocked claims by key, and where to see the details.
export function gateErrorMessage(findings) {
  const blocked = (findings || []).filter((f) => f.status === 'BLOCKED');
  const keys = [...new Set(blocked.map((f) => f.claimKey).filter(Boolean))];
  const parts = keys.map((k) => `${k} (${blocked.find((f) => f.claimKey === k).verdict.replace(/_/g, ' ')})`);
  const loose = blocked.filter((f) => !f.claimKey);
  if (loose.length) parts.push(`${loose.length} unregistered claim${loose.length === 1 ? '' : 's'}`);
  const what = parts.length ? `: ${parts.join(', ')}` : '';
  return `ProofLedger blocked this transition because the copy uses claims that cannot be published${what}. Open the "Claims check" panel on this issue to see why and get fixed copy.`;
}

// ---------- UI resolvers ----------

const resolver = new Resolver();
const r = (name, fn) => resolver.define(name, async ({ payload, context }) => fn(payload || {}, context || {}, await app(context)));
// Writes: after the change, mirror the register to Confluence so the byline and Rovo there stay current.
const rw = (name, fn) => r(name, async (p, c, ctx) => {
  const out = await fn(p, c, ctx);
  await syncSnapshot().catch((e) => console.warn(`snapshot sync failed: ${e.message}`));
  return out;
});

r('getRegister', async (p, c, { store }) => ({ claims: await store.listClaims(), settings: await store.getSettings() }));
r('getClaim', async (p, c, { svc }) => ({ ...(await svc.getClaim(p.key)), me: actorOf(c) }));
rw('saveClaim', async (p, c, { svc }) => svc.updateClaim(p.claim, actorOf(c)));
rw('approveClaim', async (p, c, { svc }) => svc.approve(p.key, { approver: p.approver, note: p.note, expiresAt: p.expiresAt || undefined, actor: actorOf(c) }));
rw('requestApproval', async (p, c, { svc }) => svc.requestApproval(p.key, { note: p.note, actor: actorOf(c) }));
rw('rejectClaim', async (p, c, { svc }) => svc.reject(p.key, { note: p.note, actor: actorOf(c) }));
rw('proposeClaim', async (p, c, { svc }) => svc.propose({ text: p.text, evidenceUrl: p.evidenceUrl, category: p.category, channels: p.channels, rationale: p.rationale, actor: actorOf(c), requestApproval: true }));
r('getAudit', async (p, c, { svc }) => ({ events: await svc.auditLog({ claimKey: p.claimKey, limit: p.limit }), me: actorOf(c) }));
r('exportAudit', async (p, c, { svc }) => svc.exportAudit(actorOf(c)));
rw('retireClaim', async (p, c, { store }) => store.setStatus(p.key, 'retired', p.reason || 'retired', actorOf(c)));
// Bad input (no text) comes back as { error } so the page shows a message instead of a failed call.
r('check', async (p, c, { svc }) => {
  try { return await svc.check({ text: p.text, channel: p.channel }); } catch (e) { return { error: String((e && e.message) || e) }; }
});
r('fix', async (p, c, { svc }) => {
  try { return await svc.fixCopy({ text: p.text, channel: p.channel }); } catch (e) { return { error: String((e && e.message) || e) }; }
});
r('recordPublication', async (p, c, { svc }) => svc.recordPublication({ ...p, actor: actorOf(c) }));
r('getRecall', async (p, c, { svc }) => ({ items: await svc.recallBoard() }));
// Read-only search for copies of a claim that nobody recorded. Errors come back as a message.
r('blastRadius', async (p, c, { svc, remote }) => {
  if (remote) return { error: 'Searching for copies only works from ProofLedger in Jira.' };
  try {
    return await svc.blastRadius(p.claimKey);
  } catch (e) {
    console.warn(`blast radius failed: ${e && e.message}`);
    return { error: `Could not search for copies of ${p.claimKey || 'this claim'}: ${(e && e.message) || e}` };
  }
});
rw('recheckEvidence', async (p, c, { cascade }) => {
  const pageId = cleanPageId(p.pageId);
  if (!pageId) return { error: 'Give the evidence page id or URL to re-check.' };
  if (!cascade) return { error: 'Evidence can only be re-checked from the ProofLedger app in Jira.' };
  try {
    return await cascade.onPageUpdated(pageId);
  } catch (e) {
    return { error: `Could not re-check evidence page ${pageId}: ${e.message || e}` };
  }
});
// Evidence diff: the old quote against the closest sentence on the current page version. Read-only.
r('evidenceDiff', async (p, c, { svc }) => {
  try {
    return await svc.evidenceDiff(p.claimKey || p.key);
  } catch (e) {
    console.warn(`evidence diff failed: ${e && e.message}`);
    return { error: `Could not compare the evidence for ${p.claimKey || p.key || 'this claim'}: ${(e && e.message) || e}` };
  }
});
// Re-pin to a sentence on the current page and send the claim for approval. Never approves.
rw('repinEvidence', async (p, c, { svc, remote }) => {
  if (remote) return { error: 'Re-pinning only works from ProofLedger in Jira.' };
  return svc.repinEvidence(p.claimKey || p.key, { sentence: p.sentence, actor: actorOf(c) });
});
r('syncRegister', async () => syncSnapshot({ force: true }));
r('getSettings', async (p, c, { store, atl }) => ({ settings: await store.getSettings(), projects: await atl.listProjects().catch(() => []) }));
rw('saveSettings', async (p, c, { store, atl }) => saveSettingsAndLog(p.settings, actorOf(c), { store, atl }));

// Settings that change how claims are judged or approved are part of the audit trail.
export async function saveSettingsAndLog(settings, actor, { store, atl }) {
  const before = await store.getSettings();
  const saved = await store.saveSettings(settings);
  const changes = settingsChanges(before, saved);
  if (changes.length) {
    try {
      await store.logEvent('SETTINGS', 'settings:changed', { changes }, actor);
    } catch (e) {
      console.warn(`settings:changed audit event not saved: ${e && e.message}`);
    }
  }
  // The demo launch copy task needs a project: create it as soon as one is picked.
  if (saved.recallProjectKey && saved.recallProjectKey !== before.recallProjectKey
      && (await store.getClaim('CLM-26').catch(() => null))) {
    const key = await ensureDemoTask(store, atl);
    if (key) return { ...saved, demoTaskKey: key };
  }
  return saved;
}

// Keys whose value changed, with the old and new value. Internal bookkeeping (the demo task key) is left out.
const QUIET_SETTINGS = new Set(['demoTaskKey']);
export function settingsChanges(before, after) {
  const out = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    if (QUIET_SETTINGS.has(key)) continue;
    const from = before ? before[key] : undefined;
    const to = after ? after[key] : undefined;
    if (JSON.stringify(from === undefined ? null : from) !== JSON.stringify(to === undefined ? null : to)) {
      out.push({ key, from: from === undefined ? null : from, to: to === undefined ? null : to });
    }
  }
  return out;
}
rw('importFromPage', async (p, c, { svc }) => svc.importFromPage(String(p.pageId).replace(/\D/g, '') || p.pageId, actorOf(c)));
rw('loadDemo', async (p, c, { store, svc }) => {
  const existing = await store.listClaims();
  if (existing.length && !p.force) return { loaded: 0, message: 'Register is not empty.' };
  const loaded = await store.seed(demoClaims(new Date()), actorOf(c) || 'demo');
  // Seeding resets evidence pins, so restore the evidence page and pin the claims to it again.
  const evidence = await svc.seedEvidencePage(actorOf(c) || 'demo', { restore: true }).catch(() => null);
  return { loaded, pinned: evidence ? evidence.pinned : [] };
});
rw('seedEvidencePage', async (p, c, { svc }) => svc.seedEvidencePage(actorOf(c)));
// A Jira task holding the demo launch copy, so the Claims check panel and the workflow gate have
// something to judge. Created once in the recall project, then reset to the same copy each time.
export async function ensureDemoTask(store, atl) {
  const settings = await store.getSettings();
  if (!settings.recallProjectKey || !atl || !atl.createIssue) return null;
  const description = DEMO_COPY;
  try {
    if (settings.demoTaskKey && atl.updateIssue) {
      try {
        await atl.updateIssue(settings.demoTaskKey, { summary: DEMO_TASK_SUMMARY, description });
        return settings.demoTaskKey;
      } catch (e) { /* deleted or moved: create a new one */ }
    }
    const key = await atl.createIssue({
      projectKey: settings.recallProjectKey, issueType: 'Task', summary: DEMO_TASK_SUMMARY, description, labels: ['proofledger-demo'],
    });
    await store.saveSettings({ demoTaskKey: key });
    return key;
  } catch (e) {
    console.error('demo task', e);
    return null;
  }
}

// Demo reset for repeatable walkthroughs: demo register, restored evidence page, one sample publication.
rw('resetDemo', async (p, c, { store, svc, atl }) => {
  const actor = actorOf(c) || 'demo';
  const seeded = demoClaims(new Date());
  await store.seed(seeded, actor);
  // Claims added while trying the app (proposals, imports) go, so the demo starts from the same set.
  const keep = new Set(seeded.map((x) => x.key));
  for (const extra of (await store.listClaims()).filter((x) => !keep.has(x.key))) await store.deleteClaim(extra.key);
  await saveSettingsAndLog({ separationOfDuties: true }, actor, { store, atl });
  const cleared = await store.clearUsages();
  // Confluence may not be ready on a fresh site; the register still loads and the warning says why.
  let evidence = { page: null, pinned: [] }, warning = null;
  try { evidence = await svc.seedEvidencePage(actor, { restore: true }); } catch (e) {
    warning = `The evidence page could not be created in Confluence (${(e && e.message) || 'unknown error'}). Install ProofLedger on Confluence, then press Reset demo again.`;
  }
  const pub = await svc.recordPublication({
    text: 'Lumora Pay has a SOC 2 Type II report. Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+.',
    channel: 'web', url: 'https://lumora.example/security', title: 'Security page', actor,
  });
  const demoTask = await ensureDemoTask(store, atl);
  return { claims: seeded.length, cleared, page: evidence.page, pinned: evidence.pinned, publication: pub.claimKeys, demoTask, warning };
});
r('getOverview', async (p, c, { svc }) => svc.overview());
// Demo: remove a pinned sentence from the seeded evidence page and run the cascade now.
rw('simulateEvidenceChange', async (p, c, { svc, cascade }) => {
  if (!cascade) throw new Error('Run this from ProofLedger in Jira, where the register lives.');
  return svc.simulateEvidenceChange({ actor: actorOf(c), cascade });
});
r('checkPage', async (p, c, { svc }) => svc.checkPage(p.pageId));
// Jira issue panel: the issue's summary and description against the register.
r('checkIssue', async (p, c, { svc, atl }) => {
  const key = c.extension && c.extension.issue && (c.extension.issue.key || c.extension.issue.id);
  if (!key) return { error: 'Open an issue to check its copy.' };
  return buildIssueCheck(await atl.getIssue(key), svc);
});
// "Apply fixed copy": replaces the description, as the viewer, after re-checking it server-side.
r('applyFixedCopy', async (p, c, ctx) => {
  const key = c.extension && c.extension.issue && (c.extension.issue.key || c.extension.issue.id);
  try {
    return await applyFixedCopy({ key, hash: p.hash, expected: p.expected, actor: actorOf(c) }, ctx);
  } catch (e) {
    console.warn(`apply fixed copy failed: ${e && e.message}`);
    const msg = String((e && e.message) || '');
    const denied = Boolean(e) && (e.status === 401 || e.status === 403 || /failed: 40[13]\b/.test(msg) || (/failed: 400\b/.test(msg) && /description/i.test(msg)));
    return { applied: false, reason: denied ? 'denied' : 'failed', error: denied
      ? 'You cannot edit the description of this issue, so it was not changed.'
      : `Could not update the description: ${(e && e.message) || e}` };
  }
});

// Confluence "ProofLedger claim" macro: one claim, read from the register (or its snapshot in Confluence).
r('getClaimForMacro', async (p, c, { store }) => {
  const key = normalizeClaimKey(p.key);
  if (!key) return { key: null, claim: null };
  return { key, claim: macroClaim(await store.getClaim(key)) };
});

export const uiResolver = resolver.getDefinitions();

// ---------- Triggers ----------

export async function onPageUpdated(event) {
  const content = (event && (event.content || event.page)) || {};
  const id = content.id || (event && (event.contentId || event.pageId));
  console.log(`page-updated event: id=${id} keys=${Object.keys(event || {}).join(',')}`);
  if (!id) return;
  try {
    const { cascade, store } = await local();
    const version = content.version && content.version.number;
    const linked = await store.claimsByPage(String(id));
    console.log(`page ${id} v${version}: ${linked.length} linked claim(s) ${linked.map((c) => `${c.key}:${c.status}`).join(',')}`);
    const res = await cascade.onPageUpdated(String(id), { version });
    console.log(`page ${id} v${version} result: ${JSON.stringify(res)}`);
  } catch (e) {
    console.error(`page-updated failed: ${e && e.stack ? e.stack : e}`);
    throw e;
  }
}

// Evidence watcher (every 5 min, Jira installation). Confluence page events land in the Confluence
// installation, whose Forge storage is separate from the register, so the Jira side polls page versions.
export async function evidenceSweep() {
  const { cascade, store, atl } = await local();
  if (!(await store.listClaims()).length) return; // not the register's home installation
  // A failing evidence check must not stop the outbox and the Confluence mirror below.
  try {
    const res = await cascade.evidenceSweep();
    if (res.length) console.log(`evidence sweep: ${JSON.stringify(res)}`);
  } catch (e) {
    console.warn(`evidence sweep failed: ${e.message}`);
  }
  try {
    const pageId = await findRegisterPage(atl);
    if (pageId) {
      const items = await drainOutbox(atl, pageId);
      if (items.length) console.log(`outbox: ${JSON.stringify(await applyOutbox(items, store))}`);
    }
    const sync = await syncSnapshot();
    if (sync && sync.published) console.log(`register mirrored to Confluence page ${sync.pageId} (${sync.chunks} chunk(s))`);
  } catch (e) {
    console.warn(`register sync failed: ${e.message}`);
  }
}

export async function onPageRemoved(event) {
  const { cascade } = await local();
  const content = event && (event.content || event.page);
  if (content && content.id) await cascade.onPageRemoved(String(content.id));
}

async function versionName(event, atl) {
  const v = event && event.version;
  if (!v) return null;
  if (v.name) return v.name;
  if (v.id) { const full = await atl.getVersion(v.id).catch(() => null); return full && full.name; }
  return null;
}

export async function onVersionEvent(event) {
  const { cascade, atl, store } = await local();
  const name = await versionName(event, atl);
  const type = String((event && event.eventType) || '');
  console.log(`version event ${type}: name=${name} keys=${Object.keys((event && event.version) || {}).join(',')}`);
  if (!name || !(await store.listClaims()).length) return;
  if (type.includes('unreleased')) await cascade.onVersionUnreleased(name, 'un-released');
  else if (type.includes('deleted')) await cascade.onVersionUnreleased(name, 'deleted');
  else if (type.includes('archived')) await cascade.onVersionUnreleased(name, 'archived');
  else if (type.includes('released')) await cascade.onVersionReleased(name);
  await syncSnapshot().catch(() => null);
}

export async function dailySweep() {
  const { cascade } = await local();
  const expired = await cascade.expireSweep(new Date());
  if (expired.length) console.log(`expired: ${expired.join(', ')}`);
  const renewals = await cascade.renewalSweep(new Date());
  if (renewals.length) console.log(`renewal tasks: ${JSON.stringify(renewals)}`);
}

// ---------- Jira workflow validator: block publishing copy with BLOCKED claims ----------

export async function publishGate(args) {
  try {
    const { svc, atl } = await local();
    const key = args && args.issue && (args.issue.key || args.issue.id);
    if (!key) return { result: true };
    const res = await buildIssueCheck(await atl.getIssue(key), svc);
    if (!res.gateWouldBlock) return { result: true };
    return { result: false, errorMessage: gateErrorMessage(res.findings) };
  } catch (e) {
    console.error(e);
    // Fail open on platform errors so a ProofLedger outage never locks a workflow.
    return { result: true };
  }
}

// ---------- Confluence byline ----------

export async function bylineProps(payload, context) {
  try {
    const { svc } = await app(context, payload, payload && payload.context);
    const id = payload && payload.extension && payload.extension.content && payload.extension.content.id;
    if (!id) return { title: 'ProofLedger' };
    const r = await svc.checkPage(String(id));
    if (!r) return { title: 'ProofLedger' };
    if (r.managed) return { title: 'Maintained by ProofLedger', tooltip: 'ProofLedger writes this page; its wording is not checked' };
    if (r.evidenceFor.length) {
      return { title: `Evidence for ${r.evidenceFor.length} claim${r.evidenceFor.length > 1 ? 's' : ''}`, tooltip: 'Edits to quoted sentences will mark these claims stale' };
    }
    const n = r.result.findings.filter((f) => f.verdict !== 'APPROVED').length;
    return {
      title: `Claims: ${r.result.status}`,
      tooltip: r.result.status === 'PASS' ? 'All objective claims on this page are approved' : `${n} claim(s) need attention`,
    };
  } catch (e) {
    console.error(e);
    return { title: 'ProofLedger' };
  }
}
