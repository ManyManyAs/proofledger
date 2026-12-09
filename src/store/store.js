// Persistence for the claims register, the event log and publication records.
// A thin repository over Forge KVS Custom Entities, with an in-memory backend for tests.
//
// Entities (see manifest.yml app.storage.entities):
//   claim       key=CLM-n; indexed by status, evidence page id, evidence Jira version
//   claimevent  key=<claimKey>#<iso>#<n>; indexed by claimKey (audit trail / cascade history)
//   claimusage  key=USE-n; one row per (published copy, claim); indexed by claimKey (for recall)
//   meta        counters and settings

const CLAIM = 'claim';
const EVENT = 'claimevent';
const USAGE = 'claimusage';
const META = 'meta';

// Flatten a claim into indexable attributes + the full object in `data`.
export function toRow(claim) {
  return {
    claimKey: claim.key,
    status: claim.status || 'draft',
    category: claim.category || 'other',
    pageId: claim.evidence && claim.evidence.pageId ? String(claim.evidence.pageId) : 'none',
    jiraVersion: claim.evidence && claim.evidence.jiraVersion ? String(claim.evidence.jiraVersion) : 'none',
    expiresAt: claim.expiresAt || '9999-12-31T00:00:00Z',
    updatedAt: claim.updatedAt || new Date().toISOString(),
    data: claim,
  };
}

export function createMemoryBackend() {
  const tables = new Map();
  const t = (name) => { if (!tables.has(name)) tables.set(name, new Map()); return tables.get(name); };
  return {
    async get(entity, key) { const v = t(entity).get(key); return v ? structuredClone(v) : undefined; },
    async set(entity, key, value) { t(entity).set(key, structuredClone(value)); },
    async delete(entity, key) { t(entity).delete(key); },
    async queryEq(entity, attr, value) {
      return [...t(entity).entries()].filter(([, v]) => v[attr] === value).map(([key, value]) => ({ key, value: structuredClone(value) }));
    },
    async all(entity) {
      return [...t(entity).entries()].map(([key, value]) => ({ key, value: structuredClone(value) }));
    },
    _tables: tables,
  };
}

// Index name per attribute, matching manifest.yml.
const INDEX = {
  claim: { status: 'by-status', pageId: 'by-page', jiraVersion: 'by-version' },
  claimevent: { claimKey: 'by-claim' },
  claimusage: { claimKey: 'by-claim' },
};

export async function createKvsBackend() {
  const { kvs, WhereConditions } = await import('@forge/kvs');
  async function drain(builder) {
    const out = [];
    let cursor;
    for (let page = 0; page < 50; page++) {
      let q = builder().limit(100);
      if (cursor) q = q.cursor(cursor);
      const res = await q.getMany();
      out.push(...res.results);
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return out;
  }
  // Entity attributes are strictly typed: drop null/undefined top-level values before storing.
  const clean = (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined));
  return {
    async get(entity, key) {
      if (entity === META) return kvs.get(`meta:${key}`);
      return kvs.entity(entity).get(key);
    },
    async set(entity, key, value) {
      if (entity === META) return kvs.set(`meta:${key}`, value);
      return kvs.entity(entity).set(key, clean(value));
    },
    async delete(entity, key) {
      if (entity === META) return kvs.delete(`meta:${key}`);
      return kvs.entity(entity).delete(key);
    },
    async queryEq(entity, attr, value) {
      const index = INDEX[entity] && INDEX[entity][attr];
      if (!index) throw new Error(`No index for ${entity}.${attr}`);
      return drain(() => kvs.entity(entity).query().index(index, { partition: [value] }));
    },
    async all(entity) {
      return drain(() => kvs.entity(entity).query().index('by-key'));
    },
  };
}

