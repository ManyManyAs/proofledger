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

const { uiResolver } = await import('../src/index.js');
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
