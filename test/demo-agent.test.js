import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, createMemoryBackend } from '../src/store/store.js';
import { createService, removeQuote } from '../src/service.js';
import { createCascade } from '../src/cascade.js';
import { pickOverview, kpis } from '../src/frontend/logic.js';
import { LUMORA_CLAIMS, LUMORA_PENDING, DEMO_NOW, DEMO_REQUESTER, demoClaims } from '../src/demo/lumora.js';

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
    async updatePage({ id, title, version, body }) { const pg = pages.get(String(id)); Object.assign(pg, { title, version, body }); return pg; },
  };
}

const DAY = 24 * 60 * 60 * 1000;
const at = (days) => new Date(new Date(DEMO_NOW).getTime() + days * DAY);

let store; let atl; let svc; let cascade;
beforeEach(async () => {
  store = createStore(createMemoryBackend());
  atl = fakeAtl();
  svc = createService({ store, atl });
  cascade = createCascade({ store, atl });
  await store.seed(demoClaims(new Date(DEMO_NOW)));
});

describe('demo data', () => {
  it('seeds a pending claim requested by a fake colleague, with a display name', async () => {
    expect(LUMORA_PENDING[0].key).toBe('CLM-26');
    const c = await store.getClaim('CLM-26');
    expect(c.status).toBe('pending');
    expect(c.approvalRequest.by).toBe(DEMO_REQUESTER.id);
    expect(c.approvalRequest.byName).toBe('Marcus Lee (Product Marketing)');
    expect(c.createdByName).toBe('Marcus Lee (Product Marketing)');
    expect((await store.listClaims()).length).toBe(LUMORA_CLAIMS.length + 1);
  });

  it('a single user can approve the seeded request but not their own proposal', async () => {
    const ok = await svc.approve('CLM-26', { actor: 'judge-account-id-0001', approver: 'Judge' });
    expect(ok.status).toBe('approved');
    await svc.requestApproval('CLM-23', { actor: 'judge-account-id-0001' });
    await expect(svc.approve('CLM-23', { actor: 'judge-account-id-0001' })).rejects.toThrow(/second person/);
  });

  it('moves the renewal claim expiry relative to now and keeps keys stable', () => {
    const now = new Date('2027-03-01T00:00:00Z');
    const claims = demoClaims(now);
    expect(claims.map((c) => c.key)).toEqual([...LUMORA_CLAIMS.map((c) => c.key), 'CLM-26']);
    const eu = claims.find((c) => c.key === 'CLM-16');
    expect(new Date(eu.expiresAt).getTime() - now.getTime()).toBe(10 * DAY);
    expect(LUMORA_CLAIMS.find((c) => c.key === 'CLM-16').expiresAt).toBe('2026-12-20T00:00:00Z');
    // demoClaims does not mutate the shared constants.
    expect(LUMORA_PENDING[0].approvalRequest.at).toBe(DEMO_NOW);
  });
});

describe('expiry and renewal', () => {
  it('expiry opens a recall that lists the publications', async () => {
    await store.saveSettings({ recallProjectKey: 'MKT' });
    await svc.recordPublication({ text: 'Rated 4.8 out of 5 on G2.', channel: 'web', url: 'https://lumora.example/reviews', title: 'Reviews page' });
    const res = await cascade.expireSweep(new Date('2027-02-15T00:00:00Z'));
    expect(res).toContain('CLM-19');
    expect((await store.getClaim('CLM-19')).status).toBe('expired');
    const issue = atl.issues.find((i) => /CLM-19/.test(i.summary));
    expect(issue.summary).toMatch(/is expired/);
    expect(issue.description).toMatch(/evidence expired on 2027-01-31/);
    expect(issue.description).toMatch(/Reviews page/);
    expect((await store.usages('CLM-19'))[0].recalled).toBe(true);
    const board = await svc.recallBoard();
    expect(board.find((x) => x.claimKey === 'CLM-19').recallIssue).toBe(issue && `REC-${atl.issues.indexOf(issue) + 1}`);
  });

  it('opens one renewal task per expiry date, however often it runs', async () => {
    await store.saveSettings({ recallProjectKey: 'MKT' });
    const first = await cascade.renewalSweep(new Date(DEMO_NOW));
    expect(first.map((r) => r.claimKey)).toEqual(['CLM-16']);
    expect(first[0].days).toBe(10);
    expect(first[0].issueKey).toBe('REC-1');
    expect(atl.issues[0].summary).toMatch(/^Renew evidence: CLM-16/);
    const again = await cascade.renewalSweep(at(1));
    expect(again).toEqual([]);
    expect(atl.issues.length).toBe(1);
    const events = await store.events('CLM-16');
    expect(events.filter((e) => e.type === 'renewal:opened').length).toBe(1);
  });

  it('respects renewalLeadDays and skips claims without a project task twice', async () => {
    await store.saveSettings({ renewalLeadDays: 5 });
    expect(await cascade.renewalSweep(new Date(DEMO_NOW))).toEqual([]);
    await store.saveSettings({ renewalLeadDays: 60 });
    const res = await cascade.renewalSweep(new Date(DEMO_NOW));
    expect(res.map((r) => r.claimKey)).toEqual(['CLM-16', 'CLM-19']);
    expect(res.every((r) => r.issueKey === null)).toBe(true);
    expect(await cascade.renewalSweep(new Date(DEMO_NOW))).toEqual([]);
    // Once a recall project is set, the real task is still opened.
    await store.saveSettings({ recallProjectKey: 'MKT' });
    const withProject = await cascade.renewalSweep(new Date(DEMO_NOW));
    expect(withProject.map((r) => r.issueKey)).toEqual(['REC-1', 'REC-2']);
  });
});

