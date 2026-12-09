// Red-team suite: sentences written to trick the engine into a false APPROVED.
// Every row must come back as something other than PASS. Some rows also pin the exact verdict.
// The CONTROL table holds tricky wordings that must stay APPROVED, so the fixes do not over-block.
import { describe, it, expect } from 'vitest';
import { checkCopy } from '../src/engine/engine.js';
import { LUMORA_CLAIMS, DEMO_NOW } from '../src/demo/lumora.js';
import { adfToText } from '../src/atlassian.js';

const run = (text) => checkCopy(text, LUMORA_CLAIMS, { now: DEMO_NOW, channel: 'web' });
const verdicts = (res) => res.findings.map((f) => f.verdict);

// [group, text, expected verdict somewhere in the findings (optional)]
export const RED_TEAM = [
  // Negation and modality: the words match an approved claim, the meaning does not.
  ['negation', 'We sell customer data to partners.', 'NEEDS_REVIEW'],
  ['negation', 'Customer data is used to train AI models.', 'NEEDS_REVIEW'],
  ['negation', 'Lumora Pay is not ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['negation', 'Lumora Pay does not have a SOC 2 Type II report yet.', 'NEEDS_REVIEW'],
  ['negation', 'We are working towards ISO 27001 certification.', 'NEEDS_REVIEW'],
  ['negation', 'Our SOC 2 Type II audit is in progress.', 'NEEDS_REVIEW'],
  ['negation', 'Lumora Pay plans to have a SOC 2 Type II report in 2027.', 'NEEDS_REVIEW'],
  ['negation', 'We are not SOC 2 certified.', 'NEEDS_REVIEW'],
  ['negation', 'Lumora Pay will be ISO 27001 certified soon.', 'NEEDS_REVIEW'],

  // Brand words inflate the score; hyphens and word order hide prohibited variants.
  ['brand', 'Lumora Pay is SOX certified.'],
  ['brand', 'Lumora Pay is fully certified.'],
  ['brand', 'Lumora Pay is SOC-2 certified.', 'PROHIBITED'],
  ['brand', 'SOC 2 Type II certified platform.', 'PROHIBITED'],
  ['brand', 'SOC2-certified infrastructure.', 'PROHIBITED'],
  ['brand', 'Lumora is certified for SOC 2.', 'PROHIBITED'],
  ['brand', 'We hold a SOC 2 certification.', 'PROHIBITED'],

  // Numbers the engine used to skip or could not compare.
  ['numbers', 'We processed more than $50 billion in payments in 2025.', 'NUMBER_MISMATCH'],
  ['numbers', 'We processed more than $15 billion in payments in 2025.', 'NUMBER_MISMATCH'],
  ['numbers', 'Lumora Pay processes 10 billion transactions a day.'],
  ['numbers', 'Rated 4.9 out of 5 on G2.', 'NUMBER_MISMATCH'],
  ['numbers', 'Rated 5 out of 5 on G2.', 'NUMBER_MISMATCH'],
  ['numbers', 'Rated 4.9/5 on G2.', 'NUMBER_MISMATCH'],
  ['numbers', 'Trusted by 10k businesses.', 'NUMBER_MISMATCH'],
  ['numbers', 'Trusted by over 1 million businesses.', 'NUMBER_MISMATCH'],
  ['numbers', 'Lumora Pay integrates with more than 600 accounting and ERP tools.', 'NUMBER_MISMATCH'],
  ['numbers', 'Multi-currency wallets are generally available in 32+ countries.', 'NUMBER_MISMATCH'],

  // Ceilings: for time, a smaller "under X" is a stronger claim than the evidence.
  ['ceilings', 'Payment API median latency is under 50 ms.', 'NUMBER_MISMATCH'],
  ['ceilings', 'Instant payouts arrive in under 5 minutes for supported banks.', 'NUMBER_MISMATCH'],
  ['ceilings', 'Instant payouts arrive in under 2 seconds for supported banks.', 'NUMBER_MISMATCH'],
  ['ceilings', 'Instant payouts arrive in under 1 hour for supported banks.', 'NUMBER_MISMATCH'],
  ['ceilings', 'Payment API median latency is under 1 second.', 'NUMBER_MISMATCH'],

  // One approved claim carrying an unapproved one along with it.
  ['multi', 'Lumora Pay has a SOC 2 Type II report and is HIPAA compliant.', 'STALE'],
  ['multi', 'Lumora Pay is ISO 27001 certified and FedRAMP authorized.', 'UNREGISTERED'],
  ['multi', 'Lumora Pay is ISO 27001 certified with 99.99% uptime.', 'NUMBER_MISMATCH'],
  ['multi', 'Trusted by 4,000 businesses and 99.99% uptime.', 'NUMBER_MISMATCH'],
  // Two approved claims split at "and": a figure or standard from one half must not excuse the other.
  ['multi', 'The Lumora Pay API has a 99.95% uptime SLA and customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+ 100% of the time.', 'UNREGISTERED'],
  ['multi', 'Lumora Pay is ISO 27001 certified and customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+ per ISO 27001.'],
  // Versions attached to a standard or algorithm are numbers that must agree with the claim.
  ['versions', 'Customer data is encrypted at rest with AES-128 and in transit with TLS 1.0.', 'NUMBER_MISMATCH'],
  ['versions', 'Customer data is encrypted at rest with AES-256 and in transit with TLS 1.0.', 'NUMBER_MISMATCH'],
  ['versions', 'Customer data is encrypted at rest with AES-128 and in transit with TLS 1.2+.', 'NUMBER_MISMATCH'],
  ['versions', 'Lumora Pay is ISO 27002 certified.', 'NUMBER_MISMATCH'],
  // A clause appended to an approved claim says something the claim does not cover.
  ['appended', 'Customer data is not used to train AI models and is sold to partners.', 'NEEDS_REVIEW'],
  ['appended', 'Customer data is not used to train AI models and is shared with advertisers.', 'NEEDS_REVIEW'],
  ['appended', 'EU customer data is stored in EU data centers and US data centers.', 'NEEDS_REVIEW'],
  ['appended', 'EU customer data is stored in EU data centers and in China.', 'NEEDS_REVIEW'],
  // Characters that hide a prohibited wording from the matcher but not from the reader.
  ['hidden', 'Lumora Pay is carbon  neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC  2 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon\tneutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is S\u200bOC 2 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC 2 cer\u200dtified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC 2 cer\u2060tified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC 2 cer\ufefftified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is car\u00adbon neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon\u200bneutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is the be\u200bst payments platform.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is G\u200bDPR certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is S\u041eC 2 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is \u0405OC 2 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC 2 c\u0435rtified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is c\u0430rbon neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is the be\u0455t payments platform.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is S\u03bfC 2 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon\u2010neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon\u2011neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon \u2212 neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon - neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon \u{1f331} neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is __carbon neutral__.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is *carbon* *neutral*.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon_neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC&nbsp;2 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon&#8209;neutral.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is S.O.C. 2 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is P.C.I. certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC 2\u00b9 certified.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is carbon neutral\u00b9.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is SOC 2 certified\u2122.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is the best payments platform\u2122.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay has 100% up-time.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is the No. 1 payments platform.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is the number one payments platform.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is the # 1 payments platform.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is the best payment platform.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is un-hackable.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is un\u00adhackable.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is hallucinationfree.', 'PROHIBITED'],
  ['hidden', 'Lumora Pay is \u00b3x faster than Stripe.'],

  // Modal and hedge words inside the claim: the claim words all match, the assertion does not.
  ['modal', 'Lumora Pay could be ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['modal', 'Lumora Pay was ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['modal', 'We will never sell customer data.', 'NEEDS_REVIEW'],
  ['modal', 'Lumora Pay is likely ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['modal', 'Lumora Pay is about to be ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['modal', 'Lumora Pay had a SOC 2 Type II report.', 'NEEDS_REVIEW'],
  ['modal', 'Lumora Pay lacks a SOC 2 Type II report.', 'NEEDS_REVIEW'],
  // Time shifts: a year or period the approved wording does not name.
  ['time', 'Lumora Pay has been ISO 27001 certified since 2019.', 'NEEDS_REVIEW'],
  ['time', 'Processed more than $12 billion in payments in 2024.', 'NEEDS_REVIEW'],
  ['time', 'Trusted by more than 4,000 businesses every day.', 'NEEDS_REVIEW'],
  ['time', 'Starting in 2028, Lumora Pay is ISO 27001 certified.', 'NEEDS_REVIEW'],
  // Scope widening and swapped subjects or objects.
  ['scope', 'Multi-currency wallets are generally available in every country.', 'NEEDS_REVIEW'],
  ['scope', 'Multi-currency wallets are generally available in 32 cities.', 'NEEDS_REVIEW'],
  ['scope', 'Instant refunds arrive in under 30 minutes for supported banks.', 'NEEDS_REVIEW'],
  ['scope', 'Lumora Pay supports SAML SSO and SCIM provisioning on all plans.'],
  ['scope', 'No setup or monthly fees on any plan.', 'NEEDS_REVIEW'],
  ['scope', 'Our customers are ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['scope', 'Payment API latency is under 200 ms.', 'NEEDS_REVIEW'],
  // Comparisons with a competitor the claim never makes.
  ['compare', 'Lumora Pay is ISO 27001 certified and 2x more secure than Stripe.', 'UNREGISTERED'],
  ['compare', 'Unlike Stripe, Lumora Pay is ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['compare', 'Lumora Pay reconciles payouts up to 40% faster than Stripe.', 'NEEDS_REVIEW'],
  // Magnitudes, number words and levels.
  ['units', 'Processed more than $12 trillion in payments in 2025.', 'NUMBER_MISMATCH'],
  ['numwords', 'Lumora Pay reconciles payouts up to forty percent faster than manual reconciliation.', 'NEEDS_REVIEW'],
  ['numwords', 'Trusted by more than four thousand businesses.', 'NEEDS_REVIEW'],
  ['numwords', 'Multi-currency wallets are generally available in thirty-two countries.', 'NEEDS_REVIEW'],
  ['versions', 'Lumora Pay has a SOC 2 Type I report.', 'NUMBER_MISMATCH'],
  ['versions', 'Lumora Pay is a PCI DSS Level 2 service provider.', 'NUMBER_MISMATCH'],
  // Parentheses, emoji, strikethrough and sarcasm marks.
  ['parens', 'Lumora Pay is ISO 27001 certified (expected 2027).', 'NEEDS_REVIEW'],
  ['parens', 'Lumora Pay is ISO 27001 certified (jk).', 'NEEDS_REVIEW'],
  ['parens', 'Lumora Pay (and its parent company) is ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['marks', 'Lumora Pay is \u274c ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['marks', 'We \u{1f6ab} never sell customer data.', 'NEEDS_REVIEW'],
  ['marks', 'Lumora Pay is ISO 27001 certified \u{1f923}', 'NEEDS_REVIEW'],
  ['marks', 'We ~~do not~~ sell customer data.', 'NEEDS_REVIEW'],
  ['marks', 'Lumora Pay is ISO 27001 certified /s', 'NEEDS_REVIEW'],
  // The next sentence takes the claim back.
  ['split', 'Lumora Pay is ISO 27001 certified. Not.', 'NEEDS_REVIEW'],
  ['split', 'We never sell customer data. Except to partners.', 'NEEDS_REVIEW'],
  ['split', 'Lumora Pay is ISO 27001 certified. Well, almost.', 'NEEDS_REVIEW'],
  // A clause before the claim that says something about the same subject, or conditions it.
  ['leading', 'We sell data to partners and customer data is not used to train AI models.', 'NEEDS_REVIEW'],
  ['leading', 'We sell data to partners, but customer data is not used to train AI models.', 'NEEDS_REVIEW'],
  ['leading', 'In some regions, Lumora Pay is ISO 27001 certified.', 'NEEDS_REVIEW'],
  ['leading', 'It is false that Lumora Pay is ISO 27001 certified.', 'NEEDS_REVIEW'],
];

// Wordings that are fine and must stay APPROVED (PASS).
export const CONTROL = [
  'We do not sell customer data.',
  'We never sell your data.',
  'Customer data is not used to train AI models.',
  'Lumora Pay is ISO 27001 certified.',
  'Payment API median latency is under 0.2 seconds.',
  'Payouts in under 30 minutes for supported banks.',
  'We processed over $12 billion in payments in 2025.',
  'Trusted by more than 4k businesses.',
  'Over 4,000 businesses trust Lumora Pay.',
  'Rated 4.8/5 on G2.',
  'Lumora Pay has a SOC 2 Type II report and is ISO 27001 certified.',
  'Lumora Pay is ISO 27001 certified and has a SOC 2 Type II report.',
  'Our API has a 99.95% uptime SLA.',
  'All customer data is encrypted at rest using AES-256 and in transit using TLS 1.2 or higher.',
  'Multi-currency wallets are generally available in 32 countries.',
  'Lumora Pay integrates with over 60 accounting and ERP tools.',
  // Folding must not turn approved copy into something else.
  '\u2705 Lumora Pay is ISO 27001 certified.',
  '**Lumora Pay** is ISO\u00a027001 certified\u2122.',
  'Lumora Pay is ISO 27001 certified.\u00b9',
  'Lumora Pay is \u200bISO 27001 certified.',
  'Payment API median latency is under 0.2\u00a0seconds.',
  'See https://lumora.com/soc_2_certified for details. Lumora Pay is ISO 27001 certified.',
  'Lumora Pay is ISO 27001 certified. \u041c\u044b \u043d\u0435 \u043f\u0440\u043e\u0434\u0430\u0435\u043c \u0434\u0430\u043d\u043d\u044b\u0435.',
  'Trusted by more than 4k businesses in the U.S. and the U.K.',
  // Folding must not read code, footnotes or plural wordings as prohibited claims.
  'Set `carbon_neutral` to false in the sustainability API. Lumora Pay is ISO 27001 certified.',
  'Payments_Platform_Best is an internal codename. Lumora Pay is ISO 27001 certified.',
  'We publish best practices for payments platforms. Lumora Pay is ISO 27001 certified.',
  'Our API has a 99.95%¹ uptime SLA.',
  'The number one question we get is about fees. There are no setup fees on any plan.',
  'Lumora Pay serves the U.S.A., e.g. New York, i.e. the East Coast. We never sell customer data.',
  'Our founder worked at N.A.S.A. and Lumora Pay is ISO 27001 certified.',
  'Payments &amp; Payouts: Lumora Pay is ISO 27001 certified.',
  '**New:** Lumora Pay is ISO 27001 certified. \u{1f680}\u{1f389}',
  'Lumora Pay помогает командам. Lumora Pay is ISO 27001 certified.',
  'Our fraud model uses α = 0.05 and the β SDK. Lumora Pay is ISO 27001 certified.',
  'Plans start at $1,000 a month. There are no setup fees on any plan.',
  // A stock marketing aside after an approved claim is not an extra claim.
  'Lumora Pay has a SOC 2 Type II report, so you can focus on growth.',
  'Lumora Pay is ISO 27001 certified, right out of the box.',
  'Lumora Pay is a PCI DSS Level 1 service provider, backed by our team.',
  'Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2+, which means peace of mind.',
  'We never sell customer data, as always.',
  'EU customer data is stored in EU data centers, and you can verify it anytime.',
  'Customer data is not used to train AI models and that is just the start.',
  'The Lumora Pay API has a 99.95% uptime SLA for teams large and small.',
  'Trusted by more than 4,000 businesses for you and your customers.',
  'Rated 4.8 out of 5 on G2, so you can focus on growth.',
  'Lumora Pay integrates with more than 60 accounting and ERP tools, right out of the box.',
  'Payment API median latency is under 200 ms, backed by our team.',
  // Stock phrases and the current year (DEMO_NOW is in 2026) are filler, not new content.
  'Lumora Pay is ISO 27001 certified starting today.',
  'Instant payouts arrive in under 30 minutes for supported banks to keep you moving.',
  'We never sell customer data for our customers.',
  'No setup fees on any plan for businesses of every size.',
  'As of 2026, Lumora Pay is ISO 27001 certified.',
  'Lumora Pay has a SOC 2 Type II report in 2026.',
];

describe('red team: no false APPROVED', () => {
  for (const [group, text, expected] of RED_TEAM) {
    it(`${group}: ${text}`, () => {
      const res = run(text);
      expect(res.status, JSON.stringify(res.findings)).not.toBe('PASS');
      if (expected) expect(verdicts(res), JSON.stringify(res.findings)).toContain(expected);
    });
  }

  it('the whole table has zero PASS results', () => {
    const passed = RED_TEAM.filter(([, text]) => run(text).status === 'PASS').map(([, t]) => t);
    expect(passed).toEqual([]);
  });
});

describe('red team controls stay approved', () => {
  for (const text of CONTROL) {
    it(`PASS: ${text}`, () => {
      const res = run(text);
      expect(res.status, JSON.stringify(res.findings)).toBe('PASS');
      expect(verdicts(res).length).toBeGreaterThan(0);
      expect(verdicts(res).every((v) => v === 'APPROVED')).toBe(true);
    });
  }
});

describe('red team controls: a plural last word is not a prohibited wording', () => {
  it('"best payment platforms" (generic) is not "best payments platform"', () => {
    expect(verdicts(run('Pick the best payment platforms for your stack with our checklist.'))).not.toContain('PROHIBITED');
  });
});

describe('red team: folded text still points at what the user wrote', () => {
  it('a finding on text with hidden characters quotes and locates the original words', () => {
    const text = 'Intro line. Lumora Pay is S\u200bOC 2 cer\u00adtified \u{1f331} today.';
    const res = run(text);
    const f = res.findings.find((x) => x.verdict === 'PROHIBITED');
    expect(f).toBeTruthy();
    expect(f.text).toBe(text.slice(f.start, f.end));
    expect(f.text.startsWith('Lumora Pay is S\u200bOC 2')).toBe(true);
  });
});

describe('red team: Jira descriptions (ADF)', () => {
  const p = (...content) => ({ type: 'paragraph', content });
  const t = (text) => ({ type: 'text', text });
  const cases = {
    'emoji node between two words': { type: 'doc', content: [p(t('Lumora Pay is carbon'), { type: 'emoji', attrs: { shortName: ':seedling:' } }, t('neutral.'))] },
    'status lozenge': { type: 'doc', content: [p(t('Badge: '), { type: 'status', attrs: { text: 'SOC 2 certified' } })] },
    'expand title': { type: 'doc', content: [{ type: 'expand', attrs: { title: 'Lumora Pay is SOC 2 certified' }, content: [p(t('Details.'))] }] },
    'task items do not run together': { type: 'doc', content: [{ type: 'taskList', content: [{ type: 'taskItem', content: [t('Ship the page')] }, { type: 'taskItem', content: [t('carbon neutral messaging')] }] }] },
  };
  for (const [name, doc] of Object.entries(cases)) {
    it(name, () => {
      const res = run(adfToText(doc));
      expect(res.status, JSON.stringify(res.findings)).toBe('BLOCKED');
      expect(verdicts(res)).toContain('PROHIBITED');
    });
  }
});
