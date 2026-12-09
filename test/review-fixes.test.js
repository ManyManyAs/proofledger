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
    await svc.requestApproval('CLM-1', { actor: 'requester-account' });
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

// ---------- Second review: approval bypasses, agent input, prohibited proposals, archived demo page ----------

function fullAtl() {
  const pages = new Map(); const issues = []; let nextId = 3000;
  return {
    pages, issues,
    async getPage(id) { return pages.get(String(id)) || null; },
    async createIssue(f) { issues.push(f); return `REC-${issues.length}`; },
    async firstSpace() { return { id: '77', key: 'LUM', name: 'Lumora' }; },
    async findPageByTitle(space, title) { for (const p of pages.values()) if (p.title === title) return p.id; return null; },
    async createPage({ title, body }) { const id = String(nextId++); pages.set(id, { id, title, version: 1, body, url: `/wiki/${id}` }); return { id, title, version: 1, url: `/wiki/${id}` }; },
    async updatePage({ id, title, version, body }) { pages.set(String(id), { ...pages.get(String(id)), title, version, body }); },
  };
}

async function demoSetup() {
  const st = createStore(createMemoryBackend());
  const a = fullAtl();
  const s = createService({ store: st, atl: a });
  const cas = createCascade({ store: st, atl: a });
  await st.seed(demoClaims(new Date()), 'demo');
  await s.seedEvidencePage('demo', { restore: true });
  return { store: st, atl: a, svc: s, cascade: cas };
}

const JUDGE = '557058:aaaaaaaaaaaaaaaaaaaaaaaa';

describe('editing a claim that waits for approval', () => {
  it('makes the editor the requester, so they cannot approve their own wording', async () => {
    const d = await demoSetup();
    const c = await d.store.getClaim('CLM-26');
    expect(c.approvalRequest.by).not.toBe(JUDGE);
    const saved = await d.svc.updateClaim({ ...c, canonical: 'Apple Pay, Google Pay and Klarna are available everywhere' }, JUDGE);
    expect(saved.status).toBe('pending');
    expect(saved.approvalRequest.by).toBe(JUDGE);
    expect(saved.approvalRequest.byName).toBeUndefined();
    expect(saved.approvalRequest.note).toMatch(/^Changed while waiting: approved wording/);
    expect((await d.store.events('CLM-26'))[0].type).toBe('approval:requested');
    await expect(d.svc.approve('CLM-26', { actor: JUDGE })).rejects.toThrow(/second person/);
    expect((await d.svc.approve('CLM-26', { actor: 'someone-else' })).status).toBe('approved');
  });

  it('a change that is not material leaves the request alone', async () => {
    const d = await demoSetup();
    const c = await d.store.getClaim('CLM-26');
    const saved = await d.svc.updateClaim({ ...c, owner: 'Payments team' }, JUDGE);
    expect(saved.approvalRequest.by).toBe(c.approvalRequest.by);
  });
});

describe('a stale claim cannot be approved directly', () => {
  it('approve refuses, and Send for approval re-verifies the pinned quote', async () => {
    const d = await demoSetup();
    await expect(d.svc.approve('CLM-13', { actor: JUDGE })).rejects.toThrow('Fix or re-pin the evidence, then send the claim for approval.');
    await expect(d.svc.approve('CLM-4', { actor: JUDGE })).rejects.toThrow(/is stale/);
    expect((await d.store.getClaim('CLM-13')).status).toBe('stale');
    const r = await d.svc.check({ text: 'Real-time FX hedging is now available.' });
    expect(r.findings.map((f) => f.verdict)).toContain('STALE');

    // CLM-1 goes stale when its quote leaves the page; it can only be sent on once the quote is back.
    const pageId = (await d.store.getClaim('CLM-1')).evidence.pageId;
    const page = d.atl.pages.get(pageId);
    const original = page.body;
    await d.svc.simulateEvidenceChange({ actor: 'demo', cascade: d.cascade });
    expect((await d.store.getClaim('CLM-1')).status).toBe('stale');
    await expect(d.svc.requestApproval('CLM-1', { actor: 'u1' })).rejects.toThrow(/pinned quote is still missing/);
    d.atl.pages.set(pageId, { ...d.atl.pages.get(pageId), body: original, version: 9 });
    const pending = await d.svc.requestApproval('CLM-1', { actor: 'u1' });
    expect(pending.status).toBe('pending');
    expect(pending.evidence.version).toBe(9);
    const ok = await d.svc.approve('CLM-1', { actor: 'u2' });
    expect(ok.status).toBe('approved');
    expect(ok.approval.replaced).toMatch(/quoted sentence was removed/);
  });
});

