// Blast radius: searching Confluence and Jira for copies of a claim that nobody recorded.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@forge/resolver', () => ({
  default: class {
    constructor() { this.defs = {}; }
    define(name, fn) { this.defs[name] = fn; }
    getDefinitions() { return this.defs; }
  },
}));

const fakes = vi.hoisted(() => ({ atl: null }));
vi.mock('../src/store/store.js', async (importOriginal) => {
  const orig = await importOriginal();
  const backend = orig.createMemoryBackend();
  return { ...orig, createKvsBackend: async () => backend };
});
vi.mock('../src/atlassian.js', async (importOriginal) => {
  const orig = await importOriginal();
  return { ...orig, createAtlassian: () => fakes.atl };
});

import { createStore, createMemoryBackend } from '../src/store/store.js';
import { createService } from '../src/service.js';
import { createCascade } from '../src/cascade.js';
import {
  searchPhrases, cleanPhrase, confluenceTextCql, jiraTextJql, findBlastRadius, recordedUsage, unrecordedCopyLines,
} from '../src/blast.js';
import { blastRadiusSummary } from '../src/frontend/logic.js';
import { LUMORA_CLAIMS } from '../src/demo/lumora.js';

const DASHES = /[\u2013\u2014]/;

function fakeAtl({ pages = [], issues = [], failConfluence = false, failJira = false } = {}) {
  const calls = { confluence: [], jira: [] };
  return {
    calls,
    created: [],
    async getPage() { return null; },
    async createIssue(f) { this.created.push(f); return `REC-${this.created.length}`; },
    async searchConfluenceText(phrases, opts) {
      calls.confluence.push({ phrases, opts });
      if (failConfluence) throw new Error('Confluence text search failed: 403 scope does not match');
      return pages;
    },
    async searchJiraText(phrases, opts) {
      calls.jira.push({ phrases, opts });
      if (failJira) throw new Error('Jira text search failed: 400 bad JQL');
      return issues;
    },
  };
}

const CLM1 = LUMORA_CLAIMS.find((c) => c.key === 'CLM-1');
const PINNED = { ...CLM1, status: 'stale', evidence: { ...CLM1.evidence, pageId: '1001' } };

const PAGES = [
  { id: '1001', title: 'Lumora Pay: Security & Compliance Facts', url: '/wiki/spaces/LUM/pages/1001/Facts', excerpt: 'SOC 2 Type II report' },
  { id: '2001', title: 'ProofLedger Register', url: '/wiki/spaces/LUM/pages/2001', excerpt: 'Lumora Pay has a SOC 2 Type II report' },
  { id: '2002', title: 'ProofLedger audit log 2026-12-01 10:00:00 UTC', url: '/wiki/spaces/LUM/pages/2002', excerpt: 'SOC 2 certified' },
  { id: '3001', title: 'Partner one-pager', url: '/wiki/spaces/MKT/pages/3001/Partner', excerpt: 'We are @@SOC 2 certified and fast.' },
  { id: '3002', title: 'Security page draft', url: '/wiki/spaces/MKT/pages/3002/Security', excerpt: 'Lumora Pay has a SOC 2 Type II report.' },
];
const ISSUES = [
  { id: '10', key: 'REC-1', title: 'Recall: CLM-1 is stale', labels: ['proofledger', 'claim-recall'], text: 'Lumora Pay has a SOC 2 Type II report' },
  { id: '11', key: 'REC-2', title: 'Renew evidence: CLM-1', labels: ['proofledger', 'claim-renewal'], text: 'SOC 2' },
  { id: '12', key: 'REC-3', title: 'Launch page copy: Lumora Pay Wallets', labels: ['proofledger-demo'], text: 'We are SOC 2 compliant.' },
  { id: '13', key: 'MKT-7', title: 'Sales deck refresh', labels: [], text: 'Lumora Pay has a SOC 2 Type II report and more.' },
];

