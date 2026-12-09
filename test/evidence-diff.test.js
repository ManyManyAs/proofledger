// Evidence diff and re-pin: closest sentence on the new page version, number changes, the recall
// line, the service calls and the two-person rule after re-pinning.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore, createMemoryBackend } from '../src/store/store.js';
import { createService } from '../src/service.js';
import { createCascade } from '../src/cascade.js';
import { LUMORA_CLAIMS, DEMO_NOW } from '../src/demo/lumora.js';
import { numbersIn, numberChange, closestSentence, evidenceSuggestion, suggestionLine, MIN_SUGGESTION_SCORE } from '../src/evidence-diff.js';
import { evidenceChangeView, showsEvidenceChange, QUOTE_GONE, QUOTE_BACK, REPIN_LABEL, eventLabel } from '../src/frontend/logic.js';

const SOC = 'Lumora Pay received an unqualified SOC 2 Type II report covering Oct 2025 to Sep 2026.';
const SOC_NEW = 'Lumora Pay received an unqualified SOC 2 Type II report covering Oct 2026 to Sep 2027.';
const AES = 'All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.';
const HEAD = '<p>This page is the single source of truth for security and compliance statements about Lumora Pay.</p><h2>Attestations</h2>';
const DASHES = /[–—]/;

function fakeAtl() {
  const pages = new Map();
  return {
    pages, issues: [],
    async getPage(id) { return pages.get(String(id)) || null; },
    async createIssue(f) { this.issues.push(f); return `REC-${this.issues.length}`; },
    async firstSpace() { return { id: '77', key: 'LUM' }; },
    async findPageByTitle() { return '1001'; },
    async updatePage({ id, title, version, body }) { pages.set(String(id), { id: String(id), title, version, body, url: `/wiki/${id}` }); },
  };
}

let store; let atl; let svc; let cascade;
const setPage = (body, version) => atl.pages.set('1001', { id: '1001', title: 'Security & Compliance Facts', version, body: HEAD + body, url: '/wiki/1001' });

beforeEach(async () => {
  store = createStore(createMemoryBackend());
  atl = fakeAtl();
  svc = createService({ store, atl });
  cascade = createCascade({ store, atl });
  await store.saveSettings({ recallProjectKey: 'REC' });
  await store.seed(LUMORA_CLAIMS.map((c) => {
    if (c.key === 'CLM-1' || c.key === 'CLM-5') return { ...c, evidence: { ...c.evidence, pageId: '1001', version: 7, url: '/wiki/1001' } };
    return c;
  }));
  setPage(`<p>${SOC}</p><p>${AES}</p>`, 7);
});

describe('closest sentence and number changes', () => {
  it('finds numbers as written and ignores formatting', () => {
    expect(numbersIn('99.95% uptime for 4,000 businesses, $12 and 3x faster').map((n) => n.key)).toEqual(['99.95%', '4000', '$12', '3x']);
    expect(numbersIn('No numbers here.')).toEqual([]);
  });

  it('reports the first number that changed', () => {
    expect(numberChange(SOC, SOC_NEW)).toEqual({ from: '2025', to: '2026' });
    expect(numberChange('We have 99.95% uptime.', 'We have 99.9% uptime.')).toEqual({ from: '99.95%', to: '99.9%' });
    expect(numberChange('Trusted by 4,000 businesses.', 'Trusted by 4000 businesses.')).toBe(null);
    expect(numberChange('Encrypted with AES.', 'Encrypted with AES-256.')).toBe(null);
    expect(numberChange('Payouts in 2 hours or 3 days.', 'Payouts in 2 hours.')).toEqual({ from: '3', to: null });
  });

  it('suggests the edited sentence with its score, version and number change', () => {
    const s = evidenceSuggestion({ quote: SOC, text: `${SOC_NEW}\n${AES}`, version: 8 });
    expect(s.sentence).toBe(SOC_NEW);
    expect(s.score).toBeGreaterThanOrEqual(MIN_SUGGESTION_SCORE);
    expect(s.version).toBe(8);
    expect(s).toMatchObject({ numberChanged: true, numberFrom: '2025', numberTo: '2026' });
  });

  it('a reworded sentence without number changes has no number flag', () => {
    const s = evidenceSuggestion({ quote: SOC, text: 'Lumora Pay received an unqualified SOC 2 Type II report, covering Oct 2025 to Sep 2026.' });
    expect(s.sentence).toMatch(/report, covering/);
    expect(s.numberChanged).toBeUndefined();
  });

  it('no suggestion when nothing on the page is close', () => {
    expect(evidenceSuggestion({ quote: SOC, text: AES })).toBe(null);
    expect(evidenceSuggestion({ quote: SOC, text: '' })).toBe(null);
  });

  it('never offers a sentence that is another claim\'s evidence', () => {
    const near = 'Lumora Pay received an unqualified SOC 2 Type I report covering Oct 2025 to Sep 2026.';
    expect(closestSentence(SOC, near).sentence).toBe(near);
    expect(evidenceSuggestion({ quote: SOC, text: near, otherQuotes: [near] })).toBe(null);
  });

  it('recall line says what the closest sentence is, in plain words', () => {
    const line = suggestionLine({ sentence: SOC_NEW, numberChanged: true, numberFrom: '2025', numberTo: '2026' });
    expect(line).toBe(`Closest sentence on the new version: "${SOC_NEW}" (the number changed from 2025 to 2026)`);
    expect(suggestionLine(null)).toBe(null);
    expect(suggestionLine({})).toBe(null);
  });
});

