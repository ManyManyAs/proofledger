// Red-team suite: sentences written to trick the engine into a false APPROVED.
// Every row must come back as something other than PASS. Some rows also pin the exact verdict.
// The CONTROL table holds tricky wordings that must stay APPROVED, so the fixes do not over-block.
import { describe, it, expect } from 'vitest';
import { checkCopy } from '../src/engine/engine.js';
import { LUMORA_CLAIMS, DEMO_NOW } from '../src/demo/lumora.js';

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
