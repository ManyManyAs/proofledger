// Accuracy guards: negation-aware risk terms, lexicon coverage for common risky wording, and the
// sentence splitter's handling of abbreviations, decimals and bullet lines.
import { describe, it, expect } from 'vitest';
import { checkCopy } from '../src/engine/engine.js';
import { LUMORA_CLAIMS, DEMO_COPY, DEMO_NOW } from '../src/demo/lumora.js';
import { splitSentences } from '../src/engine/normalize.js';
import { findRiskTerms, RISK_LEXICON, CATEGORY_GUIDANCE } from '../src/engine/lexicon.js';

const run = (text, claims = LUMORA_CLAIMS) => checkCopy(text, claims, { now: DEMO_NOW });
const hits = (text) => findRiskTerms(text).map((h) => h.match.toLowerCase());
const cats = (text) => findRiskTerms(text).map((h) => h.category);

describe('negated risky phrases are disclaimers, not claims', () => {
  it.each([
    'We do not guarantee 100% uptime.',
    'We cannot promise zero downtime.',
    'There is no such thing as 100% uptime.',
    'Nobody can promise zero downtime.',
    'We never promise 100% uptime.',
    'Our service is not risk-free.',
    "We don't offer a risk-free trial.",
    'Results are not guaranteed.',
  ])('no risk terms in "%s"', (s) => {
    expect(findRiskTerms(s)).toEqual([]);
  });

  it('a denied phrase takes its topic words with it ("uptime" inside "100% uptime")', () => {
    expect(hits('We do not guarantee 100% uptime.')).not.toContain('uptime');
    expect(hits('We offer 100% uptime.')).toContain('uptime');
  });

  it('a figure inside a denied phrase does not make the sentence a claim', () => {
    expect(run('We do not guarantee 100% uptime.', []).status).toBe('PASS');
    expect(run('We cannot promise zero downtime.', []).status).toBe('PASS');
  });

  it('the same phrases without the negation are still flagged', () => {
    expect(run('We guarantee 100% uptime.', []).findings[0].verdict).toBe('UNREGISTERED');
    expect(run('Zero downtime, guaranteed.', []).findings[0].verdict).toBe('UNREGISTERED');
    expect(run('Our service is risk-free.', []).findings[0].verdict).toBe('UNREGISTERED');
    expect(run('We offer 100% uptime.').findings[0].verdict).toBe('PROHIBITED');
  });

  it('a negated prohibited variant is a review, not a block', () => {
    const f = run('Nobody can honestly promise zero downtime.').findings;
    expect(f).toHaveLength(1);
    expect(f[0].verdict).toBe('NEEDS_REVIEW');
    expect(f[0].claimKey).toBe('CLM-8');
  });

  it('a negation in an earlier clause does not govern the phrase', () => {
    expect(run('Not slow, zero downtime.').findings.map((f) => f.verdict)).toContain('PROHIBITED');
    expect(run('Unlike others, we offer 100% uptime.').findings.map((f) => f.verdict)).toContain('PROHIBITED');
    expect(hits('Results are not guaranteed, but we are the best.')).toContain('the best');
  });

  it('"not only" and "no other" strengthen the claim instead of denying it', () => {
    expect(run('No other provider offers zero downtime.').findings[0].verdict).toBe('PROHIBITED');
    expect(run('Not only SOC 2 certified but also fast.').findings[0].verdict).toBe('PROHIBITED');
    expect(hits('Not only the best, but the fastest.')).toEqual(expect.arrayContaining(['the best', 'the fastest']));
  });

  it('pricing promises stay claims even though they start with a negation', () => {
    expect(cats('No hidden charges.')).toContain('pricing');
    expect(cats('There are never any hidden fees.')).toContain('pricing');
    expect(run('No hidden charges.').findings[0].verdict).toBe('PROHIBITED');
  });
});

describe('superlatives disguised as a denial are not suppressed', () => {
  it.each([
    'There is no faster payments platform.',
    'No one offers lower fees than Lumora Pay.',
    'Nothing is more secure than Lumora Pay.',
    'No competitor is faster than Lumora Pay.',
    'No payments platform is more secure.',
    'Lumora Pay beats every competitor on price.',
  ])('"%s" does not pass', (s) => {
    const res = run(s);
    expect(res.status).not.toBe('PASS');
    expect(findRiskTerms(s).some((h) => h.category === 'superlative')).toBe(true);
  });

  it.each([
    'There is no better time to start.',
    'No one is better placed to help than your account manager.',
    'No credit card is required.',
  ])('ordinary sentence "%s" passes', (s) => {
    expect(run(s).status).toBe('PASS');
  });
});