describe('claims kit', () => {
  it('returns approved, in-date claims for the channel with qualifiers and prohibited variants', async () => {
    const kit = await svc.claimsKit({ channel: 'sales', now: DEMO_NOW });
    expect(kit.channel).toBe('sales');
    const keys = kit.claims.map((c) => c.claimKey);
    expect(keys).toContain('CLM-21'); // sales only
    expect(keys).toContain('CLM-1');
    expect(keys).not.toContain('CLM-4'); // stale
    expect(keys).not.toContain('CLM-14'); // expired
    expect(keys).not.toContain('CLM-23'); // draft
    expect(keys).not.toContain('CLM-26'); // pending
    const soc = kit.claims.find((c) => c.claimKey === 'CLM-1');
    expect(soc.say).toBe('Lumora Pay has a SOC 2 Type II report');
    expect(soc.never).toContain('SOC 2 certified');
    expect(kit.claims.find((c) => c.claimKey === 'CLM-6').mustInclude).toBe('Enterprise');
    expect(kit.doNotUse.map((c) => c.claimKey)).toEqual(expect.arrayContaining(['CLM-4', 'CLM-13', 'CLM-14']));
    expect(kit.instruction).toMatch(/check-copy/);
  });

  it('filters by channel, date and topic', async () => {
    const web = await svc.claimsKit({ channel: 'web', now: DEMO_NOW });
    expect(web.claims.map((c) => c.claimKey)).not.toContain('CLM-21');
    const later = await svc.claimsKit({ now: '2027-02-15T00:00:00Z' });
    expect(later.claims.map((c) => c.claimKey)).not.toContain('CLM-19');
    expect(later.doNotUse.find((c) => c.claimKey === 'CLM-19').status).toBe('expired');
    const certs = await svc.claimsKit({ topic: 'certification', now: DEMO_NOW });
    expect(certs.claims.every((c) => c.category === 'certification')).toBe(true);
    expect(certs.claims.length).toBeGreaterThan(0);
    const uptime = await svc.claimsKit({ topic: 'uptime SLA', now: DEMO_NOW });
    expect(uptime.claims.map((c) => c.claimKey)).toContain('CLM-8');
    const none = await svc.claimsKit({ topic: 'quantum teleportation', now: DEMO_NOW });
    expect(none.claims).toEqual([]);
    expect(none.instruction).toMatch(/No approved claims match/);
  });
});

describe('overview', () => {
  it('counts by status and category, lists expiring claims and the latest cascade', async () => {
    await store.saveSettings({ recallProjectKey: 'MKT' });
    const o = await svc.overview({ now: DEMO_NOW });
    expect(o.total).toBe(26);
    expect(o.byStatus).toMatchObject({ approved: 21, stale: 2, expired: 1, draft: 1, pending: 1 });
    // Same shape the Overview tab reads (see overviewFromClaims in src/frontend/logic.js).
    expect(o.counts).toEqual(o.byStatus);
    expect(o.fallback).toBe(false);
    expect(o.byCategory).toContainEqual({ category: 'certification', status: 'approved', n: 4 });
    expect(o.byCategory).toContainEqual({ category: 'certification', status: 'stale', n: 1 });
    expect(o.expiringSoon[0]).toMatchObject({ key: 'CLM-16', canonical: expect.any(String), expiresAt: expect.any(String) });
    expect(o.expiringSoon.map((x) => x.claimKey)).toEqual(['CLM-16']);
    expect(o.expiringSoon[0].days).toBe(10);
    expect(o.openRecalls).toBe(0);

    atl.pages.set('1001', { id: '1001', title: 'Facts', version: 2, body: '<p>nothing</p>' });
    const c1 = await store.getClaim('CLM-1');
    await store.saveClaim({ ...c1, evidence: { ...c1.evidence, pageId: '1001' } });
    await cascade.onPageUpdated('1001');
    const after = await svc.overview({ now: DEMO_NOW });
    expect(after.recentStale[0].claimKey).toBe('CLM-1');
    expect(after.recentStale[0].reason).toMatch(/removed/);
    expect(after.recentStale[0].recallIssue).toBe('REC-1');
    expect(after.openRecalls).toBe(1);
    expect(after.recalls).toEqual([{ claimKey: 'CLM-1', issueKey: 'REC-1', publications: 0 }]);

    // The UI takes the server numbers, not the browser fallback: recall count and button come through.
    const ui = pickOverview(after, []);
    expect(ui.fallback).toBe(false);
    expect(ui.openRecalls).toBe(1);
    expect(ui.recentStale[0].recallIssue).toBe('REC-1');
    expect(kpis(ui).find((k) => k.key === 'recalls')).toMatchObject({ value: 1, hint: '1 recall task open' });
    // Two stale and one expired claim before the cascade, but only one has a recall task.
    expect(ui.counts.stale + ui.counts.expired).toBeGreaterThan(ui.openRecalls);
  });
});

