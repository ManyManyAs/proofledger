// The cascade: when evidence changes, claims go STALE and recall tasks are opened
// for every place the claim was published. Platform calls go through `atl` so this is testable.

import { containsNormalized } from './engine/normalize.js';
import { findBlastRadius, unrecordedCopyLines } from './blast.js';
import { evidenceSuggestion, suggestionLine } from './evidence-diff.js';

// Named entities Confluence storage format commonly uses. Dashes and curly quotes are folded to
// plain ASCII so a quote typed on a keyboard still matches the page.
const NAMED = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', ndash: '-', mdash: '-', minus: '-', hellip: '...',
  ldquo: '"', rdquo: '"', bdquo: '"', quot: '"', lsquo: "'", rsquo: "'", sbquo: "'", apos: "'", prime: "'",
  lt: '<', gt: '>', amp: '&', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', euro: '\u20ac', pound: '\u00a3',
  deg: '\u00b0', middot: '\u00b7', bull: '\u2022', times: '\u00d7', plusmn: '\u00b1', laquo: '"', raquo: '"',
  aacute: '\u00e1', agrave: '\u00e0', acirc: '\u00e2', auml: '\u00e4', atilde: '\u00e3', aring: '\u00e5',
  eacute: '\u00e9', egrave: '\u00e8', ecirc: '\u00ea', euml: '\u00eb', iacute: '\u00ed', igrave: '\u00ec',
  icirc: '\u00ee', iuml: '\u00ef', oacute: '\u00f3', ograve: '\u00f2', ocirc: '\u00f4', ouml: '\u00f6',
  otilde: '\u00f5', oslash: '\u00f8', uacute: '\u00fa', ugrave: '\u00f9', ucirc: '\u00fb', uuml: '\u00fc',
  ntilde: '\u00f1', ccedil: '\u00e7', szlig: '\u00df', aelig: '\u00e6', yacute: '\u00fd', yuml: '\u00ff',
  Aacute: '\u00c1', Agrave: '\u00c0', Auml: '\u00c4', Eacute: '\u00c9', Egrave: '\u00c8', Ouml: '\u00d6',
  Uuml: '\u00dc', Ntilde: '\u00d1', Ccedil: '\u00c7', Oslash: '\u00d8', Aring: '\u00c5',
};

// Code points folded the same way as the named entities above.
const FOLD = { 0xa0: ' ', 0x2002: ' ', 0x2003: ' ', 0x2009: ' ', 0x2013: '-', 0x2014: '-', 0x2212: '-', 0x2026: '...',
  0x201c: '"', 0x201d: '"', 0x201e: '"', 0x2018: "'", 0x2019: "'", 0x201a: "'" };

function fromCodePoint(n) {
  if (FOLD[n]) return FOLD[n];
  try { return String.fromCodePoint(n); } catch { return ''; }
}

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') return fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return Object.prototype.hasOwnProperty.call(NAMED, e) ? NAMED[e] : m;
  });
}

// Inline tags join text without a break ("99.<span>95</span>%" is "99.95%"); block tags end a line.
const INLINE = 'span|strong|em|b|i|a|code|u|s|sup|sub|mark|small|abbr|del|ins|font|ac:link|ri:[a-z-]+|ac:plain-text-link-body|ac:link-body';
const INLINE_RE = new RegExp(`</?(?:${INLINE})(?:\\s[^>]*)?/?>`, 'gi');

// Claim keys of "ProofLedger claim" macros on a page (storage format). The macro text is rendered
// by the app, not stored in the page, so the page check reads the keys from the macro parameters.
export function macroClaimKeys(html) {
  const keys = [];
  const re = /proofledger-claim-macro[\s\S]*?<ac:adf-parameter key="(?:claim-key|claimKey)">\s*([^<]+?)\s*<\/ac:adf-parameter>/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const k = /^\s*clm[\s-]*0*(\d+)\s*$/i.exec(m[1]) || /^\s*0*(\d+)\s*$/.exec(m[1]);
    if (k && !keys.includes(`CLM-${k[1]}`)) keys.push(`CLM-${k[1]}`);
  }
  return keys;
}

