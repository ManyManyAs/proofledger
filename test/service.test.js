import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, createMemoryBackend } from '../src/store/store.js';
import { createService, extractCandidates, parseList } from '../src/service.js';
import { createCascade, htmlToText } from '../src/cascade.js';
import { textToAdf, adfToText } from '../src/atlassian.js';
import { LUMORA_CLAIMS, DEMO_NOW } from '../src/demo/lumora.js';

function fakeAtl() {
  const pages = new Map();
  const issues = [];
  return {
    pages, issues,
    async getPage(id) { return pages.get(String(id)) || null; },
    async createIssue(f) { issues.push(f); return `REC-${issues.length}`; },
    async firstSpace() { return { id: '77', key: 'LUM', name: 'Lumora' }; },
    async findPageByTitle() { return null; },
    async createPage({ title, body }) { pages.set('3003', { id: '3003', title, version: 1, body }); return { id: '3003', title, version: 1, url: '/wiki/x' }; },
  };
}

let store; let atl; let svc; let cascade;
beforeEach(async () => {
  store = createStore(createMemoryBackend());
  atl = fakeAtl();
  svc = createService({ store, atl });
  cascade = createCascade({ store, atl });
  const claims = LUMORA_CLAIMS.map((c) => (c.key === 'CLM-1'
    ? { ...c, evidence: { ...c.evidence, pageId: '1001' } }
    : c.key === 'CLM-5' ? { ...c, evidence: { ...c.evidence, pageId: '1001' } } : c));
  await store.seed(claims);
  atl.pages.set('1001', {
    id: '1001', title: 'Security & Compliance Facts', version: 7,
    body: '<p>Lumora Pay received an unqualified SOC 2 Type II report covering Oct 2025 to Sep 2026.</p><p>All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.</p>',
  });
});

describe('store', () => {
  it('seeds and lists in key order', async () => {
    const all = await store.listClaims();
    expect(all.length).toBe(25);
    expect(all[0].key).toBe('CLM-1');
    expect(all[24].key).toBe('CLM-25');
  });
  it('filters by status', async () => {
    expect((await store.listClaims({ status: 'stale' })).map((c) => c.key)).toEqual(['CLM-4', 'CLM-13']);
  });
  it('new claims continue numbering after seed', async () => {
    const c = await store.saveClaim({ canonical: 'x', status: 'draft' }, 'me', 'created');
    expect(c.key).toBe('CLM-26');
  });
  it('indexes by page', async () => {
    expect((await store.claimsByPage('1001')).map((c) => c.key).sort()).toEqual(['CLM-1', 'CLM-5']);
  });
  it('indexes by jira version', async () => {
    expect((await store.claimsByJiraVersion('FX Hedging 1.0')).map((c) => c.key)).toEqual(['CLM-13']);
  });
  it('logs events', async () => {
    await store.setStatus('CLM-2', 'stale', 'test', 'me');
    const ev = await store.events('CLM-2');
    expect(ev[0].type).toBe('status:stale');
  });
});

