// Forge entry points: MCP / Rovo actions, UI resolvers, triggers, workflow validator, byline.
import * as ResolverModule from '@forge/resolver';

// @forge/resolver is CommonJS with `exports.default`; under ESM bundling the default import can be the
// whole module object, so unwrap it explicitly.
const Resolver = (ResolverModule.default && ResolverModule.default.default) || ResolverModule.default || ResolverModule;
import { createStore, createKvsBackend } from './store/store.js';
import { createService, cleanPageId } from './service.js';
import { createCascade } from './cascade.js';
import { createAtlassian, adfToText } from './atlassian.js';
import { demoClaims } from './demo/lumora.js';
import { macroClaim, normalizeClaimKey } from './frontend/macro-logic.js';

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

export const fixCopyAction = action(async (p, c, { svc }) => svc.fixCopy({ text: p.text, channel: p.channel, extractedClaims: p.extracted_claims }));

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

export const proposeClaimAction = action(async (p, c, { svc }) => svc.propose({
  text: p.text, evidenceUrl: p.evidence_url, category: p.category, channels: p.channels, rationale: p.rationale, actor: actorOf(c),
}));

export const recordPublicationAction = action(async (p, c, { svc }) => svc.recordPublication({
  text: p.text, channel: p.channel, url: p.url, title: p.title, actor: actorOf(c),
}));

export const getClaimsKitAction = action(async (p, c, { svc }) => svc.claimsKit({ channel: p.channel, topic: p.topic }));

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
r('check', async (p, c, { svc }) => svc.check({ text: p.text, channel: p.channel }));
r('fix', async (p, c, { svc }) => svc.fixCopy({ text: p.text, channel: p.channel }));
r('recordPublication', async (p, c, { svc }) => svc.recordPublication({ ...p, actor: actorOf(c) }));
r('getRecall', async (p, c, { svc }) => ({ items: await svc.recallBoard() }));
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
r('syncRegister', async () => syncSnapshot({ force: true }));
r('getSettings', async (p, c, { store, atl }) => ({ settings: await store.getSettings(), projects: await atl.listProjects().catch(() => []) }));
rw('saveSettings', async (p, c, { store }) => store.saveSettings(p.settings));
rw('importFromPage', async (p, c, { svc }) => svc.importFromPage(String(p.pageId).replace(/\D/g, '') || p.pageId, actorOf(c)));
rw('loadDemo', async (p, c, { store }) => {
  const existing = await store.listClaims();
  if (existing.length && !p.force) return { loaded: 0, message: 'Register is not empty.' };
  return { loaded: await store.seed(demoClaims(new Date()), actorOf(c) || 'demo') };
});
rw('seedEvidencePage', async (p, c, { svc }) => svc.seedEvidencePage(actorOf(c)));
// Demo reset for repeatable walkthroughs: demo register, restored evidence page, one sample publication.
rw('resetDemo', async (p, c, { store, svc }) => {
  const actor = actorOf(c) || 'demo';
  const seeded = demoClaims(new Date());
  await store.seed(seeded, actor);
  // Claims added while trying the app (proposals, imports) go, so the demo starts from the same set.
  const keep = new Set(seeded.map((x) => x.key));
  for (const extra of (await store.listClaims()).filter((x) => !keep.has(x.key))) await store.deleteClaim(extra.key);
  await store.saveSettings({ separationOfDuties: true });
  const cleared = await store.clearUsages();
  const evidence = await svc.seedEvidencePage(actor, { restore: true });
  const pub = await svc.recordPublication({
    text: 'Lumora Pay has a SOC 2 Type II report. Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+.',
    channel: 'web', url: 'https://lumora.example/security', title: 'Security page', actor,
  });
  return { claims: seeded.length, cleared, page: evidence.page, pinned: evidence.pinned, publication: pub.claimKeys };
});
r('getOverview', async (p, c, { svc }) => svc.overview());
// Demo: remove a pinned sentence from the seeded evidence page and run the cascade now.
rw('simulateEvidenceChange', async (p, c, { svc, cascade }) => {
  if (!cascade) throw new Error('Run this from ProofLedger in Jira, where the register lives.');
  return svc.simulateEvidenceChange({ actor: actorOf(c), cascade });
});
r('checkPage', async (p, c, { svc }) => svc.checkPage(p.pageId));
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
    const issue = await atl.getIssue(key);
    const text = [issue.fields.summary, adfToText(issue.fields.description)].filter(Boolean).join('\n');
    const res = await svc.check({ text });
    if (res.status !== 'BLOCKED') return { result: true };
    const bad = res.findings.filter((f) => f.status === 'BLOCKED').slice(0, 3)
      .map((f) => `${f.verdict}${f.claimKey ? ` ${f.claimKey}` : ''}: "${f.text.slice(0, 80)}"`).join('; ');
    return { result: false, errorMessage: `ProofLedger blocked this transition. ${bad}. Open ProofLedger > Check to fix the copy.` };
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
