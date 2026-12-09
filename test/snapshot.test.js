import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, createMemoryBackend } from '../src/store/store.js';
import { createService } from '../src/service.js';
import {
  publishSnapshot, readSnapshot, createSnapshotStore, drainOutbox, applyOutbox, findRegisterPage, REGISTER_TITLE,
} from '../src/snapshot.js';
import { LUMORA_CLAIMS, DEMO_NOW } from '../src/demo/lumora.js';

// Fake Confluence with pages and content properties (shared between the "Jira" and "Confluence" sides).
function fakeConfluence() {
  const pages = new Map();
  const props = new Map();
  let nextId = 5000;
  let propId = 1;
  return {
    pages, props,
    async firstSpace() { return { id: '77', key: 'LUM', name: 'Lumora' }; },
    async findPageByTitle(spaceId, title) { for (const p of pages.values()) if (p.title === title) return p.id; return null; },
    async createPage({ title, body }) { const id = String(nextId++); pages.set(id, { id, title, body, version: 1 }); return { id, title, version: 1 }; },
    async getPage(id) { return pages.get(String(id)) || null; },
    async updatePage({ id, body, version }) { const p = pages.get(String(id)); p.body = body; p.version = version; return p; },
    async getPageProperty(pageId, key) { return props.get(`${pageId}/${key}`) || null; },
    async setPageProperty(pageId, key, value) {
      const k = `${pageId}/${key}`;
      const cur = props.get(k);
      const size = JSON.stringify(value).length;
      if (size > 32000) throw new Error(`property too large: ${size}`);
      props.set(k, { id: cur ? cur.id : String(propId++), key, value: JSON.parse(JSON.stringify(value)), version: cur ? cur.version + 1 : 1 });
    },
  };
}

let jiraStore; let conf; let memoVal; const memo = { get: async () => memoVal, set: async (v) => { memoVal = v; } };
beforeEach(async () => {
  jiraStore = createStore(createMemoryBackend());
  await jiraStore.seed(LUMORA_CLAIMS.map((c) => (c.key === 'CLM-1' ? { ...c, evidence: { ...c.evidence, pageId: '1001' } } : c)));
  conf = fakeConfluence();
  memoVal = undefined;
});

describe('register snapshot bridge', () => {
  it('publishes a register page with chunked properties, and skips when unchanged', async () => {
    const r1 = await publishSnapshot({ atl: conf, store: jiraStore, memo });
    expect(r1.published).toBe(true);
    expect(conf.pages.get(r1.pageId).title).toBe(REGISTER_TITLE);
    expect(conf.pages.get(r1.pageId).body).toMatch(/CLM-1/);
    const r2 = await publishSnapshot({ atl: conf, store: jiraStore, memo });
    expect(r2.published).toBe(false);
    await jiraStore.setStatus('CLM-2', 'stale', 'test', 'me');
    const r3 = await publishSnapshot({ atl: conf, store: jiraStore, memo });
    expect(r3.published).toBe(true);
  });

  it('Confluence-side service gives the same verdicts as the Jira side', async () => {
    await publishSnapshot({ atl: conf, store: jiraStore, memo });
    const snap = await readSnapshot(conf);
    expect(snap.claims.length).toBe(25);
    const remote = createService({ store: createSnapshotStore(snap, { atl: conf }), atl: conf });
    const home = createService({ store: jiraStore, atl: conf });
    const text = 'Lumora Pay is SOC 2 certified. Real-time FX hedging is now available. We never sell customer data.';
    const a = await remote.check({ text, now: DEMO_NOW });
    const b = await home.check({ text, now: DEMO_NOW });
    expect(a.status).toBe(b.status);
    expect(a.findings.map((f) => f.verdict)).toEqual(b.findings.map((f) => f.verdict));
    expect((await createSnapshotStore(snap).claimsByPage('1001')).map((c) => c.key)).toEqual(['CLM-1']);
  });

  it('Confluence-side writes go through the outbox and land in the Jira register', async () => {
    await publishSnapshot({ atl: conf, store: jiraStore, memo });
    const snap = await readSnapshot(conf);
    const remote = createService({ store: createSnapshotStore(snap, { atl: conf }), atl: conf });
    const p = await remote.propose({ text: 'Lumora Pay supports Apple Pay in 12 countries', actor: 'u1' });
    expect(p.status).toBe('queued');
    const rec = await remote.recordPublication({ text: 'Lumora Pay has a SOC 2 Type II report.', channel: 'web', url: 'https://x', title: 'Blog' });
    expect(rec.recorded).toBe(true);
    const pageId = await findRegisterPage(conf);
    const items = await drainOutbox(conf, pageId);
    expect(items.map((i) => i.type)).toEqual(['propose', 'publication']);
    const applied = await applyOutbox(items, jiraStore);
    expect(applied[0].claimKey).toBe('CLM-26');
    expect((await jiraStore.getClaim('CLM-26')).status).toBe('draft');
    expect((await jiraStore.usages('CLM-1')).length).toBe(1);
    expect(await drainOutbox(conf, pageId)).toEqual([]);
  });

  it('retired claims and number rules reach the Confluence side, so verdicts match', async () => {
    await jiraStore.setStatus('CLM-8', 'retired', 'SLA withdrawn', 'me');
    await publishSnapshot({ atl: conf, store: jiraStore, memo });
    const snap = await readSnapshot(conf);
    expect(snap.claims.find((c) => c.key === 'CLM-8').status).toBe('retired');
    expect(snap.claims.find((c) => c.key === 'CLM-9').numbers).toEqual(LUMORA_CLAIMS.find((c) => c.key === 'CLM-9').numbers);
    expect(conf.pages.get(snap.pageId).body).not.toMatch(/CLM-8/);
    const remote = createService({ store: createSnapshotStore(snap, { atl: conf }), atl: conf });
    const home = createService({ store: jiraStore, atl: conf });
    for (const text of ['The Lumora Pay API has a 99.95% uptime SLA.', 'Instant payouts arrive in under 10 minutes for supported banks.']) {
      const a = await remote.check({ text, now: DEMO_NOW });
      const b = await home.check({ text, now: DEMO_NOW });
      expect(a.status).toBe(b.status);
      expect(a.findings.map((f) => f.verdict)).toEqual(b.findings.map((f) => f.verdict));
    }
    expect((await remote.check({ text: 'The Lumora Pay API has a 99.95% uptime SLA.', now: DEMO_NOW })).status).toBe('BLOCKED');
  });

  it('snapshot store accepts any case in keys and filters', async () => {
    await publishSnapshot({ atl: conf, store: jiraStore, memo });
    const st = createSnapshotStore(await readSnapshot(conf));
    expect((await st.getClaim('clm-1')).key).toBe('CLM-1');
    expect((await st.listClaims({ status: 'STALE' })).map((c) => c.key)).toEqual(['CLM-4', 'CLM-13']);
  });
});
