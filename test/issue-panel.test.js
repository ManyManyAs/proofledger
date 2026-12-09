// "Claims check" issue panel and the workflow gate message, with Forge storage and REST faked.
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

// Descriptions in these tests are plain strings standing in for ADF.
vi.mock('../src/atlassian.js', () => ({
  createAtlassian: () => fakes.atl,
  adfToText: (d) => (typeof d === 'string' ? d : ''),
}));

const ISSUES = {
  'MKT-1': { key: 'MKT-1', fields: { summary: 'Security page refresh', description: 'Lumora Pay is SOC 2 certified and reconciles payouts 60% faster.' } },
  'MKT-2': { key: 'MKT-2', fields: { summary: 'Team offsite agenda', description: 'Lunch is at noon.' } },
  'MKT-3': { key: 'MKT-3', fields: { summary: 'Launch blog', description: null } },
};

fakes.atl = {
  async getIssue(key) {
    if (!ISSUES[key]) throw new Error(`no issue ${key} (404)`);
    return ISSUES[key];
  },
  async getPage() { return null; },
  async firstSpace() { return null; },
  async listProjects() { return []; },
};

const { uiResolver, buildIssueCheck, issueText, gateErrorMessage, publishGate } = await import('../src/index.js');
const jira = 'ari:cloud:jira::site/abc';
const call = (name, payload = {}, extension = {}) => uiResolver[name]({
  payload, context: { accountId: 'judge-account-0000000001', installContext: jira, extension },
});

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await call('loadDemo');
});

describe('issueText', () => {
  it('joins summary and description and skips what is missing', () => {
    expect(issueText(ISSUES['MKT-1'])).toBe('Security page refresh\nLumora Pay is SOC 2 certified and reconciles payouts 60% faster.');
    expect(issueText(ISSUES['MKT-3'])).toBe('Launch blog');
    expect(issueText(null)).toBe('');
    expect(issueText({})).toBe('');
  });
});

describe('buildIssueCheck', () => {
  it('returns the result shape the panel needs, with the text for the fix button', async () => {
    const svc = { check: vi.fn(async () => ({ status: 'FIX', summary: 'FIX: 1 claim', findings: [{ verdict: 'NEEDS_QUALIFIER', status: 'FIX', claimKey: 'CLM-2', text: 'x', why: 'y', suggestedText: 'z', start: 0, end: 1, confidence: 'high' }] })) };
    const r = await buildIssueCheck({ key: 'A-1', fields: { summary: 'Hello', description: 'World' } }, svc);
    expect(svc.check).toHaveBeenCalledWith({ text: 'Hello\nWorld' });
    expect(r).toEqual({
      issueKey: 'A-1', status: 'FIX', summary: 'FIX: 1 claim', text: 'World', gateWouldBlock: false, summaryFlagged: false,
      findings: [{ verdict: 'NEEDS_QUALIFIER', status: 'FIX', claimKey: 'CLM-2', text: 'x', why: 'y', suggestedText: 'z' }],
    });
  });

  it('says the gate would block only for BLOCKED', async () => {
    for (const [status, block] of [['PASS', false], ['FIX', false], ['BLOCKED', true]]) {
      const r = await buildIssueCheck({ key: 'A-1', fields: { summary: 's' } }, { check: async () => ({ status, summary: status, findings: [] }) });
      expect(r.gateWouldBlock).toBe(block);
    }
  });
});

