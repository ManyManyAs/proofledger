// Re-approval rules, fixCopy output, evidence sweep robustness, HTML decoding and small service fixes.
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, createMemoryBackend } from '../src/store/store.js';
import { createService, cleanPageId, normalizeDate, spliceClean } from '../src/service.js';
import { createCascade, htmlToText, quoteStillPresent } from '../src/cascade.js';
import { LUMORA_CLAIMS, DEMO_NOW, DEMO_COPY } from '../src/demo/lumora.js';

const SOC_SENTENCE = '<p>Lumora Pay received an unqualified SOC 2 Type II report covering Oct 2025 to Sep 2026.</p>';
const AES_SENTENCE = '<p>All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.</p>';

function fakeAtl() {
  const pages = new Map();
  const created = [];
  return {
    pages, created, issues: [],
    failing: new Set(),
    async getPage(id) {
      if (this.failing.has(String(id))) { const e = new Error(`cannot read page ${id} (403)`); e.status = 403; throw e; }
      return pages.get(String(id)) || null;
    },
    async createIssue(f) { this.issues.push(f); return `REC-${this.issues.length}`; },
    async firstSpace() { return { id: '77', key: 'LUM', name: 'Lumora' }; },
    async findPageByTitle() { return null; },
    async createPage({ title, body }) {
      if (created.some((p) => p.title === title)) { const e = new Error('create page failed: 400 title exists'); e.status = 400; throw e; }
      const id = String(4000 + created.length);
      created.push({ id, title, body });
      return { id, title, version: 1, url: `/wiki/${id}` };
    },
  };
}

let store; let atl; let svc; let cascade;
beforeEach(async () => {
  store = createStore(createMemoryBackend());
  atl = fakeAtl();
  svc = createService({ store, atl });
  cascade = createCascade({ store, atl });
  await store.seed(LUMORA_CLAIMS.map((c) => {
    if (c.key === 'CLM-1' || c.key === 'CLM-5') return { ...c, evidence: { ...c.evidence, pageId: '1001', version: 7 } };
    if (c.key === 'CLM-2') return { ...c, evidence: { ...c.evidence, pageId: '1002', version: 1 } };
    return c;
  }));
  atl.pages.set('1001', { id: '1001', title: 'Security & Compliance Facts', version: 7, body: SOC_SENTENCE + AES_SENTENCE });
  atl.pages.set('1002', { id: '1002', title: 'ISO', version: 1, body: '<p>Certificate IS 771234 issued under ISO/IEC 27001:2022.</p>' });
});

describe('re-approving an expired claim', () => {
  it('needs a new expiry date in the future', async () => {
    await expect(svc.approve('CLM-14', { actor: 'judge', now: DEMO_NOW })).rejects.toThrow(/Set a new expiry/);
    await expect(svc.approve('CLM-14', { actor: 'judge', expiresAt: '2026-01-01', now: DEMO_NOW })).rejects.toThrow(/future/);
    await expect(svc.approve('CLM-14', { actor: 'judge', expiresAt: 'soon', now: DEMO_NOW })).rejects.toThrow(/not a valid expiry/);
    expect((await store.getClaim('CLM-14')).status).toBe('expired');
  });

  it('with a future date the claim is approved and the copy passes', async () => {
    const c = await svc.approve('CLM-14', { actor: 'judge', expiresAt: '2027-12-31', now: DEMO_NOW });
    expect(c.status).toBe('approved');
    expect(c.expiresAt).toBe('2027-12-31T00:00:00Z');
    const r = await svc.check({ text: 'Lumora Pay offset 100% of its 2024 cloud emissions.', now: DEMO_NOW });
    expect(r.status).toBe('PASS');
    expect(r.findings[0].verdict).toBe('APPROVED');
    expect((await svc.auditLog({ claimKey: 'CLM-14' }))[0].detail).toMatch(/New expiry: 2027-12-31/);
  });

  it('a claim whose date passed but the sweep has not run yet is treated the same', async () => {
    await expect(svc.approve('CLM-19', { actor: 'judge', now: '2027-03-01T00:00:00Z' })).rejects.toThrow(/expired/);
  });

  it('claims that are still in date need no new expiry', async () => {
    await svc.requestApproval('CLM-4', { actor: 'requester' });
    expect((await svc.approve('CLM-4', { actor: 'judge', now: DEMO_NOW })).status).toBe('approved');
  });

  it('normalizeDate accepts date-picker values and timestamps', () => {
    expect(normalizeDate('2027-06-30')).toBe('2027-06-30T00:00:00Z');
    expect(normalizeDate('2027-06-30T12:30:00.000Z')).toBe('2027-06-30T12:30:00Z');
    expect(normalizeDate('nope')).toBe(null);
  });
});

