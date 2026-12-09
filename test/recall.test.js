// Recall suite: realistic marketing sentences the engine must catch, and informational sentences
// it must leave alone. Each row pins the overall status (PASS, FIX or BLOCKED) and, where it matters,
// the verdict and a phrase the "why" must contain, because the "why" is what users read.
import { describe, it, expect } from 'vitest';
import { checkCopy } from '../src/engine/engine.js';
import { findRiskTerms, negatedBefore, informational, guidanceFor } from '../src/engine/lexicon.js';
import { splitSentences, maskUrls, normalize } from '../src/engine/normalize.js';
import { LUMORA_CLAIMS, DEMO_NOW } from '../src/demo/lumora.js';

const run = (text, claims = LUMORA_CLAIMS) => checkCopy(text, claims, { now: DEMO_NOW, channel: 'web' });
const DASHES = /[\u2013\u2014]/;

// [text, status, verdict expected somewhere in the findings (optional), regex the why must match (optional)]
const RECALL = [
  // Availability absolutes
  ['Our platform never goes down.', 'FIX', 'UNREGISTERED', /cannot be proven/],
  ['Lumora is always on, so your payouts never stop.', 'FIX', 'UNREGISTERED', /uptime SLA/],
  ['Payouts are always on time.', 'FIX', 'UNREGISTERED'],
  ['Switch providers with zero downtime.', 'BLOCKED', 'PROHIBITED'],
  ['Our API has a 99.95% uptime SLA and never goes down.', 'FIX', 'UNREGISTERED'],

  // Vague social proof
  ['Trusted by thousands of businesses across Europe.', 'FIX', 'NEEDS_REVIEW', /exact, current figure/],
  ['Millions of users rely on Lumora every day.', 'FIX', 'UNREGISTERED', /exact, current figure/],
  ['Used by Fortune 500 finance teams.', 'FIX', 'UNREGISTERED', /customer list/],

  // Pricing promises
  ['No hidden charges, just simple pricing.', 'BLOCKED', 'PROHIBITED', /FX and payout fees/],
  ['There are no hidden costs.', 'BLOCKED', 'PROHIBITED'],
  ['Zero hidden fees on every transfer.', 'BLOCKED', 'PROHIBITED'],
  ['We never charge hidden fees.', 'FIX', 'UNREGISTERED', /every fee you charge/],
  ['Lumora is free forever for small teams.', 'BLOCKED', 'PROHIBITED'],

  // Security puffery and absolutes
  ['Bank-grade security for every account.', 'FIX', 'UNREGISTERED', /no technical meaning/],
  ['Protected by military-grade encryption.', 'BLOCKED', 'PROHIBITED', /no technical meaning/],
  ['Your data is 100% secure with us.', 'FIX', 'UNREGISTERED', /cannot be backed up/],
  ['Unbreakable security from day one.', 'FIX', 'UNREGISTERED', /specific controls/],
  ['Your payments are completely safe with Lumora.', 'FIX', 'UNREGISTERED'],
  ['Lumora is not just secure, it is bank-grade.', 'FIX', 'UNREGISTERED'],

  // Guarantees, rankings, superlatives
  ['Guaranteed payouts within one day.', 'FIX', 'UNREGISTERED', /binding promise/],
  ['Unlike other providers, we offer guaranteed same-day payouts.', 'FIX', 'UNREGISTERED'],
  ['The only payments platform built for finance teams.', 'FIX', 'UNREGISTERED', /every competitor/],
  ['The #1 payouts app for startups.', 'FIX', 'UNREGISTERED', /named, current ranking/],
  ['The #1 payments platform in Europe.', 'BLOCKED', 'PROHIBITED'],
  ['Industry-leading fraud protection.', 'FIX', 'UNREGISTERED', /imply a ranking/],
  ['We are the leading provider of payouts in Europe.', 'FIX', 'UNREGISTERED'],
  ['Not only are we the fastest, we are also the cheapest.', 'FIX', 'UNREGISTERED'],
  ['Lumora Pay is ISO 27001 certified and industry-leading.', 'FIX', 'UNREGISTERED'],
  ['Lumora Pay is ISO 27001 certified and the best choice for finance teams.', 'FIX', 'UNREGISTERED'],

  // Environmental
  ['Lumora Pay is carbon neutral.', 'BLOCKED', 'PROHIBITED'],
  ['We reached net zero in 2025.', 'FIX', 'UNREGISTERED', /2024\/825/],
  ['Our goal is net zero by 2030.', 'FIX', 'UNREGISTERED'],
  ['Lumora runs on 100% renewable energy.', 'FIX', 'UNREGISTERED'],

  // Compliance and regulation
  ['We are fully compliant with all regulations.', 'FIX', 'UNREGISTERED', /Name the regulation/],
  ['Lumora is GDPR certified.', 'BLOCKED', 'PROHIBITED', /no GDPR certification/],
  ['Lumora Pay is HIPAA certified.', 'FIX', 'NEEDS_REVIEW', /no official HIPAA certification/],
  ['We are SOC 2 compliant.', 'BLOCKED', 'PROHIBITED'],
  ['Lumora Pay is FDIC insured.', 'FIX', 'UNREGISTERED', /partner bank/],
  ['Lumora is regulated by the FCA.', 'FIX', 'UNREGISTERED', /reference number/],

  // Approved claims stay approved
  ['Lumora Pay has a SOC 2 Type II report.', 'PASS', 'APPROVED'],
  ['Trusted by more than 4,000 businesses.', 'PASS', 'APPROVED'],
  ['There are no setup fees on any plan.', 'PASS', 'APPROVED'],
  ['We never sell customer data.', 'PASS', 'APPROVED'],

  // Informational and negated sentences: no finding
  ['Results are not guaranteed.', 'PASS'],
  ['Past performance does not guarantee future results.', 'PASS'],
  ['We do not guarantee approval for every merchant.', 'PASS'],
  ['No system is 100% secure, so test your own controls too.', 'PASS'],
  ['We do not claim to be the best.', 'PASS'],
  ['Contact our compliance team for a copy of the DPA.', 'PASS'],
  ['Read our guide to GDPR for finance teams.', 'PASS'],
  ['What is SOC 2 and why does it matter?', 'PASS'],
  ['Not sure which plan is best for you? Talk to us.', 'PASS'],
  ['Best practices for rotating API keys.', 'PASS'],
  ['Best regards, the Lumora team.', 'PASS'],
  ['All the best from the Lumora team.', 'PASS'],
  ['Do your best work with Lumora.', 'PASS'],
  ['Leading up to the launch, we ran a public beta.', 'PASS'],
  ['The first step is to connect your bank account.', 'PASS'],
  ['Create your first app in minutes.', 'PASS'],
  ['Our certification process is described on the trust page.', 'PASS'],
  ['Security is our number one priority.', 'PASS'],
  ['Our support team is always on hand to help.', 'PASS'],
  ['Open issue #1 in the tracker.', 'PASS'],
  ['Our team is always online during business hours.', 'PASS'],
  ['Get the best out of Lumora with these tips.', 'PASS'],
  ['Sustainable growth matters to our founders.', 'PASS'],
  ["You're not the only one who hates month-end close.", 'PASS'],
  ['Read the case study at https://lumora.com/blog/soc-2-certified-in-30-days.', 'PASS'],
];