describe('search phrases', () => {
  it('uses the approved wording, then prohibited variants, then aliases, at most 5', () => {
    const p = searchPhrases(CLM1);
    expect(p[0]).toBe('Lumora Pay has a SOC 2 Type II report');
    expect(p.slice(1, 3)).toEqual(['SOC 2 certified', 'SOC 2 compliant']);
    expect(p.length).toBe(5);
  });

  it('strips search operators and quotes but keeps decimals', () => {
    expect(cleanPhrase('TLS 1.2+ "and" (AES-256)')).toBe('TLS 1.2 and AES 256');
    expect(cleanPhrase('99.95% uptime.')).toBe('99.95 uptime');
    expect(cleanPhrase('a b c d e f g h i j k l m').split(' ').length).toBe(10);
  });

  it('drops short or number-only phrases and duplicates', () => {
    const p = searchPhrases({ canonical: 'Fast', aliases: ['99.9', 'Same day payouts', 'same day payouts'], prohibitedVariants: [] });
    expect(p).toEqual(['Same day payouts']);
  });

  it('builds short phrase queries for CQL and JQL', () => {
    const cql = confluenceTextCql(['SOC 2 certified', 'SOC 2 compliant']);
    expect(cql).toBe('type in (page, blogpost) AND (text ~ "\\"SOC 2 certified\\"" OR text ~ "\\"SOC 2 compliant\\"")');
    expect(jiraTextJql(['SOC 2 certified'])).toBe('(text ~ "\\"SOC 2 certified\\"") ORDER BY updated DESC');
    expect(confluenceTextCql([])).toBeNull();
  });
});

describe('findBlastRadius', () => {
  it('excludes ProofLedger pages, the evidence page and recall or renewal tasks, and keeps the demo task', async () => {
    const atl = fakeAtl({ pages: PAGES, issues: ISSUES });
    const r = await findBlastRadius({ claim: PINNED, atl });
    const ids = r.results.map((x) => x.key || x.id);
    expect(ids).toEqual(['3001', '3002', 'REC-3', 'MKT-7']);
    expect(atl.calls.confluence[0].opts.limit).toBe(20);
    expect(atl.calls.jira[0].phrases.length).toBeLessThanOrEqual(5);
    expect(r.errors).toEqual([]);
  });

  it('reports which phrases matched', async () => {
    const r = await findBlastRadius({ claim: PINNED, atl: fakeAtl({ pages: PAGES, issues: ISSUES }) });
    const by = Object.fromEntries(r.results.map((x) => [x.key || x.id, x.matched]));
    expect(by['3002']).toContain('Lumora Pay has a SOC 2 Type II report');
    expect(by['REC-3']).toEqual(['SOC 2 compliant']);
  });

  it('an exact hit with a percent sign lists the original wording', async () => {
    const sla = LUMORA_CLAIMS.find((c) => c.canonical.includes('99.95%'));
    const atl = fakeAtl({
      pages: [{ id: '4001', title: 'API overview', url: '/wiki/spaces/MKT/pages/4001', excerpt: 'The Lumora Pay API has a 99.95% uptime SLA for every plan.' }],
      issues: [{ id: '20', key: 'MKT-9', title: 'Pricing page', labels: [], text: 'We promise 100% uptime and a 99.95% availability SLA.' }],
    });
    const r = await findBlastRadius({ claim: sla, atl });
    expect(atl.calls.confluence[0].phrases[0]).toBe('The Lumora Pay API has a 99.95 uptime SLA');
    const by = Object.fromEntries(r.results.map((x) => [x.key || x.id, x.matched]));
    expect(by['4001']).toContain('The Lumora Pay API has a 99.95% uptime SLA');
    expect(by['4001']).toContain('99.95% uptime');
    expect(by['MKT-9']).toEqual(expect.arrayContaining(['100% uptime', '99.95% availability SLA']));
  });

  it('marks results that are already recorded publications', async () => {
    const usages = [
      { key: 'USE-1', url: 'https://site.atlassian.net/wiki/spaces/MKT/pages/3002/Security', title: 'Security page' },
      { key: 'USE-2', url: 'https://site.atlassian.net/browse/MKT-7', title: 'Deck' },
    ];
    const r = await findBlastRadius({ claim: PINNED, usages, atl: fakeAtl({ pages: PAGES, issues: ISSUES }) });
    const rec = Object.fromEntries(r.results.map((x) => [x.key || x.id, x.recorded]));
    expect(rec).toEqual({ 3001: false, 3002: true, 'REC-3': false, 'MKT-7': true });
    expect(r.recordedCount).toBe(2);
    expect(r.unrecordedCount).toBe(2);
    expect(r.results.find((x) => x.id === '3002').usageKey).toBe('USE-1');
  });

  it('does not confuse REC-1 with REC-12', () => {
    expect(recordedUsage({ kind: 'issue', key: 'REC-1', title: 'x' }, [{ url: '/browse/REC-12' }])).toBeNull();
    expect(recordedUsage({ kind: 'issue', key: 'REC-1', title: 'x' }, [{ url: '/browse/REC-1' }])).not.toBeNull();
  });

  it('returns what one product found when the other search fails', async () => {
    const r = await findBlastRadius({ claim: PINNED, atl: fakeAtl({ pages: PAGES, issues: ISSUES, failConfluence: true }) });
    expect(r.results.every((x) => x.kind === 'issue')).toBe(true);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].source).toBe('confluence');
    expect(r.errors[0].message).toMatch(/403/);
  });

  it('summary line and recall lines are plain English without dashes', async () => {
    const r = await findBlastRadius({ claim: PINNED, atl: fakeAtl({ pages: PAGES, issues: ISSUES }) });
    const s = blastRadiusSummary(r);
    expect(s).toMatch(/^4 places contain "Lumora Pay has a SOC 2 Type II report"/);
    expect(s).toMatch(/4 not recorded/);
    expect(DASHES.test(s)).toBe(false);
    expect(blastRadiusSummary({ phrases: ['x y z'], results: [] })).toBe('No other pages or issues contain "x y z".');
    const lines = unrecordedCopyLines(r);
    expect(lines[0]).toBe('- Confluence page: Partner one-pager');
    expect(lines[2]).toBe('- Jira issue REC-3: Launch page copy: Lumora Pay Wallets');
  });
});