describe('service', () => {
  it('checkForAgent is compact', async () => {
    const r = await svc.checkForAgent({ text: 'Lumora is SOC 2 certified. We never sell customer data.', now: DEMO_NOW });
    expect(r.status).toBe('BLOCKED');
    expect(r.findings.length).toBe(1);
    expect(r.approved).toEqual(['CLM-15']);
    expect(r.instruction).toMatch(/Do not publish/);
  });
  it('extracted_claims accepted as JSON string', async () => {
    const r = await svc.checkForAgent({ text: 'Hello.', extractedClaims: '["Lumora is SOC 2 certified"]', now: DEMO_NOW });
    expect(r.status).toBe('BLOCKED');
  });
  it('fixCopy swaps wording and removes stale', async () => {
    const r = await svc.fixCopy({ text: 'Lumora Pay is SOC 2 certified. Real-time FX hedging is now available. Contact sales.', now: DEMO_NOW });
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report. Contact sales.');
    expect(r.statusBefore).toBe('BLOCKED');
    expect(r.statusAfter).toBe('PASS');
  });
  it('lookup finds claims', async () => {
    const r = await svc.lookup({ query: 'uptime SLA' });
    expect(r[0].claimKey).toBe('CLM-8');
  });
  it('propose creates a draft and detects duplicates', async () => {
    const a = await svc.propose({ text: 'Lumora Pay supports Apple Pay in 12 countries', actor: 'u1' });
    expect(a.created).toBe(true);
    expect((await store.getClaim(a.claimKey)).status).toBe('draft');
    const b = await svc.propose({ text: 'Lumora Pay has a SOC 2 Type II report' });
    expect(b.created).toBe(false);
    expect(b.duplicateOf).toBe('CLM-1');
  });
  it('recordPublication refuses blocked copy', async () => {
    const r = await svc.recordPublication({ text: 'We are SOC 2 certified.', channel: 'web' });
    expect(r.recorded).toBe(false);
  });
  it('recordPublication stores usage', async () => {
    const r = await svc.recordPublication({ text: 'Lumora Pay has a SOC 2 Type II report.', channel: 'web', url: 'https://lumora.example/security', title: 'Security page' });
    expect(r.recorded).toBe(true);
    expect((await store.usages('CLM-1')).length).toBe(1);
  });
  it('approve clears stale reason', async () => {
    await svc.requestApproval('CLM-4', { actor: 'requester' });
    await svc.approve('CLM-4', { approver: 'Dana' });
    const c = await store.getClaim('CLM-4');
    expect(c.status).toBe('approved');
    expect(c.evidence.staleReason).toBeUndefined();
  });
  it('importFromPage creates drafts pinned to quotes, idempotent', async () => {
    atl.pages.set('2002', { id: '2002', title: 'Product Facts', version: 3, body: '<table><tr><th>Claim</th><th>Quote</th></tr><tr><td>Lumora Pay is FedRAMP Moderate authorized</td><td>FedRAMP Moderate ATO granted 2026-10-01</td></tr></table>' });
    const r1 = await svc.importFromPage('2002', 'u1');
    expect(r1.created.length).toBe(1);
    const c = await store.getClaim(r1.created[0]);
    expect(c.evidence.quote).toBe('FedRAMP Moderate ATO granted 2026-10-01');
    expect(c.evidence.pageId).toBe('2002');
    const r2 = await svc.importFromPage('2002', 'u1');
    expect(r2.created.length).toBe(0);
  });
  it('recall board lists stale and expired', async () => {
    const b = await svc.recallBoard();
    expect(b.map((x) => x.claimKey).sort()).toEqual(['CLM-13', 'CLM-14', 'CLM-4']);
  });
  it('blockOnUnregistered setting', async () => {
    await store.saveSettings({ blockOnUnregistered: true });
    const r = await svc.check({ text: 'We are FedRAMP authorized.', now: DEMO_NOW });
    expect(r.status).toBe('BLOCKED');
  });
});

describe('demo evidence page', () => {
  it('creates a page whose sentences back the pinned claims, then the cascade works on it', async () => {
    const r = await svc.seedEvidencePage('u1');
    expect(r.pinned).toEqual(['CLM-1', 'CLM-2', 'CLM-3', 'CLM-5']);
    expect((await store.getClaim('CLM-1')).evidence.pageId).toBe('3003');
    const ok = await cascade.onPageUpdated('3003');
    expect(ok.every((x) => !x.changed)).toBe(true);
    const page = atl.pages.get('3003');
    page.body = page.body.replace(/<p>Lumora Pay received[^<]*<\/p>/, '');
    page.version = 2;
    const pub = await svc.recordPublication({ text: 'Lumora Pay has a SOC 2 Type II report. Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+.', channel: 'web', url: 'https://lumora.example/security', title: 'Security page' });
    expect(pub.recorded).toBe(true);
    expect(pub.claimKeys).toContain('CLM-1');
    const res = await cascade.onPageUpdated('3003');
    expect(res.filter((x) => x.changed).map((x) => x.claimKey)).toEqual(['CLM-1']);
  });
});

