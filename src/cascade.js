// The cascade: when evidence changes, claims go STALE and recall tasks are opened
// for every place the claim was published. Platform calls go through `atl` so this is testable.

import { containsNormalized } from './engine/normalize.js';

export function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|li|h[1-6]|tr|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// Does the pinned quote still appear in the evidence text?
export function quoteStillPresent(quote, text) {
  if (!quote) return true;
  return containsNormalized(text, quote);
}

export function createCascade({ store, atl, log = () => {} }) {
  async function openRecall(claim, reason, actor) {
    const settings = await store.getSettings();
    const usages = (await store.usages(claim.key)).filter((u) => !u.recalled);
    const result = { claimKey: claim.key, usages: usages.length, issueKey: null };
    if (!settings.recallProjectKey || !atl || !atl.createIssue) return result;
    const lines = usages.length
      ? usages.map((u) => `- ${u.title || u.url || 'untitled'} (${u.channel || 'any channel'}${u.url ? `, ${u.url}` : ''})`)
      : ['- No recorded publications. Check other channels manually.'];
    try {
      const issueKey = await atl.createIssue({
        projectKey: settings.recallProjectKey,
        issueType: settings.recallIssueType || 'Task',
        summary: `Recall: ${claim.key} is ${claim.status === 'expired' ? 'expired' : 'stale'}. "${truncate(claim.canonical, 80)}"`,
        description: [
          `ProofLedger marked ${claim.key} as ${claim.status === 'expired' ? 'EXPIRED' : 'STALE'}.`,
          `Reason: ${reason}`,
          `Approved wording: ${claim.canonical}`,
          '',
          `Published in ${usages.length} place(s):`,
          ...lines,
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

  async function markStale(claim, reason, actor = 'cascade') {
    if (claim.status === 'stale') return { claimKey: claim.key, changed: false };
    if (!['approved', 'draft'].includes(claim.status)) return { claimKey: claim.key, changed: false };
    const updated = await store.setStatus(claim.key, 'stale', reason, actor);
    const recall = await openRecall(updated, reason, actor);
    return { claimKey: claim.key, changed: true, reason, ...recall };
  }

  return {
    markStale,
    openRecall,

    // Confluence page changed: re-read it and check every pinned quote.
    async onPageUpdated(pageId, { version } = {}) {
      const claims = await store.claimsByPage(pageId);
      if (!claims.length) return [];
      const page = await atl.getPage(pageId);
      if (page && page.version) await store.backend.set('meta', `pagever:${pageId}`, { version: page.version });
      const text = page ? htmlToText(page.body) : '';
      const out = [];
      for (const c of claims) {
        const quote = c.evidence && c.evidence.quote;
        if (!page) {
          out.push(await markStale(c, `evidence page ${pageId} is no longer readable`));
        } else if (!quoteStillPresent(quote, text)) {
          out.push(await markStale(c, `the quoted sentence was removed from "${page.title}" (v${page.version || version || '?'})`));
        } else {
          await store.logEvent(c.key, 'evidence:checked', { pageId, version: page.version || version || null, ok: true }, 'cascade');
          out.push({ claimKey: c.key, changed: false, ok: true });
        }
      }
      return out;
    },

    async onPageRemoved(pageId) {
      const out = [];
      for (const c of await store.claimsByPage(pageId)) out.push(await markStale(c, `evidence page ${pageId} was deleted or archived`));
      return out;
    },

    // Jira version (release) went back to unreleased, or was deleted / archived.
    async onVersionUnreleased(versionName, how = 'un-released') {
      const out = [];
      for (const c of await store.claimsByJiraVersion(versionName)) {
        out.push(await markStale(c, `Jira version "${versionName}" was ${how}`));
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
        const page = await atl.getPage(pageId);
        const seen = await store.backend.get('meta', `pagever:${pageId}`);
        if (page && seen && seen.version === page.version) continue;
        const res = await this.onPageUpdated(pageId);
        out.push({ pageId, version: page ? page.version : null, changed: res.filter((r) => r.changed).map((r) => r.claimKey) });
      }
      return out;
    },

    // Daily sweep: approved claims past their expiry become EXPIRED, and every place they were
    // published gets a recall task, the same as when evidence changes.
    async expireSweep(now = new Date()) {
      const out = [];
      for (const c of await store.listClaims({ status: 'approved' })) {
        if (c.expiresAt && new Date(c.expiresAt).getTime() <= now.getTime()) {
          const reason = `evidence expired on ${c.expiresAt.slice(0, 10)}`;
          const updated = await store.setStatus(c.key, 'expired', reason, 'scheduler');
          await openRecall(updated || { ...c, status: 'expired' }, reason, 'scheduler');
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
        // One task per expiry date. A note logged before a recall project was set does not block the task.
        const done = events.some((e) => e.type === 'renewal:opened' && e.data && e.data.expiresAt === c.expiresAt
          && (e.data.issueKey || !settings.recallProjectKey));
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
                `ProofLedger claim ${c.key} expires in ${days} day(s), on ${c.expiresAt.slice(0, 10)}.`,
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
