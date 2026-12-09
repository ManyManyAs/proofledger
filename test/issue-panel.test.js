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

// Most descriptions here are plain strings standing in for ADF; the real adfToText passes those through.
vi.mock('../src/atlassian.js', async (importOriginal) => {
  const orig = await importOriginal();
  return { ...orig, createAtlassian: () => fakes.atl };
});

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

const { uiResolver, buildIssueCheck, issueText, gateErrorMessage, publishGate, descriptionHash, isPlainAdf, paragraphsAdf } = await import('../src/index.js');
const { fixedCopyOffer, fixedCopyEmpty, eventLabel, COPY_FORMATTED_MESSAGE, FIXED_EMPTY_MESSAGE } = await import('../src/frontend/logic.js');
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
      hasDescription: true, descriptionFormatted: false, descriptionHash: descriptionHash('World'),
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

describe('apply fixed copy', () => {
  const para = (...nodes) => ({ type: 'paragraph', content: nodes });
  const txt = (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text });
  const doc = (...content) => ({ type: 'doc', version: 1, content });
  const ext = (key) => ({ issue: { key } });
  const writes = [];

  beforeAll(() => {
    Object.assign(ISSUES, {
      'MKT-10': { key: 'MKT-10', fields: { summary: 'Security page refresh', description: doc(
        para(txt('Lumora Pay is SOC 2 certified and reconciles payouts 60% faster.')),
        para(txt('Talk to sales.'), { type: 'hardBreak' }, txt('We reply within a day.')),
      ) } },
      'MKT-11': { key: 'MKT-11', fields: { summary: 'Launch page', description: doc(
        { type: 'heading', attrs: { level: 2 }, content: [txt('Security')] },
        para(txt('Lumora Pay is SOC 2 certified.', [{ type: 'strong' }])),
      ) } },
      'MKT-12': { key: 'MKT-12', fields: { summary: 'Sales email', description: doc(para(txt('Lumora Pay is SOC 2 certified.'))) } },
      'MKT-13': { key: 'MKT-13', fields: { summary: 'Partner page', description: doc(para(txt('Lumora Pay is SOC 2 certified.'))) } },
      'MKT-14': { key: 'MKT-14', fields: { summary: 'FX teaser', description: doc(para(txt('Real-time FX hedging is now available.'))) } },
    });
    fakes.atl.setIssueDescriptionAsUser = async (key, adf) => {
      writes.push({ key, adf });
      ISSUES[key] = { ...ISSUES[key], fields: { ...ISSUES[key].fields, description: adf } };
      return key;
    };
  });

  it('replaces the description with the fixed copy as plain paragraphs, keeps the summary, and the new verdict no longer blocks', async () => {
    const before = await call('checkIssue', {}, ext('MKT-10'));
    expect(before).toMatchObject({ status: 'BLOCKED', hasDescription: true, descriptionFormatted: false });
    const fixed = await call('fix', { text: before.text });
    expect(fixedCopyOffer(before, fixed)).toBe('apply');
    const n = writes.length;
    const r = await call('applyFixedCopy', { hash: before.descriptionHash, expected: fixed.text }, ext('MKT-10'));
    expect(r).toMatchObject({ applied: true, issueKey: 'MKT-10' });
    expect(r.changes).toBeGreaterThan(0);
    expect(writes).toHaveLength(n + 1);
    const { key, adf } = writes[n];
    expect(key).toBe('MKT-10');
    expect(adf.type).toBe('doc');
    expect(adf.content.every((p) => p.type === 'paragraph' && p.content.length === 1 && p.content[0].type === 'text')).toBe(true);
    // Each paragraph stays a paragraph; a hard break inside one reads as a space.
    const lines = adf.content.map((p) => p.content[0].text);
    expect(lines).toContain('Talk to sales. We reply within a day.');
    expect(lines.join(' ')).not.toContain('SOC 2 certified');
    expect(ISSUES['MKT-10'].fields.summary).toBe('Security page refresh');
    const after = await call('checkIssue', {}, ext('MKT-10'));
    expect(after.status).not.toBe('BLOCKED');
    expect(after.descriptionHash).not.toBe(before.descriptionHash);
  });

  it('logs a copy:applied audit event with the issue key and the viewer', async () => {
    const { events } = await call('getAudit', { limit: 50 });
    const e = events.find((x) => x.type === 'copy:applied');
    expect(e).toBeTruthy();
    expect(e.claimKey).toBe('COPY');
    expect(e.actor).toBe('judge-account-0000000001');
    expect(e.detail).toContain('MKT-10');
    expect(e.detail).toMatch(/BLOCKED -> (PASS|FIX)/);
    expect(eventLabel('copy:applied')).toBe('fixed copy applied');
  });

  it('refuses when the description changed since the panel loaded', async () => {
    const shown = await call('checkIssue', {}, ext('MKT-12'));
    ISSUES['MKT-12'].fields.description = doc(para(txt('Lumora Pay is SOC 2 certified. Edited by a teammate.')));
    const n = writes.length;
    const r = await call('applyFixedCopy', { hash: shown.descriptionHash }, ext('MKT-12'));
    expect(r).toMatchObject({ applied: false, reason: 'changed' });
    expect(r.error).toMatch(/changed since this panel loaded/);
    expect(writes).toHaveLength(n);
    expect((await call('applyFixedCopy', {}, ext('MKT-12'))).reason).toBe('changed');
  });

  it('refuses a description with rich formatting and says to copy the text instead', async () => {
    const shown = await call('checkIssue', {}, ext('MKT-11'));
    expect(shown).toMatchObject({ hasDescription: true, descriptionFormatted: true });
    const fixed = await call('fix', { text: shown.text });
    expect(fixedCopyOffer(shown, fixed)).toBe('formatted');
    const n = writes.length;
    const r = await call('applyFixedCopy', { hash: shown.descriptionHash }, ext('MKT-11'));
    expect(r).toMatchObject({ applied: false, reason: 'formatted', error: COPY_FORMATTED_MESSAGE });
    expect(COPY_FORMATTED_MESSAGE).toBe('This description has formatting ProofLedger will not overwrite. Copy the fixed text instead.');
    expect(writes).toHaveLength(n);
  });

  it('does nothing when there is nothing to fix or no description', async () => {
    const clean = await call('checkIssue', {}, ext('MKT-2'));
    const fixed = await call('fix', { text: clean.text });
    expect(fixedCopyOffer(clean, fixed)).toBe(null);
    const n = writes.length;
    expect(await call('applyFixedCopy', { hash: clean.descriptionHash }, ext('MKT-2'))).toMatchObject({ applied: false, reason: 'nothing' });
    const none = await call('checkIssue', {}, ext('MKT-3'));
    expect(none.hasDescription).toBe(false);
    expect(fixedCopyOffer(none, { text: 'anything' })).toBe(null);
    expect(await call('applyFixedCopy', { hash: none.descriptionHash }, ext('MKT-3'))).toMatchObject({ applied: false, reason: 'no-description' });
    expect(writes).toHaveLength(n);
  });

  it('offers nothing and refuses to apply when every sentence would be removed', async () => {
    const shown = await call('checkIssue', {}, ext('MKT-14'));
    const fixed = await call('fix', { text: shown.text });
    expect(fixed).toMatchObject({ text: '', empty: true });
    expect(fixedCopyEmpty(fixed)).toBe(true);
    expect(fixedCopyOffer(shown, fixed)).toBe(null);
    expect(FIXED_EMPTY_MESSAGE).toBe('Nothing is left after removing the flagged sentences. Rewrite this copy by hand.');
    const n = writes.length;
    const r = await call('applyFixedCopy', { hash: shown.descriptionHash, expected: '' }, ext('MKT-14'));
    expect(r).toMatchObject({ applied: false, reason: 'empty' });
    expect(r.error).toMatch(/Rewrite it by hand/);
    expect(writes).toHaveLength(n);
    expect(fixedCopyEmpty({ text: 'Lumora Pay is SOC 2 certified.', empty: false })).toBe(false);
    expect(fixedCopyEmpty(null)).toBe(false);
  });

  it('the Check tab and the panel show the empty note instead of the fixed copy actions', async () => {
    const fs = await import('node:fs');
    for (const f of ['index.jsx', 'issue-panel.jsx']) {
      const ui = fs.readFileSync(new URL(`../src/frontend/${f}`, import.meta.url), 'utf8');
      expect(ui).toContain('fixedCopyEmpty(fixed)');
      expect(ui).toContain('{FIXED_EMPTY_MESSAGE}');
    }
    const check = fs.readFileSync(new URL('../src/frontend/index.jsx', import.meta.url), 'utf8');
    expect(check).toMatch(/fixedCopyEmpty\(fixed\) \? null : \(\s*<Inline space="space.100">\s*<Button[^\n]*>Use this text<\/Button>/);
  });

  it('refuses when the fixed copy differs from what the viewer saw, and reports a missing edit permission', async () => {
    const shown = await call('checkIssue', {}, ext('MKT-13'));
    const n = writes.length;
    expect(await call('applyFixedCopy', { hash: shown.descriptionHash, expected: 'Something else entirely.' }, ext('MKT-13')))
      .toMatchObject({ applied: false, reason: 'fix-changed' });
    const saved = fakes.atl.setIssueDescriptionAsUser;
    fakes.atl.setIssueDescriptionAsUser = async () => { const e = new Error('update issue description failed: 403'); e.status = 403; throw e; };
    try {
      const r = await call('applyFixedCopy', { hash: shown.descriptionHash }, ext('MKT-13'));
      expect(r).toMatchObject({ applied: false, reason: 'denied' });
      expect(r.error).toMatch(/cannot edit the description/);
    } finally {
      fakes.atl.setIssueDescriptionAsUser = saved;
    }
    expect(writes).toHaveLength(n);
    expect((await call('applyFixedCopy', {}, {})).reason).toBe('no-issue');
  });

  it('helpers: plain ADF detection, paragraphs, stable hash', () => {
    expect(isPlainAdf(doc(para(txt('a'), { type: 'hardBreak' }, txt('b'))))).toBe(true);
    expect(isPlainAdf(doc(para(txt('a', [{ type: 'link', attrs: { href: 'x' } }]))))).toBe(false);
    expect(isPlainAdf(doc({ type: 'bulletList', content: [] }))).toBe(false);
    expect(paragraphsAdf('One\n\n  Two  \n')).toEqual(doc(para(txt('One')), para(txt('Two'))));
    expect(descriptionHash(doc(para(txt('a'))))).toBe(descriptionHash(doc(para(txt('a')))));
    expect(descriptionHash(doc(para(txt('a'))))).not.toBe(descriptionHash(doc(para(txt('b')))));
  });
});

describe('hard breaks do not split claims', () => {
  it('a claim split by Shift+Enter still reads as one sentence', async () => {
    const { adfToText } = await import('../src/atlassian.js');
    const t = adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Our platform is carbon' }, { type: 'hardBreak' }, { type: 'text', text: 'neutral and secure.' },
    ] }] });
    expect(t.trim()).toBe('Our platform is carbon neutral and secure.');
  });
});