describe('a stale claim goes back through approval, and the pinned quote is re-verified', () => {
  it('refuses while the quote is gone, accepts once restored, and the sweep keeps it approved', async () => {
    const page = atl.pages.get('1001');
    page.body = AES_SENTENCE;
    page.version = 8;
    await cascade.onPageUpdated('1001');
    expect((await store.getClaim('CLM-1')).status).toBe('stale');

    await expect(svc.approve('CLM-1', { actor: 'judge' })).rejects.toThrow(/Fix or re-pin the evidence, then send the claim for approval/);
    await expect(svc.requestApproval('CLM-1', { actor: 'requester' })).rejects.toThrow(/pinned quote is still missing/);
    expect((await store.getClaim('CLM-1')).status).toBe('stale');

    page.body = SOC_SENTENCE + AES_SENTENCE;
    page.version = 9;
    const pending = await svc.requestApproval('CLM-1', { actor: 'requester' });
    expect(pending.status).toBe('pending');
    expect(pending.approvalRequest.staleReason).toMatch(/quoted sentence was removed/);
    await expect(svc.approve('CLM-1', { actor: 'requester' })).rejects.toThrow(/second person/);
    const c = await svc.approve('CLM-1', { actor: 'judge' });
    expect(c.approval.replaced).toMatch(/quoted sentence was removed/);
    expect(c.status).toBe('approved');
    expect(c.evidence.version).toBe(9);
    expect(c.evidence.staleReason).toBeUndefined();
    expect(await store.backend.get('meta', 'pagever:1001')).toBeUndefined();

    const sweep = await cascade.evidenceSweep();
    expect(sweep.find((x) => x.pageId === '1001').changed).toEqual([]);
    expect((await store.getClaim('CLM-1')).status).toBe('approved');
  });

  it('refuses when the evidence page is gone', async () => {
    atl.pages.delete('1001');
    await cascade.onPageUpdated('1001');
    await expect(svc.approve('CLM-1', { actor: 'judge' })).rejects.toThrow(/is stale/);
    await expect(svc.requestApproval('CLM-1', { actor: 'requester' })).rejects.toThrow(/pinned quote is still missing/);
  });

  it('says so when the page cannot be read', async () => {
    atl.failing.add('1001');
    await expect(svc.approve('CLM-5', { actor: 'judge' })).rejects.toThrow(/Could not read evidence page 1001/);
  });
});