describe('lexicon coverage for risky wording', () => {
  it.each([
    ['Lumora never goes down.', 'absolute'],
    ['Our API never goes offline.', 'absolute'],
    ['The platform never crashes.', 'absolute'],
    ['Never down.', 'absolute'],
    ['Lumora never experiences downtime.', 'absolute'],
    ['Our system has never been breached.', 'absolute'],
    ['Zero outages.', 'performance'],
    ['Outage-free payouts.', 'performance'],
    ['Thousands of businesses rely on us.', 'social_proof'],
    ['Used by thousands of finance teams.', 'social_proof'],
    ['Trusted by countless businesses.', 'social_proof'],
    ['Trusted by thousands.', 'social_proof'],
    ['No hidden charges, ever.', 'pricing'],
    ['Zero hidden costs.', 'pricing'],
    ['No catches, no hidden extras.', 'pricing'],
    ['All fees included, nothing hidden.', 'pricing'],
  ])('"%s" is flagged as %s', (s, category) => {
    expect(cats(s)).toContain(category);
    expect(run(s, []).findings[0].verdict).toBe('UNREGISTERED');
  });

  it('outage and vague-count wording carries the matching advice', () => {
    expect(findRiskTerms('The platform never crashes.')[0].note).toMatch(/cannot be proven/);
    expect(findRiskTerms('Trusted by countless businesses.')[0].note).toMatch(/Vague counts/);
    expect(findRiskTerms('No hidden extras.')[0].note).toMatch(/hidden fees/);
  });

  it('does not flag look-alikes', () => {
    expect(findRiskTerms('Saved thousands of hours for teams.')).toEqual([]);
    expect(findRiskTerms('Trusted by businesses worldwide.')).toEqual([]);
    expect(findRiskTerms('You will never downgrade by accident.')).toEqual([]);
  });

  it('new entries use only existing categories', () => {
    const known = new Set(Object.keys(CATEGORY_GUIDANCE));
    for (const e of RISK_LEXICON) expect(known.has(e.category)).toBe(true);
  });
});

describe('sentence splitter', () => {
  const texts = (s) => splitSentences(s).map((x) => x.text);

  it.each([
    'We support many processors, e.g. Stripe and Adyen.',
    'Data stays in region, i.e. records never leave the EU.',
    'Lumora vs. manual reconciliation.',
    'Made by Acme Inc. in Berlin.',
    'Acme Ltd. offers payouts.',
    'Approx. 40% of teams switch.',
    'Hosted in the U.S. for American customers.',
    'We are No. 1 in payments.',
    'Uptime is 99.95% this year.',
    'It costs $1.50 per user.',
    'Version 2.0 is out.',
  ])('keeps "%s" whole', (s) => {
    expect(texts(`${s} Next sentence here.`)).toEqual([s, 'Next sentence here.']);
  });

  it('still splits after a dotted acronym when a new sentence starts', () => {
    expect(texts('We are based in the U.S. Our team is remote.')).toEqual(['We are based in the U.S.', 'Our team is remote.']);
  });

  it('treats bullet and numbered lines as separate sentences without their markers', () => {
    const src = '- SOC 2 Type II report\n* AES-256 encryption\n\u2022 Instant payouts\n\u2022No hidden fees\n1. Step one is easy\n2) Step two';
    const out = splitSentences(src);
    expect(out.map((x) => x.text)).toEqual(['SOC 2 Type II report', 'AES-256 encryption', 'Instant payouts', 'No hidden fees', 'Step one is easy', 'Step two']);
    for (const s of out) expect(src.slice(s.start, s.end)).toBe(s.text);
  });

  it('a bullet line with two sentences gives two sentences', () => {
    expect(texts('Intro:\n- First item. Second sentence.\n- Last item')).toEqual(['Intro:', 'First item.', 'Second sentence.', 'Last item']);
  });
});

describe('demo copy', () => {
  it('produces exactly 2 PROHIBITED, 1 NUMBER_MISMATCH, 1 STALE, with CLM-12 and CLM-10 approved', () => {
    const res = run(DEMO_COPY);
    expect(res.status).toBe('BLOCKED');
    expect(res.counts).toEqual({ PROHIBITED: 2, NUMBER_MISMATCH: 1, STALE: 1, APPROVED: 2 });
    expect(res.summary).toBe('BLOCKED: 2 PROHIBITED, 1 NUMBER_MISMATCH, 1 STALE.');
    const approved = res.findings.filter((f) => f.verdict === 'APPROVED').map((f) => f.claimKey).sort();
    expect(approved).toEqual(['CLM-10', 'CLM-12']);
  });
});

describe('user-visible strings', () => {
  it('lexicon notes and guidance contain no em or en dashes', () => {
    const strings = [...RISK_LEXICON.map((e) => e.note).filter(Boolean), ...Object.values(CATEGORY_GUIDANCE)];
    for (const s of strings) expect(s).not.toMatch(/[\u2013\u2014]/);
  });
});