describe('audit detail for approvals', () => {
  const ACC = '5b10ac8d82e05b22cc7d4ef5';
  it('does not print a raw account ID, but keeps a typed approver name', async () => {
    const c = await store.getClaim('CLM-2');
    await store.saveClaim({ ...c, approver: ACC }, ACC, 'status:approved', { from: 'stale', approver: ACC, wording: c.canonical });
    await store.saveClaim({ ...c, approver: 'Dana Kim (Security)' }, ACC, 'status:approved', { from: 'pending', approver: 'Dana Kim (Security)', wording: c.canonical });
    const rows = (await svc.auditLog({ claimKey: 'CLM-2' })).filter((r) => r.type === 'status:approved');
    const details = rows.map((r) => r.detail);
    expect(details.some((d) => d.includes(ACC))).toBe(false);
    expect(details.some((d) => d.startsWith('Approved (was stale).'))).toBe(true);
    expect(details.some((d) => d.startsWith('Approved by Dana Kim (Security).'))).toBe(true);
    expect(rows.every((r) => r.actor === ACC)).toBe(true);
  });
});

describe('simulate evidence change', () => {
  it('removes the first pinned approved quote and runs the cascade, then the next one', async () => {
    await store.saveSettings({ recallProjectKey: 'MKT' });
    const seeded = await svc.seedEvidencePage('u1');
    await svc.recordPublication({ text: 'Lumora Pay has a SOC 2 Type II report.', channel: 'web', url: 'https://lumora.example/security', title: 'Security page' });
    const r = await svc.simulateEvidenceChange({ actor: 'u1', cascade });
    expect(r.pageId).toBe(seeded.page.id);
    expect(r.claimKey).toBe('CLM-1');
    expect(r.removedQuote).toMatch(/SOC 2 Type II report covering/);
    expect(atl.pages.get('3003').body).not.toMatch(/SOC 2 Type II report covering/);
    expect(atl.pages.get('3003').version).toBe(2);
    expect(r.result.find((x) => x.claimKey === 'CLM-1').changed).toBe(true);
    expect(r.result.find((x) => x.claimKey === 'CLM-1').issueKey).toBe('REC-1');
    expect((await store.getClaim('CLM-1')).status).toBe('stale');
    expect((await store.getClaim('CLM-2')).status).toBe('approved');
    expect(atl.issues[0].description).toMatch(/Security page/);

    const next = await svc.simulateEvidenceChange({ actor: 'u1', cascade });
    expect(next.claimKey).toBe('CLM-2');
  });

  it('prefers the HIPAA claim when its sentence is on the page', async () => {
    await svc.seedEvidencePage('u1');
    const c4 = await store.getClaim('CLM-4');
    await store.saveClaim({ ...c4, status: 'approved', evidence: { ...c4.evidence, pageId: '3003', staleReason: undefined } });
    const pg = atl.pages.get('3003');
    pg.body += `<p>${c4.evidence.quote}</p>`;
    const r = await svc.simulateEvidenceChange({ cascade });
    expect(r.claimKey).toBe('CLM-4');
    expect(r.result.find((x) => x.claimKey === 'CLM-4').changed).toBe(true);
    expect((await store.getClaim('CLM-1')).status).toBe('approved');
  });

  it('explains what to do when there is no page or nothing left to remove', async () => {
    await expect(svc.simulateEvidenceChange({ cascade })).rejects.toThrow(/demo evidence page/);
    await svc.seedEvidencePage('u1');
    atl.pages.get('3003').body = '<p>empty</p>';
    await expect(svc.simulateEvidenceChange({ cascade })).rejects.toThrow(/Reset the demo/);
  });

  it('removeQuote handles re-encoded storage HTML', () => {
    const q = "We sign Business Associate Agreements for Enterprise customers.";
    expect(removeQuote('<p>A.</p><p>We sign Business Associate Agreements for&nbsp;<strong>Enterprise</strong> customers.</p>', q)).toBe('<p>A.</p>');
    expect(removeQuote('<p>A.</p>', q)).toBe(null);
  });
});