describe('fixCopy output', () => {
  const fix = async (text) => (await svc.fixCopy({ text, now: DEMO_NOW }));

  it('flags copy fixed down to nothing as empty, and only then', async () => {
    const r = await fix('Real-time FX hedging is now available.');
    expect(r).toMatchObject({ text: '', empty: true });
    expect((await fix('We are carbon neutral. Lumora Pay has a SOC 2 Type II report.')).empty).toBe(false);
  });

  it('drops the answer lead-in left behind by a removed question', async () => {
    const r = await fix('Is real-time FX hedging available? Yes: Lumora Pay has a SOC 2 Type II report.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report.');
    expect(r.statusAfter).toBe('PASS');
    // A removed statement leaves a following "Yes" alone.
    expect(spliceClean('Is it fast? Yes, it is.', 0, 11, '')).toBe(' It is.');
    expect(spliceClean('It is fast. Yes, it is.', 0, 11, '')).toBe(' Yes, it is.');
  });

  it('removes a prohibited phrase whose replacement claim has expired', async () => {
    const r = await fix('We are carbon neutral. Lumora Pay has a SOC 2 Type II report.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report.');
    expect(r.statusAfter).toBe('PASS');
  });

  it('fixes only the prohibited clause of the demo copy and keeps the approved AES-256 clause', async () => {
    const r = await fix(DEMO_COPY);
    expect(r.text).toContain('Lumora Pay has a SOC 2 Type II report and protects your money with AES-256 encryption at rest and in transit.');
    expect(r.text).toContain('Lumora Pay reconciles payouts up to 40% faster than manual reconciliation.');
    expect(r.text).not.toMatch(/FX hedging|SOC 2 certified/);
    expect(r.changes.find((c) => c.claimKey === 'CLM-1').from).toBe('Lumora Pay is SOC 2 certified');
    expect(r.statusBefore).toBe('BLOCKED');
    expect(r.statusAfter).toBe('PASS');
    expect((await svc.check({ text: r.text, now: DEMO_NOW })).findings.map((f) => f.claimKey)).toContain('CLM-5');
  });

  it('splices a leading or trailing prohibited clause when the approved wording keeps its subject', async () => {
    const a = await fix('Lumora Pay is SOC 2 compliant and protects your money with AES-256 encryption at rest and in transit.');
    expect(a.text).toBe('Lumora Pay has a SOC 2 Type II report and protects your money with AES-256 encryption at rest and in transit.');
    expect(a.statusAfter).toBe('PASS');
    const b = await fix('Customer data is encrypted at rest with AES-256, and Lumora Pay is SOC 2 certified.');
    expect(b.text).toBe('Customer data is encrypted at rest with AES-256, and Lumora Pay has a SOC 2 Type II report.');
    expect(b.statusAfter).toBe('PASS');
  });

  it('falls back to the whole sentence when the subject would change', async () => {
    const r = await fix('We are SOC 2 certified and protect your money with AES-256 encryption at rest and in transit.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report.');
    expect(r.statusAfter).toBe('PASS');
  });

  it('starts a new sentence when replacement wording for a trailing clause has no shared subject', async () => {
    const r = await fix('Lumora Pay has a SOC 2 Type II report, and it is the best payments platform for global finance teams.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report. Rated 4.8 out of 5 on G2.');
    expect(r.statusAfter).toBe('PASS');
  });

  it('judges two approved claims joined by "and" as two approvals, even when the second has its own "and"', async () => {
    const r = await svc.check({ text: 'Lumora Pay has a SOC 2 Type II report and protects your money with AES-256 encryption at rest and in transit.', now: DEMO_NOW });
    expect(r.status).toBe('PASS');
    expect(r.findings.map((f) => f.claimKey)).toEqual(['CLM-1', 'CLM-5']);
  });

  it('drops a dangling ", and" when the last clause goes', async () => {
    const r = await fix('Lumora Pay has a SOC 2 Type II report, and real-time FX hedging is now available.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report.');
  });

  it('drops a leading clause and keeps the sentence capitalised', async () => {
    const r = await fix('Real-time FX hedging is now available, and Lumora Pay has a SOC 2 Type II report.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report.');
  });

  it('fixes both clauses joined by a semicolon', async () => {
    const r = await fix('Lumora Pay is SOC 2 certified; we are carbon neutral.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report.');
    expect(r.statusAfter).toBe('PASS');
  });

  it('copy with "carbon neutral" never ends BLOCKED', async () => {
    for (const t of ['Lumora Pay is carbon neutral.', 'Lumora Pay is ISO 27001 certified and carbon neutral.', 'Our cloud is carbon neutral, and payouts are instant.']) {
      expect((await fix(t)).statusAfter).not.toBe('BLOCKED');
    }
  });

  it('keeps the sentence after a bold sentence and the blank line before it', async () => {
    const r = await fix('## Security\n\n**Lumora Pay is SOC 2 compliant.** Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+.');
    expect(r.text).toBe('## Security\n\n**Lumora Pay has a SOC 2 Type II report.** Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+.');
    expect(r.statusAfter).toBe('PASS');
  });

  it('keeps one blank line between paragraphs when a paragraph is removed', async () => {
    const r = await fix('Lumora Pay has a SOC 2 Type II report.\n\nReal-time FX hedging is now available.\n\nNo setup fees on any plan.');
    expect(r.text).toBe('Lumora Pay has a SOC 2 Type II report.\n\nNo setup fees on any plan.');
  });

  it('keeps approved wording capitalised after a list marker', async () => {
    const r = await fix('* Lumora Pay is the #1 payments platform\n* No setup fees on any plan');
    expect(r.text).toBe('* Rated 4.8 out of 5 on G2\n* No setup fees on any plan');
  });

  it('does not repeat approved wording the copy already states', async () => {
    const a = await fix('Our AI assistant is hallucination-free. Customer data is not used to train AI models.');
    expect(a.text).toBe('Customer data is not used to train AI models.');
    const b = await fix('* Rated 4.8 out of 5 on G2\n* Lumora Pay is the #1 payments platform\n* The Lumora Pay API has a 99.95% uptime SLA');
    expect(b.text).toBe('* Rated 4.8 out of 5 on G2\n* The Lumora Pay API has a 99.95% uptime SLA');
    expect(b.statusAfter).toBe('PASS');
  });

  it('ends approved wording that replaces a question with a full stop', () => {
    const t = 'Is it SOC 2 certified? Contact us.';
    expect(spliceClean(t, 0, 22, 'Lumora Pay has a SOC 2 Type II report')).toBe('Lumora Pay has a SOC 2 Type II report. Contact us.');
  });

  it('spliceClean drops a dangling connector before a line break', () => {
    const t = 'A is fast, and B is now live.\nNext line.';
    const i = t.indexOf('B is now live');
    expect(spliceClean(t, i, i + 'B is now live'.length, '')).toBe('A is fast.\nNext line.');
  });
  it('spliceClean removes the bare marker of a removed list item', () => {
    const t = '- One.\n- Two is live.\n- Three.';
    const i = t.indexOf('Two');
    expect(spliceClean(t, i, i + 'Two is live.'.length, '')).toBe('- One.\n- Three.');
  });
  it('spliceClean lowercases approved wording that lands mid-sentence, but not proper nouns', () => {
    const t = 'Trusted by banks, we sell no data.';
    expect(spliceClean(t, 18, t.length, 'We never sell customer data')).toBe('Trusted by banks, we never sell customer data.');
    const u = 'Built for teams, the API is always up.';
    expect(spliceClean(u, 17, u.length, 'The Lumora Pay API has a 99.95% uptime SLA')).toBe('Built for teams, the Lumora Pay API has a 99.95% uptime SLA.');
    expect(spliceClean(u, 17, u.length, 'Lumora Pay has a SOC 2 Type II report')).toBe('Built for teams, Lumora Pay has a SOC 2 Type II report.');
  });
});