describe('checkIssue resolver', () => {
  it('checks the open issue against the register', async () => {
    const r = await call('checkIssue', {}, { issue: { key: 'MKT-1' } });
    expect(r.issueKey).toBe('MKT-1');
    expect(r.status).toBe('BLOCKED');
    expect(r.gateWouldBlock).toBe(true);
    expect(r.findings.some((f) => f.status === 'BLOCKED' && f.claimKey)).toBe(true);
    expect(r.text).toContain('SOC 2');
  });

  it('passes copy with no claims', async () => {
    const r = await call('checkIssue', {}, { issue: { key: 'MKT-2' } });
    expect(r.status).toBe('PASS');
    expect(r.gateWouldBlock).toBe(false);
  });

  it('the fixed copy from the same text no longer blocks', async () => {
    const r = await call('checkIssue', {}, { issue: { key: 'MKT-1' } });
    const fixed = await call('fix', { text: r.text });
    expect(fixed.statusBefore).toBe('BLOCKED');
    expect(fixed.statusAfter).not.toBe('BLOCKED');
  });

  it('asks for an issue when there is no issue context', async () => {
    expect((await call('checkIssue', {}, {})).error).toMatch(/Open an issue/);
  });
});

describe('workflow gate', () => {
  it('names the blocked claim keys and points to the panel', () => {
    const msg = gateErrorMessage([
      { verdict: 'STALE', status: 'BLOCKED', claimKey: 'CLM-1' },
      { verdict: 'PROHIBITED', status: 'BLOCKED', claimKey: 'CLM-1' },
      { verdict: 'EXPIRED', status: 'BLOCKED', claimKey: 'CLM-14' },
      { verdict: 'UNREGISTERED', status: 'BLOCKED', claimKey: null },
      { verdict: 'NEEDS_QUALIFIER', status: 'FIX', claimKey: 'CLM-2' },
    ]);
    expect(msg).toContain('CLM-1 (STALE), CLM-14 (EXPIRED), 1 unregistered claim');
    expect(msg).not.toContain('CLM-2');
    expect(msg).toContain('"Claims check" panel');
    expect(msg).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });

  it('still reads well with no keyed findings', () => {
    expect(gateErrorMessage([])).toMatch(/cannot be published\. Open the "Claims check" panel/);
  });

  it('blocks the transition with that message, and passes clean copy', async () => {
    const blocked = await publishGate({ issue: { key: 'MKT-1' } });
    expect(blocked.result).toBe(false);
    expect(blocked.errorMessage).toMatch(/CLM-\d+/);
    expect(blocked.errorMessage).toContain('Claims check');
    expect(await publishGate({ issue: { key: 'MKT-2' } })).toEqual({ result: true });
  });

  it('fails open when the issue cannot be read', async () => {
    expect(await publishGate({ issue: { key: 'NOPE-1' } })).toEqual({ result: true });
    expect(await publishGate({})).toEqual({ result: true });
  });
});

describe('ProofLedger tasks', () => {
  it('does not judge its own recall and renewal tasks', async () => {
    const { managedTaskKind, buildIssueCheck } = await import('../src/index.js');
    const recall = { key: 'MC-9', fields: { summary: 'Recall: CLM-1 is stale. "Lumora Pay is SOC 2 certified"', labels: ['proofledger', 'claim-recall'] } };
    expect(managedTaskKind(recall)).toBe('recall');
    expect(managedTaskKind({ fields: { labels: ['claim-renewal'] } })).toBe('renewal');
    expect(managedTaskKind({ fields: { labels: [] } })).toBe(null);
    const svc = { check: () => { throw new Error('should not be called'); } };
    const res = await buildIssueCheck(recall, svc);
    expect(res).toMatchObject({ status: 'PASS', managed: 'recall', claimKey: 'CLM-1', gateWouldBlock: false, findings: [] });
  });
});

describe('task labels alone', () => {
  it('do not let an issue skip the check', async () => {
    const issue = (key) => ({ key, fields: { summary: 'Recall: CLM-1', description: 'Lumora Pay is SOC 2 certified.', labels: ['claim-recall'] } });
    const svc = {
      check: async () => ({ status: 'BLOCKED', summary: 'BLOCKED', findings: [{ verdict: 'PROHIBITED', claimKey: 'CLM-1', text: 'x' }] }),
      openedTask: async (claimKey, key) => claimKey === 'CLM-1' && key === 'MC-51',
    };
    expect(await buildIssueCheck(issue('MC-50'), svc)).toMatchObject({ gateWouldBlock: true, status: 'BLOCKED' });
    expect(await buildIssueCheck(issue('MC-51'), svc)).toMatchObject({ managed: 'recall', gateWouldBlock: false });
  });
});