describe('recall table', () => {
  it('has at least 40 rows', () => {
    expect(RECALL.length).toBeGreaterThanOrEqual(40);
  });
  for (const [text, status, verdict, why] of RECALL) {
    it(`${status}: ${text}`, () => {
      const res = run(text);
      const detail = JSON.stringify(res.findings.map((f) => [f.verdict, f.why]));
      expect(res.status, detail).toBe(status);
      if (verdict) expect(res.findings.map((f) => f.verdict), detail).toContain(verdict);
      if (why) {
        const f = res.findings.find((x) => x.verdict === verdict) || res.findings[0];
        expect(f.why, detail).toMatch(why);
      }
    });
  }
  it('no PASS row hides a finding and every why is dash free', () => {
    for (const [text, status] of RECALL) {
      const res = run(text);
      if (status === 'PASS') expect(res.findings.every((f) => f.verdict === 'APPROVED'), text).toBe(true);
      for (const f of res.findings) expect(DASHES.test(f.why), f.why).toBe(false);
    }
  });
});

// A company with an empty register: every risky phrase is UNREGISTERED and the why explains it.
describe('empty register guidance', () => {
  const EMPTY = [
    ['Acme is GDPR certified.', /no official certification/],
    ['Acme is HIPAA certified.', /no official HIPAA certification/],
    ['Acme is SOC 2 certified.', /attestation/],
    ['We are PCI certified.', /Attestation of Compliance/],
    ['Protected by military-grade encryption.', /no technical meaning/],
    ['Acme is carbon neutral.', /offsets/],
    ['An eco-friendly way to pay suppliers.', /Generic green claims/],
    ['Switch with zero downtime.', /uptime SLA/],
    ['Guaranteed approval for every merchant.', /binding promise/],
    ['No hidden fees, ever.', /every fee you charge/],
  ];
  for (const [text, why] of EMPTY) {
    it(`UNREGISTERED with a specific why: ${text}`, () => {
      const res = run(text, []);
      expect(res.status).toBe('FIX');
      expect(res.findings[0].verdict).toBe('UNREGISTERED');
      expect(res.findings[0].why).toMatch(why);
    });
  }
  it('falls back to category advice when a phrase has no note', () => {
    const f = run('Built on a zero-trust architecture.', []).findings[0];
    expect(f.why).toMatch(/^Contains "zero-trust" with no approved claim behind it\. Describe the specific control/);
  });
  it('a prohibited wording without a reason still explains itself', () => {
    expect(run('The best payments platform for finance teams.').findings[0].why).toMatch(/is a prohibited wording\. Superlatives need a named, current ranking/);
    expect(run('Your money is unhackable.').findings[0].why).toMatch(/cannot be backed up/);
  });
  it('a near miss carries the phrase advice too', () => {
    const f = run('Lumora Pay is HIPAA certified.').findings[0];
    expect(f.verdict).toBe('NEEDS_REVIEW');
    expect(f.why).toMatch(/A person should decide whether CLM-4 covers this sentence\. There is no official HIPAA certification/);
  });
  it('lists each phrase once', () => {
    const f = run('Your data is 100% secure with us.', []).findings[0];
    expect(f.why.match(/"100% secure"/g).length).toBe(1);
  });
  it('a figure with no risk term gets plain advice', () => {
    const f = run('Customers cut payment errors by 30%.', []).findings[0];
    expect(f.verdict).toBe('UNREGISTERED');
    expect(f.why).toMatch(/Register it with the data behind it/);
  });
});