describe('blockOnUnregistered', () => {
  it('marks the unregistered findings BLOCKED so the gate and recordPublication can list them', async () => {
    await store.saveSettings({ blockOnUnregistered: true });
    const text = 'Lumora Pay is FedRAMP authorized.';
    const r = await svc.check({ text, now: DEMO_NOW });
    expect(r.status).toBe('BLOCKED');
    expect(r.summary).toMatch(/^BLOCKED:/);
    expect(r.findings.filter((f) => f.status === 'BLOCKED').map((f) => f.verdict)).toEqual(['UNREGISTERED']);
    const pub = await svc.recordPublication({ text, channel: 'web' });
    expect(pub.recorded).toBe(false);
    expect(pub.findings.length).toBe(1);
  });

  it('leaves unregistered findings as FIX when the setting is off', async () => {
    const r = await svc.check({ text: 'Lumora Pay is FedRAMP authorized.', now: DEMO_NOW });
    expect(r.status).toBe('FIX');
    expect(r.findings[0].status).toBe('FIX');
  });
});

describe('evidence sweep robustness', () => {
  it('a page that throws 403 does not stop the other pages, and is logged once', async () => {
    atl.failing.add('1002');
    atl.pages.get('1001').body = AES_SENTENCE;
    atl.pages.get('1001').version = 8;
    const res = await cascade.evidenceSweep();
    expect(res.find((x) => x.pageId === '1001').changed).toEqual(['CLM-1']);
    expect(res.find((x) => x.pageId === '1002').error).toMatch(/403/);
    expect((await store.getClaim('CLM-2')).status).toBe('approved');
    await cascade.evidenceSweep();
    const unreadable = (await store.events('CLM-2')).filter((e) => e.type === 'evidence:unreadable');
    expect(unreadable.length).toBe(1);
    atl.failing.delete('1002');
    const ok = await cascade.evidenceSweep();
    expect(ok.find((x) => x.pageId === '1002').changed).toEqual([]);
  });

  it('updateClaim keeps only the page id when a URL is pasted', async () => {
    const prev = await store.getClaim('CLM-3');
    const c = await svc.updateClaim({ key: 'CLM-3', evidence: { ...prev.evidence, pageId: 'https://lumora.atlassian.net/wiki/spaces/LUM/pages/98765/Security+Facts' } }, 'carol');
    expect(c.evidence.pageId).toBe('98765');
    expect((await store.claimsByPage('98765')).map((x) => x.key)).toEqual(['CLM-3']);
  });

  it('cleanPageId', () => {
    expect(cleanPageId('https://x.atlassian.net/wiki/spaces/A/pages/123/Title')).toBe('123');
    expect(cleanPageId('https://x.atlassian.net/wiki/pages/viewpage.action?pageId=456')).toBe('456');
    expect(cleanPageId(' 789 ')).toBe('789');
    expect(cleanPageId('abc')).toBe(null);
    expect(cleanPageId(undefined)).toBe(undefined);
  });
});