describe('find-unrecorded-copies action', () => {
  it('returns a readable error instead of throwing when search is not available', async () => {
    const { findCopiesAction } = await import('../src/index.js');
    const r = await findCopiesAction({ claim_key: 'clm-1' }, {});
    expect(typeof r.error).toBe('string');
  });
});

describe('summary with a flagged claim', () => {
  it('is pointed out, since the fixed copy covers the description', async () => {
    const svc = { check: async () => ({ status: 'BLOCKED', summary: 'BLOCKED', findings: [{ verdict: 'PROHIBITED', claimKey: 'CLM-19', text: 'The best payments platform' }] }) };
    const flagged = await buildIssueCheck({ key: 'A-2', fields: { summary: 'The best payments platform', description: 'Lunch at noon.' } }, svc);
    expect(flagged.summaryFlagged).toBe(true);
    const clean = await buildIssueCheck({ key: 'A-3', fields: { summary: 'Launch page', description: 'The best payments platform' } }, svc);
    expect(clean.summaryFlagged).toBe(false);
  });
});

describe('demo launch copy task', () => {
  it('creates the task once, then resets the same one', async () => {
    const { ensureDemoTask } = await import('../src/index.js');
    let settings = { recallProjectKey: 'MC' };
    const store = { getSettings: async () => settings, saveSettings: async (s) => { settings = { ...settings, ...s }; return settings; } };
    const calls = [];
    const atl = {
      createIssue: async (x) => { calls.push(['create', x]); return 'MC-100'; },
      updateIssue: async (k, x) => { calls.push(['update', k, x]); return k; },
    };
    expect(await ensureDemoTask(store, atl)).toBe('MC-100');
    expect(calls[0][1]).toMatchObject({ projectKey: 'MC', labels: ['proofledger-demo'] });
    expect(calls[0][1].description).toContain('SOC 2 certified');
    expect(await ensureDemoTask(store, atl)).toBe('MC-100');
    expect(calls.map((c) => c[0])).toEqual(['create', 'update']);
  });
  it('recreates the task when the old one is gone, and skips without a project', async () => {
    const { ensureDemoTask } = await import('../src/index.js');
    let settings = { recallProjectKey: 'MC', demoTaskKey: 'MC-5' };
    const store = { getSettings: async () => settings, saveSettings: async (s) => { settings = { ...settings, ...s }; return settings; } };
    const atl = { createIssue: async () => 'MC-101', updateIssue: async () => { throw new Error('404'); } };
    expect(await ensureDemoTask(store, atl)).toBe('MC-101');
    expect(settings.demoTaskKey).toBe('MC-101');
    expect(await ensureDemoTask({ getSettings: async () => ({}) }, atl)).toBe(null);
  });
  it('uses the same copy as the Check tab', async () => {
    const { DEMO_COPY } = await import('../src/demo/lumora.js');
    const fs = await import('node:fs');
    const ui = fs.readFileSync(new URL('../src/frontend/index.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(ui).toContain(DEMO_COPY);
  });
});

describe('picking the recall project after demo setup', () => {
  it('creates the launch copy task as soon as a project is chosen', async () => {
    const created = [];
    fakes.atl.createIssue = async (x) => { created.push(x); return 'MKT-900'; };
    fakes.atl.updateIssue = async (k) => k;
    await call('loadDemo', { force: true });
    await call('saveSettings', { settings: { recallProjectKey: '' } });
    const saved = await call('saveSettings', { settings: { recallProjectKey: 'MKT' } });
    expect(saved.demoTaskKey).toBe('MKT-900');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ projectKey: 'MKT', labels: ['proofledger-demo'] });
    // Saving the same project again does not create another one.
    await call('saveSettings', { settings: { recallProjectKey: 'MKT' } });
    expect(created).toHaveLength(1);
  });
});