describe('svc.blastRadius', () => {
  let store;
  beforeEach(async () => {
    store = createStore(createMemoryBackend());
    await store.seed(LUMORA_CLAIMS.map((c) => (c.key === 'CLM-1' ? PINNED : c)));
  });

  it('searches for the claim and marks recorded publications', async () => {
    const atl = fakeAtl({ pages: PAGES, issues: ISSUES });
    const svc = createService({ store, atl });
    await store.recordUsage({ claimKeys: ['CLM-1'], url: '/wiki/spaces/MKT/pages/3001/Partner', title: 'Partner one-pager', channel: 'web', text: 'x' });
    const r = await svc.blastRadius('clm-1');
    expect(r.claimKey).toBe('CLM-1');
    expect(r.results.find((x) => x.id === '3001').recorded).toBe(true);
  });

  it('throws a readable error for an unknown claim or when search is not available', async () => {
    await expect(createService({ store, atl: fakeAtl() }).blastRadius('CLM-999')).rejects.toThrow(/No claim CLM-999/);
    await expect(createService({ store, atl: {} }).blastRadius('CLM-1')).rejects.toThrow(/only works from ProofLedger in Jira/);
  });
});

describe('recall task lists possible unrecorded copies', () => {
  let store;
  beforeEach(async () => {
    store = createStore(createMemoryBackend());
    await store.seed(LUMORA_CLAIMS.map((c) => (c.key === 'CLM-1' ? { ...PINNED, status: 'approved' } : c)));
    await store.saveSettings({ recallProjectKey: 'REC' });
  });

  it('appends unrecorded copies to the description', async () => {
    const atl = fakeAtl({ pages: PAGES, issues: ISSUES });
    await store.recordUsage({ claimKeys: ['CLM-1'], url: 'https://x.atlassian.net/browse/MKT-7', title: 'Sales deck', channel: 'sales', text: 'x' });
    const res = await createCascade({ store, atl }).markStale(await store.getClaim('CLM-1'), 'test reason');
    expect(res.issueKey).toBe('REC-1');
    const d = atl.created[0].description;
    expect(d).toContain('Possible unrecorded copies');
    expect(d).toContain('Partner one-pager');
    expect(d).toContain('Jira issue REC-3');
    // MKT-7 is recorded, so it is listed once, under the recorded publications only.
    expect(d).not.toContain('Jira issue MKT-7');
    expect(DASHES.test(d)).toBe(false);
  });

  it('opens the recall task when the search throws', async () => {
    const atl = fakeAtl({ failConfluence: true, failJira: true });
    const res = await createCascade({ store, atl }).markStale(await store.getClaim('CLM-1'), 'test reason');
    expect(res.issueKey).toBe('REC-1');
    expect(atl.created[0].description).not.toContain('Possible unrecorded copies');
  });

  it('opens the recall task when the search hangs', async () => {
    const atl = fakeAtl();
    atl.searchConfluenceText = () => new Promise(() => {});
    atl.searchJiraText = () => new Promise(() => {});
    const res = await createCascade({ store, atl, copySearchTimeoutMs: 20 }).markStale(await store.getClaim('CLM-1'), 'test reason');
    expect(res.issueKey).toBe('REC-1');
    expect(atl.created[0].description).not.toContain('Possible unrecorded copies');
  });

  it('one search time budget per run: once it is spent, later claims skip the search and still get a recall task', async () => {
    const c5 = await store.getClaim('CLM-5');
    await store.saveClaim({ ...c5, status: 'approved', evidence: { ...c5.evidence, pageId: '1001', quote: 'Another sentence that is gone.' } });
    const atl = fakeAtl();
    atl.getPage = async () => ({ id: '1001', title: 'Facts', version: 9, body: '<p>Nothing here.</p>' });
    atl.searchConfluenceText = (phrases) => { atl.calls.confluence.push({ phrases }); return new Promise(() => {}); };
    atl.searchJiraText = () => new Promise(() => {});
    const res = await createCascade({ store, atl, copySearchTimeoutMs: 30 }).onPageUpdated('1001');
    expect(res.filter((r) => r.changed).map((r) => r.claimKey).sort()).toEqual(['CLM-1', 'CLM-5']);
    expect(atl.created).toHaveLength(2);
    expect(atl.calls.confluence).toHaveLength(1);
    expect((await store.backend.get('meta', 'pagever:1001')).version).toBe(9);
  });

  it('page version is saved only after every claim was checked, so an interrupted run is retried', async () => {
    const c5 = await store.getClaim('CLM-5');
    await store.saveClaim({ ...c5, status: 'approved', evidence: { ...c5.evidence, pageId: '1001', quote: 'Another sentence that is gone.' } });
    const atl = fakeAtl();
    atl.getPage = async () => ({ id: '1001', title: 'Facts', version: 9, body: '<p>Nothing here.</p>' });
    const setStatus = store.setStatus.bind(store);
    let calls = 0;
    store.setStatus = async (...args) => { calls += 1; if (calls === 2) throw new Error('invocation timed out'); return setStatus(...args); };
    await expect(createCascade({ store, atl }).onPageUpdated('1001')).rejects.toThrow(/timed out/);
    expect(await store.backend.get('meta', 'pagever:1001')).toBeFalsy();
  });

  it('works unchanged when the platform has no search helpers', async () => {
    const atl = fakeAtl();
    delete atl.searchConfluenceText;
    delete atl.searchJiraText;
    const res = await createCascade({ store, atl }).markStale(await store.getClaim('CLM-1'), 'test reason');
    expect(res.issueKey).toBe('REC-1');
    expect(atl.created[0].description).not.toContain('Possible unrecorded copies');
  });
});