// A finding for a macro whose claim can no longer be used, or null when the claim is fine.
export function macroFinding(key, claim, now = Date.now()) {
  const expired = claim && claim.status === 'approved' && claim.expiresAt && new Date(claim.expiresAt).getTime() <= now;
  if (claim && claim.status === 'approved' && !expired) {
    return { verdict: 'APPROVED', status: 'PASS', claimKey: key, text: claim.canonical, why: `ProofLedger claim macro shows ${key}, which is approved.`, source: 'macro', severity: 0 };
  }
  const verdict = !claim ? 'UNREGISTERED' : expired ? 'EXPIRED' : claim.status === 'stale' ? 'STALE'
    : claim.status === 'expired' ? 'EXPIRED' : claim.status === 'retired' ? 'RETIRED' : 'NOT_APPROVED';
  const reason = !claim ? 'is not in the register'
    : verdict === 'STALE' ? `is stale: ${(claim.evidence && claim.evidence.staleReason) || 'its evidence changed'}`
    : verdict === 'EXPIRED' ? 'has expired'
    : verdict === 'RETIRED' ? 'was retired' : `is ${claim.status}, not approved`;
  return {
    verdict, status: 'BLOCKED', claimKey: key, text: claim ? claim.canonical : key, source: 'macro', severity: 9,
    why: `A ProofLedger claim macro on this page shows ${key}, which ${reason}. Remove the macro or ask the claim owner for current wording.`,
  };
}

