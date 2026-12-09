// Cross-installation bridge.
// Forge storage is per installation: the register lives in the Jira installation, while Confluence
// modules (byline, Rovo in Confluence) run in the Confluence installation with empty storage.
// The Jira side publishes a snapshot of the register as content properties on a "ProofLedger Register"
// page; the Confluence side reads it and queues writes (proposals, publications) in an outbox property
// that the Jira side drains on its 5-minute sweep.

export const REGISTER_TITLE = 'ProofLedger Register';
const SNAP_KEY = 'proofledger-register';
const OUTBOX_KEY = 'proofledger-outbox';
const CHUNK = 24000; // stay well below the content property size limit

// Everything the engine reads, so the Confluence side gives the same verdicts as Jira.
const CLAIM_FIELDS = ['key', 'canonical', 'status', 'category', 'aliases', 'prohibitedVariants', 'requiredQualifier',
  'numbers', 'entities', 'channels', 'expiresAt', 'approver', 'owner', 'evidence', 'updatedAt'];

export function buildSnapshot(claims, settings) {
  // Retired claims stay in: copy that still uses their wording must be blocked on both sides.
  const slim = claims.map((c) => {
    const o = {};
    for (const f of CLAIM_FIELDS) if (c[f] !== undefined && c[f] !== null) o[f] = c[f];
    return o;
  });
  return {
    claims: slim,
    settings: { channels: settings.channels, blockOnUnregistered: !!settings.blockOnUnregistered, customTerms: settings.customTerms || [], brandTerms: settings.brandTerms || [] },
  };
}

