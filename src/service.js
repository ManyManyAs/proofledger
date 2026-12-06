// Use cases shared by the MCP/Rovo actions, the UI resolvers and the Jira/Confluence modules.
import { checkCopy, lookupClaim } from './engine/engine.js';
import { findRiskTerms } from './engine/lexicon.js';
import { splitSentences } from './engine/normalize.js';
import { htmlToText } from './cascade.js';

const MAX_FINDINGS = 25;

export function parseList(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value === undefined || value === null || value === '') return [];
  const s = String(value).trim();
  if (s.startsWith('[')) {
    try { const a = JSON.parse(s); return Array.isArray(a) ? a.map(String) : []; } catch { /* fall through */ }
  }
  return s.split(/\n|\s*\|\s*/).map((x) => x.trim()).filter(Boolean);
}

// Compact a finding for agents: only what they need to act.
function compactFinding(f) {
  const o = { verdict: f.verdict, text: f.text, why: f.why };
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
    async check({ text, channel, extractedClaims, now }) {
      const claims = await register();
      const settings = await store.getSettings();
      const res = checkCopy(text, claims, {
        channel: channel || null,
        extractedClaims: parseList(extractedClaims),
        now,
        extraTerms: settings.customTerms || [],
      });
      if (settings.blockOnUnregistered && res.status === 'FIX' && res.counts.UNREGISTERED) res.status = 'BLOCKED';
      return res;
    },

    // Agent-facing check: compact, with a one-line instruction for the calling model.
    async checkForAgent(args) {
      const res = await svc.check(args);
      const nonApproved = res.findings.filter((f) => f.verdict !== 'APPROVED');
      return {
        status: res.status,
        summary: res.summary,
        instruction: res.status === 'PASS'
          ? 'All claims are approved. The copy may be published.'
          : res.status === 'FIX'
            ? 'Rewrite the listed sentences using suggestedText (approved wording) before publishing. Do not invent new claims.'
            : 'Do not publish. Remove or replace the BLOCKED sentences; stale or prohibited claims cannot be used.',
        findings: nonApproved.slice(0, MAX_FINDINGS).map(compactFinding),
        approved: res.findings.filter((f) => f.verdict === 'APPROVED').map((f) => f.claimKey),
        truncated: nonApproved.length > MAX_FINDINGS,
      };
    },

    // Deterministic rewrite: swap flagged sentences for approved wording, drop blocked ones.
    async fixCopy(args) {
      const res = await svc.check(args);
      const text = String(args.text || '');
      const edits = res.findings
        .filter((f) => f.verdict !== 'APPROVED' && f.start !== null && f.start !== undefined)
        .sort((a, b) => b.start - a.start);
      let out = text;
      const changes = [];
      for (const f of edits) {
        let replacement = null;
        if (['STALE', 'EXPIRED'].includes(f.verdict)) replacement = '';
        else if (f.suggestedText && f.verdict !== 'UNREGISTERED') replacement = sentenceCase(f.suggestedText, f.text);
        else if (f.verdict === 'UNREGISTERED') replacement = '';
        if (replacement === null) continue;
        out = out.slice(0, f.start) + replacement + out.slice(f.end);
        changes.push({ verdict: f.verdict, from: f.text, to: replacement || '(removed)', claimKey: f.claimKey });
      }
      out = out.replace(/[ \t]{2,}/g, ' ').replace(/\s+\n/g, '\n').trim();
      const after = await svc.check({ ...args, text: out });
      return { text: out, changes: changes.reverse(), statusBefore: res.status, statusAfter: after.status };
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
      const claims = await store.listClaims({ status: status || undefined, category: category || undefined });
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
        });
      }
      return out;
    },

    async propose({ text, evidenceUrl, category, channels, rationale, actor }) {
      const canonical = String(text || '').trim();
      if (!canonical) throw new Error('text is required');
      const near = await svc.lookup({ query: canonical, limit: 3 });
      if (near.length && near[0].score >= 0.9) {
        return { created: false, duplicateOf: near[0].claimKey, message: `Already registered as ${near[0].claimKey}.` };
      }
      const risks = findRiskTerms(canonical);
      const claim = await store.saveClaim({
        canonical, aliases: [], prohibitedVariants: [], status: 'draft',
        category: category || (risks[0] && risks[0].category) || 'other',
        channels: parseList(channels), expiresAt: null, approver: null, owner: actor || null,
        evidence: { label: evidenceUrl ? 'Proposed evidence' : null, url: evidenceUrl || null, quote: null },
        rationale: rationale || null,
      }, actor, 'proposed', { evidenceUrl: evidenceUrl || null });
      if (claim.key === 'queued') {
        return { created: true, claimKey: null, status: 'queued', message: 'Proposal queued. It will appear as a draft in the ProofLedger register in Jira within 5 minutes; a reviewer must approve it before it can be used.' };
      }
      return { created: true, claimKey: claim.key, status: 'draft', message: `Proposed as ${claim.key}. A reviewer must approve it before it can be used.` };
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

    async approve(key, { approver, actor } = {}) {
      const c = await store.getClaim(key);
      if (!c) throw new Error(`No claim ${key}`);
      c.approver = approver || c.approver || actor || null;
      c.status = 'approved';
      if (c.evidence) { delete c.evidence.staleReason; delete c.evidence.staleAt; }
      return store.saveClaim(c, actor, 'status:approved', { approver: c.approver });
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
          page = await atl.getPage(existing);
        }
      } else {
        page = await atl.createPage({ spaceId: space.id, title, body });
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
      const res = await svc.check({ text: htmlToText(page.body) });
      const asEvidence = await store.claimsByPage(pageId);
      return { page: { id: page.id, title: page.title }, result: res, evidenceFor: asEvidence.map((c) => ({ key: c.key, status: c.status })) };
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

function escapeHtml(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sentenceCase(suggested, original) {
  let s = String(suggested).trim();
  if (!/[.!?]$/.test(s) && /[.!?]$/.test(String(original).trim())) s += String(original).trim().slice(-1);
  return s;
}
