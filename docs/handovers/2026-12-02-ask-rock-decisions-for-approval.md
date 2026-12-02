# Ask Rock: decisions for approval (Gate 1)

Date: 2026-12-02. Status: **answered by the founder on 2026-12-02** in the
approval doc (a Claude Docs artifact, "Ask Rock: decisions for approval
(Gate 1)"). The answers are in "Founder's answers" at the end. They are
written into ADR 0003, 0006, 0014 and the wire-contract ADR as the work that
depends on each lands.

Follows [the conversation-contract handover](2026-12-01-ask-rock-conversation-contract.md)
and `rock-pages` pull request 1233.

## Two kinds of preview

- **Visual preview.** The redesigned page is applied to Rock Preview and seen
  signed in. It honestly says "not connected", because the service has no
  routes. Needs: UI approval (Gate 2). **Nothing below blocks it.**
- **Connected preview.** A staff member on Rock Preview talks to the service,
  gets a draft, edits it, confirms it, and (later) gets a Basecamp receipt
  from the sandbox project. Needs: decisions 5 to 8 and H3, plus work by other
  owners.

## What discovery verified (2026-12-02)

| Fact | How |
|---|---|
| Service answers `/health` only; `/v1/ask-rock/readiness` is 404 | `curl` against `request-intelligence-preview.vercel.app` |
| Vercel project has two env vars, `RI_ENVIRONMENT=deployed-preview` and `RI_MODEL_CALLS=mock`, both plain. **No state store, no Claude key, no Auth0 or Basecamp settings** | Vercel connector, names only |
| `main` deploys to the project's `production` target, which is the public preview address. A commit not authored by a team member is `BLOCKED` | Vercel deployment list |
| Rock Preview key: **enabled now**. It is the maintainer administrator key (person 1) | `whoami --env preview`, read only |
| `/ask-rock` on preview: 302 to login. On production: 404 | Anonymous `curl` |
| Rock Preview still holds the earlier static shell (per `rock-pages` CURRENT-STATE; not re-read) | Read |
| Auth0: tenant `favorchurch.au.auth0.com`, not on a `favor.church` name. `rock-preview.favor.church` is in the host table. No Ask Rock host. A merge to `rock-auth0` `main` deploys to the live tenant | `rock-auth0` source and `AGENTS.md` |
| `rock-mcp` has no request tools; `rock-mcp.favor.church` maps to **production** Rock | `rock-mcp` tool list; `rock-auth0` host table |
| Two different ADRs are numbered 0015: the wire contract (PR 43) and the one-time PIN (branch `docs/handover-and-deploy-procedure`, pushed, no PR, linked from issue 42) | Both branches |

## Decisions

### 1. The four readings in the contract handover

| Reading | Options | Recommendation | Blocks |
|---|---|---|---|
| 1. The interface lives in `rock-pages`, inline in the block | (a) inline in `rock-pages`; (b) served from this service into a thin shell | **(a).** Reviewed inline code is a smaller trust ask inside Rock, the page still renders when the service is down, and the Tech lead's repository already owns pages | Visual: no. Connected: no |
| 2. A submission is the confirmation, one call carrying only the content fingerprint | (a) one call; (b) separate confirm, then submit | **(a).** A half-done "confirmed but not filed" state helps nobody, and the page never sends who confirms | No |
| 3. The copy prompt names `rock_usage` and no request tool | (a) as is; (b) remove the panel until tools exist; (c) name planned tools | **(a), with one addition:** on Rock Preview the panel should say the prompt connects to **production** Rock MCP. Today it does not say so | No |
| 4. Ratified under ticket 20, no new ticket | (a) ticket 20; (b) new decision ticket | **(a), but amend ticket 20.** Its text says "Out: a page in Rock" and "authorizes no deployment". This brief authorizes a Rock Preview apply; a comment on 20 should record that, so the ticket and the work agree | No |

### 5. How the Rock page proves who is signed in to the service

The page runs on `rock-preview.favor.church`. Rock's own session cookie never
reaches another host. The service is on `vercel.app`, a different site, so
browsers (Safari always) drop its cookies on a call from the page.

| Option | What it takes | Consequences |
|---|---|---|
| **A. The service on a `favor.church` name, Auth0 sign-in at the service, a same-site session cookie** (for example `ask-preview.favor.church`) | A Vercel domain and DNS record; an Auth0 application on the tenant with that callback; the host added to the `rock-auth0` table (Tech lead; merging deploys to the live tenant); a one-time "Sign in" hop on the page, which is near-silent because staff are already signed in to Auth0 through Rock | Matches ADR 0003. Same-site cookies work in every browser. The page's allow-list changes from the `vercel.app` address to the new name. The `/health`-only public address can stay as it is |
| B. Auth0 sign-in inside the page (PKCE), token held in memory | No DNS. Same Auth0 application and host entry | The block may not store anything or use a frame, so every reload is a full redirect; silent renewal is blocked as third-party. Poor experience; more code in the page |
| C. A Rock-signed assertion from a staff-only Lava endpoint | A signing secret inside Rock; a new Lava endpoint in `rock-pages` | ADR 0003's fallback. Avoids Auth0 work, but invents a token format and puts a secret in Rock |
| D. Preview-only one-time PIN (ADR "0015" PIN) as the gate, with a fixed preview person | State store; founder issues PINs | Proves someone had a PIN, not who they are. Acceptable for a founder-only look at the conversation with filing disabled; not acceptable for filing as a person |

**Recommendation: A.** Ask the Tech lead for the Auth0 application and host
entry (ticket 21) and whoever holds `favor.church` DNS for one record. Until
it exists, **do not deploy the readiness route**: a 401 would make the page
tell staff "sign in again", which is untrue. The page keeps saying "not
connected".

**This is a production change, whichever option is chosen.** Rock Preview and
production Rock sign in through one Auth0 tenant, `favorchurch.au.auth0.com`
(ticket 21's text says the tenants are separate; `rock-auth0`'s own
`AGENTS.md` says otherwise). A merge to `rock-auth0` `main` deploys at once to
that live tenant, which every staff sign-in runs through. The founder's rule
(2026-12-02): **never merge a `rock-auth0` change as is; it always needs
`rico-favor`'s review before merge, and the pull request says plainly that its
purpose is to let the service know who is signed in.** This work may at most
open that pull request. It never merges it. Until the change is live, expect
Rock Preview to show only the "not connected" state.

**Blocks:** visual, no. Connected, **yes** (all of it).

### 6. Template registry (ticket 19)

| Question | Options | Recommendation |
|---|---|---|
| Where the registry lives | (a) typed, versioned data in this repository, built from the Basecamp to-do and reviewed by pull request; (b) read live from Basecamp and parsed each time | **(a).** ADR 0006 already says Basecamp stays the source and the registry is a reviewed reading of it; drift stops submission, filing by hand still works |
| Who reviews and publishes a version | founder (as request processor); PM; Tech lead | **Founder publishes, the template's owner (PM or Tech lead) is told by reference.** Turnaround: the same week a source change is detected |
| Who maintains roles to people | founder; PM | **Founder**, as a small reviewed file |
| First template | General Issue; Form; Email; Feature; App | **General Issue.** One destination ([FOR TRIAGE]), simple routing (PM and the related team), no Google Doc and no required upload, and the highest volume (186 items). Form and Email both need a duplicated Google Doc and uploads the contract does not carry yet. Then Feature, Email, Form, App |
| Outside artifacts in the pilot | (a) ask for a link and mark it "attach in Basecamp after filing"; (b) block those templates | **(a)** for links; uploads stay out of the pilot |

**Blocks:** visual, no. Connected, **yes for drafts** (the model needs one
template to fill).

### 7. Basecamp integration (tickets 11, 13, 17)

| Option | Consequences |
|---|---|
| **A. Favor's own Basecamp integration**, registered by the founder at Launchpad, redirect on the decision-5 host, limited in practice to the sandbox project in preview | Each person links once; filing is done as them, only after confirmation, so "nothing filed unconfirmed" is enforced. Needs the integration's secret entered by the founder into Vercel, and the state store for encrypted grants |
| B. No Favor integration in the first version: Ask Rock prepares and confirms, the person files by hand or with their own agent's connector | No secret, no stored grants. Ask Rock never shows a receipt; "Submitted" cannot appear. Weakens the founder's "connected with YOUR basecamp account" picture |
| C. The download fallback only | Simplest. Not a connection |

**Recommendation: A, against the sandbox only**, and keep the bridge's own
read identity (ticket 13) a separate decision. Until it exists, the page shows
Basecamp "Unavailable" and the draft stops at "ready for review" with filing
disabled; that state is already designed.

**Blocks:** visual, no. Connected, **only the filing and receipt step.**

### 8. Own-agent path (ticket 37, ADR 0014)

| Open question | Recommendation |
|---|---|
| Operations in the first version | **Read-only plus draft:** readiness, list request types, get a template, check a draft, and "prepare for confirmation", which returns a Rock link. No filing tool. Confirmation and filing happen on the Ask Rock page |
| How `rock-mcp` proves the person to this service | **Forward the caller's Auth0 token** with this service as the audience; the service verifies it with the verifier already built (`src/adapters/auth0/`). No shared secret that lets `rock-mcp` assert any person |
| Order | The founder said both doors ship together. Keep that; the panel keeps its honest stop step until the `rock-mcp` tools exist |
| Preview vs production | `rock-mcp.favor.church` is production. Preview testing of these tools needs a preview `rock-mcp` host (Tech lead), or is limited to the founder's own account with nothing filed |

**Blocks:** visual, no. Connected Ask Rock, no. The own-agent part of
connected preview, **yes** (Tech lead's tools).

## Housekeeping that needs a yes

- **H1.** Renumber the wire-contract ADR to **0016**; the PIN ADR keeps 0015
  because issue 42 already links it.
- **H2.** Comment on ticket 20 that the founder authorized a Rock Preview
  apply on 2026-12-02 (see reading 4).
- **H3.** Connected preview needs this service's routes on `main`, because
  only `main` reaches the public preview address the page calls (branch
  deployments are behind Vercel sign-in). Vercel calls that target
  "production", although the project is the preview. **Is merging to
  `request-intelligence` `main` allowed under this brief?** It is not needed
  for the visual preview.
- **H4.** Branch `docs/handover-and-deploy-procedure` is pushed with no pull
  request (it waits for `rico-favor` to open it). This work leaves it alone.

## What happens after approval

1. Gate 2: the UI, from the harness and a safe local preview.
2. Visual preview: apply `rock-pages` PR 1233 to Rock Preview (dry run first),
   evict this page's cache, verify, and look at it signed in.
3. Service work that does not need sign-in to exist: the registry entry for
   the first template, draft read and edit, turns through the gateway on the
   mock provider, and submission behind the Basecamp port, all tested, on
   this branch. Not deployed until decision 5 is in place.

## Founder's answers (2026-12-02)

| # | Answer | What it changes |
|---|---|---|
| 1 | Approve | Nothing |
| 2 | **Change:** "Needs a download option as well." | The request panel offers a download of the person's own request, in its template, beside "Submit to Basecamp". Request content only, as ADR 0014 already allows for the own-agent path. A page change in `rock-pages`; shown at Gate 2 |
| 3 | Approve | The panel says, on Rock Preview, that the prompt connects to production Rock MCP |
| 4 | Approve | Comment on ticket 20 |
| 5 | Approve ("CONFIRMED") | Option A. The `rock-auth0` change is opened at most, never merged, and needs `rico-favor`'s review; its pull request states the sign-in purpose |
| 6 | **Change:** "POTENTIALLY a new steward sensor is needed to make sure our registry aligns to the template/s. Crucially, I would like compatibility to be highest, and only change when things are overhauled." | Reading: a template edit in Basecamp no longer stops Ask Rock by itself. Only a **structural** change stops it: a required field added or removed, a choice list changed, or a different list, title format or people to tag. A wording change is flagged for review and filing continues. The registry gets a new version only when a template is overhauled. A drift sensor (possibly in `rock-steward`, which already runs sensors) is a proposal, not built here. This needs `evaluateSubmission` to compare a structural fingerprint instead of the whole content |
| 7 | Approve. "Research if Basecamp already has a template." | Researched, below |
| 8 | **Change:** urge staff to set up a Basecamp connector in their own agent, since it is the only dependency; research ChatGPT and Claude | Researched, below. The copy prompt and panel tell the person to connect Basecamp in their agent first. On this path the agent files with that connector after the person confirms in Rock. **Confirmed by the founder, 2026-12-02:** "Staff is empowered to file these using their own agent + basecamp connector." This system can ask for confirmation first and check afterwards, but cannot stop an agent filing early |
| H1 | Approve | Wire-contract ADR becomes 0016 |
| H2 | Approve | As 4 |
| H3 | Approve ("Yep") | Service routes may merge to `main`. PR 43 was opened by `rico-favor`, so its squash commit deploys |
| H4 | **Change:** "Just check it and reconcile if needed" | Checked: the branch adds the PIN ADR as 0015 and corrects `AGENTS.md`'s deploy facts. Reconciled by renumbering the contract to 0016; the branch itself is left for `rico-favor` to open |
| Handoff | "Use /ego-browser" | Signed-in steps (the Rock shell, Vercel where the connector cannot act) go through `ego-browser` |

### Research for 7: does Basecamp already have a template?

Read on 2026-12-02 with the founder's Basecamp connector. Basecamp has two
template features: project templates (7, for missions, conferences and
cohorts) and to-do list templates (2: "MISSION WEEK", "POST MISSION"). **None
of them is a request template.** The request templates are still the seven
to-dos in the GUIDE list, and those stay the registry's source. A to-do list
template cannot carry a single to-do's rich description and tagging rules, so
moving the request templates into it is not recommended.

### Research for 8: Basecamp connectors in Claude and ChatGPT

Not yet tried in a staff member's harness.

- **Claude:** a Basecamp connector works today. This session used one, signed
  in as the founder, to search, read to-dos and list templates. Its tool list
  includes creating to-dos and comments. A hosted Basecamp MCP endpoint is
  listed by a directory as `https://mcp.basecamp.com/mcp`; not confirmed on
  Basecamp's own site.
- **ChatGPT:** OpenAI's help centre describes a **synced** Basecamp connector
  that lets ChatGPT view projects, message boards and to-dos. Whether it can
  **create** a to-do is not stated; if it cannot, a ChatGPT user can prepare
  and confirm a request but must file it by hand or with the download.
  Custom MCP servers need Developer Mode on a paid plan.

Sources: [OpenAI: Basecamp synced connector](https://help.openai.com/en/articles/12628389-basecamp-synced-connector),
[OpenAI: Basecamp plugin](https://openai.com/gu-IN/business/plugins/basecamp/),
[directory listing of the Basecamp MCP server](https://www.developersdigest.tech/mcp-servers/basecamp).
