// UI resolvers in src/index.js, with Forge storage and REST replaced by in-memory fakes.
import { describe, it, expect, vi, beforeAll } from 'vitest';

const fakes = vi.hoisted(() => ({ atl: null }));

vi.mock('@forge/resolver', () => ({
  default: class {
    constructor() { this.defs = {}; }
    define(name, fn) { this.defs[name] = fn; }
    getDefinitions() { return this.defs; }
  },
}));

vi.mock('../src/store/store.js', async (importOriginal) => {
  const orig = await importOriginal();
  const backend = orig.createMemoryBackend();
  return { ...orig, createKvsBackend: async () => backend };
});

vi.mock('../src/atlassian.js', () => ({
  createAtlassian: () => fakes.atl,
  adfToText: () => '',
}));

fakes.atl = {
  failing: new Set(),
  async getPage(id) {
    if (this.failing.has(String(id))) throw new Error(`cannot read page ${id} (403)`);
    return null;
  },
  async firstSpace() { return null; },
  async listProjects() { return []; },
};

const { uiResolver, proposeClaimAction, checkCopyAction, fixCopyAction, settingsChanges } = await import('../src/index.js');
const context = { accountId: 'judge-account-0000000001', installContext: 'ari:cloud:jira::site/abc' };
const call = (name, payload = {}) => uiResolver[name]({ payload, context });

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await call('loadDemo');
});

describe('UI resolvers', () => {
  it('has no generic setStatus: status changes go through approve, reject and retire', () => {
    expect(uiResolver.setStatus).toBeUndefined();
    expect(typeof uiResolver.approveClaim).toBe('function');
    expect(typeof uiResolver.retireClaim).toBe('function');
  });

  it('approveClaim passes a new expiry through for an expired claim', async () => {
    await expect(call('approveClaim', { key: 'CLM-14' })).rejects.toThrow(/Set a new expiry/);
    const c = await call('approveClaim', { key: 'CLM-14', expiresAt: '2030-06-30', note: 'New offsets report' });
    expect(c.status).toBe('approved');
    expect(c.expiresAt).toBe('2030-06-30T00:00:00Z');
  });

  it('recheckEvidence returns a readable error instead of throwing', async () => {
    const prev = (await call('getClaim', { key: 'CLM-2' })).claim;
    const saved = await call('saveClaim', { claim: { key: 'CLM-2', evidence: { ...prev.evidence, pageId: 'https://x.atlassian.net/wiki/spaces/LUM/pages/4242/Facts' } } });
    expect(saved.evidence.pageId).toBe('4242');
    fakes.atl.failing.add('4242');
    const r = await call('recheckEvidence', { pageId: 'https://x.atlassian.net/wiki/spaces/LUM/pages/4242/Facts' });
    expect(r.error).toMatch(/Could not re-check evidence page 4242: .*403/);
    expect((await call('recheckEvidence', {})).error).toMatch(/page id/);
  });
});

describe('settings changes are audited', () => {
  it('logs separationOfDuties and blockOnUnregistered with old and new values', async () => {
    await call('saveSettings', { settings: { separationOfDuties: false, blockOnUnregistered: true } });
    const { events } = await call('getAudit', { limit: 5 });
    const row = events.find((e) => e.type === 'settings:changed');
    expect(row.claimKey).toBe('SETTINGS');
    expect(row.actor).toBe('judge-account-0000000001');
    expect(row.detail).toMatch(/separationOfDuties on -> off/);
    expect(row.detail).toMatch(/blockOnUnregistered off -> on/);
    await call('saveSettings', { settings: { separationOfDuties: true, blockOnUnregistered: false } });
  });

  it('saving the same settings again logs nothing', async () => {
    const n = (await call('getAudit', { limit: 500 })).events.filter((e) => e.type === 'settings:changed').length;
    await call('saveSettings', { settings: { separationOfDuties: true } });
    expect((await call('getAudit', { limit: 500 })).events.filter((e) => e.type === 'settings:changed').length).toBe(n);
  });

  it('settingsChanges skips internal keys', () => {
    expect(settingsChanges({ a: 1, demoTaskKey: 'X-1' }, { a: 2, demoTaskKey: 'X-2', b: [] })).toEqual([{ key: 'a', from: 1, to: 2 }, { key: 'b', from: null, to: [] }]);
  });
});

describe('agent and UI errors', () => {
  it('check and fix without text answer with an error message', async () => {
    expect((await call('check', { text: '' })).error).toBe('text is required');
    expect((await call('fix', {})).error).toBe('text is required');
    expect((await checkCopyAction({ text: 'null' }, context)).status).toBeTruthy();
    expect((await checkCopyAction({}, context)).error).toBe('text is required');
  });

  it('fix-copy action returns no text and says to rewrite by hand when nothing is left', async () => {
    const r = await fixCopyAction({ text: 'Real-time FX hedging is now available.' }, context);
    expect(r.empty).toBe(true);
    expect(r.text).toBeNull();
    expect(r.instruction).toMatch(/rewrite it by hand/);
  });

  it('propose-claim refuses prohibited wording with the reason and approved wording', async () => {
    const r = await proposeClaimAction({ text: 'Lumora Pay is SOC 2 certified', evidence_url: 'https://e.example/x' }, context);
    expect(r).toMatchObject({ created: false, prohibitedBy: 'CLM-1' });
    expect(r.message).toMatch(/Not proposed/);
    const ui = await call('proposeClaim', { text: 'Lumora Pay is SOC 2 certified', evidenceUrl: 'https://e.example/x' });
    expect(ui.created).toBe(false);
    expect(ui.message).toContain(ui.suggestedText);
  });
});