describe('HTML to text for pinned quotes', () => {
  it('decodes numeric and named entities', () => {
    expect(htmlToText('<p>Enterprise&#160;customers</p>')).toBe('Enterprise customers');
    expect(htmlToText('<p>We&#8217;re here &amp; there&hellip;</p>')).toBe("We're here & there...");
    expect(htmlToText('<p>&ldquo;Caf&eacute;&rdquo; &#x41;PI &mdash; ok</p>')).toBe('"Café" API - ok');
    expect(htmlToText('<p>&bogus; stays</p>')).toBe('&bogus; stays');
  });

  it('joins inline tags without adding spaces, and breaks lines on blocks', () => {
    expect(htmlToText('<p>99.<span>95</span>% <strong>monthly</strong> availability</p>')).toBe('99.95% monthly availability');
    expect(htmlToText('<p>One</p><p>Two</p>')).toBe('One\n Two');
  });

  it('keeps quotes present through Confluence formatting', () => {
    const body = '<p>We sign Business Associate Agreements for Enterprise&#160;customers.</p>'
      + '<p>Lumora Pay commits to 99.<span>95</span>% monthly API availability.</p>'
      + '<p>Lumora Pay doesn&#8217;t sell personal data.</p>';
    const text = htmlToText(body);
    expect(quoteStillPresent('We sign Business Associate Agreements for Enterprise customers.', text)).toBe(true);
    expect(quoteStillPresent('Lumora Pay commits to 99.95% monthly API availability.', text)).toBe(true);
    expect(quoteStillPresent("Lumora Pay doesn't sell personal data.", text)).toBe(true);
  });

  it('cascade keeps a claim approved when the page only changed its markup', async () => {
    atl.pages.get('1001').body = '<p>Lumora Pay received an <em>unqualified</em> SOC&#160;2 Type&nbsp;II report covering Oct 2025 to Sep 2026.</p>' + AES_SENTENCE;
    const res = await cascade.onPageUpdated('1001');
    expect(res.every((r) => !r.changed)).toBe(true);
  });
});

describe('small service fixes', () => {
  it('audit export titles carry seconds and retry on a title conflict', async () => {
    const a = await svc.exportAudit('me');
    expect(a.page.title).toMatch(/^ProofLedger audit log \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC$/);
    const real = atl.createPage.bind(atl);
    let calls = 0;
    atl.createPage = async (p) => {
      calls += 1;
      if (calls === 1) { const e = new Error('create page failed: 400 title exists'); e.status = 400; throw e; }
      return real(p);
    };
    const b = await svc.exportAudit('me');
    expect(b.page.title).toMatch(/ UTC \(2\)$/);
    atl.createPage = async () => { const e = new Error('create page failed: 500'); e.status = 500; throw e; };
    await expect(svc.exportAudit('me')).rejects.toThrow(/500/);
  });

  it('listClaims ignores case and spaces in filters', async () => {
    expect((await svc.listClaims({ status: ' Stale ' })).map((c) => c.claimKey)).toEqual(['CLM-4', 'CLM-13']);
    expect((await svc.listClaims({ category: 'Certification' })).length).toBeGreaterThan(0);
  });

  it('getClaim accepts lower-case keys', async () => {
    expect((await svc.getClaim(' clm-1 ')).claim.key).toBe('CLM-1');
  });
});

describe('page check with ProofLedger claim macros', () => {
  const macro = (key) => `<ac:adf-extension><ac:adf-node type="extension"><ac:adf-attribute key="extension-key">a/b/static/proofledger-claim-macro</ac:adf-attribute><ac:adf-attribute key="parameters"><ac:adf-parameter key="guest-params"><ac:adf-parameter key="claim-key">${key}</ac:adf-parameter></ac:adf-parameter></ac:adf-attribute></ac:adf-node></ac:adf-extension>`;
  it('passes a page whose macro shows an approved claim', async () => {
    atl.pages.set('2001', { id: '2001', title: 'One-pager', version: 1, body: `<p>Our security story.</p>${macro('CLM-1')}` });
    const r = await svc.checkPage('2001');
    expect(r.result.status).toBe('PASS');
  });
  it('blocks the page once the macro claim goes stale', async () => {
    const c = await store.getClaim('CLM-1');
    await store.saveClaim({ ...c, status: 'stale', evidence: { ...c.evidence, staleReason: 'the quoted sentence was removed' } }, 'test');
    atl.pages.set('2001', { id: '2001', title: 'One-pager', version: 1, body: `<p>Our security story.</p>${macro('CLM-1')}` });
    const r = await svc.checkPage('2001');
    expect(r.result.status).toBe('BLOCKED');
    expect(r.result.findings.find((f) => f.source === 'macro')).toMatchObject({ claimKey: 'CLM-1', verdict: 'STALE' });
    expect(r.result.summary).toMatch(/^BLOCKED: 1 STALE/);
  });
});