export function createStore(backend) {
  const nowIso = () => new Date().toISOString();

  async function nextNumber(name) {
    const row = (await backend.get(META, name)) || { counter: 0 };
    row.counter += 1;
    await backend.set(META, name, row);
    return row.counter;
  }

  async function logEvent(claimKey, type, detail = {}, actor = null) {
    const at = nowIso();
    const n = await nextNumber('event');
    const key = `${claimKey}#${at}#${n}`;
    await backend.set(EVENT, key, { claimKey, at, type, actor: actor || 'system', data: detail });
    return { key, claimKey, at, type, actor, ...detail };
  }

  const store = {
    backend,
    logEvent,

    async listClaims({ status, category } = {}) {
      const st = status ? String(status).trim().toLowerCase() : null;
      const cat = category ? String(category).trim().toLowerCase() : null;
      const rows = st ? await backend.queryEq(CLAIM, 'status', st) : await backend.all(CLAIM);
      let claims = rows.map((r) => r.value.data);
      if (cat) claims = claims.filter((c) => c.category === cat);
      return claims.sort((a, b) => keyNum(a.key) - keyNum(b.key));
    },

    async getClaim(key) {
      const row = await backend.get(CLAIM, String(key || '').trim().toUpperCase());
      return row ? row.data : null;
    },

    async saveClaim(claim, actor, eventType = 'updated', detail = {}) {
      const c = { ...claim };
      const isNew = !c.key;
      if (!c.key) c.key = `CLM-${await nextNumber('claim')}`;
      c.updatedAt = nowIso();
      if (!c.createdAt) c.createdAt = c.updatedAt;
      if (isNew && actor && !c.createdBy) c.createdBy = actor;
      await backend.set(CLAIM, c.key, toRow(c));
      await logEvent(c.key, eventType, detail, actor);
      return c;
    },

    // evidenceExtra: fields merged into the evidence when the claim goes stale (the cascade's
    // closest-sentence suggestion), saved in the same write as the status change.
    async setStatus(key, status, reason, actor, evidenceExtra = null) {
      const c = await store.getClaim(key);
      if (!c) return null;
      const prev = c.status;
      c.status = status;
      if (status === 'stale') {
        c.evidence = { ...(c.evidence || {}), staleReason: reason || null, staleAt: nowIso() };
        delete c.evidence.suggestion;
        if (evidenceExtra) Object.assign(c.evidence, evidenceExtra);
      }
      if (status === 'approved' && c.evidence) { delete c.evidence.staleReason; delete c.evidence.staleAt; delete c.evidence.suggestion; }
      return store.saveClaim(c, actor, `status:${status}`, { from: prev, to: status, reason: reason || null });
    },

    async deleteClaim(key) {
      await backend.delete(CLAIM, key);
    },

    async claimsByPage(pageId) {
      return (await backend.queryEq(CLAIM, 'pageId', String(pageId))).map((r) => r.value.data);
    },

    async claimsByJiraVersion(name) {
      return (await backend.queryEq(CLAIM, 'jiraVersion', String(name))).map((r) => r.value.data);
    },

    async allEvents() {
      return (await backend.all(EVENT)).map(withSeq);
    },

    async events(claimKey) {
      return (await backend.queryEq(EVENT, 'claimKey', claimKey))
        .map(withSeq)
        .sort(newestFirst);
    },

    // Record that copy using some claims was published somewhere (for recall).
    async recordUsage({ claimKeys, url, channel, title, text, actor }) {
      const at = nowIso();
      const out = [];
      for (const claimKey of unique(claimKeys)) {
        const n = await nextNumber('usage');
        const key = `USE-${n}`;
        const row = { claimKey, at, url: url || null, channel: channel || null, title: title || null, excerpt: String(text || '').slice(0, 500), actor: actor || null, recalled: false };
        await backend.set(USAGE, key, row);
        out.push({ key, ...row });
      }
      return out;
    },

    async clearUsages() {
      const rows = await backend.all(USAGE);
      for (const r of rows) await backend.delete(USAGE, r.key);
      return rows.length;
    },

    async usages(claimKey) {
      return (await backend.queryEq(USAGE, 'claimKey', claimKey)).map((r) => ({ key: r.key, ...r.value }));
    },

    async markUsageRecalled(usageKey, issueKey) {
      const row = await backend.get(USAGE, usageKey);
      if (!row) return null;
      row.recalled = true;
      row.recallIssue = issueKey || null;
      await backend.set(USAGE, usageKey, row);
      return row;
    },

    async getSettings() {
      return (await backend.get(META, 'settings')) || defaultSettings();
    },

    async saveSettings(s) {
      const merged = { ...defaultSettings(), ...(await store.getSettings()), ...s };
      await backend.set(META, 'settings', merged);
      return merged;
    },

    async seed(claims, actor = 'seed') {
      let max = 0;
      for (const c of claims) {
        await backend.set(CLAIM, c.key, toRow({ ...c, updatedAt: nowIso(), createdAt: nowIso() }));
        await logEvent(c.key, 'imported', { source: 'demo' }, actor);
        max = Math.max(max, keyNum(c.key));
      }
      const meta = (await backend.get(META, 'claim')) || { counter: 0 };
      if (meta.counter < max) await backend.set(META, 'claim', { counter: max });
      return claims.length;
    },
  };
  return store;
}

export function defaultSettings() {
  return {
    recallProjectKey: null,
    recallIssueType: 'Task',
    channels: ['web', 'sales', 'social', 'pr', 'docs', 'email'],
    blockOnUnregistered: false,
    publishGateStatuses: ['Published', 'Done'],
    customTerms: [],
    separationOfDuties: true,
  };
}

// Event keys end in a global counter (<claimKey>#<iso>#<n>), which orders events logged in the same ms.
function withSeq(r) {
  const n = parseInt(String(r.key || '').split('#').pop(), 10);
  return { ...r.value, seq: Number.isFinite(n) ? n : 0 };
}

export function newestFirst(a, b) {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  return (b.seq || 0) - (a.seq || 0);
}

function keyNum(k) {
  const m = /(\d+)$/.exec(String(k || ''));
  return m ? parseInt(m[1], 10) : 0;
}

function unique(a) { return [...new Set((a || []).filter(Boolean))]; }
