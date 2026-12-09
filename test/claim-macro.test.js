// "ProofLedger claim" Confluence macro: render state, key parsing and the getClaimForMacro resolver
// on both installations (Jira store and the Confluence snapshot).
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { macroState, macroClaim, normalizeClaimKey } from '../src/frontend/macro-logic.js';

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

// Fake Confluence: pages and content properties, shared by the Jira and Confluence sides.
fakes.atl = (() => {
  const pages = new Map();
  const props = new Map();
  let nextId = 9000;
  return {
    async firstSpace() { return { id: '77', key: 'LUM', name: 'Lumora' }; },
    async findPageByTitle(spaceId, title) { for (const p of pages.values()) if (p.title === title) return p.id; return null; },
    async createPage({ title, body }) { const id = String(nextId++); pages.set(id, { id, title, body, version: 1 }); return { id, title, version: 1 }; },
    async getPage(id) { return pages.get(String(id)) || null; },
    async updatePage({ id, body, version }) { const p = pages.get(String(id)); p.body = body; p.version = version; return p; },
    async getPageProperty(pageId, key) { return props.get(`${pageId}/${key}`) || null; },
    async setPageProperty(pageId, key, value) { props.set(`${pageId}/${key}`, { key, value: JSON.parse(JSON.stringify(value)) }); },
    async listProjects() { return []; },
  };
})();

const NOW = new Date('2026-12-09T12:00:00Z');

describe('normalizeClaimKey', () => {
  it('accepts the usual ways people type a key', () => {
    expect(normalizeClaimKey('CLM-7')).toBe('CLM-7');
    expect(normalizeClaimKey(' clm-7 ')).toBe('CLM-7');
    expect(normalizeClaimKey('clm 7')).toBe('CLM-7');
    expect(normalizeClaimKey('CLM7')).toBe('CLM-7');
    expect(normalizeClaimKey('7')).toBe('CLM-7');
    expect(normalizeClaimKey('CLM-007')).toBe('CLM-7');
  });

  it('rejects anything else', () => {
    for (const v of [null, undefined, '', '   ', 'SOC 2', 'CLM-', 'ABC-7', 'CLM-7; drop']) expect(normalizeClaimKey(v)).toBeNull();
  });
});

describe('macroState', () => {
  const approved = { key: 'CLM-1', canonical: 'Lumora Pay has a SOC 2 Type II report', status: 'approved', expiresAt: '2027-09-30T00:00:00Z' };

  it('asks for a key when none is configured', () => {
    expect(macroState(null, NOW, null).kind).toBe('unset');
    expect(macroState(null, NOW, '  ').kind).toBe('unset');
  });

  it('shows the wording and a subtle line for an approved, in-date claim', () => {
    expect(macroState(approved, NOW, 'CLM-1')).toEqual({
      kind: 'ok', key: 'CLM-1', wording: 'Lumora Pay has a SOC 2 Type II report', line: 'Approved claim CLM-1',
    });
    expect(macroState({ ...approved, expiresAt: null }, NOW).kind).toBe('ok');
  });

  it('breaks when the claim is missing from the register', () => {
    const s = macroState(null, NOW, 'clm 99');
    expect(s.kind).toBe('broken');
    expect(s.title).toBe('This claim can no longer be used');
    expect(s.reason).toBe('CLM-99 is not in the claims register.');
    expect(s.wording).toBeNull();
  });

  it('breaks with the evidence reason when the claim is stale', () => {
    const s = macroState({ ...approved, status: 'stale', evidence: { staleReason: 'quoted sentence removed from the evidence page' } }, NOW);
    expect(s.kind).toBe('broken');
    expect(s.reason).toBe('The evidence behind CLM-1 changed: quoted sentence removed from the evidence page.');
    expect(s.wording).toBe(approved.canonical);
    expect(macroState({ ...approved, status: 'stale', staleReason: 'page deleted.' }, NOW).reason).toBe('The evidence behind CLM-1 changed: page deleted.');
    expect(macroState({ ...approved, status: 'stale' }, NOW).reason).toBe('The evidence behind CLM-1 changed.');
  });

  it('breaks when expired, by status or by date even before the daily sweep runs', () => {
    expect(macroState({ ...approved, status: 'expired', expiresAt: '2026-11-01T00:00:00Z' }, NOW).reason).toBe('CLM-1 expired on 2026-11-01.');
    expect(macroState({ ...approved, status: 'expired', expiresAt: null }, NOW).reason).toBe('CLM-1 has expired.');
    const past = macroState({ ...approved, expiresAt: '2026-12-09T11:59:00Z' }, NOW);
    expect(past.kind).toBe('broken');
    expect(past.reason).toBe('CLM-1 expired on 2026-12-09.');
    expect(macroState(approved, '2027-10-01T00:00:00Z').kind).toBe('broken');
  });

  it('breaks for retired and unapproved claims', () => {
    expect(macroState({ ...approved, status: 'retired' }, NOW).reason).toBe('CLM-1 was retired from the register.');
    expect(macroState({ ...approved, status: 'pending' }, NOW).reason).toBe('CLM-1 is not approved yet.');
    expect(macroState({ ...approved, status: 'draft' }, NOW).kind).toBe('broken');
  });

  it('macroClaim keeps only what the page needs', () => {
    expect(macroClaim(null)).toBeNull();
    expect(macroClaim({ ...approved, approver: 'Dana', aliases: ['x'], evidence: { quote: 'q', staleReason: 'r' } })).toEqual({
      key: 'CLM-1', canonical: approved.canonical, status: 'approved', expiresAt: approved.expiresAt, staleReason: 'r',
    });
  });

  it('macro copy uses no em or en dashes', () => {
    for (const f of ['src/frontend/macro-logic.js', 'src/frontend/claim-macro.jsx']) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/[\u2013\u2014]/);
    }
  });
});

