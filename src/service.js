// Use cases shared by the MCP/Rovo actions, the UI resolvers and the Jira/Confluence modules.
import { checkCopy, lookupClaim, summarize } from './engine/engine.js';
import { findRiskTerms } from './engine/lexicon.js';
import { splitSentences, containsNormalized } from './engine/normalize.js';
import { htmlToText, quoteStillPresent, macroClaimKeys, macroFinding } from './cascade.js';
import { newestFirst } from './store/store.js';
import { REGISTER_TITLE } from './snapshot.js';
import { findBlastRadius } from './blast.js';
import { evidenceSuggestion } from './evidence-diff.js';

const MAX_FINDINGS = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

// Words agents send when they mean "nothing".
const EMPTY_WORDS = new Set(['', 'null', 'none', 'undefined', '[]']);

// One list item from an agent: a string, or an object like { claim } / { text } / { sentence }.
function listItem(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'object') {
    const t = v.text || v.claim || v.sentence;
    return typeof t === 'string' && t.trim() ? t.trim() : null;
  }
  const s = String(v).trim();
  return EMPTY_WORDS.has(s.toLowerCase()) ? null : s;
}

export function parseList(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map(listItem).filter(Boolean);
  if (typeof value === 'object') return [listItem(value)].filter(Boolean);
  const s = String(value).trim();
  if (EMPTY_WORDS.has(s.toLowerCase())) return [];
  if (s.startsWith('[') || s.startsWith('{')) {
    try {
      const a = JSON.parse(s);
      if (Array.isArray(a)) return a.map(listItem).filter(Boolean);
      if (a && typeof a === 'object') {
        const inner = a.claims || a.items || a.sentences;
        return Array.isArray(inner) ? inner.map(listItem).filter(Boolean) : [listItem(a)].filter(Boolean);
      }
    } catch { /* fall through */ }
  }
  return s.split(/\n|\s*\|\s*/).map((x) => listItem(x)).filter(Boolean);
}

// A channel from an agent or the UI: trimmed and lower case. "any", "all", "none" and empty mean no channel.
export function normalizeChannel(value) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim().toLowerCase();
  if (!s || ['any', 'all', 'none', 'null', 'undefined'].includes(s)) return null;
  return s;
}

// Channels for a new claim: a list, JSON array or comma separated text, kept to the channels in Settings.
function proposedChannels(value, allowed) {
  const raw = Array.isArray(value) ? value : parseList(value).flatMap((x) => x.split(','));
  const known = (Array.isArray(allowed) && allowed.length ? allowed : null);
  const out = [];
  for (const v of raw) {
    const ch = normalizeChannel(typeof v === 'object' && v ? v.value || v.label : v);
    if (!ch || out.includes(ch)) continue;
    if (known && !known.map((k) => String(k).toLowerCase()).includes(ch)) continue;
    out.push(ch);
  }
  return out;
}

function requireText(text) {
  if (text === undefined || text === null || !String(text).trim()) throw new Error('text is required');
}

// Compact a finding for agents: only what they need to act.
function compactFinding(f) {
  const o = { verdict: f.verdict, text: f.text, why: f.why, confidence: f.confidence || 'medium' };
  if (f.claimKey) o.claimKey = f.claimKey;
  if (f.suggestedText) o.suggestedText = f.suggestedText;
  if (f.evidenceUrl) o.evidenceUrl = f.evidenceUrl;
  if (f.approver) o.approver = f.approver;
  if (f.expiresAt) o.expiresAt = f.expiresAt;
  return o;
}

