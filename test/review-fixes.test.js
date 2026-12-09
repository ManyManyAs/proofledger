// Gate labels, pages ProofLedger writes itself, renewal tasks after a demo reset, re-approval credit.
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, createMemoryBackend } from '../src/store/store.js';
import { createService } from '../src/service.js';
import { createCascade } from '../src/cascade.js';
import { REGISTER_TITLE } from '../src/snapshot.js';
import { LUMORA_CLAIMS, demoClaims } from '../src/demo/lumora.js';
import { demoSetupMessage } from '../src/frontend/logic.js';

const DAY = 24 * 60 * 60 * 1000;

function fakeAtl(pages = {}) {
  return {
    issues: [],
    async getPage(id) { return pages[String(id)] || null; },
    async createIssue(f) { this.issues.push(f); return `REC-${this.issues.length}`; },
  };
}

let store; let atl; let svc; let cascade;
beforeEach(async () => {
  store = createStore(createMemoryBackend());
  atl = fakeAtl({
    10: { id: '10', title: REGISTER_TITLE, body: '<p>Lumora Pay is SOC 2 certified.</p>' },
    11: { id: '11', title: 'ProofLedger audit log 2026-12-09 05:00:00 UTC', body: '<p>Lumora Pay is SOC 2 certified.</p>' },
    12: { id: '12', title: 'Launch page', body: '<p>Lumora Pay is SOC 2 certified.</p>' },
  });
  svc = createService({ store, atl });
  cascade = createCascade({ store, atl });
  await store.seed(LUMORA_CLAIMS, 'seed');
});

describe('pages ProofLedger writes', () => {
  it('does not judge the register mirror or an audit export', async () => {
    for (const id of ['10', '11']) {
      const r = await svc.checkPage(id);
      expect(r.managed).toBe(true);
      expect(r.result.status).toBe('PASS');
    }
  });
  it('still judges ordinary pages', async () => {
    const r = await svc.checkPage('12');
    expect(r.managed).toBeUndefined();
    expect(r.result.status).toBe('BLOCKED');
  });
});

describe('renewal after a demo reset', () => {
  it('opens one renewal task even when a reset moves the expiry', async () => {
    await store.saveSettings({ recallProjectKey: 'MKT' });
    const now = new Date();
    await store.seed(demoClaims(now), 'demo');
    expect((await cascade.renewalSweep(now)).map((r) => r.claimKey)).toEqual(['CLM-16']);
    const later = new Date(now.getTime() + DAY);
    await store.seed(demoClaims(later), 'demo');
    expect(await cascade.renewalSweep(later)).toEqual([]);
    expect(atl.issues.length).toBe(1);
  });
});

describe('re-approval', () => {
  it('credits the person approving now, not the previous approver', async () => {
    const before = await store.getClaim('CLM-1');
    expect(before.approver).toBeTruthy();
    await store.saveClaim({ ...before, status: 'stale' }, 'system', 'status:stale', {});
    const c = await svc.approve('CLM-1', { actor: 'judge-account' });
    expect(c.approver).toBe('judge-account');
  });
});

describe('demo setup message', () => {
  it('reports a Confluence problem instead of claiming the page is ready', () => {
    const msg = demoSetupMessage({ claims: 26, pinned: [], demoTask: null, warning: 'The evidence page could not be created in Confluence (403).' });
    expect(msg).toContain('26 claims loaded, sample publication recorded.');
    expect(msg).toContain('could not be created');
    expect(msg).not.toContain('evidence page ready');
  });
});
