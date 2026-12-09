// Pure helpers for the "ProofLedger claim" Confluence macro. No React or Forge imports, so they run under vitest.

// Accepts "CLM-7", "clm 7", "clm7" or just "7". Returns null when it does not look like a claim key.
export function normalizeClaimKey(input) {
  const s = String(input == null ? '' : input).trim().toUpperCase();
  if (!s) return null;
  const m = s.match(/^(?:CLM)?[\s-]*(\d{1,6})$/);
  return m ? `CLM-${Number(m[1])}` : null;
}

const day = (iso) => String(iso || '').slice(0, 10);

// The fields the macro needs, so the resolver does not send the whole claim record to the page.
export function macroClaim(claim) {
  if (!claim) return null;
  return {
    key: claim.key,
    canonical: claim.canonical || '',
    status: claim.status || 'draft',
    expiresAt: claim.expiresAt || null,
    staleReason: (claim.evidence && claim.evidence.staleReason) || claim.staleReason || null,
  };
}

// What the macro shows. kind is one of:
//   unset   no claim key configured yet
//   ok      approved and in date: show the wording
//   broken  missing, stale, expired, retired or not approved: show a red warning
export function macroState(claim, now = new Date(), requestedKey = null) {
  const key = (claim && claim.key) || normalizeClaimKey(requestedKey) || (requestedKey ? String(requestedKey).trim() : null);
  if (!claim && !key) {
    return { kind: 'unset', message: 'Edit this macro and enter a claim key from the register, for example CLM-7.' };
  }
  if (!claim) {
    return { kind: 'broken', key, title: 'This claim can no longer be used', reason: `${key} is not in the claims register.`, wording: null };
  }
  const c = macroClaim(claim);
  const broken = (reason) => ({ kind: 'broken', key: c.key, title: 'This claim can no longer be used', reason, wording: c.canonical || null });
  const t = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const expired = c.expiresAt && !Number.isNaN(Date.parse(c.expiresAt)) && Date.parse(c.expiresAt) <= t;

  switch (c.status) {
    case 'stale': {
      const why = c.staleReason ? String(c.staleReason).replace(/\.\s*$/, '') : null;
      return broken(why ? `The evidence behind ${c.key} changed: ${why}.` : `The evidence behind ${c.key} changed.`);
    }
    case 'expired':
      return broken(c.expiresAt ? `${c.key} expired on ${day(c.expiresAt)}.` : `${c.key} has expired.`);
    case 'retired':
      return broken(`${c.key} was retired from the register.`);
    case 'approved':
      if (expired) return broken(`${c.key} expired on ${day(c.expiresAt)}.`);
      return { kind: 'ok', key: c.key, wording: c.canonical, line: `Approved claim ${c.key}` };
    default:
      return broken(`${c.key} is not approved yet.`);
  }
}