export function createService({ store, atl }) {
  async function register() {
    return store.listClaims();
  }

  const svc = {
    // allowEmpty: internal callers (a blank page, copy emptied by a fix) get a PASS instead of an error.
    async check({ text, channel, extractedClaims, now, allowEmpty = false }) {
      if (!allowEmpty) requireText(text);
      const claims = await register();
      const settings = await store.getSettings();
      const res = checkCopy(String(text || ''), claims, {
        channel: normalizeChannel(channel),
        extractedClaims: parseList(extractedClaims),
        now,
        extraTerms: settings.customTerms || [],
        ...(Array.isArray(settings.brandTerms) && settings.brandTerms.length ? { brandTerms: settings.brandTerms } : {}),
      });
      if (settings.blockOnUnregistered && res.counts.UNREGISTERED) {
        // The findings carry the raised status too, so the gate and recordPublication can list them.
        for (const f of res.findings) if (f.verdict === 'UNREGISTERED') f.status = 'BLOCKED';
        if (res.status !== 'BLOCKED') res.summary = res.summary.replace(/^FIX:/, 'BLOCKED:');
        res.status = 'BLOCKED';
      }
      return res;
    },

    // Agent-facing check: compact, with a one-line instruction for the calling model.
    async checkForAgent(args) {
      const res = await svc.check(args);
      const nonApproved = res.findings.filter((f) => f.verdict !== 'APPROVED');
      const review = res.needsReview
        ? ' Sentences with verdict NEEDS_REVIEW are close to a registered claim but not a confident match, or say something the claim does not cover: do not rewrite them yourself, list them for a person to decide.'
        : '';
      return {
        status: res.status,
        summary: res.summary,
        instruction: (res.status === 'PASS'
          ? 'All recognised claims are approved. The copy may be published.'
          : res.status === 'FIX'
            ? 'Rewrite the listed sentences using suggestedText (approved wording) before publishing. Do not invent new claims.'
            : 'Do not publish. Remove or replace the BLOCKED sentences; stale or prohibited claims cannot be used.') + review,
        findings: nonApproved.slice(0, MAX_FINDINGS).map(compactFinding),
        approved: res.findings.filter((f) => f.verdict === 'APPROVED').map((f) => f.claimKey),
        truncated: nonApproved.length > MAX_FINDINGS,
      };
    },

    // Deterministic rewrite: swap flagged sentences for approved wording, drop blocked ones.
    async fixCopy(args) {
      requireText(args && args.text);
      const res = await svc.check({ ...args, allowEmpty: false });
      const claims = await register();
      const nowMs = (args.now ? new Date(args.now) : new Date()).getTime();
      // Only offer wording from claims that may be used today.
      const usable = (key) => {
        const c = key && claims.find((x) => x.key === key);
        return !!c && c.status === 'approved' && !(c.expiresAt && new Date(c.expiresAt).getTime() <= nowMs);
      };
      let out = String(args.text || '');
      const changes = [];
      const apply = (findings, pick) => {
        const edits = findings
          .filter((f) => f.start !== null && f.start !== undefined)
          .sort((a, b) => b.start - a.start);
        let lastStart = Infinity;
        for (const f of edits) {
          if (f.end > lastStart) continue; // overlaps an edit already made
          let replacement = pick(f);
          if (replacement === null) continue;
          // Approved wording the copy already states elsewhere would only repeat it: drop the span.
          if (replacement && saysElsewhere(out, f.start, f.end, replacement)) replacement = '';
          out = spliceClean(out, f.start, f.end, replacement);
          lastStart = f.start;
          changes.push({ verdict: f.verdict, from: f.text, to: replacement || '(removed)', claimKey: f.claimKey });
        }
      };
      const pickFirst = (f) => {
        if (['STALE', 'EXPIRED', 'UNREGISTERED'].includes(f.verdict)) return '';
        if (f.suggestedText) return usable(f.claimKey) ? f.suggestedText : '';
        if (f.verdict === 'PROHIBITED') return '';
        return null; // NEEDS_REVIEW and friends without approved wording: a person decides
      };
      // A prohibited wording inside one clause of a longer sentence: edit only that clause, so the
      // approved clauses around it survive. Anything unclear keeps the whole-sentence edit.
      const narrow = async (f) => {
        const replacement = pickFirst(f);
        const span = clauseSpan(f, replacement);
        if (!span) return f;
        const candidate = tidy(spliceClean(f.text, span.start, span.end, replacement));
        const sub = await svc.check({ ...args, extractedClaims: undefined, text: candidate, allowEmpty: true });
        if (sub.status !== 'PASS') return f;
        return { ...f, start: f.start + span.start, end: f.start + span.end, text: f.text.slice(span.start, span.end) };
      };
      const firstPass = [];
      for (const f of res.findings.filter((x) => x.verdict !== 'APPROVED')) firstPass.push(await narrow(f));
      apply(firstPass, pickFirst);
      out = tidy(out);
      let after = await svc.check({ ...args, text: out, allowEmpty: true });
      if (after.status === 'BLOCKED') {
        // One more pass: drop whatever is still blocked rather than hand back copy that cannot ship.
        const madeBefore = changes.length;
        apply(after.findings.filter((f) => f.status === 'BLOCKED'), () => '');
        if (changes.length > madeBefore) {
          out = tidy(out);
          after = await svc.check({ ...args, text: out, allowEmpty: true });
        }
      }
      // empty: every sentence was removed. There is no copy to use, so callers say to rewrite it by hand.
      return { text: out, changes: changes.reverse(), statusBefore: res.status, statusAfter: after.status, empty: !out.trim() };
    },

    async lookup({ query, limit }) {
      const matches = lookupClaim(String(query || ''), await register(), { limit: Number(limit) || 5, minScore: 0.25 });
      return matches.map(({ claim, score }) => ({
        claimKey: claim.key, canonical: claim.canonical, status: claim.status, score,
        channels: claim.channels && claim.channels.length ? claim.channels : ['any'],
        expiresAt: claim.expiresAt || null, evidence: claim.evidence ? claim.evidence.label : null,
        mustInclude: claim.requiredQualifier || null,
      }));
    },

    async getClaim(key) {
      const claim = await store.getClaim(key);
      if (!claim) return null;
      const [events, usages] = await Promise.all([store.events(claim.key), store.usages(claim.key)]);
      return { claim, events: events.slice(0, 30), usages };
    },

    async listClaims({ status, category } = {}) {
      const norm = (v) => (v ? String(v).trim().toLowerCase() : undefined);
      const claims = await store.listClaims({ status: norm(status), category: norm(category) });
      return claims.map((c) => ({
        claimKey: c.key, canonical: c.canonical, status: c.status, category: c.category,
        channels: c.channels && c.channels.length ? c.channels : ['any'], expiresAt: c.expiresAt || null,
        owner: c.owner || null, approver: c.approver || null,
      }));
    },

    async recallBoard() {
      const all = await store.listClaims();
      const flagged = all.filter((c) => ['stale', 'expired'].includes(c.status));
      const out = [];
      for (const c of flagged) {
        const usages = await store.usages(c.key);
        const events = await store.events(c.key);
        const recall = events.find((e) => e.type === 'recall:opened');
        out.push({
          claimKey: c.key, canonical: c.canonical, status: c.status,
          reason: (c.evidence && c.evidence.staleReason) || (c.status === 'expired' ? `expired ${String(c.expiresAt || '').slice(0, 10)}` : null),
          since: (c.evidence && c.evidence.staleAt) || c.updatedAt,
          usages, recallIssue: recall ? recall.data.issueKey : null,
          evidenceQuote: (c.evidence && c.evidence.pageId && c.evidence.quote) || null,
        });
      }
      return out;
    },

    // Blast radius: Confluence pages and Jira issues that still carry the claim's wording, marked
    // recorded when they match a recorded publication. Read-only.
    async blastRadius(claimKey) {
      const key = String(claimKey || '').trim().toUpperCase();
      if (!key) throw new Error('Give a claim key, for example CLM-4.');
      const claim = await store.getClaim(key);
      if (!claim) throw new Error(`No claim ${key}`);
      if (!atl || (!atl.searchConfluenceText && !atl.searchJiraText)) throw new Error('Searching for copies only works from ProofLedger in Jira.');
      const usages = await store.usages(claim.key).catch(() => []);
      return findBlastRadius({ claim, usages, atl });
    },

    async propose({ text, evidenceUrl, category, channels, rationale, actor, requestApproval }) {
      const canonical = String(text || '').trim();
      if (!canonical) throw new Error('text is required');
      const near = await svc.lookup({ query: canonical, limit: 3 });
      if (near.length && near[0].score >= 0.9) {
        return { created: false, duplicateOf: near[0].claimKey, message: `Already registered as ${near[0].claimKey}.` };
      }
      // Wording the register already forbids must not come back in as a new claim.
      const verdict = await svc.check({ text: canonical, allowEmpty: true });
      const banned = (verdict.findings || []).find((f) => f.verdict === 'PROHIBITED');
      if (banned) {
        const suggestedText = banned.suggestedText || null;
        const reason = `${banned.claimKey ? `${banned.claimKey} lists this as prohibited wording.` : 'This is prohibited wording.'} ${banned.why || ''}`.trim();
        return {
          created: false, prohibitedBy: banned.claimKey || null, reason, suggestedText,
          message: `Not proposed. ${reason}${suggestedText ? ` Use the approved wording instead: "${suggestedText}".` : ''}`,
        };
      }
      const settings = await store.getSettings();
      const risks = findRiskTerms(canonical);
      const claim = await store.saveClaim({
        canonical, aliases: [], prohibitedVariants: [], status: 'draft',
        category: category || (risks[0] && risks[0].category) || 'other',
        channels: proposedChannels(channels, settings.channels), expiresAt: null, approver: null, owner: actor || null,
        evidence: { label: evidenceUrl ? 'Proposed evidence' : null, url: evidenceUrl || null, quote: null },
        rationale: rationale || null,
      }, actor, 'proposed', { evidenceUrl: evidenceUrl || null });
      if (claim.key === 'queued') {
        return { created: true, claimKey: null, status: 'queued', message: 'Proposal queued. It will appear as a draft in the ProofLedger register in Jira within 5 minutes; a reviewer must approve it before it can be used.' };
      }
      if (requestApproval && hasEvidence(claim.evidence)) {
        await svc.requestApproval(claim.key, { actor, note: rationale || 'Proposed from a copy check' });
        return { created: true, claimKey: claim.key, status: 'pending', message: `Proposed as ${claim.key} and sent to an approver.` };
      }
      return { created: true, claimKey: claim.key, status: 'draft', message: `Proposed as ${claim.key}. Add evidence, then ask an approver.` };
    },

    async recordPublication({ text, channel, url, title, actor }) {
      const res = await svc.check({ text, channel });
      if (res.status === 'BLOCKED') {
        return { recorded: false, status: res.status, message: 'Not recorded: the copy contains blocked claims. Fix it first.', findings: res.findings.filter((f) => f.status === 'BLOCKED').map(compactFinding) };
      }
      const keys = res.findings.filter((f) => f.claimKey && ['APPROVED', 'APPROVED_CHANNEL_MISMATCH', 'NEEDS_QUALIFIER', 'NUMBER_MISMATCH'].includes(f.verdict)).map((f) => f.claimKey);
      const rows = await store.recordUsage({ claimKeys: keys, url, channel, title, text, actor });
      return { recorded: true, status: res.status, claimKeys: [...new Set(keys)], usages: rows.length, message: `Recorded. If any of ${[...new Set(keys)].join(', ') || 'these claims'} goes stale, a recall task will list this publication.` };
    },

    // Bootstrap: turn a Confluence "facts" page into draft claims pinned to that page.
    async importFromPage(pageId, actor) {
      const page = await atl.getPage(pageId);
      if (!page) throw new Error(`Page ${pageId} not found or not readable by the app`);
      const candidates = extractCandidates(page.body);
      const existing = await register();
      const created = [];
      const skipped = [];
      for (const cand of candidates) {
        const dup = existing.find((c) => c.evidence && String(c.evidence.pageId) === String(page.id) && c.evidence.quote === cand.quote);
        if (dup) { skipped.push(dup.key); continue; }
        const risks = findRiskTerms(cand.canonical);
        const claim = await store.saveClaim({
          canonical: cand.canonical, aliases: [], prohibitedVariants: [], status: 'draft',
          category: (risks[0] && risks[0].category) || 'other', channels: [], expiresAt: null, approver: null,
          owner: actor || null,
          evidence: { label: page.title, pageId: String(page.id), version: page.version, quote: cand.quote, url: page.url },
        }, actor, 'imported', { pageId: page.id, version: page.version });
        created.push(claim.key);
      }
      return { page: { id: page.id, title: page.title, version: page.version }, created, skipped };
    },

    // ---------- Approval workflow ----------
    // draft -> pending (someone asks for approval) -> approved (an approver signs off on the exact
    // wording and evidence) or back to draft (rejected with a reason). Every step lands in the audit log.

    // staleReason (optional): why the claim went stale before this request, kept for the approval record.
    async requestApproval(key, { actor, note, staleReason } = {}) {
      const c = await store.getClaim(key);
      if (!c) throw new Error(`No claim ${key}`);
      if (c.status === 'approved') throw new Error(`${c.key} is already approved`);
      if (c.status === 'retired') throw new Error(`${c.key} is retired`);
      const prev = c.status;
      if (prev === 'stale') {
        // The evidence changed under this claim: only send it on if the pinned quote is on the page again.
        const ev = c.evidence || {};
        if (ev.pageId && ev.quote && atl && atl.getPage) {
          let page;
          try {
            page = await atl.getPage(String(ev.pageId));
          } catch (e) {
            throw new Error(`Could not read evidence page ${ev.pageId}: ${e.message || e}`);
          }
          if (!page || !quoteStillPresent(ev.quote, htmlToText(page.body))) {
            throw new Error(`The pinned quote is still missing from the evidence page. Re-pin ${c.key} to a sentence on the page or edit the quote, then send it for approval.`);
          }
          if (page.version) c.evidence = { ...ev, version: page.version };
        }
        if (ev.jiraVersion && atl && atl.getVersion) {
          // A claim that rests on a Jira release goes on only once that release is released again.
          let v = null;
          try { v = await atl.getVersion(String(ev.jiraVersion)); } catch (e) { v = null; }
          if (v && (!v.released || v.archived)) {
            throw new Error(`Jira version "${v.name || ev.jiraVersion}" is not released. Release it again or pin ${c.key} to other evidence, then send it for approval.`);
          }
        }
        if (!staleReason && ev.staleReason) staleReason = ev.staleReason;
      }
      c.status = 'pending';
      c.approvalRequest = { by: actor || null, at: new Date().toISOString(), note: note || null, from: prev };
      if (staleReason) c.approvalRequest.staleReason = staleReason;
      return store.saveClaim(c, actor, 'approval:requested', { from: prev, note: note || null });
    },

    async approve(key, { approver, actor, note, expiresAt, now } = {}) {
      const c = await store.getClaim(key);
      if (!c) throw new Error(`No claim ${key}`);
      if (c.status === 'stale') {
        throw new Error(`${c.key} is stale because its evidence changed. Fix or re-pin the evidence, then send the claim for approval.`);
      }
      if (!hasEvidence(c.evidence)) {
        throw new Error(`Pin evidence to ${c.key} before approving it: a quote on a Confluence page, a Jira release or a link.`);
      }
      const settings = await store.getSettings();
      if (settings.separationOfDuties !== false && actor) {
        const requester = c.approvalRequest && c.approvalRequest.by;
        if (actor === requester || actor === c.createdBy) {
          throw new Error(`${c.key} needs a second person: whoever drafted or requested a claim cannot approve it.`);
        }
      }
      // An expired claim needs a new expiry, otherwise approving it would leave it expired.
      const nowMs = (now ? new Date(now) : new Date()).getTime();
      const newExpiry = expiresAt ? normalizeDate(expiresAt) : null;
      if (expiresAt && !newExpiry) throw new Error(`"${expiresAt}" is not a valid expiry date`);
      if (newExpiry && new Date(newExpiry).getTime() <= nowMs) throw new Error('The new expiry date must be in the future');
      const lapsed = c.status === 'expired' || (c.expiresAt && new Date(c.expiresAt).getTime() <= nowMs);
      if (lapsed && !newExpiry) throw new Error(`${c.key} has expired. Set a new expiry before re-approving it.`);
      // A pinned Confluence quote must still be on the page: the approver signs off on evidence that exists.
      const ev = c.evidence;
      if (ev && ev.pageId && ev.quote && atl && atl.getPage) {
        let page;
        try {
          page = await atl.getPage(ev.pageId);
        } catch (e) {
          throw new Error(`Could not read evidence page ${ev.pageId}: ${e.message || e}`);
        }
        if (!page || !quoteStillPresent(ev.quote, htmlToText(page.body))) {
          throw new Error('Pinned quote is no longer on the page: edit the quote or restore the page.');
        }
        if (page.version) ev.version = page.version;
        // Let the evidence sweep re-check this page from now on.
        if (store.backend && store.backend.delete) await store.backend.delete('meta', `pagever:${ev.pageId}`);
      }
      if (newExpiry) c.expiresAt = newExpiry;
      const prev = c.status;
      const record = {
        by: actor || null,
        name: approver || null,
        at: new Date().toISOString(),
        note: note || null,
        wording: c.canonical,
        evidence: evidenceSnapshot(c.evidence),
        replaced: prev === 'stale' && c.evidence ? c.evidence.staleReason || null
          : (c.approvalRequest && c.approvalRequest.staleReason) || null,
      };
      c.approver = approver || actor || null;
      c.status = 'approved';
      c.approval = record;
      delete c.approvalRequest;
      if (c.evidence) { delete c.evidence.staleReason; delete c.evidence.staleAt; delete c.evidence.suggestion; }
      return store.saveClaim(c, actor, 'status:approved', {
        from: prev, approver: c.approver, note: record.note, wording: record.wording,
        evidence: record.evidence, staleReason: record.replaced, expiresAt: newExpiry,
      });
    },

    async reject(key, { actor, note } = {}) {
      const c = await store.getClaim(key);
      if (!c) throw new Error(`No claim ${key}`);
      if (!note || !String(note).trim()) throw new Error('Say why the claim is rejected, so the requester can fix it');
      if (c.status !== 'pending') throw new Error(`${c.key} is not waiting for approval`);
      c.status = 'draft';
      c.rejection = { by: actor || null, at: new Date().toISOString(), note: String(note).trim() };
      delete c.approvalRequest;
      return store.saveClaim(c, actor, 'approval:rejected', { note: c.rejection.note });
    },

    // Edits from the UI. Changing what an approved claim lets people say, or what it stands on,
    // voids the approval: the claim goes back to the approver instead of silently staying approved.
    async updateClaim(input, actor) {
      const claim = withCleanPageId(input);
      if (!claim.key) return store.saveClaim({ ...claim, status: claim.status || 'draft' }, actor, 'created');
      const prev = await store.getClaim(claim.key);
      if (!prev) throw new Error(`No claim ${claim.key}`);
      const detail = {};
      const changed = materialChanges(prev, claim, detail);
      // A suggestion for the old quote means nothing once the quote or page is edited by hand.
      if (claim.evidence && claim.evidence.suggestion && (changed.includes('pinned quote') || changed.includes('evidence page'))) {
        claim.evidence = { ...claim.evidence };
        delete claim.evidence.suggestion;
      }
      if (prev.status === 'approved' && changed.length) {
        const c = { ...prev, ...claim, status: 'pending' };
        c.approvalRequest = { by: actor || null, at: new Date().toISOString(), note: `Changed after approval: ${changed.join(', ')}`, from: 'approved' };
        return store.saveClaim(c, actor, 'approval:voided', { changed, ...detail });
      }
      if (prev.status === 'pending' && changed.length) {
        // Whoever changes the claim while it waits is now its requester, so the two-person rule
        // stops them approving their own wording.
        const c = { ...prev, ...claim, status: 'pending' };
        const note = `Changed while waiting: ${changed.join(', ')}`;
        c.approvalRequest = { ...(prev.approvalRequest || {}), by: actor || null, at: new Date().toISOString(), note };
        delete c.approvalRequest.byName;
        return store.saveClaim(c, actor, 'approval:requested', { from: 'pending', note, changed, ...detail });
      }
      if ((prev.status === 'expired' || prev.status === 'draft') && changed.length) {
        // Same rule for an expired or draft claim: the editor counts as its requester, so they
        // cannot re-approve wording they just changed.
        const c = { ...prev, ...claim, status: prev.status };
        const note = `Changed while ${prev.status}: ${changed.join(', ')}`;
        c.approvalRequest = { by: actor || null, at: new Date().toISOString(), note, from: prev.status };
        return store.saveClaim(c, actor, 'updated', { changed, ...detail });
      }
      return store.saveClaim({ ...prev, ...claim, status: prev.status }, actor, 'updated', changed.length ? { changed, ...detail } : {});
    },

    // ---------- Evidence diff and re-pin ----------

    // For a claim pinned to a Confluence quote: the old quote, the closest sentence on the current
    // page version (stored by the cascade, or worked out now) and whether a number in it changed.
    async evidenceDiff(claimKey) {
      const key = String(claimKey || '').trim().toUpperCase();
      if (!key) throw new Error('Give a claim key, for example CLM-1.');
      const claim = await store.getClaim(key);
      if (!claim) throw new Error(`No claim ${key}`);
      const ev = claim.evidence || {};
      const base = {
        claimKey: claim.key, status: claim.status, oldQuote: ev.quote || null, pageId: ev.pageId ? String(ev.pageId) : null,
        pageUrl: ev.url || null, suggestion: null, numberChanged: false, numberFrom: null, numberTo: null,
        quotePresent: null, pageMissing: false,
      };
      const done = (suggestion, extra = {}) => ({
        ...base, ...extra, suggestion: suggestion || null,
        numberChanged: !!(suggestion && suggestion.numberChanged),
        numberFrom: (suggestion && suggestion.numberFrom) || null,
        numberTo: (suggestion && suggestion.numberTo) || null,
      });
      if (!ev.pageId || !ev.quote) return base;
      const stored = ev.suggestion && ev.suggestion.sentence ? ev.suggestion : null;
      // Without page access (the Confluence side) the stored suggestion is the best we have.
      if (!atl || !atl.getPage) return stored ? done(stored, { quotePresent: false }) : base;
      // Always read the page: it may have been edited again since the suggestion was stored.
      let page;
      try {
        page = await atl.getPage(String(ev.pageId));
      } catch (e) {
        if (stored) return done(stored, { quotePresent: false });
        throw e;
      }
      if (!page) return { ...base, pageMissing: true };
      const pageUrl = base.pageUrl || page.url || null;
      const text = htmlToText(page.body);
      if (quoteStillPresent(ev.quote, text)) return { ...base, pageUrl, quotePresent: true };
      if (stored && quoteStillPresent(stored.sentence, text)) return done(stored, { pageUrl, quotePresent: false });
      const others = (await store.claimsByPage(String(ev.pageId)).catch(() => []))
        .filter((o) => o.key !== claim.key).map((o) => o.evidence && o.evidence.quote).filter(Boolean);
      return done(evidenceSuggestion({ quote: ev.quote, text, version: page.version || null, otherQuotes: others }), { pageUrl, quotePresent: false });
    },

    // Pin the claim to a sentence that is on the evidence page now, and send it to an approver.
    // Never approves: the person who re-pins is the requester, so the two-person rule applies.
    async repinEvidence(claimKey, { sentence, actor } = {}) {
      const key = String(claimKey || '').trim().toUpperCase();
      const c = await store.getClaim(key);
      if (!c) throw new Error(`No claim ${key || '(none given)'}`);
      if (c.status === 'retired') throw new Error(`${c.key} is retired`);
      const ev = c.evidence || {};
      if (!ev.pageId) throw new Error(`${c.key} is not pinned to a Confluence page`);
      const next = String(sentence || '').trim();
      if (!next) throw new Error('Choose the sentence to pin the claim to');
      if (!atl || !atl.getPage) throw new Error('Re-pinning only works from ProofLedger in Jira.');
      const page = await atl.getPage(String(ev.pageId));
      if (!page) throw new Error(`Evidence page ${ev.pageId} is no longer readable`);
      if (!quoteStillPresent(next, htmlToText(page.body))) {
        throw new Error('That sentence is not on the evidence page any more. Re-check the evidence and try again.');
      }
      const prevStatus = c.status;
      const staleReason = ev.staleReason || null;
      const evidence = { ...ev, quote: next, version: page.version || ev.version || null, url: ev.url || page.url || null };
      delete evidence.staleReason; delete evidence.staleAt; delete evidence.suggestion;
      const detail = {
        pageId: String(ev.pageId), version: evidence.version, from: ev.quote || null, to: next,
        score: ev.suggestion && ev.suggestion.sentence === next ? ev.suggestion.score : null,
      };
      await store.saveClaim({ ...c, evidence }, actor, 'evidence:repinned', detail);
      // Let the evidence sweep check the page again from the new version on.
      if (store.backend && store.backend.delete) await store.backend.delete('meta', `pagever:${ev.pageId}`).catch(() => null);
      const note = `Evidence re-pinned to a new sentence on the page${staleReason ? ` after: ${staleReason}` : ''}`;
      if (prevStatus === 'approved') {
        // Same as editing an approved claim's evidence: the approval is void and it goes back to the approver.
        const fresh = await store.getClaim(c.key);
        fresh.status = 'pending';
        fresh.approvalRequest = { by: actor || null, at: new Date().toISOString(), note, from: 'approved', staleReason };
        return store.saveClaim(fresh, actor, 'approval:voided', { changed: ['pinned quote'] });
      }
      if (prevStatus === 'pending') {
        const fresh = await store.getClaim(c.key);
        fresh.approvalRequest = { ...(fresh.approvalRequest || {}), by: actor || null, at: new Date().toISOString(), note, staleReason };
        delete fresh.approvalRequest.byName;
        return store.saveClaim(fresh, actor, 'approval:requested', { from: 'pending', note });
      }
      return svc.requestApproval(c.key, { actor, note, staleReason });
    },

    // True when ProofLedger itself opened this Jira issue as a recall or renewal task for the claim.
    async openedTask(claimKey, issueKey) {
      if (!claimKey || !issueKey) return false;
      const rows = await store.events(String(claimKey).toUpperCase()).catch(() => []);
      return rows.some((e) => (e.type === 'recall:opened' || e.type === 'renewal:opened') && e.data && e.data.issueKey === issueKey);
    },

    // Everything that happened to every claim, newest first: the record a regulator or auditor asks for.
    async auditLog({ claimKey, limit } = {}) {
      const rows = claimKey ? await store.events(String(claimKey).toUpperCase()) : await store.allEvents();
      return rows
        .sort(newestFirst)
        .slice(0, Number(limit) || 500)
        .map((e) => ({ at: e.at, claimKey: e.claimKey, type: e.type, actor: e.actor || 'system', detail: describeEvent(e) }));
    },

    // Freeze the audit log as a Confluence page, so it can be shared without access to the app.
    async exportAudit(actor) {
      const space = await atl.firstSpace();
      if (!space) throw new Error('No Confluence space found for the audit export');
      const rows = await svc.auditLog({ limit: 1000 });
      const at = new Date().toISOString();
      let title = `ProofLedger audit log ${at.slice(0, 19).replace('T', ' ')} UTC`;
      const body = [
        `<p>Exported from ProofLedger on ${escapeHtml(at)}. ${rows.length} event(s), newest first. This page is a frozen copy: the live log is in Jira, ProofLedger, Audit.</p>`,
        '<table><tbody><tr><th>When (UTC)</th><th>Claim</th><th>Event</th><th>By</th><th>Detail</th></tr>',
        ...rows.map((r) => `<tr><td>${escapeHtml(r.at.slice(0, 19).replace('T', ' '))}</td><td>${escapeHtml(r.claimKey)}</td><td>${escapeHtml(r.type)}</td><td>${userCell(r.actor)}</td><td>${escapeHtml(r.detail)}</td></tr>`),
        '</tbody></table>',
      ].join('');
      let page;
      try {
        page = await atl.createPage({ spaceId: space.id, title, body });
      } catch (e) {
        // Confluence answers 400 when a page with this title already exists in the space.
        if (e.status !== 400) throw e;
        title = `${title} (2)`;
        page = await atl.createPage({ spaceId: space.id, title, body });
      }
      await store.logEvent('AUDIT', 'audit:exported', { pageId: String(page.id), events: rows.length }, actor);
      return { page: { id: String(page.id), title, url: page.url || null }, events: rows.length };
    },

    // Demo: create a Confluence "facts" page and pin the matching demo claims to its sentences.
    async seedEvidencePage(actor, { restore = false } = {}) {
      const space = await atl.firstSpace();
      if (!space) throw new Error('No Confluence space found to create the demo page in');
      const label = 'Security & Compliance Facts';
      const pinned = (await register()).filter((c) => c.evidence && c.evidence.label === label && c.evidence.quote && c.status === 'approved');
      if (!pinned.length) throw new Error('Load the demo register first');
      const title = 'Lumora Pay: Security & Compliance Facts';
      const body = [
        '<p>This page is the single source of truth for security and compliance statements about Lumora Pay. Marketing, sales and PR may only use claims that are backed by a sentence on this page.</p>',
        '<h2>Attestations and certifications</h2>',
        ...pinned.map((c) => `<p>${escapeHtml(c.evidence.quote)}</p>`),
        '<h2>Contacts</h2><p>Security team: security@lumora.example. Legal review: legal@lumora.example.</p>',
      ].join('');
      let page;
      const existing = await atl.findPageByTitle(space.id, title);
      if (existing) {
        page = await atl.getPage(existing);
        if (restore && page) {
          await atl.updatePage({ id: page.id, title, version: (page.version || 1) + 1, body });
          page = (await atl.getPage(existing)) || page;
        }
      } else {
        page = await atl.createPage({ spaceId: space.id, title, body });
      }
      if (!page) {
        // Found by title but not readable: archived or in the trash. Start a fresh page next to it.
        const fresh = `${title} (restored)`;
        const again = await atl.findPageByTitle(space.id, fresh).catch(() => null);
        const readable = again ? await atl.getPage(again).catch(() => null) : null;
        if (readable) {
          await atl.updatePage({ id: readable.id, title: fresh, version: (readable.version || 1) + 1, body });
          page = (await atl.getPage(again)) || readable;
        } else {
          page = await atl.createPage({ spaceId: space.id, title: fresh, body }).catch(() => null);
        }
        if (!page) throw new Error(`The demo evidence page "${title}" is archived or in the trash, and a new one could not be created. Restore it in Confluence, then try again.`);
      }
      const keys = [];
      for (const c of pinned) {
        c.evidence = { ...c.evidence, pageId: String(page.id), version: page.version || null, url: page.url || null };
        await store.saveClaim(c, actor, 'evidence:pinned', { pageId: String(page.id) });
        keys.push(c.key);
      }
      return { page: { id: String(page.id), title: page.title || title, url: page.url || null, space: space.key }, pinned: keys };
    },

    // Byline / publish-gate helper: check a Confluence page's own copy.
    async checkPage(pageId) {
      const page = await atl.getPage(pageId);
      if (!page) return null;
      // Pages ProofLedger writes itself list stale and retired wording on purpose: do not judge them.
      if (page.title === REGISTER_TITLE || String(page.title || '').startsWith('ProofLedger audit log')) {
        return { page: { id: page.id, title: page.title }, result: { status: 'PASS', summary: 'Maintained by ProofLedger', findings: [] }, evidenceFor: [], managed: true };
      }
      let res = await svc.check({ text: htmlToText(page.body), allowEmpty: true });
      // "ProofLedger claim" macros render their wording at view time, so judge their claims directly.
      const macroKeys = macroClaimKeys(page.body);
      if (macroKeys.length) {
        const extra = [];
        for (const key of macroKeys) extra.push(macroFinding(key, await store.getClaim(key).catch(() => null)));
        res = { ...summarize([...(res.findings || []), ...extra], { length: res.registerSize || 0 }), registerSize: res.registerSize };
      }
      const asEvidence = await store.claimsByPage(pageId);
      return { page: { id: page.id, title: page.title }, result: res, evidenceFor: asEvidence.map((c) => ({ key: c.key, status: c.status })) };
    },

    // ---------- Demo agent, overview and simulation ----------

    // Writing brief for agents: approved, in-date claims allowed on the channel, with the words
    // that must go with them and the variants that must never be used. Write from this, then check.
    async claimsKit({ channel, topic, now } = {}) {
      const t = now ? new Date(now).getTime() : Date.now();
      const ch = normalizeChannel(channel);
      const all = await register();
      let usable = all.filter((c) => c.status === 'approved'
        && (!c.expiresAt || new Date(c.expiresAt).getTime() > t)
        && (!ch || !(c.channels || []).length || c.channels.map((x) => String(x).toLowerCase()).includes(ch)));
      let q = String(topic === undefined || topic === null ? '' : topic).trim();
      if (['all', 'any', 'none', 'null', 'undefined', 'everything'].includes(q.toLowerCase())) q = '';
      if (q) {
        const cat = q.toLowerCase().replace(/[\s-]+/g, '_');
        const byCategory = usable.filter((c) => c.category === cat);
        usable = byCategory.length ? byCategory : lookupClaim(q, usable, { limit: 10, minScore: 0.15 }).map((m) => m.claim);
      }
      const blocked = all.filter((c) => ['stale', 'expired'].includes(c.status)
        || (c.status === 'approved' && c.expiresAt && new Date(c.expiresAt).getTime() <= t));
      return {
        channel: ch || 'any',
        topic: q || null,
        asOf: new Date(t).toISOString(),
        claims: usable.map((c) => {
          const o = { claimKey: c.key, say: c.canonical, category: c.category };
          if (c.aliases && c.aliases.length) o.alsoOk = c.aliases.slice(0, 3);
          if (c.requiredQualifier) o.mustInclude = c.requiredQualifier;
          const never = (c.prohibitedVariants || []).map((v) => (typeof v === 'string' ? v : v.text)).filter(Boolean);
          if (never.length) o.never = never;
          if (c.expiresAt) o.expiresAt = c.expiresAt;
          return o;
        }),
        doNotUse: blocked.slice(0, 10).map((c) => ({ claimKey: c.key, wording: c.canonical, status: c.status === 'approved' ? 'expired' : c.status })),
        instruction: usable.length
          ? 'Use only these claims, in the "say" wording or an "alsoOk" variant. Keep any "mustInclude" words next to the claim and never use a "never" phrase. Do not add numbers, certifications or comparisons that are not here. Then run check-copy on the draft before you show it.'
          : `No approved claims match${q ? ` "${q}"` : ''}${ch ? ` for the ${ch} channel` : ''}. Write without objective claims, or propose one with propose-claim.`,
      };
    },

    // Numbers for the Overview tab. Same shape as overviewFromClaims in src/frontend/logic.js:
    // counts, byCategory rows { category, status, n }, expiringSoon { key, canonical, expiresAt },
    // recentStale with recallIssue, and openRecalls = claims with an open recall task.
    async overview({ now } = {}) {
      const t = now ? new Date(now).getTime() : Date.now();
      const all = await register();
      const counts = {};
      const cat = new Map();
      for (const c of all) {
        const st = String(c.status || 'draft').toLowerCase();
        const k = `${c.category || 'other'}|${st}`;
        counts[st] = (counts[st] || 0) + 1;
        cat.set(k, (cat.get(k) || 0) + 1);
      }
      const byCategory = [...cat.entries()].map(([k, n]) => {
        const [category, status] = k.split('|');
        return { category, status, n };
      });
      const soon = t + 30 * DAY_MS;
      const expiringSoon = all
        .filter((c) => c.status === 'approved' && c.expiresAt)
        .map((c) => ({ c, at: new Date(c.expiresAt).getTime() }))
        .filter(({ at }) => at > t && at <= soon)
        .sort((a, b) => a.at - b.at)
        .map(({ c, at }) => ({ key: c.key, claimKey: c.key, canonical: c.canonical, expiresAt: c.expiresAt, days: Math.ceil((at - t) / DAY_MS), owner: c.owner || null }));
      const board = await svc.recallBoard();
      const recentStale = [...board]
        .sort((a, b) => String(b.since || '').localeCompare(String(a.since || '')))
        .slice(0, 5)
        .map((x) => ({ claimKey: x.claimKey, canonical: x.canonical, status: x.status, reason: x.reason, since: x.since || null, recallIssue: x.recallIssue, publications: x.usages.length }));
      const recalls = board.filter((x) => x.recallIssue).map((x) => ({ claimKey: x.claimKey, issueKey: x.recallIssue, publications: x.usages.length }));
      return {
        total: all.length, counts, byStatus: counts, byCategory, expiringSoon, recentStale,
        openRecalls: recalls.length, recalls, fallback: false,
      };
    },

    // Demo: edit the seeded evidence page the way a security lead would, removing one pinned
    // sentence (the HIPAA one if it is there, else the first approved quote still on the page),
    // then run the cascade right away so the walkthrough does not wait for the 5-minute sweep.
    async simulateEvidenceChange({ actor, cascade } = {}) {
      const all = await register();
      const label = 'Security & Compliance Facts';
      const onDemoPage = all.find((c) => c.evidence && c.evidence.pageId && (c.key === 'CLM-4' || c.evidence.label === label));
      let pageId = onDemoPage ? String(onDemoPage.evidence.pageId) : null;
      if (!pageId) {
        const space = await atl.firstSpace();
        pageId = space ? await atl.findPageByTitle(space.id, 'Lumora Pay: Security & Compliance Facts') : null;
      }
      if (!pageId) throw new Error('Create the demo evidence page first (Settings, Create demo evidence page, or Reset demo).');
      const page = await atl.getPage(pageId);
      if (!page) throw new Error(`Evidence page ${pageId} is not readable. Reset the demo to recreate it.`);
      const pinned = all.filter((c) => c.evidence && String(c.evidence.pageId) === String(pageId) && c.evidence.quote);
      const candidates = [
        ...pinned.filter((c) => c.key === 'CLM-4'),
        ...pinned.filter((c) => c.key !== 'CLM-4' && c.status === 'approved'),
      ];
      let target = null;
      let body = null;
      for (const c of candidates) {
        body = removeQuote(page.body, c.evidence.quote);
        if (body !== null) { target = c; break; }
      }
      if (!target) throw new Error('Every pinned sentence is already gone from the evidence page. Reset the demo to restore it.');
      await atl.updatePage({ id: page.id, title: page.title, version: (page.version || 1) + 1, body });
      await store.logEvent(target.key, 'evidence:simulated', { pageId: String(page.id), quote: target.evidence.quote }, actor);
      const result = cascade ? await cascade.onPageUpdated(String(page.id)) : null;
      return { pageId: String(page.id), claimKey: target.key, removedQuote: target.evidence.quote, result };
    },
  };
  return svc;
}

