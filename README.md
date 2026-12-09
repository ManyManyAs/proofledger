# ProofLedger

**A register of approved product claims for Jira and Confluence, tied to evidence and enforced wherever copy gets written: in Jira, in Confluence, in Rovo and over MCP.**

Marketing, sales and PR repeat claims like "SOC 2 Type II", "99.95% uptime" or "trusted by 4,000 businesses", and each one is only true while its evidence holds. When a report lapses or a release is rolled back, nobody knows which web pages, decks and emails now say something false.

![How ProofLedger works](docs/architecture.png)

## For judges: 10 minute test path

You need a Jira + Confluence site where you are an admin. Each step lists what you should see.

1. **Install.** Installation link: see the Devpost submission. Install on both Jira and Confluence.
   *Expected:* ProofLedger appears under **Apps** in Jira.
2. **Set up the demo.** In Jira open **Apps > ProofLedger** and click **Set up the Lumora Pay demo**. In the **Getting started** checklist, pick a Jira project for recall tasks.
   *Expected:* a register of 26 claims for the fictional company Lumora Pay, a Confluence page "Lumora Pay: Security & Compliance Facts" that the claims are pinned to, one sample publication (the Security page), a Jira task "Launch page copy: Lumora Pay Wallets" in your recall project holding the same launch copy, and all three checklist items ticked.
3. **Overview.** Open the **Overview** tab.
   *Expected:* tiles for approved, stale or expired, waiting for approval and open recalls, a status donut, claims by category, and claims expiring soon.
4. **Check copy.** Open **Check**. The sample Lumora Pay launch copy is already in the box. Click **Check copy**.
   *Expected:* **BLOCKED**, with 2 PROHIBITED ("best payments platform", "SOC 2 certified"), 1 NUMBER MISMATCH ("3x faster" against the approved "up to 40% faster") and 1 STALE (real-time FX hedging). Click **Fix with approved wording**: the fixed copy uses the approved wording and drops the stale claim, and its status is PASS.