describe('getClaimForMacro resolver', () => {
  let call;
  const jira = { accountId: 'judge-account-0000000001', installContext: 'ari:cloud:jira::site/abc' };
  const confluence = { accountId: 'judge-account-0000000001', installContext: 'ari:cloud:confluence::site/abc' };

  beforeAll(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { uiResolver } = await import('../src/index.js');
    call = (name, payload, context) => uiResolver[name]({ payload, context });
    await call('loadDemo', {}, jira); // seeds the register and mirrors it to the fake Confluence page
  });

  it('returns an empty answer for a key that does not parse', async () => {
    expect(await call('getClaimForMacro', { key: 'nonsense' }, jira)).toEqual({ key: null, claim: null });
    expect(await call('getClaimForMacro', {}, confluence)).toEqual({ key: null, claim: null });
  });

  it('reads the claim from the Jira register', async () => {
    const r = await call('getClaimForMacro', { key: 'clm-1' }, jira);
    expect(r.key).toBe('CLM-1');
    expect(r.claim).toMatchObject({ key: 'CLM-1', status: 'approved' });
    expect(Object.keys(r.claim).sort()).toEqual(['canonical', 'expiresAt', 'key', 'staleReason', 'status']);
    expect(macroState(r.claim, new Date(), 'clm-1').kind).toBe('ok');
  });

  it('reads the claim from the Confluence snapshot, and breaks after the register changes', async () => {
    const before = await call('getClaimForMacro', { key: 'CLM-1' }, confluence);
    expect(macroState(before.claim, new Date()).kind).toBe('ok');
    await call('retireClaim', { key: 'CLM-1', reason: 'test' }, jira); // write mirrors the snapshot again
    const after = await call('getClaimForMacro', { key: 'CLM-1' }, confluence);
    expect(after.claim.status).toBe('retired');
    expect(macroState(after.claim, new Date()).kind).toBe('broken');
  });

  it('reports a missing claim on the Confluence side', async () => {
    const r = await call('getClaimForMacro', { key: 'CLM-999' }, confluence);
    expect(r).toEqual({ key: 'CLM-999', claim: null });
    expect(macroState(r.claim, new Date(), 'CLM-999').reason).toBe('CLM-999 is not in the claims register.');
  });
});