describe('demo reset', () => {
  it('restores removed sentences on an existing evidence page and clears publications', async () => {
    atl.updatePage = async ({ id, body, version }) => { const pg = atl.pages.get(String(id)); pg.body = body; pg.version = version; };
    await svc.seedEvidencePage('u1');
    atl.findPageByTitle = async () => '3003';
    atl.pages.set('3003', { id: '3003', title: 'x', version: 5, body: '<p>nothing left</p>' });
    await svc.recordPublication({ text: 'Lumora Pay has a SOC 2 Type II report.', channel: 'web' });
    expect(await store.clearUsages()).toBe(1);
    await store.seed(LUMORA_CLAIMS);
    const r = await svc.seedEvidencePage('u1', { restore: true });
    expect(r.pinned).toContain('CLM-1');
    expect(atl.pages.get('3003').body).toMatch(/SOC 2 Type II report covering/);
    expect(atl.pages.get('3003').version).toBe(6);
    const res = await cascade.onPageUpdated('3003');
    expect(res.every((x) => !x.changed)).toBe(true);
  });
});

describe('cascade', () => {
  it('page edit removing a quote makes the claim stale and opens a recall', async () => {
    await store.saveSettings({ recallProjectKey: 'MKT' });
    await svc.recordPublication({ text: 'Lumora Pay has a SOC 2 Type II report.', channel: 'web', url: 'https://lumora.example/security', title: 'Security page' });
    atl.pages.get('1001').body = '<p>All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.</p>';
    atl.pages.get('1001').version = 8;
    const res = await cascade.onPageUpdated('1001');
    const soc = res.find((r) => r.claimKey === 'CLM-1');
    expect(soc.changed).toBe(true);
    expect(soc.issueKey).toBe('REC-1');
    expect(res.find((r) => r.claimKey === 'CLM-5').changed).toBe(false);
    expect((await store.getClaim('CLM-1')).status).toBe('stale');
    expect(atl.issues[0].summary).toMatch(/CLM-1/);
    expect(atl.issues[0].description).toMatch(/Security page/);
    expect((await store.usages('CLM-1'))[0].recalled).toBe(true);
    // After the cascade, the same copy is now BLOCKED.
    const after = await svc.check({ text: 'Lumora Pay has a SOC 2 Type II report.', now: DEMO_NOW });
    expect(after.status).toBe('BLOCKED');
    expect(after.findings[0].why).toMatch(/v8/);
  });
  it('cosmetic edits keep claims approved', async () => {
    atl.pages.get('1001').body = atl.pages.get('1001').body.replace('<p>', '<p><strong>Updated:</strong> ');
    const res = await cascade.onPageUpdated('1001');
    expect(res.every((r) => !r.changed)).toBe(true);
  });
  it('no recall project means no issue but still stale', async () => {
    atl.pages.get('1001').body = '<p>nothing</p>';
    const res = await cascade.onPageUpdated('1001');
    expect(res.every((r) => r.changed && r.issueKey === null)).toBe(true);
  });
  it('deleted page', async () => {
    atl.pages.delete('1001');
    const res = await cascade.onPageUpdated('1001');
    expect(res.every((r) => r.changed)).toBe(true);
  });
  it('unreleased version stales claims; already-stale untouched', async () => {
    await svc.requestApproval('CLM-13', { actor: 'requester' });
    await svc.approve('CLM-13', {});
    const res = await cascade.onVersionUnreleased('FX Hedging 1.0');
    expect(res[0].changed).toBe(true);
    const again = await cascade.onVersionUnreleased('FX Hedging 1.0');
    expect(again[0].changed).toBe(false);
  });
  it('evidence sweep catches a missed page event, then skips unchanged pages', async () => {
    const first = await cascade.evidenceSweep();
    expect(first.map((x) => x.pageId)).toEqual(['1001']);
    expect(first[0].changed).toEqual([]);
    expect(await cascade.evidenceSweep()).toEqual([]);
    atl.pages.get('1001').body = '<p>All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.</p>';
    atl.pages.get('1001').version = 8;
    const missed = await cascade.evidenceSweep();
    expect(missed[0].changed).toEqual(['CLM-1']);
  });
  it('expire sweep', async () => {
    const res = await cascade.expireSweep(new Date('2027-02-15T00:00:00Z'));
    expect(res).toContain('CLM-19');
    expect((await store.getClaim('CLM-19')).status).toBe('expired');
  });
});