export function hashOf(obj) {
  const s = JSON.stringify(obj);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}:${h >>> 0}`;
}

function escapeHtml(t) {
  return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function registerPageBody(snapshot, at) {
  const rows = snapshot.claims
    .filter((c) => ['approved', 'stale', 'expired'].includes(c.status))
    .map((c) => `<tr><td>${escapeHtml(c.key)}</td><td>${escapeHtml(c.canonical)}${c.requiredQualifier ? ` <em>(must include: ${escapeHtml(c.requiredQualifier)})</em>` : ''}</td><td>${escapeHtml(c.status)}</td><td>${escapeHtml((c.channels && c.channels.length) ? c.channels.join(', ') : 'any')}</td><td>${escapeHtml(c.expiresAt ? String(c.expiresAt).slice(0, 10) : '')}</td></tr>`)
    .join('');
  return `<p>This page is maintained by ProofLedger. It mirrors the approved claims register kept in Jira (ProofLedger app). Do not edit it by hand: changes are overwritten. Last sync: ${escapeHtml(at)}.</p>`
    + `<table><tbody><tr><th>Key</th><th>Approved wording</th><th>Status</th><th>Channels</th><th>Expires</th></tr>${rows}</tbody></table>`;
}

// Locate (optionally create) the register page in the first global space.
export async function findRegisterPage(atl, { create = false } = {}) {
  const space = await atl.firstSpace();
  if (!space) return null;
  let id = await atl.findPageByTitle(space.id, REGISTER_TITLE);
  if (!id && create) {
    const page = await atl.createPage({ spaceId: space.id, title: REGISTER_TITLE, body: '<p>ProofLedger register (syncing...)</p>' });
    id = page.id;
  }
  return id ? String(id) : null;
}

// Jira side: publish the snapshot when it changed. `memo` is { get(), set(v) } over local storage.
export async function publishSnapshot({ atl, store, memo, force = false, now = new Date() }) {
  const snapshot = buildSnapshot(await store.listClaims(), await store.getSettings());
  const hash = hashOf(snapshot);
  const prev = await memo.get();
  if (!force && prev && prev.hash === hash && prev.pageId) return { pageId: prev.pageId, published: false };
  const pageId = (prev && prev.pageId && await atl.getPage(prev.pageId) ? prev.pageId : null) || await findRegisterPage(atl, { create: true });
  const at = now.toISOString();
  const json = JSON.stringify({ v: 1, at, ...snapshot });
  const chunks = [];
  for (let i = 0; i < json.length; i += CHUNK) chunks.push(json.slice(i, i + CHUNK));
  for (let i = 0; i < chunks.length; i++) await atl.setPageProperty(pageId, `${SNAP_KEY}-${i}`, chunks[i]);
  await atl.setPageProperty(pageId, SNAP_KEY, { chunks: chunks.length, at, hash });
  const page = await atl.getPage(pageId);
  await atl.updatePage({ id: pageId, title: REGISTER_TITLE, version: (page && page.version ? page.version : 1) + 1, body: registerPageBody(snapshot, at) }).catch(() => null);
  await memo.set({ hash, pageId, at });
  return { pageId, published: true, chunks: chunks.length };
}

// Confluence side: read the snapshot back.
export async function readSnapshot(atl) {
  const pageId = await findRegisterPage(atl);
  if (!pageId) return null;
  const head = await atl.getPageProperty(pageId, SNAP_KEY);
  if (!head || !head.value || !head.value.chunks) return null;
  let json = '';
  for (let i = 0; i < head.value.chunks; i++) {
    const part = await atl.getPageProperty(pageId, `${SNAP_KEY}-${i}`);
    if (!part) return null;
    json += part.value;
  }
  return { pageId, ...JSON.parse(json) };
}

export async function enqueue(atl, pageId, item) {
  const cur = await atl.getPageProperty(pageId, OUTBOX_KEY);
  const items = cur && Array.isArray(cur.value) ? cur.value : [];
  items.push({ ...item, at: new Date().toISOString() });
  await atl.setPageProperty(pageId, OUTBOX_KEY, items.slice(-50));
  return items.length;
}

// Jira side: take queued writes and clear the outbox.
export async function drainOutbox(atl, pageId) {
  const cur = await atl.getPageProperty(pageId, OUTBOX_KEY);
  const items = cur && Array.isArray(cur.value) ? cur.value : [];
  if (items.length) await atl.setPageProperty(pageId, OUTBOX_KEY, []);
  return items;
}

// A read-only store over a snapshot, with writes queued to the outbox. Implements the subset of the
// store API that the service uses.
export function createSnapshotStore(snapshot, { atl } = {}) {
  const claims = (snapshot && snapshot.claims) || [];
  const settings = (snapshot && snapshot.settings) || {};
  const pageId = snapshot && snapshot.pageId;
  return {
    readOnly: true,
    async listClaims({ status, category } = {}) {
      const st = status ? String(status).trim().toLowerCase() : null;
      const cat = category ? String(category).trim().toLowerCase() : null;
      return claims.filter((c) => (!st || c.status === st) && (!cat || c.category === cat)).map((c) => ({ ...c }));
    },
    async getClaim(key) {
      const k = String(key || '').trim().toUpperCase();
      const c = claims.find((x) => x.key === k);
      return c ? { ...c } : null;
    },
    async claimsByPage(id) { return claims.filter((c) => c.evidence && String(c.evidence.pageId) === String(id)); },
    async claimsByJiraVersion(name) { return claims.filter((c) => c.evidence && c.evidence.jiraVersion === name); },
    async events() { return []; },
    async allEvents() { return []; },
    async logEvent() { return null; },
    async usages() { return []; },
    async getSettings() { return { blockOnUnregistered: false, customTerms: [], ...settings }; },
    async saveClaim(claim, actor) {
      if (!pageId || !atl) throw new Error('ProofLedger register is not synced to Confluence yet');
      await enqueue(atl, pageId, { type: 'propose', claim, actor: actor || null });
      return { ...claim, key: 'queued' };
    },
    async recordUsage(usage) {
      if (!pageId || !atl) throw new Error('ProofLedger register is not synced to Confluence yet');
      await enqueue(atl, pageId, { type: 'publication', usage });
      return usage.claimKeys.map((k) => ({ claimKey: k }));
    },
  };
}

// Jira side: apply queued writes against the real store.
export async function applyOutbox(items, store) {
  const out = [];
  for (const it of items) {
    if (it.type === 'propose' && it.claim) {
      const c = await store.saveClaim({ ...it.claim, key: undefined, status: 'draft' }, it.actor, 'proposed', { via: 'confluence' });
      out.push({ type: 'propose', claimKey: c.key });
    } else if (it.type === 'publication' && it.usage) {
      const rows = await store.recordUsage(it.usage);
      out.push({ type: 'publication', usages: rows.length });
    }
  }
  return out;
}
