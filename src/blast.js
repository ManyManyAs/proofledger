// Blast radius: where a stale, expired or retired claim may still be written, recorded or not.
// Recall tasks list the publications someone recorded. Copy pasted into a Confluence page or a Jira
// issue without recording it is missed, so this searches both products for the claim's wording.
// Platform calls go through `atl` (searchConfluenceText, searchJiraText) so this is testable.

import { containsNormalized } from './engine/normalize.js';
import { REGISTER_TITLE } from './snapshot.js';

export const MAX_PHRASES = 5;
export const MAX_RESULTS = 20;
const MAX_WORDS = 10;
const MANAGED_LABELS = ['claim-recall', 'claim-renewal'];

// Keep letters, digits, spaces, apostrophes and decimal points ("99.95"). Everything else is a
// search operator somewhere (CQL, JQL, Lucene) and adds nothing to a phrase match.
export function cleanPhrase(s) {
  const t = String(s || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/(\d)\.(?=\d)/g, '$1\u0000')
    .replace(/[^\p{L}\p{N}\s'\u0000]/gu, ' ')
    .replace(/\u0000/g, '.')
    .replace(/(^|\s)'+|'+(?=\s|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return t.split(' ').slice(0, MAX_WORDS).join(' ');
}

// Distinctive phrases for a claim: approved wording first, then the prohibited variants, then the
// allowed variants, at most MAX_PHRASES. Very short or number-only phrases match too much.
export function searchPhrases(claim, max = MAX_PHRASES) {
  return searchTerms(claim, max).map((t) => t.phrase);
}

// The same, keeping each phrase's original wording: cleaning drops characters such as "%", so a
// result is matched against the wording as written ("99.95% uptime SLA"), with the phrase as a fallback.
export function searchTerms(claim, max = MAX_PHRASES) {
  if (!claim) return [];
  const variant = (v) => (typeof v === 'string' ? v : v && v.text);
  const candidates = [
    claim.canonical,
    ...(claim.prohibitedVariants || []).map(variant),
    ...(claim.aliases || []),
  ];
  const out = [];
  const seen = new Set();
  for (const c of candidates) {
    const p = cleanPhrase(c);
    const original = String(c || '').replace(/\s+/g, ' ').trim();
    if (p.length < 5 || /^[\d\s.]+$/.test(p)) continue;
    const k = p.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ phrase: p, original: original || p });
    if (out.length >= max) break;
  }
  return out;
}

// text ~ "\"exact phrase\"" is a phrase search in both CQL and JQL.
function phraseClause(phrases) {
  return phrases.map((p) => `text ~ "\\"${p.replace(/["\\]/g, ' ')}\\""`).join(' OR ');
}

export function confluenceTextCql(phrases) {
  return phrases.length ? `type in (page, blogpost) AND (${phraseClause(phrases)})` : null;
}

export function jiraTextJql(phrases) {
  return phrases.length ? `(${phraseClause(phrases)}) ORDER BY updated DESC` : null;
}

// Pages ProofLedger writes itself, and the page the claim's evidence is pinned to, quote the claim on purpose.
export function isManagedPage(page, excludeIds = []) {
  const title = String((page && page.title) || '');
  if (title === REGISTER_TITLE || title.startsWith('ProofLedger audit log')) return true;
  return excludeIds.map(String).includes(String(page && page.id));
}

export function isManagedIssue(issue) {
  const labels = (issue && issue.labels) || [];
  return labels.some((l) => MANAGED_LABELS.includes(l));
}

// The recorded publication this result is, if any: same page id or issue key in the recorded URL,
// the same URL, or the same title.
export function recordedUsage(result, usages = []) {
  const title = String(result.title || '').trim().toLowerCase();
  return usages.find((u) => {
    const url = String(u.url || '');
    if (result.kind === 'page' && result.id && new RegExp(`(?:/pages/|pageId=)${result.id}(?:\\D|$)`).test(url)) return true;
    if (result.kind === 'issue' && result.key && new RegExp(`(?:^|/)${result.key}(?:\\D|$)`).test(url)) return true;
    if (result.url && url && (url === result.url || url.endsWith(result.url))) return true;
    return !!title && String(u.title || '').trim().toLowerCase() === title;
  }) || null;
}

function errorText(e) {
  return String((e && e.message) || e || 'unknown error').slice(0, 300);
}

// Search Confluence and Jira for the claim's wording. One failing product does not hide the other:
// its error is returned in `errors` next to whatever the other found.
export async function findBlastRadius({ claim, usages = [], atl, limit = MAX_RESULTS } = {}) {
  const terms = searchTerms(claim);
  const phrases = terms.map((t) => t.phrase);
  const out = { claimKey: claim && claim.key, status: claim && claim.status, phrases, results: [], errors: [] };
  if (!phrases.length || !atl) return finish(out);
  const excludeIds = claim.evidence && claim.evidence.pageId ? [String(claim.evidence.pageId)] : [];

  const [pages, issues] = await Promise.all([
    atl.searchConfluenceText
      ? atl.searchConfluenceText(phrases, { limit }).catch((e) => { out.errors.push({ source: 'confluence', message: `Confluence search failed: ${errorText(e)}` }); return []; })
      : [],
    atl.searchJiraText
      ? atl.searchJiraText(phrases, { limit }).catch((e) => { out.errors.push({ source: 'jira', message: `Jira search failed: ${errorText(e)}` }); return []; })
      : [],
  ]);

  const matchedIn = (text) => terms
    .filter((t) => containsNormalized(text, t.original) || containsNormalized(text, t.phrase))
    .map((t) => t.original);
  const seen = new Set();
  for (const p of pages || []) {
    if (!p || !p.id || isManagedPage(p, excludeIds) || seen.has(`p${p.id}`)) continue;
    seen.add(`p${p.id}`);
    out.results.push({ kind: 'page', id: String(p.id), title: p.title || `Page ${p.id}`, url: p.url || null, matched: matchedIn(`${p.title || ''}\n${p.excerpt || ''}`) });
  }
  for (const i of issues || []) {
    if (!i || !i.key || isManagedIssue(i) || seen.has(`i${i.key}`)) continue;
    seen.add(`i${i.key}`);
    out.results.push({ kind: 'issue', id: i.id ? String(i.id) : null, key: i.key, title: i.title || i.key, url: i.url || `/browse/${i.key}`, matched: matchedIn(`${i.title || ''}\n${i.text || ''}`) });
  }
  for (const r of out.results) {
    const u = recordedUsage(r, usages);
    r.recorded = !!u;
    if (u) r.usageKey = u.key || null;
  }
  return finish(out);
}

function finish(out) {
  out.recordedCount = out.results.filter((r) => r.recorded).length;
  out.unrecordedCount = out.results.length - out.recordedCount;
  return out;
}

// Lines for a recall task description: unrecorded results only (recorded ones are listed already).
export function unrecordedCopyLines(radius, max = 10) {
  const rows = ((radius && radius.results) || []).filter((r) => !r.recorded).slice(0, max);
  return rows.map((r) => `- ${r.kind === 'page' ? 'Confluence page:' : `Jira issue ${r.key}:`} ${r.title}${r.url && /^https?:\/\//.test(r.url) ? ` (${r.url})` : ''}`);
}