describe('agent input handling', () => {
  it('parseList treats empty words as empty and reads objects and JSON', async () => {
    const { parseList } = await import('../src/service.js');
    for (const v of [null, undefined, '', 'null', 'None', ' NONE ', '[]', 'undefined']) expect(parseList(v)).toEqual([]);
    expect(parseList('[{"claim":"A b c"},{"text":"D"},{"sentence":"E"},{"x":1},null]')).toEqual(['A b c', 'D', 'E']);
    expect(parseList([{ text: 'one' }, 'two', null, 'null'])).toEqual(['one', 'two']);
    expect(parseList('{"claims":["x","y"]}')).toEqual(['x', 'y']);
    expect(parseList('["a", "b"]')).toEqual(['a', 'b']);
  });

  it('extracted claims "null" adds no UNREGISTERED finding', async () => {
    const d = await demoSetup();
    for (const ec of ['null', 'none', '', '[]', '[{"claim":"Lumora Pay has a SOC 2 Type II report"}]']) {
      const r = await d.svc.checkForAgent({ text: 'Lumora Pay has a SOC 2 Type II report.', extractedClaims: ec });
      expect(r.status).toBe('PASS');
    }
  });

  it('channel is normalised in check and the claims kit', async () => {
    const d = await demoSetup();
    const limited = (await d.store.listClaims()).find((c) => c.status === 'approved' && (c.channels || []).length === 1 && c.channels[0] === 'sales');
    expect(limited).toBeTruthy();
    for (const ch of ['sales', 'Sales', ' SALES ', 'any', 'all', 'none', 'null', '']) {
      const r = await d.svc.checkForAgent({ text: `${limited.canonical}.`, channel: ch });
      expect(r.status).toBe('PASS');
    }
    expect((await d.svc.checkForAgent({ text: `${limited.canonical}.`, channel: 'Web' })).findings[0].verdict).toBe('APPROVED_CHANNEL_MISMATCH');
    const web = (await d.svc.claimsKit({ channel: 'web' })).claims.length;
    expect((await d.svc.claimsKit({ channel: ' Web ' })).claims.length).toBe(web);
    const all = (await d.svc.claimsKit({})).claims.length;
    for (const ch of ['any', 'ALL', 'none', 'null']) {
      const k = await d.svc.claimsKit({ channel: ch });
      expect(k.claims.length).toBe(all);
      expect(k.channel).toBe('any');
    }
    for (const topic of ['all', 'Any', 'null']) {
      const k = await d.svc.claimsKit({ topic });
      expect(k.claims.length).toBe(all);
      expect(k.topic).toBe(null);
    }
  });

  it('check and fixCopy say text is required', async () => {
    const d = await demoSetup();
    for (const text of [undefined, null, '', '   ']) {
      await expect(d.svc.check({ text })).rejects.toThrow('text is required');
      await expect(d.svc.fixCopy({ text })).rejects.toThrow('text is required');
      await expect(d.svc.checkForAgent({ text })).rejects.toThrow('text is required');
    }
    // Fixing copy down to nothing is still a result, not an error.
    const r = await d.svc.fixCopy({ text: 'Real-time FX hedging is now available.' });
    expect(r.text).toBe('');
    expect(r.statusAfter).toBe('PASS');
    expect(r.empty).toBe(true);
  });

  it('proposed channels are split, trimmed, lower cased and kept to the channels in Settings', async () => {
    const cases = [
      ['["web","sales"]', ['web', 'sales']], ['web, sales', ['web', 'sales']], ['web,sales', ['web', 'sales']],
      ['Web', ['web']], [['Web', 'Sales'], ['web', 'sales']], ['web, website, any', ['web']], ['null', []],
    ];
    const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf'];
    for (const [i, [channels, want]] of cases.entries()) {
      const d = await demoSetup();
      const r = await d.svc.propose({ text: `Payouts settle in under ${words[i]} minutes for every merchant`, evidenceUrl: 'https://x.example/e', channels, actor: 'u1' });
      expect((await d.store.getClaim(r.claimKey)).channels).toEqual(want);
    }
  });
});

describe('proposing prohibited wording', () => {
  it('is refused with the claim that forbids it and the approved wording', async () => {
    const d = await demoSetup();
    const before = (await d.store.listClaims()).length;
    for (const [text, key] of [['Lumora Pay is SOC 2 certified', 'CLM-1'], ['Our encryption is military-grade encryption', 'CLM-5'], ['Lumora Pay is GDPR certified', 'CLM-22']]) {
      const r = await d.svc.propose({ text, evidenceUrl: 'https://e.example/x', actor: 'judge', requestApproval: true });
      expect(r.created).toBe(false);
      expect(r.prohibitedBy).toBe(key);
      expect(r.reason).toMatch(/prohibited wording/);
      expect(r.suggestedText).toBeTruthy();
      expect(r.message).toMatch(/^Not proposed\./);
      expect(r.message).toContain(r.suggestedText);
    }
    expect((await d.store.listClaims()).length).toBe(before);
  });
});

