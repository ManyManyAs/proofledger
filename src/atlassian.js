// Atlassian REST access for ProofLedger (runs as the app, except where noted; no egress outside Atlassian).
import { asApp, asUser, route } from '@forge/api';
import { confluenceTextCql, jiraTextJql, MAX_RESULTS } from './blast.js';

// Confluence returns webui links relative to /wiki; Link in a Jira page needs the full site path.
function wikiUrl(p) {
  const u = p && p._links && p._links.webui;
  if (!u) return null;
  if (/^https?:/.test(u) || u.startsWith('/wiki/')) return u;
  return '/wiki' + (u.startsWith('/') ? u : '/' + u);
}

async function json(res, what) {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`${what} failed: ${res.status} ${body.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

// Search excerpts mark hits with @@@hl@@@ ... @@@endhl@@@ and may carry HTML.
function plainExcerpt(s) {
  return String(s || '').replace(/@@@(?:end)?hl@@@/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

// Plain text to Atlassian Document Format (paragraphs, simple bullet lists).
export function textToAdf(text) {
  const content = [];
  let list = null;
  for (const line of String(text || '').split('\n')) {
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) { list = { type: 'bulletList', content: [] }; content.push(list); }
      list.content.push({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: bullet[1] }] }] });
      continue;
    }
    list = null;
    content.push(line.trim() ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph', content: [] });
  }
  return { type: 'doc', version: 1, content };
}

export function createAtlassian() {
  return {
    async getPage(pageId) {
      const res = await asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, {
        headers: { Accept: 'application/json' },
      });
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) {
        const err = new Error(`ProofLedger cannot read Confluence page ${pageId} (${res.status}). Check the page restrictions, or that the app has access to its space.`);
        err.status = res.status;
        throw err;
      }
      const p = await json(res, 'get page');
      // Trashed / archived pages no longer back a claim.
      if (p.status && p.status !== 'current') return null;
      return {
        id: p.id,
        title: p.title,
        version: p.version && p.version.number,
        body: p.body && p.body.storage ? p.body.storage.value : '',
        spaceId: p.spaceId,
        url: wikiUrl(p),
      };
    },

    async firstSpace() {
      const res = await asApp().requestConfluence(route`/wiki/api/v2/spaces?limit=25&type=global&status=current`, {
        headers: { Accept: 'application/json' },
      });
      const data = await json(res, 'list spaces');
      const spaces = data.results || [];
      return spaces[0] ? { id: spaces[0].id, key: spaces[0].key, name: spaces[0].name } : null;
    },

    async findPageByTitle(spaceId, title) {
      const res = await asApp().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?title=${title}&limit=1`, {
        headers: { Accept: 'application/json' },
      });
      const data = await json(res, 'find page');
      return data.results && data.results[0] ? data.results[0].id : null;
    },

    async createPage({ spaceId, title, body }) {
      const res = await asApp().requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ spaceId, status: 'current', title, body: { representation: 'storage', value: body } }),
      });
      const p = await json(res, 'create page');
      return { id: p.id, title: p.title, version: p.version && p.version.number, url: wikiUrl(p) };
    },

    async updatePage({ id, title, version, body }) {
      const res = await asApp().requestConfluence(route`/wiki/api/v2/pages/${id}`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: String(id), status: 'current', title, body: { representation: 'storage', value: body }, version: { number: version, message: 'ProofLedger sync' } }),
      });
      return json(res, 'update page');
    },

    async getPageProperty(pageId, key) {
      const res = await asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/properties?key=${key}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.status === 404) return null;
      const data = await json(res, 'get page property');
      const p = data.results && data.results[0];
      return p ? { id: p.id, key: p.key, value: p.value, version: p.version && p.version.number } : null;
    },

    async setPageProperty(pageId, key, value) {
      const cur = await this.getPageProperty(pageId, key);
      const res = cur
        ? await asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/properties/${cur.id}`, {
          method: 'PUT',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, value, version: { number: (cur.version || 1) + 1 } }),
        })
        : await asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/properties`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, value }),
        });
      return json(res, 'set page property');
    },

    async createIssue({ projectKey, issueType, summary, description, labels }) {
      const res = await asApp().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            issuetype: { name: issueType || 'Task' },
            summary: String(summary).slice(0, 250),
            description: textToAdf(description),
            labels: labels || [],
          },
        }),
      });
      const data = await json(res, 'create issue');
      return data.key;
    },

    async updateIssue(issueIdOrKey, { summary, description }) {
      const res = await asApp().requestJira(route`/rest/api/3/issue/${issueIdOrKey}`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { summary: String(summary).slice(0, 250), description: textToAdf(description) } }),
      });
      if (!res.ok) throw new Error(`update issue: ${res.status}`);
      return issueIdOrKey;
    },

    // Replaces only the description, as the viewing user: Jira checks their edit permission and the
    // history shows them as the editor. The summary is never sent.
    async setIssueDescriptionAsUser(issueIdOrKey, adf) {
      const res = await asUser().requestJira(route`/rest/api/3/issue/${issueIdOrKey}`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { description: adf } }),
      });
      await json(res, 'update issue description');
      return issueIdOrKey;
    },

    async getIssue(issueIdOrKey) {
      const res = await asApp().requestJira(route`/rest/api/3/issue/${issueIdOrKey}?fields=summary,description,status,labels,project`, {
        headers: { Accept: 'application/json' },
      });
      return json(res, 'get issue');
    },

    async getVersion(versionId) {
      const res = await asApp().requestJira(route`/rest/api/3/version/${versionId}`, {
        headers: { Accept: 'application/json' },
      });
      return json(res, 'get version');
    },

    // Confluence pages and blog posts holding any of the phrases (CQL phrase search, read-only).
    async searchConfluenceText(phrases, { limit = MAX_RESULTS } = {}) {
      const cql = confluenceTextCql(phrases || []);
      if (!cql) return [];
      const res = await asApp().requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=${String(limit)}`, {
        headers: { Accept: 'application/json' },
      });
      const data = await json(res, 'Confluence text search');
      return (data.results || []).filter((r) => r.content && r.content.id).map((r) => ({
        id: String(r.content.id),
        type: r.content.type || null,
        title: r.content.title || plainExcerpt(r.title),
        url: wikiUrl(r.content) || (r.url ? wikiUrl({ _links: { webui: r.url } }) : null),
        excerpt: plainExcerpt(r.excerpt),
      }));
    },

    // Jira issues whose text holds any of the phrases (JQL phrase search, read-only).
    async searchJiraText(phrases, { limit = MAX_RESULTS } = {}) {
      const jql = jiraTextJql(phrases || []);
      if (!jql) return [];
      const res = await asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${String(limit)}&fields=${'summary,labels,description'}`, {
        headers: { Accept: 'application/json' },
      });
      const data = await json(res, 'Jira text search');
      return (data.issues || []).map((i) => {
        const f = i.fields || {};
        return {
          id: String(i.id), key: i.key, title: f.summary || i.key, url: `/browse/${i.key}`,
          labels: f.labels || [], text: adfToText(f.description),
        };
      });
    },

    async listProjects() {
      const res = await asApp().requestJira(route`/rest/api/3/project/search?maxResults=50`, {
        headers: { Accept: 'application/json' },
      });
      const data = await json(res, 'list projects');
      return (data.values || []).map((p) => ({ key: p.key, name: p.name, id: p.id }));
    },
  };
}

// Pull plain text out of an ADF document (issue descriptions).
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  // A line break inside a paragraph is a space: a claim split by Shift+Enter is still one claim.
  if (node.type === 'hardBreak') return ' ';
  const attrs = node.attrs || {};
  // Inline nodes that show text to the reader: a status lozenge ("SOC 2 certified") is copy too.
  // An emoji between two words still separates them.
  if (node.type === 'status') return ` ${attrs.text || ''} `;
  if (node.type === 'emoji') return ' ';
  const inner = (node.content || []).map(adfToText).join(node.type === 'doc' ? '\n' : '');
  // An expand's title is visible copy, on a line of its own.
  if ((node.type === 'expand' || node.type === 'nestedExpand') && attrs.title) return `${attrs.title}\n${inner}`;
  // Block nodes end a line, so the last word of one item does not run into the next ("neutralWe").
  return ['paragraph', 'heading', 'listItem', 'codeBlock', 'taskItem', 'decisionItem', 'caption'].includes(node.type) ? `${inner}\n` : inner;
}