describe('negation and informational context', () => {
  it('negatedBefore reads the same clause only', () => {
    const t = 'Results are not guaranteed.';
    expect(negatedBefore(t, t.indexOf('guaranteed'))).toBe(true);
    const u = 'Not cheap, but guaranteed.';
    expect(negatedBefore(u, u.indexOf('guaranteed'))).toBe(false);
  });
  it('"not only" and "no other" are not denials', () => {
    const t = 'Not only the fastest.';
    expect(negatedBefore(t, t.indexOf('the fastest'))).toBe(false);
    const u = 'No other platform is the best.';
    expect(negatedBefore(u, u.indexOf('the best'))).toBe(false);
  });
  it('contractions count as negation', () => {
    const t = "We can't guarantee approval.";
    expect(negatedBefore(t, t.indexOf('guarantee'))).toBe(true);
  });
  it('negation never removes standards or pricing promises', () => {
    expect(findRiskTerms('Not every provider is PCI DSS compliant, but we are.').some((h) => h.entity === 'pcidss')).toBe(true);
    expect(findRiskTerms('We never charge hidden fees.').some((h) => h.category === 'pricing')).toBe(true);
  });
  it('informational sentences drop bare standard names only', () => {
    expect(informational('Read our guide to GDPR.')).toBe(true);
    expect(informational('Read how we became SOC 2 certified.')).toBe(false);
    expect(findRiskTerms('Read our guide to GDPR.')).toEqual([]);
    expect(findRiskTerms('Download our checklist: is your vendor GDPR certified?').length).toBeGreaterThan(0);
  });
  it('guidance prefers a specific note over category advice', () => {
    const hits = findRiskTerms('Industry-leading, GDPR certified platform.');
    expect(guidanceFor(hits)).toMatch(/GDPR has no official certification/);
  });
});