describe('removing prohibited wording in an edit', () => {
  it('voids the approval and records what was removed', async () => {
    const d = await demoSetup();
    const c = await d.store.getClaim('CLM-1');
    const saved = await d.svc.updateClaim({ ...c, prohibitedVariants: [] }, 'judge');
    expect(saved.status).toBe('pending');
    const ev = (await d.store.events('CLM-1'))[0];
    expect(ev.type).toBe('approval:voided');
    expect(ev.data.changed).toContain('prohibited wording');
    const [row] = await d.svc.auditLog({ claimKey: 'CLM-1', limit: 1 });
    expect(row.detail).toMatch(/Prohibited wording removed: "SOC 2 certified"/);
    expect(row.detail).toMatch(/After: none\./);
  });

  it('adding or keeping prohibited wording is not material', async () => {
    const d = await demoSetup();
    const c = await d.store.getClaim('CLM-1');
    const texts = c.prohibitedVariants.map((v) => (typeof v === 'string' ? v : v.text));
    const saved = await d.svc.updateClaim({ ...c, prohibitedVariants: [...texts.map((t) => ({ text: t.toUpperCase() })), { text: 'SOC 2 accredited' }] }, 'judge');
    expect(saved.status).toBe('approved');
  });
});

describe('archived demo evidence page', () => {
  it('Reset demo creates a fresh page instead of failing', async () => {
    const d = await demoSetup();
    const oldId = [...d.atl.pages.keys()][0];
    const realGet = d.atl.getPage.bind(d.atl);
    d.atl.getPage = async (id) => (String(id) === oldId ? null : realGet(id));
    const r = await d.svc.seedEvidencePage('judge', { restore: true });
    expect(r.page.id).not.toBe(oldId);
    expect(r.page.title).toBe('Lumora Pay: Security & Compliance Facts (restored)');
    expect((await d.store.getClaim('CLM-1')).evidence.pageId).toBe(r.page.id);
    // A second reset reuses the restored page.
    const again = await d.svc.seedEvidencePage('judge', { restore: true });
    expect(again.page.id).toBe(r.page.id);
  });

  it('throws a clear message when no page can be created', async () => {
    const d = await demoSetup();
    d.atl.getPage = async () => null;
    d.atl.createPage = async () => { throw new Error('400'); };
    await expect(d.svc.seedEvidencePage('judge', { restore: true })).rejects.toThrow(/archived or in the trash/);
  });
});

describe('cascade on drafts and pending claims', () => {
  it('marks them stale without a recall task unless they were published', async () => {
    const d = await demoSetup();
    await d.store.saveSettings({ recallProjectKey: 'REC' });
    d.atl.pages.set('5000', { id: '5000', title: 'Facts', version: 1, body: '<p>Payouts settle in under 2 hours guaranteed.</p><p>We are rated the fastest payouts provider by G2.</p>' });
    const imp = await d.svc.importFromPage('5000', 'judge');
    expect(imp.created.length).toBe(2);
    await d.svc.requestApproval(imp.created[1], { actor: 'judge' });
    d.atl.pages.set('5000', { id: '5000', title: 'Facts', version: 2, body: '<p>Nothing here.</p>' });
    const res = await d.cascade.onPageUpdated('5000');
    expect(res.every((x) => x.changed && x.issueKey === null)).toBe(true);
    for (const k of imp.created) expect((await d.store.getClaim(k)).status).toBe('stale');
    expect(d.atl.issues).toEqual([]);
  });

  it('a pending claim with a recorded publication still gets a recall task', async () => {
    const d = await demoSetup();
    await d.store.saveSettings({ recallProjectKey: 'REC' });
    d.atl.pages.set('5001', { id: '5001', title: 'Facts', version: 1, body: '<p>Payouts settle in under 2 hours guaranteed.</p>' });
    const [key] = (await d.svc.importFromPage('5001', 'judge')).created;
    await d.svc.requestApproval(key, { actor: 'judge' });
    await d.store.recordUsage({ claimKeys: [key], url: 'https://x.example/p', channel: 'web', title: 'Payouts page', text: 'x', actor: 'judge' });
    d.atl.pages.set('5001', { id: '5001', title: 'Facts', version: 2, body: '<p>Nothing here.</p>' });
    const [row] = await d.cascade.onPageUpdated('5001');
    expect(row.changed).toBe(true);
    expect(row.issueKey).toBe('REC-1');
  });
});

describe('editing an expired claim, and stale release evidence', () => {
  it('the editor of an expired claim cannot re-approve the wording they changed', async () => {
    const d = await demoSetup();
    const c = await d.store.getClaim('CLM-14');
    expect(c.status).toBe('expired');
    const saved = await d.svc.updateClaim({ ...c, canonical: `${c.canonical} (edited)` }, JUDGE);
    expect(saved.status).toBe('expired');
    expect(saved.approvalRequest.by).toBe(JUDGE);
    await expect(d.svc.approve('CLM-14', { actor: JUDGE, expiresAt: '2028-01-01' })).rejects.toThrow(/second person/);
  });

  it('a claim on an un-released Jira version is not sent for approval', async () => {
    const d = await demoSetup();
    d.atl.getVersion = async () => ({ name: 'FX Hedging 1.0', released: false, archived: false });
    await expect(d.svc.requestApproval('CLM-13', { actor: JUDGE })).rejects.toThrow(/not released/);
    d.atl.getVersion = async () => ({ name: 'FX Hedging 1.0', released: true, archived: false });
    expect((await d.svc.requestApproval('CLM-13', { actor: JUDGE })).status).toBe('pending');
  });
});