// From a page body: table rows (first cell = claim, second = quote if present), else risky sentences.
export function extractCandidates(html) {
  const out = [];
  const rows = String(html || '').match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const row of rows) {
    if (/<th/i.test(row)) continue;
    const cells = (row.match(/<td[\s\S]*?<\/td>/gi) || []).map((c) => htmlToText(c));
    if (!cells.length || !cells[0] || cells[0].length < 8) continue;
    out.push({ canonical: cells[0], quote: cells[1] && cells[1].length >= 8 ? cells[1] : cells[0] });
  }
  if (out.length) return out.slice(0, 50);
  const text = htmlToText(html);
  for (const s of splitSentences(text)) {
    if (s.text.length < 12 || s.text.length > 300) continue;
    if (findRiskTerms(s.text).length) out.push({ canonical: s.text.replace(/[.!]+$/, ''), quote: s.text });
  }
  return out.slice(0, 50);
}

// Accept a date (YYYY-MM-DD, as a date picker sends it) or a full timestamp; return ISO or null.
export function normalizeDate(v) {
  const s = String(v || '').trim();
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().replace('.000Z', 'Z');
}

// People paste a page URL where the page id belongs: keep the id only.
export function cleanPageId(v) {
  if (v === undefined || v === null || v === '') return v;
  const s = String(v).trim();
  const m = /\/pages\/(?:edit-v2\/)?(\d+)/.exec(s) || /[?&]pageId=(\d+)/.exec(s);
  if (m) return m[1];
  const digits = s.replace(/\D/g, '');
  return digits || null;
}