describe('utils', () => {
  it('parseList', () => {
    expect(parseList('["a","b"]')).toEqual(['a', 'b']);
    expect(parseList('a | b')).toEqual(['a', 'b']);
    expect(parseList('')).toEqual([]);
    expect(parseList(['x'])).toEqual(['x']);
  });
  it('htmlToText', () => {
    expect(htmlToText('<p>A &amp; B</p><p>C</p>')).toBe('A & B\n C');
  });
  it('extractCandidates falls back to risky sentences', () => {
    const c = extractCandidates('<p>Welcome to our page.</p><p>We are ISO 27001 certified.</p>');
    expect(c).toEqual([{ canonical: 'We are ISO 27001 certified', quote: 'We are ISO 27001 certified.' }]);
  });
  it('ADF roundtrip', () => {
    const adf = textToAdf('Hello\n- one\n- two');
    expect(adf.content[1].type).toBe('bulletList');
    expect(adfToText(adf)).toMatch(/Hello/);
  });
});

describe('approval workflow and audit', () => {
  it('a claim goes draft -> pending -> approved with a frozen record', async () => {
    const p = await svc.propose({ text: 'Lumora Pay settles EUR payouts same day', evidenceUrl: 'https://lumora.example/fx', actor: 'alice-account-0000000001', requestApproval: true });
    expect(p.status).toBe('pending');
    const c = await svc.approve(p.claimKey, { actor: 'bob-account-00000000002', approver: 'Bob (Legal)', note: 'Checked against the FX ops runbook' });
    expect(c.status).toBe('approved');
    expect(c.approval.wording).toBe('Lumora Pay settles EUR payouts same day');
    expect(c.approval.evidence.url).toBe('https://lumora.example/fx');
    expect(c.approval.by).toBe('bob-account-00000000002');
    const log = await svc.auditLog({ claimKey: p.claimKey });
    expect(log.map((e) => e.type)).toEqual(['status:approved', 'approval:requested', 'proposed']);
    expect(log[0].detail).toMatch(/Bob \(Legal\).*Wording.*Note: Checked/);
  });

  it('the requester cannot approve their own claim', async () => {
    const p = await svc.propose({ text: 'Lumora Pay settles EUR payouts same day', evidenceUrl: 'https://x', actor: 'alice-account-0000000001', requestApproval: true });
    await expect(svc.approve(p.claimKey, { actor: 'alice-account-0000000001' })).rejects.toThrow(/second person/);
  });

  it('separation of duties can be switched off', async () => {
    await store.saveSettings({ separationOfDuties: false });
    const p = await svc.propose({ text: 'Lumora Pay settles EUR payouts same day', evidenceUrl: 'https://x', actor: 'alice-account-0000000001', requestApproval: true });
    expect((await svc.approve(p.claimKey, { actor: 'alice-account-0000000001' })).status).toBe('approved');
  });

  it('no approval without evidence', async () => {
    const p = await svc.propose({ text: 'Lumora Pay settles EUR payouts same day', actor: 'alice-account-0000000001' });
    expect(p.status).toBe('draft');
    await expect(svc.approve(p.claimKey, { actor: 'bob-account-00000000002' })).rejects.toThrow(/Pin evidence/);
  });

  it('rejection needs a reason and sends the claim back to draft', async () => {
    const p = await svc.propose({ text: 'Lumora Pay settles EUR payouts same day', evidenceUrl: 'https://x', actor: 'a', requestApproval: true });
    await expect(svc.reject(p.claimKey, { actor: 'b' })).rejects.toThrow(/why/);
    const c = await svc.reject(p.claimKey, { actor: 'b', note: 'Only true for SEPA Instant' });
    expect(c.status).toBe('draft');
    expect((await svc.auditLog({ claimKey: p.claimKey }))[0].detail).toMatch(/SEPA Instant/);
  });

  it('changing approved wording voids the approval', async () => {
    const prev = await store.getClaim('CLM-7');
    const c = await svc.updateClaim({ ...prev, canonical: 'Lumora Pay reconciles payouts up to 60% faster than manual reconciliation' }, 'carol');
    expect(c.status).toBe('pending');
    expect((await svc.auditLog({ claimKey: 'CLM-7' }))[0].detail).toMatch(/approved wording changed/);
    expect((await svc.check({ text: 'Lumora Pay reconciles payouts up to 60% faster than manual reconciliation.', now: DEMO_NOW })).status).not.toBe('PASS');
  });

  it('narrowing an approved claim keeps it approved', async () => {
    const prev = await store.getClaim('CLM-1');
    const c = await svc.updateClaim({ ...prev, channels: ['web'], prohibitedVariants: [...prev.prohibitedVariants, { text: 'SOC 2 accredited' }] }, 'carol');
    expect(c.status).toBe('approved');
  });

  it('re-approving a stale claim records what it replaced', async () => {
    await svc.requestApproval('CLM-4', { actor: 'requester' });
    const c = await svc.approve('CLM-4', { actor: 'dana', note: 'BAA sentence restored in v15' });
    expect(c.approval.replaced).toMatch(/BAA sentence was removed/);
    expect((await svc.auditLog({ claimKey: 'CLM-4' }))[0].detail).toMatch(/Re-approved after/);
  });

  it('audit log spans all claims, newest first', async () => {
    await store.setStatus('CLM-2', 'stale', 'test', 'me');
    const log = await svc.auditLog({});
    expect(log.length).toBeGreaterThan(25);
    expect(log[0].claimKey).toBe('CLM-2');
    for (let i = 1; i < log.length; i++) expect(log[i - 1].at >= log[i].at).toBe(true);
  });

  it('audit export writes a Confluence page with user mentions', async () => {
    await svc.requestApproval('CLM-4', { actor: 'requester' });
    await svc.approve('CLM-4', { actor: '712020:1a2b3c4d-0000-1111-2222-333344445555', note: 'ok' });
    const r = await svc.exportAudit('712020:1a2b3c4d-0000-1111-2222-333344445555');
    expect(r.events).toBeGreaterThan(25);
    const body = atl.pages.get('3003').body;
    expect(body).toMatch(/ri:account-id="712020:1a2b3c4d/);
    expect(body).toMatch(/<td>CLM-4<\/td>/);
    expect((await svc.auditLog({}))[0].type).toBe('audit:exported');
  });
});

describe('checkForAgent and fixCopy with review', () => {
  it('fix leaves sentences that need a person untouched', async () => {
    const text = 'Lumora Pay has a PCI attestation. Lumora Pay is SOC 2 certified.';
    const r = await svc.fixCopy({ text, now: DEMO_NOW });
    expect(r.text).toMatch(/PCI attestation/);
    expect(r.text).toMatch(/SOC 2 Type II report/);
  });
  it('agent is told not to rewrite review sentences', async () => {
    const r = await svc.checkForAgent({ text: 'Lumora Pay has a PCI attestation.', now: DEMO_NOW });
    expect(r.instruction).toMatch(/person/);
    expect(r.findings[0].confidence).toBe('low');
  });
});