describe('sentence splitter', () => {
  const texts = (t) => splitSentences(t).map((s) => s.text);
  const offsetsOk = (t) => splitSentences(t).every((s) => t.slice(s.start, s.end) === s.text);

  it('keeps abbreviations inside the sentence', () => {
    const t = 'We support wallets, e.g. Apple Pay. Payouts are approx. 40% faster vs. manual work. Lumora Inc. is based in Dublin.';
    expect(texts(t)).toEqual(['We support wallets, e.g. Apple Pay.', 'Payouts are approx. 40% faster vs. manual work.', 'Lumora Inc. is based in Dublin.']);
    expect(offsetsOk(t)).toBe(true);
  });
  it('splits after units and soft abbreviations at a real sentence end', () => {
    expect(texts('Latency is under 200 ms. Contact sales.')).toEqual(['Latency is under 200 ms.', 'Contact sales.']);
    expect(texts('Cards, wallets, etc. We also support SEPA.')).toEqual(['Cards, wallets, etc.', 'We also support SEPA.']);
    expect(texts('We operate in the U.S. and the EU. Our team is in Dublin.')).toEqual(['We operate in the U.S. and the EU.', 'Our team is in Dublin.']);
  });
  it('"No." is a word unless a number follows', () => {
    expect(texts('Is it hard? No. It takes minutes.')).toEqual(['Is it hard?', 'No.', 'It takes minutes.']);
    expect(texts('Ranked No. 1 by analysts. Thanks.')).toEqual(['Ranked No. 1 by analysts.', 'Thanks.']);
  });
  it('keeps decimals and versions together', () => {
    expect(texts('Uptime is 99.95% on v2.1. Nice.')).toEqual(['Uptime is 99.95% on v2.1.', 'Nice.']);
  });
  it('drops bullets, numbers, headings and quote markers', () => {
    const t = '## Why Lumora\n- Bank-grade security\n* Trusted by 4,000+ businesses\n1. Connect your bank.\n2) Send payouts.\n> Lumora is carbon neutral.\n- [x] SOC 2 Type II report';
    expect(texts(t)).toEqual(['Why Lumora', 'Bank-grade security', 'Trusted by 4,000+ businesses', 'Connect your bank.', 'Send payouts.', 'Lumora is carbon neutral.', 'SOC 2 Type II report']);
    expect(offsetsOk(t)).toBe(true);
  });
  it('splits inline bullets', () => {
    expect(texts('Fast • Secure • Trusted by thousands of businesses')).toEqual(['Fast', 'Secure', 'Trusted by thousands of businesses']);
  });
  it('joins a hard-wrapped line that continues in lower case', () => {
    const t = 'Finance teams across Europe pay suppliers with Lumora Pay, which is SOC 2\ncertified and fast.\nContact sales.';
    expect(texts(t)).toEqual(['Finance teams across Europe pay suppliers with Lumora Pay, which is SOC 2\ncertified and fast.', 'Contact sales.']);
    expect(offsetsOk(t)).toBe(true);
    expect(run(t).findings.map((f) => f.verdict)).toContain('PROHIBITED');
  });
  it('does not join a heading or a finished line', () => {
    expect(texts('# Pricing\nsimple and fair')).toEqual(['Pricing', 'simple and fair']);
    expect(texts('No setup fees.\nwe mean it')).toEqual(['No setup fees.', 'we mean it']);
    expect(texts('fast payouts in 32 countries\nlow fees on every plan')).toEqual(['fast payouts in 32 countries', 'low fees on every plan']);
    expect(texts('Lumora Pay is\ncertified')).toEqual(['Lumora Pay is\ncertified']);
  });
  it('does not split inside URLs', () => {
    const t = 'Read more at https://lumora.com/security?ref=nav! We never sell customer data.';
    expect(texts(t)).toEqual(['Read more at https://lumora.com/security?ref=nav!', 'We never sell customer data.']);
  });
  it('closing quotes stay with their sentence', () => {
    expect(texts('They said "it is fast." Then they left.')).toEqual(['They said "it is fast."', 'Then they left.']);
  });
});

describe('URLs', () => {
  it('maskUrls keeps length and hides the address', () => {
    const t = 'See lumora.com/soc-2-certified now.';
    const m = maskUrls(t);
    expect(m.length).toBe(t.length);
    expect(m).not.toMatch(/soc/);
    expect(m.endsWith(' now.')).toBe(true);
  });
  it('a URL never triggers a prohibited wording, and findings show the original text', () => {
    const t = 'Lumora Pay has a SOC 2 Type II report, see https://lumora.com/trust/soc-2-certified.';
    const res = run(t);
    expect(res.findings.map((f) => f.verdict)).toEqual(['APPROVED']);
    expect(res.findings[0].text).toContain('https://lumora.com/trust/soc-2-certified');
  });
});

describe('hidden fee wording', () => {
  it('variants normalize to the prohibited wording', () => {
    expect(normalize('No hidden charges')).toBe('no hidden fees');
    expect(normalize('zero hidden costs')).toBe('no hidden fees');
    expect(normalize('without any hidden fees')).toBe('no hidden fees');
  });
});