function withCleanPageId(claim) {
  if (!claim || !claim.evidence || !claim.evidence.pageId) return claim;
  return { ...claim, evidence: { ...claim.evidence, pageId: cleanPageId(claim.evidence.pageId) } };
}

function hasEvidence(e) {
  return !!(e && (e.quote || e.jiraVersion || e.url));
}

function evidenceSnapshot(e) {
  if (!e) return null;
  const o = {};
  for (const k of ['label', 'pageId', 'version', 'quote', 'jiraVersion', 'url']) if (e[k] !== undefined && e[k] !== null) o[k] = e[k];
  return o;
}

// Fields whose change alters what people may say or what the claim rests on.
const MATERIAL = {
  canonical: 'approved wording', aliases: 'allowed variants', numbers: 'numbers', channels: 'channels',
  requiredQualifier: 'required qualifier', expiresAt: 'expiry',
};
const MATERIAL_EVIDENCE = { quote: 'pinned quote', pageId: 'evidence page', jiraVersion: 'evidence release', url: 'evidence link' };

const variantText = (v) => String((v && typeof v === 'object' ? v.text : v) || '').trim();
const listText = (a) => (a.length ? a.map((t) => `"${t}"`).join(', ') : 'none');

// detail (optional): filled with a before/after summary when prohibited wording is removed.
export function materialChanges(prev, next, detail = null) {
  const out = [];
  const norm = (v) => JSON.stringify(v === undefined || v === '' ? null : v);
  for (const [k, label] of Object.entries(MATERIAL)) {
    if (k in next && norm(prev[k]) !== norm(next[k])) {
      // Narrowing is not a risk: removing channels or moving expiry earlier needs no new approval.
      if (k === 'channels' && (next.channels || []).length && (!(prev.channels || []).length || next.channels.every((c) => prev.channels.includes(c)))) continue;
      if (k === 'expiresAt' && next.expiresAt && prev.expiresAt && next.expiresAt < prev.expiresAt) continue;
      out.push(label);
    }
  }
  const pe = prev.evidence || {};
  const ne = next.evidence || {};
  for (const [k, label] of Object.entries(MATERIAL_EVIDENCE)) {
    if ('evidence' in next && norm(pe[k]) !== norm(ne[k])) out.push(label);
  }
  // Dropping a prohibited variant lets people say something that was forbidden: that needs an approver.
  if ('prohibitedVariants' in next) {
    const before = (prev.prohibitedVariants || []).map(variantText).filter(Boolean);
    const after = (next.prohibitedVariants || []).map(variantText).filter(Boolean);
    const kept = new Set(after.map((t) => t.toLowerCase()));
    const removed = before.filter((t) => !kept.has(t.toLowerCase()));
    if (removed.length) {
      out.push('prohibited wording');
      if (detail) {
        detail.prohibitedRemoved = listText(removed);
        detail.prohibitedBefore = listText(before);
        detail.prohibitedAfter = listText(after);
      }
    }
  }
  return out;
}

