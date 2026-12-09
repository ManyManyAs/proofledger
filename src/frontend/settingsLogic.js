// Pure helpers for the Settings tab. No React or Forge imports, so they run under vitest.

export const DEFAULT_RENEWAL_LEAD_DAYS = 30;
export const MAX_RENEWAL_LEAD_DAYS = 365;
// Same as DEFAULT_BRAND_TERMS in src/engine/engine.js: used when settings.brandTerms is empty.
export const DEFAULT_BRAND_TERMS = ['Lumora Pay', 'Lumora'];
const MAX_BRAND_TERMS = 20;
const MAX_BRAND_TERM_LENGTH = 60;

// The value shown in the field. Mirrors cascade.renewalSweep: anything that is not a whole number >= 0 means 30.
export function leadDaysValue(settings) {
  const n = parseInt((settings || {}).renewalLeadDays, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_RENEWAL_LEAD_DAYS;
}

// Validates what was typed. Returns { value } or { error }.
export function parseLeadDays(input) {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) return { error: 'Enter a number of days.' };
  if (!/^\d+$/.test(raw)) return { error: 'Use a whole number of days, for example 30.' };
  const n = Number(raw);
  if (n > MAX_RENEWAL_LEAD_DAYS) return { error: `Use ${MAX_RENEWAL_LEAD_DAYS} days or fewer.` };
  return { value: n };
}

// "Lumora Pay, Lumora ,, lumora" -> ['Lumora Pay', 'Lumora']. Trimmed, no blanks, no case-insensitive repeats.
export function parseBrandTerms(input) {
  const seen = new Set();
  const out = [];
  for (const part of String(input == null ? '' : input).split(/[,\n]/)) {
    const term = part.replace(/\s+/g, ' ').trim().slice(0, MAX_BRAND_TERM_LENGTH);
    const k = term.toLowerCase();
    if (!term || seen.has(k)) continue;
    seen.add(k);
    out.push(term);
    if (out.length >= MAX_BRAND_TERMS) break;
  }
  return out;
}

export function brandTermsText(terms) {
  return Array.isArray(terms) ? terms.filter(Boolean).join(', ') : '';
}

// True when saving would change what is stored, so the Save button can stay disabled otherwise.
export function brandTermsChanged(input, stored) {
  const a = parseBrandTerms(input);
  const b = Array.isArray(stored) ? stored : [];
  return a.length !== b.length || a.some((t, i) => t !== b[i]);
}