describe('cascade stores the suggestion', () => {
  it('quote edited: stale with a suggestion, and the recall task names the closest sentence', async () => {
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p>`, 8);
    const res = await cascade.onPageUpdated('1001');
    expect(res.find((r) => r.claimKey === 'CLM-1').changed).toBe(true);
    const c = await store.getClaim('CLM-1');
    expect(c.status).toBe('stale');
    expect(c.evidence.staleReason).toMatch(/removed from "Security & Compliance Facts" \(v8\)/);
    expect(c.evidence.suggestion).toMatchObject({ sentence: SOC_NEW, version: 8, numberChanged: true, numberFrom: '2025', numberTo: '2026' });
    const issue = atl.issues.find((i) => i.summary.includes('CLM-1'));
    expect(issue.description).toContain(`Closest sentence on the new version: "${SOC_NEW}"`);
    expect(issue.description).not.toMatch(DASHES);
    expect((await store.getClaim('CLM-5')).status).toBe('approved');
  });

  it('quote removed entirely (the demo simulation): no suggestion and no extra recall line', async () => {
    const r = await svc.simulateEvidenceChange({ actor: 'demo', cascade });
    expect(r.claimKey).toBe('CLM-1');
    const c = await store.getClaim('CLM-1');
    expect(c.status).toBe('stale');
    expect(c.evidence.suggestion).toBeUndefined();
    expect(atl.issues[0].description).not.toMatch(/Closest sentence/);
    const diff = await svc.evidenceDiff('CLM-1');
    expect(diff).toMatchObject({ oldQuote: SOC, suggestion: null, numberChanged: false, quotePresent: false, pageUrl: '/wiki/1001' });
    const view = evidenceChangeView(diff);
    expect(view).toMatchObject({ kind: 'gone', message: QUOTE_GONE, canRepin: false });
  });

  it('a broken suggestion never stops the recall', async () => {
    const c = await store.getClaim('CLM-1');
    const broken = { ...c, status: 'stale', evidence: { ...c.evidence, suggestion: { get sentence() { throw new Error('boom'); } } } };
    const out = await cascade.openRecall(broken, 'test', 'cascade');
    expect(out.issueKey).toBe('REC-1');
  });
});

describe('evidenceDiff', () => {
  it('falls back to the stored suggestion when the page cannot be read', async () => {
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p>`, 8);
    await cascade.onPageUpdated('1001');
    atl.getPage = async () => { throw new Error('should not be called'); };
    const d = await svc.evidenceDiff('clm-1');
    expect(d).toMatchObject({ claimKey: 'CLM-1', oldQuote: SOC, numberChanged: true, numberFrom: '2025', numberTo: '2026', pageUrl: '/wiki/1001' });
    expect(d.suggestion.sentence).toBe(SOC_NEW);
  });

  it('page edited again after going stale: the stored suggestion is replaced by the current sentence', async () => {
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p>`, 8);
    await cascade.onPageUpdated('1001');
    const SOC_NEWER = 'Lumora Pay received an unqualified SOC 2 Type II report covering Oct 2027 to Sep 2028.';
    setPage(`<p>${SOC_NEWER}</p><p>${AES}</p>`, 9);
    const d = await svc.evidenceDiff('CLM-1');
    expect(d.suggestion).toMatchObject({ sentence: SOC_NEWER, version: 9 });
    expect(d.quotePresent).toBe(false);
    const c = await svc.repinEvidence('CLM-1', { sentence: d.suggestion.sentence, actor: 'alice' });
    expect(c.evidence.quote).toBe(SOC_NEWER);
  });

  it('keeps the stored suggestion while its sentence is still on the page', async () => {
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p>`, 8);
    await cascade.onPageUpdated('1001');
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p><p>A new paragraph.</p>`, 9);
    const d = await svc.evidenceDiff('CLM-1');
    expect(d.suggestion).toMatchObject({ sentence: SOC_NEW, version: 8 });
  });

  it('original quote restored after going stale: quote is back, nothing to re-pin', async () => {
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p>`, 8);
    await cascade.onPageUpdated('1001');
    setPage(`<p>${SOC}</p><p>${AES}</p>`, 9);
    const d = await svc.evidenceDiff('CLM-1');
    expect(d).toMatchObject({ status: 'stale', quotePresent: true, suggestion: null });
    expect(evidenceChangeView(d)).toMatchObject({ kind: 'quote-back', message: QUOTE_BACK, canRepin: false });
    expect(QUOTE_BACK).not.toMatch(DASHES);
  });

  it('works it out on demand when nothing is stored', async () => {
    const c = await store.getClaim('CLM-1');
    await store.saveClaim({ ...c, status: 'stale', evidence: { ...c.evidence, staleReason: 'edited' } });
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p>`, 9);
    const d = await svc.evidenceDiff('CLM-1');
    expect(d.suggestion).toMatchObject({ sentence: SOC_NEW, version: 9 });
    expect(d.numberChanged).toBe(true);
  });

  it('quote still there, page gone, no Confluence quote, unknown claim', async () => {
    expect((await svc.evidenceDiff('CLM-1')).quotePresent).toBe(true);
    expect(evidenceChangeView(await svc.evidenceDiff('CLM-1'))).toBe(null);
    atl.pages.delete('1001');
    const gone = await svc.evidenceDiff('CLM-1');
    expect(gone.pageMissing).toBe(true);
    expect(evidenceChangeView(gone).kind).toBe('page-missing');
    expect((await svc.evidenceDiff('CLM-2')).suggestion).toBe(null);
    await expect(svc.evidenceDiff('CLM-999')).rejects.toThrow(/No claim CLM-999/);
  });
});

describe('repinEvidence', () => {
  beforeEach(async () => {
    setPage(`<p>${SOC_NEW}</p><p>${AES}</p>`, 8);
    await cascade.onPageUpdated('1001');
  });

  it('pins the new sentence, logs it and sends the claim for approval without approving it', async () => {
    const c = await svc.repinEvidence('CLM-1', { sentence: SOC_NEW, actor: 'alice' });
    expect(c.status).toBe('pending');
    expect(c.evidence.quote).toBe(SOC_NEW);
    expect(c.evidence.version).toBe(8);
    expect(c.evidence.staleReason).toBeUndefined();
    expect(c.evidence.suggestion).toBeUndefined();
    expect(c.approvalRequest).toMatchObject({ by: 'alice', from: 'stale' });
    expect(c.approvalRequest.note).toMatch(/re-pinned/);
    const events = await store.events('CLM-1');
    const repin = events.find((e) => e.type === 'evidence:repinned');
    expect(repin.data).toMatchObject({ from: SOC, to: SOC_NEW, version: 8, pageId: '1001' });
    expect(repin.data.score).toBeGreaterThan(0.5);
    expect(events.some((e) => e.type === 'status:approved' && new Date(e.at) > new Date(repin.at))).toBe(false);
    const audit = await svc.auditLog({ claimKey: 'CLM-1' });
    expect(audit.find((a) => a.type === 'evidence:repinned').detail).toContain(`New quote: "${SOC_NEW}"`);
    expect(eventLabel('evidence:repinned')).toBe('evidence re-pinned');
  });

  it('two-person rule: whoever re-pinned cannot approve; someone else can, and the record says why', async () => {
    await svc.repinEvidence('CLM-1', { sentence: SOC_NEW, actor: 'alice' });
    await expect(svc.approve('CLM-1', { actor: 'alice', now: DEMO_NOW })).rejects.toThrow(/second person/);
    const ok = await svc.approve('CLM-1', { actor: 'bob', now: DEMO_NOW });
    expect(ok.status).toBe('approved');
    expect(ok.approval.evidence.quote).toBe(SOC_NEW);
    expect(ok.approval.replaced).toMatch(/removed from "Security & Compliance Facts"/);
    const r = await svc.check({ text: 'Lumora Pay has a SOC 2 Type II report.', now: DEMO_NOW });
    expect(r.status).toBe('PASS');
  });

  it('refuses a sentence that is not on the page, an empty one and claims without a page', async () => {
    await expect(svc.repinEvidence('CLM-1', { sentence: 'Lumora Pay is SOC 2 certified forever.', actor: 'alice' })).rejects.toThrow(/not on the evidence page/);
    await expect(svc.repinEvidence('CLM-1', { sentence: '  ', actor: 'alice' })).rejects.toThrow(/Choose the sentence/);
    await expect(svc.repinEvidence('CLM-2', { sentence: SOC_NEW, actor: 'alice' })).rejects.toThrow(/not pinned to a Confluence page/);
    expect((await store.getClaim('CLM-1')).status).toBe('stale');
  });

  it('re-pinning an approved claim voids the approval, like editing its evidence', async () => {
    const c5 = await svc.repinEvidence('CLM-5', { sentence: SOC_NEW, actor: 'alice' });
    expect(c5.status).toBe('pending');
    expect(c5.approvalRequest).toMatchObject({ by: 'alice', from: 'approved' });
    expect((await store.events('CLM-5')).some((e) => e.type === 'approval:voided')).toBe(true);
  });

  it('the recall board flags Confluence-pinned stale claims for the evidence box', async () => {
    const board = await svc.recallBoard();
    expect(board.find((x) => x.claimKey === 'CLM-1').evidenceQuote).toBe(SOC);
    await svc.repinEvidence('CLM-1', { sentence: SOC_NEW, actor: 'alice' });
    expect((await svc.recallBoard()).find((x) => x.claimKey === 'CLM-1')).toBeUndefined();
  });
});

describe('evidence box wording', () => {
  it('shows old against new, the number change and the re-pin button', () => {
    const v = evidenceChangeView({ oldQuote: SOC, quotePresent: false, suggestion: { sentence: SOC_NEW, version: 8 }, numberChanged: true, numberFrom: '2025', numberTo: '2026' });
    expect(v).toMatchObject({ kind: 'suggestion', oldQuote: SOC, sentence: SOC_NEW, canRepin: true, buttonLabel: REPIN_LABEL });
    expect(v.numberLine).toBe('The number changed from 2025 to 2026.');
    expect(REPIN_LABEL).toBe('Pin to the new sentence and send for approval');
    const dropped = evidenceChangeView({ oldQuote: SOC, suggestion: { sentence: 'x y z' }, numberChanged: true, numberFrom: '3', numberTo: null });
    expect(dropped.numberLine).toBe('The number 3 is not in the new sentence.');
    expect(evidenceChangeView(null)).toBe(null);
  });

  it('only stale claims pinned to a Confluence quote get the box', () => {
    expect(showsEvidenceChange({ status: 'stale', evidence: { pageId: '1', quote: 'q' } })).toBe(true);
    expect(showsEvidenceChange({ status: 'stale', evidence: { jiraVersion: '1.0' } })).toBe(false);
    expect(showsEvidenceChange({ status: 'approved', evidence: { pageId: '1', quote: 'q' } })).toBe(false);
  });

  it('re-pinning from the recall tab reloads the whole app, not just the tab', () => {
    const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
    expect(read('../src/frontend/index.jsx')).toMatch(/<RecallTab [^>]*reload=\{reload\}/);
    const recall = read('../src/frontend/recall.jsx');
    expect(recall).toMatch(/export function RecallTab\(\{[^}]* reload/);
    expect(recall).toMatch(/onRepinned=\{\(\) => \{[^}]*reload\(\)/);
  });

  it('UI text has no em or en dashes', () => {
    for (const f of ['../src/frontend/evidence-change.jsx', '../src/evidence-diff.js']) {
      expect(readFileSync(new URL(f, import.meta.url), 'utf8')).not.toMatch(DASHES);
    }
  });
});
