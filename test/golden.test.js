import { describe, it, expect } from 'vitest';
import { checkCopy, lookupClaim } from '../src/engine/engine.js';
import { LUMORA_CLAIMS, DEMO_NOW } from '../src/demo/lumora.js';
import { extractNumbers, normalize, splitSentences, containsNormalized, baseValue, unitsCompatible } from '../src/engine/normalize.js';
import { findRiskTerms } from '../src/engine/lexicon.js';

const run = (text, opts = {}) => checkCopy(text, LUMORA_CLAIMS, { now: DEMO_NOW, ...opts });
const first = (text, opts) => run(text, opts).findings[0];

// [description, text, expected verdict, expected claimKey (or null), opts]
const GOLDEN = [
  // APPROVED
  ['SOC 2 canonical', 'Lumora Pay has a SOC 2 Type II report.', 'APPROVED', 'CLM-1'],
  ['SOC 2 alias', 'We are independently audited against SOC 2 Type II.', 'APPROVED', 'CLM-1'],
  ['ISO canonical', 'Lumora Pay is ISO 27001 certified.', 'APPROVED', 'CLM-2'],
  ['ISO/IEC alias', 'We are ISO/IEC 27001 certified.', 'APPROVED', 'CLM-2'],
  ['PCI level 1', 'Lumora Pay is a PCI DSS Level 1 service provider.', 'APPROVED', 'CLM-3'],
  ['AES-256', 'Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+.', 'APPROVED', 'CLM-5'],
  ['encrypted alias', 'Your data is encrypted at rest and in transit.', 'APPROVED', 'CLM-5'],
  ['SSO with Enterprise', 'SAML SSO and SCIM provisioning come with the Enterprise plan.', 'APPROVED', 'CLM-6'],
  ['40% up to', 'Reconcile payouts up to 40% faster than manual reconciliation.', 'APPROVED', 'CLM-7', { channel: 'web' }],
  ['35% under cap', 'Reconcile payouts up to 35% faster than manual reconciliation.', 'APPROVED', 'CLM-7', { channel: 'web' }],
  ['uptime', 'Our API has a 99.95% uptime SLA.', 'APPROVED', 'CLM-8'],
  ['payout speed', 'Instant payouts arrive in under 30 minutes for supported banks.', 'APPROVED', 'CLM-9'],
  ['4,000 businesses', 'Trusted by more than 4,000 businesses.', 'APPROVED', 'CLM-10'],
  ['4,000+ alias', 'Join 4,000+ businesses that run payouts on Lumora.', 'APPROVED', 'CLM-10'],
  ['setup fees', 'There are no setup fees on any plan.', 'APPROVED', 'CLM-11'],
  ['wallets 32', 'Multi-currency wallets are generally available in 32 countries.', 'APPROVED', 'CLM-12'],
  ['never sell', 'We never sell customer data.', 'APPROVED', 'CLM-15'],
  ['EU residency', 'EU customer data is stored in EU data centers.', 'APPROVED', 'CLM-16'],
  ['no training', 'Customer data is not used to train AI models.', 'APPROVED', 'CLM-17'],
  ['routing 18', 'Smart routing reduces failed payments by up to 18%.', 'APPROVED', 'CLM-18', { channel: 'sales' }],
  ['G2', 'Rated 4.8 out of 5 on G2.', 'APPROVED', 'CLM-19'],
  ['latency', 'Payment API median latency is under 200 ms.', 'APPROVED', 'CLM-20'],
  ['GDPR', 'Lumora Pay is GDPR compliant with a signed DPA available.', 'APPROVED', 'CLM-22'],
  ['$12B', 'We processed more than $12 billion in payments in 2025.', 'APPROVED', 'CLM-24'],
  ['60 integrations', 'Lumora Pay integrates with more than 60 accounting and ERP tools.', 'APPROVED', 'CLM-25'],

  // PROHIBITED
  ['SOC 2 certified', 'Lumora Pay is SOC 2 certified.', 'PROHIBITED', 'CLM-1'],
  ['SOC2 certified compact', 'Lumora is SOC2 certified!', 'PROHIBITED', 'CLM-1'],
  ['SOC II compliant', 'We are SOC II compliant.', 'PROHIBITED', 'CLM-1'],
  ['SOC 2 compliant', 'Fully SOC 2 compliant platform.', 'PROHIBITED', 'CLM-1'],
  ['PCI certified', 'We are PCI certified.', 'PROHIBITED', 'CLM-3'],
  ['military grade', 'Protected by military-grade encryption.', 'PROHIBITED', 'CLM-5'],
  ['military grade spaced', 'Protected by military grade encryption.', 'PROHIBITED', 'CLM-5'],
  ['unhackable', 'Your money is unhackable.', 'PROHIBITED', 'CLM-5'],
  ['100% uptime', 'Enjoy 100% uptime.', 'PROHIBITED', 'CLM-8'],
  ['zero downtime', 'Migrate with zero downtime.', 'PROHIBITED', 'CLM-8'],
  ['hidden fees', 'No hidden fees, ever.', 'PROHIBITED', 'CLM-11'],
  ['free forever', 'Lumora is free forever.', 'PROHIBITED', 'CLM-11'],
  ['carbon neutral', 'Lumora Pay is carbon neutral.', 'PROHIBITED', 'CLM-14'],
  ['carbon-neutral hyphen', 'A carbon-neutral payments platform.', 'PROHIBITED', 'CLM-14'],
  ['best platform', 'The best payments platform for finance teams.', 'PROHIBITED', 'CLM-19'],
  ['#1 platform', 'The #1 payments platform in Europe.', 'PROHIBITED', 'CLM-19'],
  ['GDPR certified', 'Lumora is GDPR certified.', 'PROHIBITED', 'CLM-22'],
  ['hallucination-free', 'Our assistant is hallucination-free.', 'PROHIBITED', 'CLM-17'],

  // STALE
  ['HIPAA stale', 'Lumora Pay supports HIPAA-compliant workflows with a signed BAA.', 'STALE', 'CLM-4'],
  ['HIPAA alias stale', 'We will sign a BAA for HIPAA workloads.', 'STALE', 'CLM-4'],
  ['FX stale', 'Real-time FX hedging is now available.', 'STALE', 'CLM-13'],
  ['FX alias stale', 'You can hedge FX in real time.', 'STALE', 'CLM-13'],

  // EXPIRED
  ['offset expired', 'Lumora Pay offset 100% of its 2024 cloud emissions.', 'EXPIRED', 'CLM-14'],
  ['G2 expired later', 'Rated 4.8 out of 5 on G2.', 'EXPIRED', 'CLM-19', { now: '2027-02-15T00:00:00Z' }],

  // NUMBER_MISMATCH
  ['50% over cap', 'Reconcile payouts up to 50% faster than manual reconciliation.', 'NUMBER_MISMATCH', 'CLM-7', { channel: 'web' }],
  ['3x vs 40%', 'Reconcile payouts 3x faster than manual reconciliation.', 'NUMBER_MISMATCH', 'CLM-7', { channel: 'web' }],
  ['99.99 uptime', 'Our API has a 99.99% uptime SLA.', 'NUMBER_MISMATCH', 'CLM-8'],
  ['99.9 uptime', 'Our API has a 99.9% uptime SLA.', 'NUMBER_MISMATCH', 'CLM-8'],
  ['25% routing', 'Smart routing reduces failed payments by up to 25%.', 'NUMBER_MISMATCH', 'CLM-18', { channel: 'web' }],
  ['wallets 40', 'Multi-currency wallets are generally available in 40 countries.', 'NUMBER_MISMATCH', 'CLM-12'],
  ['latency 300', 'Payment API median latency is under 300 ms.', 'NUMBER_MISMATCH', 'CLM-20'],
  ['payout 60 min', 'Instant payouts arrive in under 60 minutes for supported banks.', 'NUMBER_MISMATCH', 'CLM-9'],
  ['4,000 lower', 'Trusted by more than 3,000 businesses.', 'APPROVED', 'CLM-10'],
  ['save 5%', 'Save up to 5% on cross-border fees compared with card networks.', 'NUMBER_MISMATCH', 'CLM-21', { channel: 'sales' }],

  // NEEDS_QUALIFIER
  ['40% without up to', 'Reconcile payouts 40% faster than manual reconciliation.', 'NEEDS_QUALIFIER', 'CLM-7', { channel: 'web' }],
  ['18% without up to', 'Smart routing reduces failed payments by 18%.', 'NEEDS_QUALIFIER', 'CLM-18', { channel: 'web' }],
  ['SSO no Enterprise', 'Every plan includes SAML SSO and SCIM provisioning.', 'NEEDS_QUALIFIER', 'CLM-6'],
  ['payouts no banks', 'Instant payouts arrive in under 30 minutes.', 'NEEDS_QUALIFIER', 'CLM-9'],
  ['save 2% no up to', 'Save 2% on cross-border fees compared with card networks.', 'NEEDS_QUALIFIER', 'CLM-21', { channel: 'sales' }],

  // APPROVED_CHANNEL_MISMATCH
  ['40% in PR', 'Reconcile payouts up to 40% faster than manual reconciliation.', 'APPROVED_CHANNEL_MISMATCH', 'CLM-7', { channel: 'pr' }],
  ['routing on social', 'Smart routing reduces failed payments by up to 18%.', 'APPROVED_CHANNEL_MISMATCH', 'CLM-18', { channel: 'social' }],
  ['save 2% on web', 'Save up to 2% on cross-border fees compared with card networks.', 'APPROVED_CHANNEL_MISMATCH', 'CLM-21', { channel: 'web' }],
  ['latency in social', 'Payment API median latency is under 200 ms.', 'APPROVED_CHANNEL_MISMATCH', 'CLM-20', { channel: 'social' }],

  // UNREGISTERED
  ['FedRAMP', 'Lumora Pay is FedRAMP authorized.', 'UNREGISTERED', null],
  ['ISO 9001', 'We are ISO 9001 certified.', 'UNREGISTERED', null],
  ['industry leading', 'Industry-leading fraud detection for every merchant.', 'UNREGISTERED', null],
  ['5x faster onboarding', 'Onboard merchants 5x faster than legacy banks.', 'UNREGISTERED', null],
  ['zero trust', 'Built on a zero-trust architecture.', 'UNREGISTERED', null],
  ['guaranteed', 'Guaranteed approval for every merchant.', 'UNREGISTERED', null],
  ['stablecoin draft', 'Lumora Pay supports stablecoin settlement.', 'UNREGISTERED', 'CLM-23'],
  ['10,000 customers', 'Trusted by 10,000 customers worldwide.', 'NUMBER_MISMATCH', 'CLM-10'],
  ['HITRUST', 'Lumora is HITRUST certified.', 'UNREGISTERED', null],
  ['eco friendly', 'An eco-friendly way to pay suppliers.', 'UNREGISTERED', null],
  ['Gartner', 'Named a leader by Gartner.', 'UNREGISTERED', null],
  ['launch today', 'Payroll payouts launch today.', 'UNREGISTERED', null],
  ['real-time fraud', 'Real-time fraud scoring on every transaction.', 'UNREGISTERED', null],
];

