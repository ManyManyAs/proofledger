// The page check also judges claims shown by "ProofLedger claim" macros.
import { describe, it, expect } from 'vitest';
import { macroClaimKeys, macroFinding } from '../src/cascade.js';

const macro = (key) => `<ac:adf-extension><ac:adf-node type="extension"><ac:adf-attribute key="extension-key">app/env/static/proofledger-claim-macro</ac:adf-attribute><ac:adf-attribute key="parameters"><ac:adf-parameter key="guest-params"><ac:adf-parameter key="claim-key">${key}</ac:adf-parameter></ac:adf-parameter></ac:adf-attribute></ac:adf-node></ac:adf-extension>`;

describe('macro claim keys', () => {
  it('reads and normalises keys from macro parameters, once each', () => {
    expect(macroClaimKeys(`<p>Hi</p>${macro('CLM-1')}${macro('clm 7')}${macro('CLM-1')}`)).toEqual(['CLM-1', 'CLM-7']);
  });
  it('ignores pages without the macro and macros of other apps', () => {
    expect(macroClaimKeys('<p>CLM-1</p>')).toEqual([]);
    expect(macroClaimKeys('<ac:adf-parameter key="claim-key">CLM-3</ac:adf-parameter>')).toEqual([]);
    expect(macroClaimKeys(null)).toEqual([]);
  });
});

describe('macro findings', () => {
  const now = Date.parse('2026-12-09T00:00:00Z');
  it('passes an approved in-date claim', () => {
    expect(macroFinding('CLM-2', { status: 'approved', canonical: 'X', expiresAt: '2027-01-01' }, now)).toMatchObject({ status: 'PASS', verdict: 'APPROVED' });
  });
  it('blocks stale, expired, missing and unapproved claims with a reason', () => {
    const stale = macroFinding('CLM-1', { status: 'stale', canonical: 'X', evidence: { staleReason: 'the quote was removed' } }, now);
    expect(stale).toMatchObject({ status: 'BLOCKED', verdict: 'STALE' });
    expect(stale.why).toContain('the quote was removed');
    expect(macroFinding('CLM-3', { status: 'approved', canonical: 'X', expiresAt: '2026-01-01' }, now).verdict).toBe('EXPIRED');
    expect(macroFinding('CLM-99', null, now)).toMatchObject({ status: 'BLOCKED', verdict: 'UNREGISTERED' });
    expect(macroFinding('CLM-4', { status: 'draft', canonical: 'X' }, now).verdict).toBe('NOT_APPROVED');
    expect(/[\u2013\u2014]/.test(stale.why)).toBe(false);
  });
});
