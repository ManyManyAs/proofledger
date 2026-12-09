import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import {
  overviewFromClaims, normalizeOverview, kpis, donutData, categoryBarData, statusPalette, approvalBlock, whoDisplay,
  requesterName, onboardingSteps, evidencePage, globalPageUrl, issuePath, isoFromDate, isFutureDate, validateProposal,
  proposalPayload, timeline, eventAppearance, bylineSummary, simulateMessage, prettyCategory, daysUntil, errorText, totalClaims,
  pickOverview, claimControls, claimMissing, CLAIM_GONE, approverDisplay, eventLabel,
} from '../src/frontend/logic.js';
import { LUMORA_CLAIMS } from '../src/demo/lumora.js';
import {
  leadDaysValue, parseLeadDays, parseBrandTerms, brandTermsText, brandTermsChanged, DEFAULT_BRAND_TERMS, DEFAULT_RENEWAL_LEAD_DAYS,
} from '../src/frontend/settingsLogic.js';
import * as engine from '../src/engine/engine.js';

const NOW = new Date('2026-12-09T12:00:00Z');
const ACC = '5b10ac8d82e05b22cc7d4ef5';

describe('overview fallback from register claims', () => {
  const claims = [
    { key: 'CLM-1', status: 'approved', category: 'certification', canonical: 'A', expiresAt: '2026-12-20T00:00:00Z' },
    { key: 'CLM-2', status: 'approved', category: 'certification', canonical: 'B', expiresAt: '2027-06-01T00:00:00Z' },
    { key: 'CLM-3', status: 'stale', category: 'security', canonical: 'C', evidence: { staleReason: 'quote removed', staleAt: '2026-12-08T10:00:00Z' } },
    { key: 'CLM-4', status: 'expired', category: 'environmental', canonical: 'D', expiresAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z' },
    { key: 'CLM-5', status: 'pending', category: 'performance', canonical: 'E' },
    { key: 'CLM-6', status: 'approved', category: 'pricing', canonical: 'F', expiresAt: '2026-12-01T00:00:00Z' },
  ];
  const ov = overviewFromClaims(claims, NOW);

  it('counts statuses and categories', () => {
    expect(ov.counts).toEqual({ approved: 3, stale: 1, expired: 1, pending: 1 });
    expect(ov.byCategory).toContainEqual({ category: 'certification', status: 'approved', n: 2 });
    expect(totalClaims(ov.counts)).toBe(6);
  });

  it('lists only approved claims expiring in the next 30 days', () => {
    expect(ov.expiringSoon.map((e) => e.key)).toEqual(['CLM-1']);
  });

  it('puts the newest stale claim first with its reason', () => {
    expect(ov.recentStale[0]).toMatchObject({ claimKey: 'CLM-3', reason: 'quote removed', recallIssue: null });
    expect(ov.recentStale[1].reason).toBe('expired 2026-11-01');
    // Stale claims are not recall tasks; the browser cannot see those, so the count is unknown.
    expect(ov.openRecalls).toBe(null);
    expect(ov.fallback).toBe(true);
  });

  it('keeps an unknown recall count unknown and says so on the tile', () => {
    const n = normalizeOverview(ov);
    expect(n.openRecalls).toBe(null);
    const tile = kpis(n).find((k) => k.key === 'recalls');
    expect(tile).toMatchObject({ value: '-', hint: 'see the Recall tab', tone: 'neutral' });
  });

  it('works on the full demo register', () => {
    const demo = overviewFromClaims(LUMORA_CLAIMS, NOW);
    expect(totalClaims(demo.counts)).toBe(LUMORA_CLAIMS.length);
    expect(demo.counts.stale).toBeGreaterThan(0);
  });

  it('survives empty or partial payloads', () => {
    expect(overviewFromClaims(null).counts).toEqual({});
    const n = normalizeOverview({ counts: { approved: 2 } });
    expect(n).toMatchObject({ byCategory: [], expiringSoon: [], recentStale: [], openRecalls: 0 });
  });
});

describe('overview charts and tiles', () => {
  it('builds four KPI tiles', () => {
    const t = kpis(normalizeOverview({ counts: { approved: 5, stale: 1, expired: 2, pending: 3 }, openRecalls: 2 }));
    expect(t.map((k) => [k.key, k.value])).toEqual([['approved', 5], ['attention', 3], ['pending', 3], ['recalls', 2]]);
    expect(t[1].tone).toBe('danger');
    expect(t[3]).toMatchObject({ hint: '2 recall tasks open', tone: 'warning' });
    expect(kpis(normalizeOverview({ counts: {}, openRecalls: 1 }))[3].hint).toBe('1 recall task open');
    expect(kpis(normalizeOverview({ counts: {}, openRecalls: 0 }))[3]).toMatchObject({ value: 0, hint: 'no open recall tasks', tone: 'neutral' });
  });

  it('uses the server overview when it has the expected shape, else falls back', () => {
    const server = {
      counts: { approved: 1, stale: 1 }, byCategory: [{ category: 'security', status: 'stale', n: 1 }],
      expiringSoon: [], recentStale: [{ claimKey: 'CLM-3', recallIssue: 'REC-1' }], openRecalls: 1, fallback: false,
    };
    const used = pickOverview(server, []);
    expect(used.fallback).toBe(false);
    expect(used.openRecalls).toBe(1);
    expect(used.recentStale[0].recallIssue).toBe('REC-1');
    const claims = [{ key: 'CLM-1', status: 'stale', category: 'security', canonical: 'X' }];
    // Old payload shape (byStatus, byCategory object) and failures both fall back.
    expect(pickOverview({ byStatus: { approved: 1 }, byCategory: {} }, claims, NOW)).toMatchObject({ fallback: true, counts: { stale: 1 } });
    expect(pickOverview(null, claims, NOW).fallback).toBe(true);
  });

  it('orders donut slices by status and drops zeros', () => {
    expect(donutData({ stale: 1, approved: 4, draft: 0 })).toEqual([
      { status: 'approved', label: 'Approved', value: 4 },
      { status: 'stale', label: 'Stale', value: 1 },
    ]);
  });

  it('sorts category bars by total and prettifies labels', () => {
    const rows = categoryBarData([
      { category: 'ai', status: 'approved', n: 1 },
      { category: 'social_proof', status: 'stale', n: 1 },
      { category: 'social_proof', status: 'approved', n: 2 },
      { category: 'pricing', status: 'draft', n: 0 },
    ]);
    expect(rows).toEqual([
      { category: 'Social proof', status: 'Approved', n: 2 },
      { category: 'Social proof', status: 'Stale', n: 1 },
      { category: 'AI', status: 'Approved', n: 1 },
    ]);
  });

  it('maps every status to a chart colour token', () => {
    const p = statusPalette(['approved', 'stale', 'weird']);
    expect(p[0]).toEqual({ key: 'Approved', value: '#22A06B' });
    expect(p[1].value).toBe('#E2483D');
    expect(p[2].value).toBe('#B3B9C4');
  });

  it('counts days until expiry', () => {
    expect(daysUntil('2026-12-19T12:00:00Z', NOW)).toBe(10);
    expect(daysUntil('nope', NOW)).toBe(null);
  });
});

describe('two-person rule in the UI', () => {
  const claim = { key: 'CLM-9', status: 'pending', createdBy: 'creator-acc-0000000000000', approvalRequest: { by: ACC } };
  it('blocks the requester and the creator', () => {
    expect(approvalBlock({ claim, me: ACC, settings: {} })).toMatch(/Two-person rule/);
    expect(approvalBlock({ claim, me: 'creator-acc-0000000000000', settings: {} })).toMatch(/someone else/);
  });
  it('allows someone else, or anyone when the rule is off', () => {
    expect(approvalBlock({ claim, me: 'other-acc-000000000000000', settings: {} })).toBe(null);
    expect(approvalBlock({ claim, me: ACC, settings: { separationOfDuties: false } })).toBe(null);
    expect(approvalBlock({ claim, me: null, settings: {} })).toBe(null);
  });
  it('blocks only approve and reject: your own draft still gets the note field and no warning', () => {
    const blocked = 'Two-person rule: someone else must approve this claim.';
    expect(claimControls({ claim: { status: 'draft' }, blocked })).toMatchObject({ showNote: true, showBlockedWarning: false, canApprove: false, canReject: false });
    expect(claimControls({ claim: { status: 'approved' }, blocked })).toMatchObject({ showNote: false, showBlockedWarning: false });
    expect(claimControls({ claim: { status: 'pending' }, blocked })).toMatchObject({ showNote: false, showBlockedWarning: true, canApprove: true, canReject: false });
    expect(claimControls({ claim: { status: 'pending' }, blocked: null })).toMatchObject({ showNote: true, showBlockedWarning: false, canReject: true });
    expect(claimControls({ claim: { status: 'expired' }, blocked: null })).toMatchObject({ showExpiry: true, showNote: true });
    expect(claimControls({ claim: { status: 'expired' }, blocked })).toMatchObject({ showExpiry: false, showBlockedWarning: true });
    expect(claimControls({ claim: null, blocked: null })).toMatchObject({ showNote: false, canApprove: false });
  });
});

describe('stale claims in the claim modal', () => {
  it('offer Send for approval, never Approve or Re-approve', () => {
    for (const blocked of [null, 'Two-person rule: someone else must approve this claim.']) {
      expect(claimControls({ claim: { status: 'stale' }, blocked })).toMatchObject({ canApprove: false, canRequest: true, canReject: false, showNote: true, showBlockedWarning: false });
    }
    expect(claimControls({ claim: { status: 'draft' }, blocked: null }).canRequest).toBe(true);
    for (const status of ['pending', 'approved', 'expired', 'retired']) expect(claimControls({ claim: { status }, blocked: null }).canRequest).toBe(false);
  });
  it('the modal renders the Send for approval button from canRequest', () => {
    const src = readFileSync(new URL('../src/frontend/modals.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/ctl\.canRequest \? <LoadingButton.*requestApproval.*Send for approval/);
  });
});

describe('settings audit events', () => {
  it('have a friendly label and show SETTINGS in the claim column', () => {
    expect(eventLabel('settings:changed')).toBe('settings changed');
    expect(eventAppearance('settings:changed')).not.toBe('default');
    const src = readFileSync(new URL('../src/frontend/index.jsx', import.meta.url), 'utf8');
    // Only CLM- keys become buttons; SETTINGS, COPY and AUDIT render as text.
    expect(src).toMatch(/e\.claimKey\.startsWith\('CLM-'\).*<Text>\{e\.claimKey\}<\/Text>/);
  });
});

describe('claim modal loading', () => {
  it('treats a getClaim answer without a claim as not found', () => {
    expect(claimMissing(null)).toBe(true);
    expect(claimMissing({ me: ACC })).toBe(true);
    expect(claimMissing({ claim: null, me: ACC })).toBe(true);
    expect(claimMissing({ claim: { key: 'CLM-1' }, me: ACC })).toBe(false);
    expect(CLAIM_GONE).toBe('This claim is no longer in the register.');
  });
});

describe('approver display', () => {
  it('shows a User card for an account ID and plain text for a typed name', () => {
    expect(approverDisplay({ approver: ACC, approval: { by: ACC } })).toEqual({ kind: 'user', id: ACC });
    expect(approverDisplay({ approver: 'u2', approval: { by: 'u2' } })).toEqual({ kind: 'user', id: 'u2' });
    expect(approverDisplay({ approver: '712020:2c3d4e5f-aaaa-bbbb-cccc-1234567890ab' })).toMatchObject({ kind: 'user' });
    expect(approverDisplay({ approver: 'Dana Kim (Security)', approval: { by: ACC } })).toEqual({ kind: 'name', text: 'Dana Kim (Security)' });
    expect(approverDisplay({})).toEqual({ kind: 'name', text: '-' });
  });
});

describe('people display', () => {
  it('prefers a display name, then an account card, then plain text', () => {
    expect(whoDisplay(ACC, 'Marcus Lee (Product Marketing)')).toEqual({ kind: 'name', text: 'Marcus Lee (Product Marketing)' });
    expect(whoDisplay(ACC)).toEqual({ kind: 'user', id: ACC });
    expect(whoDisplay('scheduler')).toEqual({ kind: 'name', text: 'scheduler' });
    expect(whoDisplay(null)).toEqual({ kind: 'name', text: 'system' });
  });
  it('reads the requester name from the approval request or the creator', () => {
    expect(requesterName({ approvalRequest: { byName: 'Marcus' }, createdByName: 'X' })).toBe('Marcus');
    expect(requesterName({ createdByName: 'Dana' })).toBe('Dana');
    expect(requesterName(null)).toBe(null);
  });
});

describe('getting started', () => {
  it('tracks register, recall project and evidence page', () => {
    expect(onboardingSteps({ claims: [], settings: {} }).map((s) => s.done)).toEqual([false, false, false]);
    const claims = [{ key: 'CLM-1', evidence: { pageId: 42, url: '/wiki/x', label: 'Facts' } }];
    expect(onboardingSteps({ claims, settings: { recallProjectKey: 'REC' } }).every((s) => s.done)).toBe(true);
    expect(evidencePage(claims)).toEqual({ pageId: '42', url: '/wiki/x', label: 'Facts' });
    expect(evidencePage([{ key: 'CLM-2' }])).toBe(null);
  });
});

describe('links', () => {
  it('builds the Jira global page path from the module localId', () => {
    const app = '1a2b3c4d-1111-2222-3333-444455556666';
    const env = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    expect(globalPageUrl(`ari:cloud:ecosystem::extension/${app}/${env}/static/proofledger-byline`)).toBe(`/jira/apps/${app}/${env}`);
    expect(globalPageUrl('something else')).toBe(null);
  });
  it('builds issue paths', () => {
    expect(issuePath('REC-12')).toBe('/browse/REC-12');
    expect(issuePath(null)).toBe(null);
  });
});

describe('dates for re-approval', () => {
  it('turns a picked date into an ISO timestamp', () => {
    expect(isoFromDate('2027-03-01')).toBe('2027-03-01T00:00:00Z');
    expect(isoFromDate('')).toBe(null);
    expect(isoFromDate('03/01/2027')).toBe(null);
  });
  it('only accepts future dates', () => {
    expect(isFutureDate('2027-01-01', NOW)).toBe(true);
    expect(isFutureDate('2026-12-01', NOW)).toBe(false);
    expect(isFutureDate('', NOW)).toBe(false);
  });
});

describe('propose claim form', () => {
  it('requires wording and a full evidence link', () => {
    expect(validateProposal({ text: '' }).text).toBeTruthy();
    expect(validateProposal({ text: 'short' }).text).toBeTruthy();
    expect(validateProposal({ text: 'Payouts settle in under 2 hours', evidenceUrl: 'wiki/page' }).evidenceUrl).toBeTruthy();
    expect(validateProposal({ text: 'Payouts settle in under 2 hours', evidenceUrl: 'https://x.atlassian.net/wiki/1' })).toEqual({});
  });
  it('builds the resolver payload from select values', () => {
    expect(proposalPayload({
      text: ' Payouts settle in under 2 hours. ', category: { label: 'Performance', value: 'performance' },
      channels: [{ label: 'web', value: 'web' }, 'sales'], evidenceUrl: ' ', rationale: 'launch',
    })).toEqual({ text: 'Payouts settle in under 2 hours', category: 'performance', channels: ['web', 'sales'], evidenceUrl: null, rationale: 'launch' });
  });
});

describe('recall timeline', () => {
  it('shows the last events oldest first with tones', () => {
    const t = timeline([
      { at: '2026-12-08T10:00:00Z', type: 'recall:opened' },
      { at: '2026-12-01T10:00:00Z', type: 'status:approved' },
      { at: '2026-12-08T10:00:00Z', type: 'status:stale', seq: -1 },
    ]);
    expect(t.map((x) => x.label)).toEqual(['approved', 'stale', 'recall opened']);
    expect(t.map((x) => x.appearance)).toEqual(['success', 'removed', 'moved']);
  });
  it('collapses repeated steps and hides routine checks', () => {
    const t = timeline([
      { at: '2026-12-05T10:00:00Z', type: 'imported' },
      { at: '2026-12-06T10:00:00Z', type: 'imported' },
      { at: '2026-12-06T11:00:00Z', type: 'evidence:checked' },
      { at: '2026-12-07T10:00:00Z', type: 'status:stale' },
      { at: '2026-12-08T10:00:00Z', type: 'imported' },
    ]);
    expect(t.map((x) => x.label)).toEqual(['stale', 'imported']);
  });
  it('colours audit events', () => {
    expect(eventAppearance('approval:rejected')).toBe('removed');
    expect(eventAppearance('approval:requested')).toBe('inprogress');
    expect(eventAppearance('something')).toBe('default');
  });
});

describe('byline summary', () => {
  it('returns null when the page could not be read', () => {
    expect(bylineSummary(null)).toBe(null);
    expect(bylineSummary({})).toBe(null);
  });
  it('counts findings and keeps only the ones to review', () => {
    const s = bylineSummary({ result: { status: 'BLOCKED', findings: [{ verdict: 'APPROVED' }, { verdict: 'PROHIBITED', text: 'x' }] }, evidenceFor: [] });
    expect(s.status).toBe('BLOCKED');
    expect(s.issues).toHaveLength(1);
    expect(s.countLine).toBe('2 claims found: 1 approved, 1 to review.');
  });
  it('says so when there are no claims', () => {
    expect(bylineSummary({ result: { status: 'PASS', findings: [] } }).countLine).toMatch(/No objective claims/);
  });
});

describe('messages', () => {
  it('describes a simulated evidence change', () => {
    const m = simulateMessage({ pageId: '1', removedQuote: 'We sign BAAs.', result: [{ claimKey: 'CLM-4', changed: true }, { claimKey: 'CLM-1', changed: false }] });
    expect(m).toBe('Removed "We sign BAAs." from the evidence page. CLM-4 is now stale and recall tasks are open.');
    expect(simulateMessage({})).toMatch(/Recall tab/);
  });
  it('cleans error text and categories', () => {
    expect(errorText(new Error('Error: boom'))).toBe('boom');
    expect(prettyCategory('social_proof')).toBe('Social proof');
  });
});

describe('frontend source hygiene', () => {
  const dir = new URL('../src/frontend/', import.meta.url);
  const files = readdirSync(dir).filter((f) => /\.(jsx?|js)$/.test(f));
  it('has no em or en dashes', () => {
    for (const f of files) expect(readFileSync(new URL(f, dir), 'utf8')).not.toMatch(/[–—]/);
  });
  it('does not call the removed setStatus resolver', () => {
    for (const f of files) expect(readFileSync(new URL(f, dir), 'utf8')).not.toMatch(/['"]setStatus['"]/);
  });
  it('opens the claim when its wording is clicked in the register', () => {
    const src = readFileSync(new URL('index.jsx', dir), 'utf8');
    expect(src).toMatch(/<ClaimText claim=\{c\} onOpen=\{onOpen\} \/>/);
    expect(src).not.toMatch(/<Heading size="large">ProofLedger<\/Heading>/);
  });
});

describe('settings: renewal reminder and brand names', () => {

  it('shows 30 days unless a valid lead time is stored, like the renewal sweep', () => {
    expect(DEFAULT_RENEWAL_LEAD_DAYS).toBe(30);
    expect(leadDaysValue({})).toBe(30);
    expect(leadDaysValue(null)).toBe(30);
    expect(leadDaysValue({ renewalLeadDays: 'abc' })).toBe(30);
    expect(leadDaysValue({ renewalLeadDays: -4 })).toBe(30);
    expect(leadDaysValue({ renewalLeadDays: 0 })).toBe(0);
    expect(leadDaysValue({ renewalLeadDays: '45' })).toBe(45);
  });

  it('accepts whole numbers from 0 to 365 and explains anything else', () => {
    expect(parseLeadDays('14')).toEqual({ value: 14 });
    expect(parseLeadDays(' 0 ')).toEqual({ value: 0 });
    expect(parseLeadDays(365)).toEqual({ value: 365 });
    expect(parseLeadDays('').error).toMatch(/Enter/);
    expect(parseLeadDays('7.5').error).toMatch(/whole number/);
    expect(parseLeadDays('-3').error).toMatch(/whole number/);
    expect(parseLeadDays('400').error).toMatch(/365/);
  });

  it('splits brand names on commas, trims and drops blanks and repeats', () => {
    expect(parseBrandTerms(' Lumora Pay ,, Lumora , lumora,  ')).toEqual(['Lumora Pay', 'Lumora']);
    expect(parseBrandTerms('Acme\nAcme   Cloud')).toEqual(['Acme', 'Acme Cloud']);
    expect(parseBrandTerms('')).toEqual([]);
    expect(parseBrandTerms(undefined)).toEqual([]);
    expect(parseBrandTerms(Array.from({ length: 30 }, (_, i) => `B${i}`).join(','))).toHaveLength(20);
    expect(parseBrandTerms('x'.repeat(100))[0]).toHaveLength(60);
  });

  it('round trips to the text field and detects real changes only', () => {
    expect(brandTermsText(['Acme', 'Acme Cloud'])).toBe('Acme, Acme Cloud');
    expect(brandTermsText(null)).toBe('');
    expect(brandTermsChanged('Acme, Acme Cloud ', ['Acme', 'Acme Cloud'])).toBe(false);
    expect(brandTermsChanged('Acme', ['Acme', 'Acme Cloud'])).toBe(true);
    expect(brandTermsChanged('', undefined)).toBe(false);
  });

  it('uses the same default brand names as the engine', () => {
    expect(DEFAULT_BRAND_TERMS).toEqual(engine.DEFAULT_BRAND_TERMS);
  });

  it('saved brand names make the brand and "we" forms match the same claim', () => {
    const claim = { key: 'CLM-1', status: 'approved', category: 'certification', canonical: 'Acme Cloud is SOC 2 certified', aliases: [] };
    const res = engine.checkCopy('We are SOC 2 certified.', [claim], { now: NOW, brandTerms: parseBrandTerms('Acme Cloud, Acme') });
    expect(res.findings.some((f) => f.claimKey === 'CLM-1')).toBe(true);
  });

  it('wires both fields into the Settings tab', () => {
    const src = readFileSync(new URL('../src/frontend/index.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/renewalLeadDays:/);
    expect(src).toMatch(/brandTerms:/);
    expect(src).toMatch(/Renewal reminder \(days before expiry\)/);
  });
});