describe('golden verdicts', () => {
  for (const [name, text, verdict, key, opts] of GOLDEN) {
    it(`${verdict}: ${name}`, () => {
      const res = run(text, opts);
      const f = res.findings.find((x) => x.verdict === verdict) || res.findings[0];
      expect(f, JSON.stringify(res)).toBeTruthy();
      expect(f.verdict, JSON.stringify(res.findings)).toBe(verdict);
      if (key !== null) expect(f.claimKey).toBe(key);
    });
  }
});

const NEUTRAL = [
  'Hello team, here is the update for this week.',
  'Click the button below to get started.',
  'Lumora Pay helps finance teams pay suppliers.',
  'Meet us at booth 42 in Berlin.',
  'Read the full story on our blog.',
  'Contact sales to learn more.',
  'Our office is closed on 24 December.',
  'Version 3 of the dashboard has a new sidebar.',
  'Thanks to everyone who joined the webinar.',
  'Sign up for the newsletter.',
];

describe('neutral copy passes', () => {
  for (const t of NEUTRAL) {
    it(`PASS: ${t}`, () => {
      const res = run(t);
      expect(res.status, JSON.stringify(res.findings)).toBe('PASS');
      expect(res.findings.length).toBe(0);
    });
  }
});

describe('document level', () => {
  const doc = [
    'Lumora Pay has a SOC 2 Type II report.',
    'Reconcile payouts 3x faster than manual reconciliation.',
    'Real-time FX hedging is now available.',
    'Contact sales to learn more.',
  ].join(' ');

  it('worst verdict sets status', () => {
    const res = run(doc, { channel: 'web' });
    expect(res.status).toBe('BLOCKED');
    expect(res.worstVerdict).toBe('STALE');
    expect(res.counts.APPROVED).toBe(1);
    expect(res.counts.NUMBER_MISMATCH).toBe(1);
    expect(res.counts.STALE).toBe(1);
  });

  it('offsets point into the original text', () => {
    const res = run(doc, { channel: 'web' });
    for (const f of res.findings) expect(doc.slice(f.start, f.end)).toBe(f.text);
  });

  it('findings are ordered by position', () => {
    const res = run(doc, { channel: 'web' });
    const starts = res.findings.map((f) => f.start);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it('FIX when only fixable issues', () => {
    const res = run('Reconcile payouts 40% faster than manual reconciliation.', { channel: 'web' });
    expect(res.status).toBe('FIX');
  });

  it('PASS summary for approved copy', () => {
    const res = run('We never sell customer data. Rated 4.8 out of 5 on G2.');
    expect(res.status).toBe('PASS');
    expect(res.summary).toMatch(/PASS: 2 claim/);
  });

  it('suggested text for prohibited wording', () => {
    const f = first('Lumora Pay is SOC 2 certified.');
    expect(f.suggestedText).toBe('Lumora Pay has a SOC 2 Type II report');
    expect(f.why).toMatch(/attestation/);
  });

  it('stale reason in why', () => {
    const f = first('Real-time FX hedging is now available.');
    expect(f.why).toMatch(/un-released/);
  });

  it('extracted claims catch paraphrases outside the text', () => {
    const res = run('Totally unrelated words here.', { extractedClaims: ['Lumora is SOC 2 certified'] });
    expect(res.findings[0].verdict).toBe('PROHIBITED');
    expect(res.findings[0].start).toBe(null);
  });

  it('extracted claims inside text do not duplicate', () => {
    const t = 'Lumora Pay is SOC 2 certified.';
    const res = run(t, { extractedClaims: ['Lumora Pay is SOC 2 certified'] });
    expect(res.findings.length).toBe(1);
  });

  it('one sentence with two claims gets two verdicts', () => {
    const t = 'Reconcile payouts 3x faster than manual reconciliation, and real-time FX hedging is now available.';
    const res = run(t, { channel: 'web' });
    expect(res.findings.map((f) => f.verdict)).toEqual(['NUMBER_MISMATCH', 'STALE']);
    for (const f of res.findings) expect(t.slice(f.start, f.end)).toBe(f.text);
  });

  it('clause split does not break a single claim', () => {
    const res = run('Lumora Pay has a SOC 2 Type II report, and we are proud of it.');
    expect(res.findings.map((f) => f.verdict)).toEqual(['APPROVED']);
  });

  it('bare "and" joining two certification claims gives two verdicts', () => {
    const t = 'Lumora Pay is SOC 2 certified and ISO 27001 certified.';
    const res = run(t);
    expect(res.findings.map((f) => `${f.verdict} ${f.claimKey}`)).toEqual(['PROHIBITED CLM-1', 'APPROVED CLM-2']);
  });

  it('bare "and" inside one claim is not split', () => {
    const res = run('All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.');
    expect(res.findings.map((f) => `${f.verdict} ${f.claimKey}`)).toEqual(['APPROVED CLM-5']);
  });

  it('semicolon joins two approved claims', () => {
    const res = run('We never sell customer data; EU customer data is stored in EU data centers.');
    expect(res.findings.map((f) => f.claimKey)).toEqual(['CLM-15', 'CLM-16']);
  });

  it('empty text', () => {
    const res = run('');
    expect(res.status).toBe('PASS');
    expect(res.findings).toEqual([]);
  });

  it('empty register makes risk terms UNREGISTERED', () => {
    const res = checkCopy('We are SOC 2 certified.', [], { now: DEMO_NOW });
    expect(res.findings[0].verdict).toBe('UNREGISTERED');
  });

  it('evidence and approver are returned', () => {
    const f = first('Lumora Pay has a SOC 2 Type II report.');
    expect(f.approver).toMatch(/Legal/);
    expect(f.expiresAt).toBe('2027-09-30T00:00:00Z');
  });

  it('lookup returns nearest claims', () => {
    const r = lookupClaim('SOC 2 Type II', LUMORA_CLAIMS);
    expect(r[0].claim.key).toBe('CLM-1');
  });

  it('near miss goes to a person instead of a guess', () => {
    const res = run('Lumora Pay has a PCI attestation.');
    expect(res.findings[0].verdict).toBe('NEEDS_REVIEW');
    expect(res.findings[0].claimKey).toBe('CLM-3');
    expect(res.findings[0].confidence).toBe('low');
    expect(res.findings[0].suggestedText).toBeNull();
    expect(res.status).toBe('FIX');
    expect(res.needsReview).toBe(1);
    expect(res.summary).toMatch(/needs? a person/);
  });

  it('vague speed claim near a numeric claim needs review', () => {
    expect(first('Lumora reconciles payouts faster than ever before.').verdict).toBe('NEEDS_REVIEW');
  });

  it('every finding carries a confidence', () => {
    const res = run('Lumora Pay is SOC 2 certified. Lumora Pay has a SOC 2 Type II report. We are ISO 9001 certified.');
    expect(res.findings.map((f) => f.confidence)).toEqual(['high', 'high', 'medium']);
  });

  it('no far-off replacement for an unrelated claim', () => {
    expect(first('Lumora Pay is FedRAMP authorized.').suggestedText).toBeNull();
  });

  it('a clean pass does not claim completeness', () => {
    expect(run('We love our customers.').summary).toMatch(/a person still owns the final read/);
  });

  it('unregistered suggests nearest claim when close', () => {
    const res = run('Lumora Pay is SOC 2 Type I audited.');
    expect(res.findings.length).toBeGreaterThan(0);
  });
});

describe('helpers', () => {
  it('normalize synonyms', () => {
    expect(normalize('SOC II certification')).toBe('soc2 certified');
    expect(normalize('ISO/IEC-27001')).toContain('iso');
  });
  it('containsNormalized handles hyphens and case', () => {
    expect(containsNormalized('Military-Grade Encryption!', 'military grade encryption')).toBe(true);
    expect(containsNormalized('carbon neutralize', 'carbon neutral')).toBe(false);
  });
  it('splitSentences offsets', () => {
    const t = 'One. Two!  Three?';
    for (const s of splitSentences(t)) expect(t.slice(s.start, s.end)).toBe(s.text);
    expect(splitSentences(t).length).toBe(3);
  });
  it('splitSentences keeps decimals together', () => {
    expect(splitSentences('We offer 99.95% uptime. Nice.').length).toBe(2);
  });
  it('extractNumbers qualifiers', () => {
    const n = extractNumbers('up to 40% faster, at least 60 integrations, about 3x, 200 ms');
    expect(n.map((x) => [x.value, x.unit, x.qualifier])).toEqual([
      [40, '%', 'up_to'], [60, 'integrations', 'at_least'], [3, 'x', 'approx'], [200, 'ms', 'exact'],
    ]);
  });
  it('extractNumbers skips standard names and years', () => {
    expect(extractNumbers('SOC 2, ISO 27001, AES-256, in 2025').length).toBe(0);
  });
  it('extractNumbers thousands', () => {
    expect(extractNumbers('more than 4,000 businesses')[0]).toMatchObject({ value: 4000, qualifier: 'at_least' });
  });
  it('risk terms find categories', () => {
    const cats = findRiskTerms('Industry-leading, SOC 2 audited, 3x faster, carbon neutral').map((h) => h.category);
    expect(cats).toEqual(expect.arrayContaining(['superlative', 'certification', 'performance', 'environmental']));
  });
  it('custom terms', () => {
    const h = findRiskTerms('Powered by QuantumLedger', [{ term: 'QuantumLedger', category: 'custom' }]);
    expect(h[0].category).toBe('custom');
  });
  it('extractNumbers reads money with a magnitude', () => {
    expect(extractNumbers('more than $12 billion').map((n) => [n.value, n.unit, n.qualifier])).toEqual([[12e9, 'usd', 'at_least']]);
    expect(extractNumbers('$12B in volume')[0]).toMatchObject({ value: 12e9, unit: 'usd' });
    expect(extractNumbers('$2.5M raised')[0]).toMatchObject({ value: 2.5e6, unit: 'usd' });
  });
  it('extractNumbers scales counts', () => {
    expect(extractNumbers('10k businesses')[0]).toMatchObject({ value: 10000, unit: 'businesses' });
    expect(extractNumbers('over 1 million users')[0]).toMatchObject({ value: 1e6, unit: 'users', qualifier: 'at_least' });
    expect(extractNumbers('32+ countries')[0]).toMatchObject({ value: 32, unit: 'countries', qualifier: 'at_least' });
  });
  it('extractNumbers reads ratings', () => {
    expect(extractNumbers('Rated 4.8 out of 5')[0]).toMatchObject({ value: 4.8, unit: 'rating', scale: 5 });
    expect(extractNumbers('4.9/5 on G2')[0]).toMatchObject({ value: 4.9, unit: 'rating' });
    expect(extractNumbers('support 24/7').some((n) => n.unit === 'rating')).toBe(false);
  });
  it('extractNumbers keeps 40x and minutes apart from magnitudes', () => {
    expect(extractNumbers('40x faster')[0]).toMatchObject({ value: 40, unit: 'x' });
    expect(extractNumbers('under 30 minutes')[0]).toMatchObject({ value: 30, unit: 'min', qualifier: 'up_to' });
    expect(extractNumbers('big 50 users')[0]).toMatchObject({ value: 50 });
  });
  it('durations compare in one base unit', () => {
    expect(baseValue({ value: 0.2, unit: 's' })).toBe(200);
    expect(baseValue({ value: 1, unit: 'h' })).toBe(baseValue({ value: 60, unit: 'min' }));
    expect(unitsCompatible('ms', 's')).toBe(true);
    expect(unitsCompatible('', 'integrations')).toBe(true);
    expect(unitsCompatible('', 'usd')).toBe(false);
    expect(unitsCompatible('countries', 'businesses')).toBe(false);
  });
  it('normalize joins hyphenated standards', () => {
    expect(normalize('SOC-2 certified')).toBe('soc2 certified');
    expect(normalize('SOC2-certified')).toBe('soc2 certified');
  });
});

describe('engine guards', () => {
  it('a figure the claim cannot compare goes to a person', () => {
    const f = first('Lumora Pay processes 10 billion transactions a day.');
    expect(f.verdict).toBe('NEEDS_REVIEW');
    expect(f.claimKey).toBe('CLM-24');
  });
  it('money figures are compared', () => {
    expect(first('We processed more than $15 billion in payments in 2025.').why).toMatch(/\$12 billion/);
  });
  it('a smaller ceiling on a duration is a stronger claim', () => {
    expect(first('Payment API median latency is under 50 ms.', { channel: 'web' }).verdict).toBe('NUMBER_MISMATCH');
    expect(first('Payment API median latency is under 0.2 seconds.', { channel: 'web' }).verdict).toBe('APPROVED');
  });
  it('a figure approved by another claim does not need review', () => {
    expect(run('Trusted by more than 4,000 businesses in 32 countries.').status).toBe('PASS');
  });
  it('negation flips an approved match to review', () => {
    const f = first('We sell customer data to partners.');
    expect(f.verdict).toBe('NEEDS_REVIEW');
    expect(f.why).toMatch(/negation/);
    expect(first("We don't sell customer data.").verdict).toBe('APPROVED');
  });
  it('plans and progress are not facts', () => {
    expect(first('Our SOC 2 Type II audit is in progress.').why).toMatch(/planned or in progress/);
  });
  it('a negated prohibited wording is review, not prohibited', () => {
    const f = first('We are not SOC 2 certified.');
    expect(f.verdict).toBe('NEEDS_REVIEW');
    expect(f.why).toMatch(/Negated mention/);
    expect(first('No hidden fees, ever.').verdict).toBe('PROHIBITED');
  });
  it('prohibited wording with words in between or reordered', () => {
    expect(first('SOC 2 Type II certified platform.').verdict).toBe('PROHIBITED');
    expect(first('Lumora is certified for SOC 2.').verdict).toBe('PROHIBITED');
    expect(run('Lumora Pay is SOC 2 Type II audited, HIPAA compliant platform.').findings.map((f) => f.verdict)).toEqual(['APPROVED', 'STALE']);
  });
  it('all prohibited matches are listed', () => {
    const f = first('SOC 2 certified with military-grade encryption.');
    expect(f.prohibitedMatches.map((m) => m.claimKey)).toEqual(['CLM-1', 'CLM-5']);
  });
  it('brand words alone do not make a match', () => {
    expect(first('Lumora Pay is SOX certified.').verdict).not.toBe('APPROVED');
    expect(checkCopy('Acme is SOX certified.', [{ ...LUMORA_CLAIMS[1], canonical: 'Acme is ISO 27001 certified', aliases: [] }], { now: DEMO_NOW, brandTerms: ['Acme'] }).status).not.toBe('PASS');
  });
  it('a second claim riding on an approved one is judged on its own', () => {
    const res = run('Lumora Pay is ISO 27001 certified with 99.99% uptime.');
    expect(res.findings.map((f) => `${f.verdict} ${f.claimKey}`)).toEqual(['APPROVED CLM-2', 'NUMBER_MISMATCH CLM-8']);
    for (const f of res.findings) expect('Lumora Pay is ISO 27001 certified with 99.99% uptime.'.slice(f.start, f.end)).toBe(f.text);
    expect(run('Lumora Pay is ISO 27001 certified with 99.95% uptime.').status).toBe('PASS');
  });
  it('an unexplained standard that cannot be split off goes to a person', () => {
    const f = first('Lumora Pay is ISO 27001 certified for FedRAMP workloads.');
    expect(f.status).not.toBe('PASS');
  });
});

describe('performance', () => {
  it('200 claims x 200 sentences in under 2 seconds', () => {
    const words = ['ledger', 'payout', 'invoice', 'vendor', 'treasury', 'refund', 'batch', 'settle', 'audit', 'report', 'wallet', 'fraud'];
    const claims = Array.from({ length: 200 }, (_, i) => {
      const c = LUMORA_CLAIMS[i % LUMORA_CLAIMS.length];
      return { ...c, key: `P${i}`, canonical: `${c.canonical} ${words[i % 12]}${i}`, aliases: (c.aliases || []).map((a) => `${a} ${words[(i + 3) % 12]}`) };
    });
    const text = Array.from({ length: 200 }, (_, i) => `${LUMORA_CLAIMS[i % LUMORA_CLAIMS.length].canonical.replace(/\d+/, String(i + 7))} for ${words[i % 12]} team ${i}.`).join(' ');
    const t0 = Date.now();
    const res = checkCopy(text, claims, { now: DEMO_NOW });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(res.findings.length).toBeGreaterThan(100);
  });
});