describe('blastRadius resolver', () => {
  it('returns results, and a message instead of throwing on failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakes.atl = { ...fakeAtl({ pages: PAGES, issues: ISSUES }), async firstSpace() { return null; }, async listProjects() { return []; } };
    const { uiResolver } = await import('../src/index.js');
    const context = { accountId: 'judge-account-0000000001', installContext: 'ari:cloud:jira::site/abc' };
    const call = (name, payload = {}) => uiResolver[name]({ payload, context });
    await call('loadDemo');
    const ok = await call('blastRadius', { claimKey: 'CLM-1' });
    expect(ok.results.length).toBeGreaterThan(0);
    const bad = await call('blastRadius', { claimKey: 'CLM-999' });
    expect(bad.error).toMatch(/Could not search for copies of CLM-999: No claim CLM-999/);
  });

  it('find copies from Confluence says to use Jira instead of marking every copy as not recorded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Give the fake Confluence a register page with content properties, so the snapshot can be published and read.
    const props = new Map();
    Object.assign(fakes.atl, {
      async firstSpace() { return { id: '77', key: 'LUM' }; },
      async findPageByTitle() { return '5000'; },
      async getPageProperty(pageId, key) { return props.get(`${pageId}/${key}`) || null; },
      async setPageProperty(pageId, key, value) { props.set(`${pageId}/${key}`, { key, value: JSON.parse(JSON.stringify(value)) }); },
      async updatePage() { return null; },
    });
    const { uiResolver, findCopiesAction } = await import('../src/index.js');
    const jira = { accountId: 'judge-account-0000000001', installContext: 'ari:cloud:jira::site/abc' };
    const confluence = { accountId: 'judge-account-0000000001', installContext: 'ari:cloud:confluence::site/abc' };
    await uiResolver.syncRegister({ payload: {}, context: jira });
    const fromConfluence = await findCopiesAction({ claim_key: 'CLM-1' }, confluence);
    expect(fromConfluence).toEqual({ error: 'Copy search runs from ProofLedger in Jira, where the register lives.' });
    const fromJira = await findCopiesAction({ claim_key: 'CLM-1' }, jira);
    expect(fromJira.places.length).toBeGreaterThan(0);
  });
});
