# ProofLedger

**An approved product-claims register for Jira and Confluence, enforced wherever copy is written: in Rovo, over MCP, and in your Jira workflows.**

Marketing, sales and PR teams constantly repeat product claims: "SOC 2 Type II", "99.95% uptime SLA", "40% faster reconciliation", "trusted by 4,000 businesses". Each claim is true only while its evidence holds. When a certificate lapses, a benchmark is superseded or a release is rolled back, the claim keeps living in web pages, decks and emails. ProofLedger keeps the list of what you are allowed to say, ties every claim to its evidence, and pulls the claim (and every place it was published) the moment that evidence changes.

## What it does

| | |
|---|---|
| **Register** | Approved wording, aliases, prohibited variants, required qualifiers, allowed channels, expiry, owner and approver for every claim. Lives in Jira (global page). |
| **Evidence pinning** | Each claim is pinned to a sentence on a Confluence page or to a Jira release (fix version). |
| **Cascade** | Evidence changes -> the claim goes **STALE** -> a recall task is opened in Jira listing every recorded publication of that claim. Triggers: quoted sentence edited/removed, page deleted/trashed, Jira version un-released / archived / deleted, claim expiry. |
| **Copy checker** | Deterministic engine: splits copy into sentences and clauses, finds objective claims (certifications, security, performance, numbers, superlatives, environmental, pricing, AI...), matches them to the register and returns `PASS / FIX / BLOCKED` with a verdict per sentence: `APPROVED`, `APPROVED_CHANNEL_MISMATCH`, `NEEDS_QUALIFIER`, `NUMBER_MISMATCH`, `NEEDS_REVIEW`, `UNREGISTERED`, `STALE`, `EXPIRED`, `PROHIBITED`. Every finding carries a confidence (high, medium, low). A sentence that is only close to a registered claim gets `NEEDS_REVIEW`: the engine does not guess and does not rewrite it, a person decides. |
| **Auto-fix** | Rewrites copy with approved wording and removes stale claims. Leaves `NEEDS_REVIEW` sentences alone. |
| **Approvals** | Draft -> sent for approval -> approved or rejected with a reason. The approver signs off once on the exact wording and the evidence version; after that every team reuses the claim. Two-person rule: whoever drafts or requests a claim cannot approve it. Editing the wording or evidence of an approved claim voids the approval and sends it back. |
| **Audit log** | Every proposal, approval, rejection, evidence change and recall, with who and when. Export to a Confluence page for auditors who do not use the app. |
| **MCP server** | 9 tools exposed through Forge `rovo:mcp`, usable from any MCP client (Claude, Cursor, VS Code...) via `https://mcp.atlassian.com/forge/<appId>` with OAuth 2.1. |
| **Rovo agent** | *Claims Counsel* reviews copy in Jira and Confluence chats, explains each finding and proposes compliant wording. |
| **Workflow gate** | A Jira workflow validator blocks transitions (e.g. "Ready to publish") when the issue's copy contains BLOCKED claims. |
| **Claims check panel** | A panel on every Jira issue checks its summary and description, lists each finding with the approved wording, shows fixed copy, and warns when the workflow gate will block publishing. |
| **Confluence byline** | Every page shows its claims status, or "Evidence for N claims" on evidence pages. |
| **Claim macro** | Insert an approved claim into any Confluence page with the *ProofLedger claim* macro. It shows the approved wording while the claim is valid and turns into a red warning by itself when the claim goes stale, expires or is retired. |

## MCP tools

| Tool | Purpose |
|---|---|
| `check-copy` | Check copy, optional channel and model-extracted claims; returns status, findings and an instruction for the calling agent. |
| `fix-copy` | Return the copy rewritten with approved wording. |
| `lookup-claim` | "Can we say X?" - fuzzy search of the register. |
| `get-claim` | Full record of a claim: wording, evidence, channels, expiry, history. |
| `list-claims` | Register filtered by status or category. |
| `list-stale-claims` | What cannot be said right now, and why. |
| `propose-claim` | Propose a new claim as a draft for review. |
| `record-publication` | Record where approved copy was published, so a future recall can find it. |
| `get-claims-kit` | Writing brief for a channel and topic: approved, in-date claims with required words and phrases to avoid. Write from it, then check. |

## Architecture

- **Forge, Runs on Atlassian**: no external egress; all data stays in Forge storage (Custom Entities with indexes by status, evidence page and Jira version) and Atlassian REST APIs.
- **One register, two products**: Forge storage is per installation, so the register lives in the Jira installation. It is mirrored to a "ProofLedger Register" Confluence page (human-readable table + content properties) for the Confluence byline and Rovo in Confluence; writes made from Confluence are queued in an outbox that Jira drains every 5 minutes.
- **Evidence watcher**: every 5 minutes the Jira side compares evidence page versions and re-checks the pinned quotes; Jira version events are handled in real time.
- **Deterministic engine** (`src/engine`): normalisation, synonym and number handling (qualifiers "up to", "over", approximations), trigram similarity, risk lexicon. 152 unit and golden tests.

```
src/
  engine/      normalize.js, lexicon.js, engine.js   copy checker
  store/       store.js                              Custom Entities + memory backend for tests
  cascade.js                                         stale / recall logic
  snapshot.js                                        Jira -> Confluence register mirror + outbox
  service.js                                         use cases shared by UI, Rovo and MCP
  atlassian.js                                       Jira / Confluence REST
  frontend/    index.jsx (Jira global page), issue-panel.jsx, byline.jsx
  demo/        lumora.js                             demo register for "Lumora Pay"
```

## Try it

1. Install the app on a Jira + Confluence site.
2. Open **Apps -> ProofLedger** in Jira -> **Settings** -> *Load Lumora Pay demo register*, then *Create demo evidence page in Confluence*, and pick a recall project. *Reset demo* brings the register, the evidence page and a sample publication back to a clean state at any time.
3. **Check** tab: paste `Lumora Pay is SOC 2 certified and reconciles payouts 60% faster.` -> BLOCKED / FIX with approved wording.
4. **Approvals**: on a check result, *Propose as a claim* on an UNREGISTERED sentence, add evidence, *Send for approval*. A second person approves it with a note; the **Audit** tab shows the record and *Export to Confluence* freezes it as a page.
5. Edit the demo evidence page in Confluence and delete the SOC 2 sentence -> within minutes CLM-1 turns STALE and a recall task appears in Jira.
6. In Rovo chat pick **Claims Counsel** and ask it to check a blog post.
7. External MCP: a site admin enables *Expose tools to MCP-compatible apps* for ProofLedger in admin.atlassian.com (Apps -> Sites -> Connected apps), then add `https://mcp.atlassian.com/forge/8d2dc93c-bc10-41f8-a95e-ac112f2fb2b2` to your MCP client.

## Development

```
npm install
npm test            # vitest, 152 tests
forge lint
forge deploy -e development
forge install --site <site>.atlassian.net --product jira
forge install --site <site>.atlassian.net --product confluence
```

ProofLedger gives compliance guidance based on your own register; it is not legal advice.