// An Atlassian account ID (no spaces, long), as opposed to a human name typed by an approver.
function looksLikeAccountId(v) { return !!v && /^[\w:-]{20,}$/.test(String(v)); }

function describeEvent(e) {
  const d = e.data || {};
  switch (e.type) {
    case 'status:approved': {
      // The actor column already shows who approved; only repeat a human name, never a raw ID.
      const by = d.approver && d.approver !== e.actor && !looksLikeAccountId(d.approver) ? ` by ${d.approver}` : '';
      return [`Approved${by}${d.from && d.from !== 'pending' ? ` (was ${d.from})` : ''}.`,
        d.wording ? `Wording: "${d.wording}".` : '',
        d.evidence ? `Evidence: ${[d.evidence.label, d.evidence.version ? `v${d.evidence.version}` : null, d.evidence.quote ? `"${d.evidence.quote}"` : null, d.evidence.jiraVersion ? `release ${d.evidence.jiraVersion}` : null].filter(Boolean).join(', ')}.` : '',
        d.staleReason ? `Re-approved after: ${d.staleReason}.` : '',
        d.expiresAt ? `New expiry: ${String(d.expiresAt).slice(0, 10)}.` : '',
        d.note ? `Note: ${d.note}` : ''].filter(Boolean).join(' ');
    }
    case 'approval:requested': return `Sent for approval${d.note ? `: ${d.note}` : ''}.${prohibitedLine(d)}`;
    case 'approval:rejected': return `Rejected: ${d.note || 'no reason given'}.`;
    case 'approval:voided': return `Approval voided because ${(d.changed || []).join(', ')} changed. Back with the approver.${prohibitedLine(d)}`;
    case 'updated': {
      const base = d.changed && d.changed.length ? `Edited: ${d.changed.join(', ')}.` : 'Edited.';
      return base + prohibitedLine(d);
    }
    case 'settings:changed': return `Settings changed: ${(d.changes || []).map((x) => `${x.key} ${fmtSetting(x.from)} -> ${fmtSetting(x.to)}`).join('; ') || 'nothing'}.`;
    case 'evidence:repinned': return `Evidence re-pinned${d.version ? ` to page version ${d.version}` : ''}. Old quote: "${d.from || ''}". New quote: "${d.to || ''}".`;
    case 'copy:applied': return `Fixed copy applied to the description of ${d.issueKey}: ${d.changes} change${d.changes === 1 ? '' : 's'}${d.claims ? ` (${d.claims})` : ''}, ${d.statusBefore} -> ${d.statusAfter}.`;
    case 'audit:exported': return `Audit log exported to Confluence page ${d.pageId} (${d.events} events).`;
    default: {
      if (e.type.startsWith('status:')) return `Status ${d.from ? `${d.from} -> ` : ''}${e.type.slice(7)}${d.reason ? `: ${d.reason}` : ''}.`;
      const parts = Object.entries(d).filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`);
      if (d.changed) parts.push(`changed: ${d.changed.join(', ')}`);
      return parts.join(', ');
    }
  }
}

function prohibitedLine(d) {
  if (!d || !d.prohibitedRemoved) return '';
  return ` Prohibited wording removed: ${d.prohibitedRemoved}. Before: ${d.prohibitedBefore}. After: ${d.prohibitedAfter}.`;
}

function fmtSetting(v) {
  if (v === undefined || v === null || v === '') return 'not set';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'none';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function userCell(actor) {
  // Atlassian account IDs render as a user mention; anything else (system, seed) as text.
  if (actor && /^[\w:-]{20,}$/.test(actor)) {
    return `<ac:link><ri:user ri:account-id="${escapeHtml(actor)}" /></ac:link>`;
  }
  return escapeHtml(actor || 'system');
}

function escapeHtml(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Replace text[start..end) and repair what is left around it: casing of approved wording that lands
// mid-sentence, and connectors (", and", ";") left dangling by a removed clause.
export function spliceClean(text, start, end, replacement) {
  let before = text.slice(0, start);
  let after = text.slice(end);
  const original = text.slice(start, end);
  // A list or heading marker, or opening emphasis, at the start of a line also starts a sentence.
  const atSentenceStart = !before.trim() || /[.!?:]\s*$|\n\s*$/.test(before)
    || /(?:^|\n)[ \t]*(?:(?:[-*+•]|\d+[.)]|#{1,6})[ \t]+)?(?:\*\*|__|\*|_)?$/.test(before);
  const CONNECTOR_END = /(?:\s*,\s*(?:and|while|plus|but|with)?|\s*;|\s+(?:and|with|plus))\s*$/i;
  const JOIN_END = /(?:\s*,\s*(?:and|while|plus|but)|\s*;|\s+(?:and|plus))\s*$/i; // a conjunction, not a bare comma
  const atSentenceEnd = /^[ \t]*(?:[.!?]|\r?\n|$)/.test(after);
  if (replacement) {
    let r = String(replacement).trim();
    // Approved wording is a statement: a replaced question ends with a full stop, not "?".
    if (!/[.!?]$/.test(r) && /[.!?]$/.test(original.trim())) r += original.trim().endsWith('?') ? '.' : original.trim().slice(-1);
    if (!atSentenceStart && atSentenceEnd && JOIN_END.test(before) && !sameSubject(original, r)) {
      // "X, and it is the best platform." -> "X. Rated 4.8 out of 5 on G2." Wording that does not
      // keep the clause's subject would otherwise hang off X's subject ("X, and rated 4.8 ...").
      const term = /([.!?])$/.exec(original.trim()) || /^[ \t]*([.!?])/.exec(after);
      before = `${before.replace(JOIN_END, '')}${term ? term[1] : '.'} `;
      return before + r.charAt(0).toUpperCase() + r.slice(1) + after;
    }
    if (!atSentenceStart) r = lowerFirst(r, text);
    return before + r + after;
  }
  const CONNECTOR_START = /^\s*(?:,\s*(?:and|while|plus|but|with)\s+|;\s*|(?:and|with|plus)\s+)/i;
  if (atSentenceEnd && CONNECTOR_END.test(before) && !atSentenceStart) {
    // "X, and [removed]." -> "X."
    before = before.replace(CONNECTOR_END, '');
    const term = /([.!?])\s*$/.exec(original);
    if (term && !/^\s*[.!?]/.test(after)) before += term[1];
  } else if (atSentenceStart && CONNECTOR_START.test(after)) {
    // "[removed], and Y." -> "Y."
    after = after.replace(CONNECTOR_START, '');
    after = after.replace(/^([a-z])/, (m) => m.toUpperCase());
  } else if (atSentenceStart && /^\s*[.!?]/.test(after)) {
    after = after.replace(/^\s*[.!?]+/, '');
  }
  // A removed question leaves its answer's lead-in behind: "[Is X?] Yes: Lumora ..." -> "Lumora ...".
  if (original.trim().endsWith('?')) {
    after = after.replace(/^(\s*)(?:yes|absolutely|indeed|of course)[ \t]*[:,!.][ \t]+(?=\S)/i, '$1')
      .replace(/^(\s*)([a-z])/, (m, ws, c) => ws + c.toUpperCase());
  }
  // A removed list item leaves its bare marker ("- ", "2. ") behind: drop that line.
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineHead = before.slice(lineStart);
  const lineTail = /^[^\n]*/.exec(after)[0];
  if (/^\s*(?:[-*+•]|\d+[.)]|[a-z][.)])\s*$/.test(lineHead) && !lineTail.trim()) {
    before = before.slice(0, Math.max(0, lineStart - 1));
    after = after.slice(lineTail.length);
    if (!before) after = after.replace(/^\r?\n/, '');
  }
  return before + after;
}

function lowerFirst(s, context) {
  const m = /^([A-Z][a-z]+)(\s+\S+)?/.exec(s);
  if (!m) return s;
  const [, word, next] = m;
  const common = /^(?:The|A|An|We|Our|All|Every|Each|Customer|Customers|Instant|Your|This|Its)$/;
  // Keep proper nouns: "Lumora Pay", or a word the copy itself capitalises mid-sentence.
  if (!common.test(word) && next && /^\s+[A-Z]/.test(next)) return s;
  if (new RegExp(`[a-z,;]\\s+${word}\\b`).test(`${context} ${s}`)) return s;
  return word.toLowerCase() + s.slice(word.length);
}

// Where, inside a flagged sentence, the clause holding its one prohibited wording starts and ends
// (offsets into f.text), or null when the edit should cover the whole sentence. Only a leading or a
// trailing clause qualifies, cut at ", and", "; " or a bare "and". A replacement must open with the
// same subject as the clause it replaces, because the clause after it may lean on that subject
// ("Lumora Pay is SOC 2 certified and protects ...") and a bare fragment would join the wrong one.
// A leading clause is never dropped; a trailing one may be.
export function clauseSpan(f, replacement) {
  if (!f || f.verdict !== 'PROHIBITED' || !f.matched || replacement === null || replacement === undefined) return null;
  if (f.start === null || f.start === undefined || (f.prohibitedMatches || []).length > 1) return null;
  const text = String(f.text || '');
  const lower = text.toLowerCase();
  const needle = String(f.matched).toLowerCase();
  const idx = lower.indexOf(needle);
  if (!needle || idx < 0 || lower.indexOf(needle, idx + 1) >= 0) return null;
  const re = /\s*,\s+(?:and|but|while|plus)\s+|;\s+|\s+and\s+/gi;
  const bounds = [];
  let m;
  while ((m = re.exec(text)) !== null) bounds.push({ from: m.index, to: m.index + m[0].length, mark: m[0] });
  const before = bounds.filter((b) => b.to <= idx);
  const after = bounds.filter((b) => b.from >= idx + needle.length);
  const words = (s) => s.trim().split(/\s+/).filter((w) => /[a-z0-9]/i.test(w));
  if (!before.length && after.length) {
    if (!replacement) return null;
    const end = after[0].from;
    if (words(text.slice(after[0].to)).length < 3) return null;
    if (!after[0].mark.includes(';') && !sameSubject(text.slice(0, end), replacement)) return null;
    return { start: 0, end };
  }
  if (before.length && !after.length) {
    const last = before[before.length - 1];
    if (words(text.slice(0, last.from)).length < 3) return null;
    if (replacement && !sameSubject(text.slice(last.to), replacement)) return null;
    return { start: last.to, end: text.length };
  }
  return null;
}

// The approved wording keeps the clause's subject: it opens with the same two words, or with the
// same proper noun ("Lumora ...").
function sameSubject(clause, replacement) {
  const a = words2(clause);
  const b = words2(replacement);
  if (!a.length || !b.length || a[0] !== b[0]) return false;
  if (a.length > 1 && b.length > 1 && a[1] === b[1]) return true;
  return /^[A-Z]/.test(clause.trim()) && !/^(?:the|a|an|our|your|their|this|that|it|its|we|they|you)$/.test(a[0]);
}
function words2(s) { return String(s).trim().split(/\s+/).slice(0, 2).map((w) => w.toLowerCase().replace(/[^a-z0-9-]/g, '')); }

function tidy(t) {
  return t
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;!?])/g, '$1')
    .replace(/([.!?])\s+\.(?=\s|$)/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n') // a removed paragraph leaves one blank line, not two
    .trim();
}

function saysElsewhere(text, start, end, wording) {
  const core = String(wording).trim().replace(/[.!?]+$/, '').toLowerCase();
  return !!core && `${text.slice(0, start)} ${text.slice(end)}`.toLowerCase().includes(core);
}

// Remove a quoted sentence from storage-format HTML. Returns null when the quote is not there.
export function removeQuote(html, quote) {
  const body = String(html || '');
  if (!quote) return null;
  const escaped = escapeHtml(quote);
  if (body.includes(escaped)) {
    return body.replace(escaped, '').replace(/<p>\s*<\/p>/g, '');
  }
  // Confluence may re-encode the page: drop the first block whose text holds the quote.
  const blocks = body.match(/<(p|li|td)\b[^>]*>[\s\S]*?<\/\1>/gi) || [];
  const hit = blocks.find((b) => containsNormalized(htmlToText(b), quote));
  return hit ? body.replace(hit, '') : null;
}