5. **Approvals and the two-person rule.** Open **Approvals**, open **CLM-26** (requested by Marcus Lee), check the evidence and approve it.
   *Expected:* CLM-26 becomes approved and the Audit tab records who approved which wording on which evidence. Now click **Propose claim** in Register, enter any wording and an evidence link (any https:// URL), and click Propose. The claim opens, and the two-person rule stops you approving your own proposal.
   *Expected:* approving is blocked: "Two-person rule: someone else must approve this claim."
6. **Simulate evidence change.** Back on **Overview**, click **Simulate evidence change**. This removes a pinned sentence from the evidence page and runs the cascade at once.
   *Expected:* CLM-1 ("Lumora Pay has a SOC 2 Type II report") turns **STALE** and a recall task opens in your recall project, listing the Security page publication. The ProofLedger byline on the evidence page shows CLM-1 as stale. Optional: on any Confluence page insert the **ProofLedger claim** macro with key CLM-1 before you simulate; after the simulation, reload the page and the macro turns red with the reason. Then open **Recall** and click **Find unrecorded copies** on CLM-13 ("Real-time FX hedging is now available"): it lists Jira issues that use this stale wording although nobody recorded them as publications.
7. **Workflow gate** (company-managed project). **Project settings > Workflows**, edit the workflow, select a transition (for example to Done), **Validators > Add validator > ProofLedger claims gate**, then publish the workflow. Create an issue with the description "Lumora Pay is SOC 2 certified." and run that transition.
   *Expected:* the transition is refused with "ProofLedger blocked this transition because the copy uses claims that cannot be published: CLM-1 (PROHIBITED). Open the "Claims check" panel on this issue to see why and get fixed copy."
8. **Claims check issue panel.** Open the demo task "Launch page copy: Lumora Pay Wallets" (or the issue from step 7) and open **Claims check** from the issue's apps button.
   *Expected:* BLOCKED with the same verdicts as the Check tab, a warning that the publish gate will block the transition, and **Show fixed copy**. Click **Apply fixed copy**, then **Replace description**: the description now holds the fixed copy, the panel reloads with the new verdict, and the Audit tab lists "fixed copy applied" for the issue. On a recall task the panel says it is a ProofLedger recall task and does not judge it, because it quotes the stale claim on purpose.
9. **Rovo.** Rovo must be enabled on the site. In Rovo chat pick **Claims Counsel** and try a starter: "Can we say we are SOC 2 certified?", "What did we publish that is now stale?" or "Give me approved claims for a sales email".
   *Expected:* answers built from the register, with verdicts and approved wording. It never softens a BLOCKED result.
10. **MCP.** A site admin opens admin.atlassian.com > **Apps > Sites > Connected apps > ProofLedger** and turns on **Expose tools to MCP-compatible apps**. Add this to your MCP client (Claude, Cursor, VS Code) and sign in with OAuth when asked:

    ```json
    {
      "mcpServers": {
        "proofledger": { "url": "https://mcp.atlassian.com/forge/8d2dc93c-bc10-41f8-a95e-ac112f2fb2b2" }
      }
    }
    ```

    Sample prompt: *"Use ProofLedger to get the claims kit for a sales email about security, write a 3 sentence email from it, then check it."*
    *Expected:* the client calls `get-claims-kit` and `check-copy` and returns copy that passes.

To start over at any time: **Settings > Reset demo**. It restores the 26 claims, the evidence page and the sample publication.

## What it does

| Feature | What it does |
|---|---|
| **Register** | Approved wording, aliases, prohibited variants, required qualifiers, allowed channels, expiry, owner and approver for every claim. Lives in Jira (global page). |
| **Overview** | Status tiles, a status donut, claims by category, the latest stale claim with its recall, and claims expiring soon. |
| **Evidence pinning** | Each claim is pinned to a sentence on a Confluence page or to a Jira release (fix version). |
| **Cascade** | Evidence changes, the claim goes **STALE**, and a recall task opens in Jira listing every recorded publication of that claim. Triggers: quoted sentence edited or removed, page deleted or trashed, Jira version unreleased, archived or deleted, claim expiry. |
| **Copy search (blast radius)** | Copy published without being recorded is found too: for a stale or expired claim, ProofLedger searches Confluence and Jira for its approved wording and prohibited variants, lists every page and issue that contains them, and marks which are not recorded. New recall tasks list these possible copies. |
| **Renewal reminders** | Every day, approved claims that expire within the lead time (Settings, default 30 days) get one "Renew evidence" task. |
| **Copy checker** | Deterministic engine: splits copy into sentences and clauses, finds objective claims (certifications, security, performance, numbers, superlatives, environmental, pricing, AI) and matches them to the register. Returns `PASS / FIX / BLOCKED` with a verdict per sentence: `APPROVED`, `APPROVED_CHANNEL_MISMATCH`, `NEEDS_QUALIFIER`, `NUMBER_MISMATCH`, `NEEDS_REVIEW`, `UNREGISTERED`, `STALE`, `EXPIRED`, `PROHIBITED`, each with a confidence. A sentence that is only close to a claim gets `NEEDS_REVIEW`: the engine does not guess, a person decides. Brand names set in Settings are ignored when matching, so "Lumora Pay is SOC 2 certified" and "We are SOC 2 certified" match the same claim. |
| **Auto-fix** | Rewrites copy with approved wording and removes stale claims. Leaves `NEEDS_REVIEW` sentences alone. |
| **Approvals** | Draft, sent for approval, then approved or rejected with a reason. The approver signs off once on the exact wording and evidence version; then every team can reuse the claim. Two-person rule: whoever drafts or requests a claim cannot approve it. Editing the wording or evidence of an approved claim sends it back for approval. |
| **Audit log** | Every proposal, approval, rejection, evidence change and recall, with who and when. Export to a Confluence page for auditors who do not use the app. |
| **Workflow gate** | A Jira workflow validator blocks a transition (for example "Ready to publish") when the issue summary or description contains BLOCKED claims. |
| **Claims check issue panel** | Checks the issue summary and description, shows the verdicts and fixed copy, and warns before the publish gate blocks the transition. **Apply fixed copy** replaces the description in one click after a confirm step, as the viewer's own edit (their Jira permissions apply). It re-checks server-side first and refuses if the description changed since the panel loaded, never touches the summary, leaves descriptions with rich formatting alone, and logs a `copy:applied` audit event. |
| **Confluence byline** | Every page shows its claims status, or "Evidence for N claims" on evidence pages. |
| **ProofLedger claim macro** | Embeds an approved claim in a Confluence page. It turns red when the claim goes stale or expires. |
| **Rovo agent** | *Claims Counsel* writes from the claims kit, checks copy in Jira and Confluence chats, explains each finding, proposes compliant wording and records publications. |
| **MCP server** | 10 tools exposed through Forge `rovo:mcp`, usable from any MCP client via `https://mcp.atlassian.com/forge/<appId>` with OAuth 2.1. |

## Screenshots

| | |
|---|---|
| ![Overview](docs/overview.png) | ![Check copy](docs/check.png) |
| ![Claims check panel on a Jira issue](docs/issue-panel.png) | ![Copy search for a stale claim](docs/copy-search.png) |
| ![Evidence changed on a stale claim](docs/evidence-changed.png) | ![How ProofLedger works](docs/architecture.png) |

## MCP tools

| Tool | Purpose |
|---|---|
| `check-copy` | Check copy, with an optional channel and claims the model extracted. Returns status, findings and an instruction for the calling agent. |
| `fix-copy` | Return the copy rewritten with approved wording. |
| `lookup-claim` | "Can we say X?": fuzzy search of the register. |
| `get-claim` | Full record of a claim: wording, prohibited variants, evidence, channels, expiry, history. |
| `list-claims` | Register filtered by status or category. |
| `list-stale-claims` | What cannot be said right now, why, and the open recall tasks. |
| `find-unrecorded-copies` | Every Confluence page and Jira issue that still uses a claim's wording or its prohibited variants, and whether each is recorded as a publication. |
| `propose-claim` | Propose a new claim as a draft. Nobody can use it until an approver approves it. |
| `record-publication` | Record where approved copy was published, so a later recall can find it. Refuses BLOCKED copy. |
| `get-claims-kit` | Writing brief for a channel and topic: approved, in-date claims with words that must be included and phrases to avoid. Write from it, then check. |

## Scopes and why

| Scope | Why |
|---|---|
| `storage:app` | Keep the register, history, publications and settings in Forge storage. |
| `read:jira-work` | Read issues for the workflow gate, and projects and versions for recall tasks and release evidence. |
| `write:jira-work` | Create recall and renewal tasks. |
| `read:page:confluence` | Read evidence pages to check that pinned quotes are still there. |
| `search:confluence` | Search Confluence for pages that still use a stale claim's wording (copy search). Read only. |
| `read:confluence-content.summary` | Read page summaries (title, version) when finding the demo evidence page and the register mirror. |
| `read:space:confluence` | Find a space to create the demo evidence page and the register mirror in. |
| `write:page:confluence` | Write the register mirror, the demo evidence page and audit exports. |

## Architecture

- **Forge, Runs on Atlassian**: no external egress. All data stays in Forge storage (Custom Entities indexed by status, evidence page and Jira version) and Atlassian REST APIs.
- **One register, two products**: Forge storage is per installation, so the register lives in the Jira installation. It is mirrored to a "ProofLedger Register" Confluence page (a readable table plus content properties) that the Confluence byline and Rovo in Confluence read. Writes made from Confluence go to an outbox that Jira drains every 5 minutes.
- **Evidence watcher**: every 5 minutes the Jira side compares evidence page versions and re-checks the pinned quotes. Jira version events are handled in real time.
- **Deterministic engine** (`src/engine`): normalisation, synonyms and number handling ("up to", "over", approximations), trigram similarity, risk lexicon. 591 tests (`npx vitest run`), including a red-team suite of 35 adversarial sentences (negation, brand padding, number tricks, time ceilings, unapproved claims riding along with approved ones) with zero false approvals, plus controls that must stay approved.

```
src/
  engine/      normalize.js, lexicon.js, engine.js   copy checker
  store/       store.js                              Custom Entities + memory backend for tests
  cascade.js                                         stale, recall and renewal logic
  snapshot.js                                        Jira -> Confluence register mirror + outbox
  service.js                                         use cases shared by UI, Rovo and MCP
  atlassian.js                                       Jira / Confluence REST
  frontend/    index.jsx (Jira global page), overview.jsx, recall.jsx, modals.jsx, byline.jsx,
               issue-panel.jsx (Jira issue panel), claim-macro.jsx (Confluence macro)
  demo/        lumora.js                             demo register for "Lumora Pay"
```

## Privacy

See [PRIVACY.md](PRIVACY.md). ProofLedger is Runs on Atlassian eligible: it declares no egress, sends nothing to the developer or third parties, and stores Atlassian account IDs only.

## Development

```
npm install
npx vitest run      # 591 tests
forge lint
forge deploy -e development
forge install --site <site>.atlassian.net --product jira
forge install --site <site>.atlassian.net --product confluence
```

ProofLedger gives compliance guidance based on your own register. It is not legal advice.