export function htmlToText(html) {
  const text = String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|li|h[1-6]|tr|div|blockquote|pre)>/gi, '\n')
    .replace(INLINE_RE, '')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(text)
    .replace(/[\u00a0\u2002\u2003\u2009]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// Does the pinned quote still appear in the evidence text?
export function quoteStillPresent(quote, text) {
  if (!quote) return true;
  return containsNormalized(text, quote);
}

export function createCascade({ store, atl, log = () => {}, copySearchTimeoutMs = 8000 }) {
  // One copy search time budget per cascade run, shared by every claim it recalls, so a page with
  // many pinned claims cannot spend the whole invocation on searches.
  const searchBudget = () => ({ until: Date.now() + copySearchTimeoutMs });

  async function openRecall(claim, reason, actor, budget = searchBudget()) {
    const settings = await store.getSettings();
    const allUsages = await store.usages(claim.key);
    const usages = allUsages.filter((u) => !u.recalled);
    const result = { claimKey: claim.key, usages: usages.length, issueKey: null };
    if (!settings.recallProjectKey || !atl || !atl.createIssue) return result;
    const lines = usages.length
      ? usages.map((u) => `- ${u.title || u.url || 'untitled'} (${u.channel || 'any channel'}${u.url ? `, ${u.url}` : ''})`)
      : ['- No recorded publications. Check other channels manually.'];
    const copies = await possibleCopies(claim, allUsages, budget);
    // Best effort: a bad suggestion record never stops the recall.
    let closest = null;
    try { closest = suggestionLine(claim.evidence && claim.evidence.suggestion); } catch { closest = null; }
    try {
      const issueKey = await atl.createIssue({
        projectKey: settings.recallProjectKey,
        issueType: settings.recallIssueType || 'Task',
        summary: `Recall: ${claim.key} is ${claim.status === 'expired' ? 'expired' : 'stale'}. "${truncate(claim.canonical, 80)}"`,
        description: [
          `ProofLedger marked ${claim.key} as ${claim.status === 'expired' ? 'EXPIRED' : 'STALE'}.`,
          `Reason: ${reason}`,
          `Approved wording: ${claim.canonical}`,
          ...(closest ? [closest] : []),
          '',
          `Published in ${usages.length} ${usages.length === 1 ? "place" : "places"}:`,
          ...lines,
          ...(copies.length ? ['', 'Possible unrecorded copies (pages and issues that contain the claim wording; check each one):', ...copies] : []),
          '',
          'Remove or rewrite the claim in each place, then ask the claim owner to re-approve it.',
        ].join('\n'),
        labels: ['proofledger', 'claim-recall'],
      });
      result.issueKey = issueKey;
      for (const u of usages) await store.markUsageRecalled(u.key, issueKey);
      await store.logEvent(claim.key, 'recall:opened', { issueKey, usages: usages.length }, actor);
    } catch (e) {
      log(`recall issue failed for ${claim.key}: ${e.message}`);
      await store.logEvent(claim.key, 'recall:failed', { error: String(e.message || e) }, actor);
    }
    return result;
  }

  // Search for copies nobody recorded. Best effort: a slow or failing search never stops the recall.
  async function possibleCopies(claim, usages, budget) {
    if (!atl || (!atl.searchConfluenceText && !atl.searchJiraText)) return [];
    const left = budget ? budget.until - Date.now() : copySearchTimeoutMs;
    if (left <= 0) {
      log(`copy search skipped for ${claim.key}: the search time for this run is used up`);
      return [];
    }
    let timer;
    try {
      const radius = await Promise.race([
        findBlastRadius({ claim, usages, atl, limit: 10 }),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), left); }),
      ]);
      return unrecordedCopyLines(radius, 10);
    } catch (e) {
      log(`copy search failed for ${claim.key}: ${e && e.message}`);
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async function markStale(claim, reason, actor = 'cascade', evidenceExtra = null, budget = searchBudget()) {
    if (claim.status === 'stale') return { claimKey: claim.key, changed: false };
    if (!['approved', 'draft', 'pending'].includes(claim.status)) return { claimKey: claim.key, changed: false };
    const wasApproved = claim.status === 'approved';
    const updated = await store.setStatus(claim.key, 'stale', reason, actor, evidenceExtra);
    // A draft or a claim still waiting for approval was never usable: a recall task only makes
    // sense when someone recorded a publication of it anyway.
    if (!wasApproved) {
      const live = (await store.usages(claim.key).catch(() => [])).filter((u) => !u.recalled);
      if (!live.length) return { claimKey: claim.key, changed: true, reason, usages: 0, issueKey: null };
    }
    const recall = await openRecall(updated, reason, actor, budget);
    return { claimKey: claim.key, changed: true, reason, ...recall };
  }

  // The sentence on the new page version closest to the claim's old quote, or null. Never throws.
  function closestOnPage(claim, pageClaims, text, version) {
    try {
      const otherQuotes = pageClaims.filter((o) => o.key !== claim.key).map((o) => o.evidence && o.evidence.quote).filter(Boolean);
      return evidenceSuggestion({ quote: claim.evidence.quote, text, version, otherQuotes });
    } catch (e) {
      log(`closest sentence failed for ${claim.key}: ${e && e.message}`);
      return null;
    }
  }

  return {
    markStale,
    openRecall,

    // Confluence page changed: re-read it and check every pinned quote.
    async onPageUpdated(pageId, { version } = {}) {
      const claims = await store.claimsByPage(pageId);
      if (!claims.length) return [];
      const page = await atl.getPage(pageId);
      const text = page ? htmlToText(page.body) : '';
      const budget = searchBudget();
      const out = [];
      for (const c of claims) {
        const quote = c.evidence && c.evidence.quote;
        if (!page) {
          out.push(await markStale(c, `evidence page ${pageId} is no longer readable`, 'cascade', null, budget));
        } else if (!quoteStillPresent(quote, text)) {
          const suggestion = closestOnPage(c, claims, text, page.version || version || null);
          out.push(await markStale(c, `the quoted sentence was removed from "${page.title}" (v${page.version || version || '?'})`,
            'cascade', suggestion ? { suggestion } : null, budget));
        } else {
          await store.logEvent(c.key, 'evidence:checked', { pageId, version: page.version || version || null, ok: true }, 'cascade');
          out.push({ claimKey: c.key, changed: false, ok: true });
        }
      }
      // Only after every claim was checked: if the run is cut short, the sweep sees the page again.
      if (page && page.version) await store.backend.set('meta', `pagever:${pageId}`, { version: page.version });
      return out;
    },

    async onPageRemoved(pageId) {
      const out = [];
      const budget = searchBudget();
      for (const c of await store.claimsByPage(pageId)) out.push(await markStale(c, `evidence page ${pageId} was deleted or archived`, 'cascade', null, budget));
      return out;
    },

    // Jira version (release) went back to unreleased, or was deleted / archived.
    async onVersionUnreleased(versionName, how = 'un-released') {
      const out = [];
      const budget = searchBudget();
      for (const c of await store.claimsByJiraVersion(versionName)) {
        out.push(await markStale(c, `Jira version "${versionName}" was ${how}`, 'cascade', null, budget));
      }
      return out;
    },

    async onVersionReleased(versionName) {
      const out = [];
      for (const c of await store.claimsByJiraVersion(versionName)) {
        await store.logEvent(c.key, 'evidence:released', { versionName }, 'cascade');
        out.push({ claimKey: c.key, released: true, status: c.status });
      }
      return out;
    },

    // Safety net for missed Confluence events: re-check evidence pages whose version moved
    // since the cascade last saw them. Pages never seen before are checked once.
    async evidenceSweep() {
      const pageIds = [...new Set((await store.listClaims({ status: 'approved' }))
        .map((c) => c.evidence && c.evidence.pageId).filter(Boolean).map(String))];
      const out = [];
      for (const pageId of pageIds) {
        // One unreadable page (restricted, 403, timeout) must not stop the others from being checked.
        try {
          const page = await atl.getPage(pageId);
          const seen = await store.backend.get('meta', `pagever:${pageId}`);
          if (page && seen && seen.version === page.version) continue;
          const res = await this.onPageUpdated(pageId);
          out.push({ pageId, version: page ? page.version : null, changed: res.filter((r) => r.changed).map((r) => r.claimKey) });
          await store.backend.delete('meta', `pageerr:${pageId}`);
        } catch (e) {
          const error = String((e && e.message) || e).slice(0, 300);
          log(`evidence page ${pageId} unreadable: ${error}`);
          out.push({ pageId, error });
          // Log once per distinct error, not every 5 minutes.
          const prev = await store.backend.get('meta', `pageerr:${pageId}`);
          if (!prev || prev.error !== error) {
            await store.backend.set('meta', `pageerr:${pageId}`, { error });
            for (const c of await store.claimsByPage(pageId)) {
              await store.logEvent(c.key, 'evidence:unreadable', { pageId, error }, 'cascade');
            }
          }
        }
      }
      return out;
    },

    // Daily sweep: approved claims past their expiry become EXPIRED, and every place they were
    // published gets a recall task, the same as when evidence changes.
    async expireSweep(now = new Date()) {
      const out = [];
      const budget = searchBudget();
      for (const c of await store.listClaims({ status: 'approved' })) {
        if (c.expiresAt && new Date(c.expiresAt).getTime() <= now.getTime()) {
          const reason = `evidence expired on ${c.expiresAt.slice(0, 10)}`;
          const updated = await store.setStatus(c.key, 'expired', reason, 'scheduler');
          await openRecall(updated || { ...c, status: 'expired' }, reason, 'scheduler', budget);
          out.push(c.key);
        }
      }
      return out;
    },

    // Daily sweep: approved claims that expire within renewalLeadDays (default 30) get one
    // "Renew evidence" task per expiry date, so the owner can refresh the evidence in time.
    async renewalSweep(now = new Date()) {
      const settings = await store.getSettings();
      const n = parseInt(settings.renewalLeadDays, 10);
      const lead = Number.isFinite(n) && n >= 0 ? n : 30;
      const horizon = now.getTime() + lead * DAY_MS;
      const out = [];
      for (const c of await store.listClaims({ status: 'approved' })) {
        if (!c.expiresAt) continue;
        const t = new Date(c.expiresAt).getTime();
        if (!(t > now.getTime() && t <= horizon)) continue;
        const events = await store.events(c.key);
        // One task per expiry date, and at most one per lead window (a demo reset shifts the date).
        // A note logged before a recall project was set does not block the task.
        const day = String(c.expiresAt).slice(0, 10);
        const since = now.getTime() - lead * DAY_MS;
        const done = events.some((e) => e.type === 'renewal:opened' && e.data
          && (e.data.issueKey || !settings.recallProjectKey)
          && (String(e.data.expiresAt || '').slice(0, 10) === day || (e.data.issueKey && new Date(e.at).getTime() > since)));
        if (done) continue;
        const days = Math.ceil((t - now.getTime()) / DAY_MS);
        const res = { claimKey: c.key, expiresAt: c.expiresAt, days, issueKey: null };
        if (settings.recallProjectKey && atl && atl.createIssue) {
          try {
            res.issueKey = await atl.createIssue({
              projectKey: settings.recallProjectKey,
              issueType: settings.recallIssueType || 'Task',
              summary: `Renew evidence: ${c.key} expires on ${c.expiresAt.slice(0, 10)}. "${truncate(c.canonical, 80)}"`,
              description: [
                `ProofLedger claim ${c.key} expires in ${days} ${days === 1 ? 'day' : 'days'}, on ${c.expiresAt.slice(0, 10)}.`,
                `Approved wording: ${c.canonical}`,
                `Evidence: ${(c.evidence && (c.evidence.label || c.evidence.url)) || 'none recorded'}`,
                c.owner ? `Owner: ${c.owner}` : null,
                '',
                'Refresh the evidence and ask an approver to re-approve the claim with a new expiry date. If it expires, publications that use it will be recalled.',
              ].filter((x) => x !== null).join('\n'),
              labels: ['proofledger', 'claim-renewal'],
            });
          } catch (e) {
            log(`renewal issue failed for ${c.key}: ${e.message}`);
            await store.logEvent(c.key, 'renewal:failed', { error: String(e.message || e) }, 'scheduler');
            out.push(res);
            continue;
          }
        }
        await store.logEvent(c.key, 'renewal:opened', { expiresAt: c.expiresAt, days, issueKey: res.issueKey }, 'scheduler');
        out.push(res);
      }
      return out;
    },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function truncate(s, n) {
  const t = String(s || '');
  return t.length > n ? `${t.slice(0, n - 1)}...` : t;
}
