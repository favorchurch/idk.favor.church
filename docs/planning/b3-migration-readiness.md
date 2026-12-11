# Repository migration readiness: `request-intelligence` to `b3.favor.church`

Status: **the repository was renamed by Marco on 2026-12-09** (to `favorchurch/idk.favor.church`,
and again on 2026-12-11 to `favorchurch/b3.favor.church`), after this assessment was written.
It is now `favorchurch/b3.favor.church`, same repository id. Section 10 records what was done that
day and what is left. Sections 1 to 9 are the assessment as written before the rename
([planning issue 44](https://github.com/favorchurch/b3.favor.church/issues/44)).

Each line below is marked **verified** (checked today, by the command named), **read** (taken from a
document in this repository or a pull request, not rechecked), or **unknown**.

## Verdict

**Ready to rename in place, with five things to do first and four right after.** A GitHub rename
keeps the repository's identity, history, issues and pull requests. The risk is not GitHub. It is
the handful of places that name the repository in words: one allow-listed address in the Rock page,
one Vercel project, and the documents.

## 1. What exists today

| Fact | Value | How known |
|---|---|---|
| Repository | `favorchurch/request-intelligence`, private, id `1478970148` | verified, `gh api repos/…` |
| Default branch | `main` at `42b8c02` | verified, `git fetch`. Issue 44 recorded `20d0cbd`; `main` has moved since |
| Merge policy | Squash only; merge commits and rebase off | verified, `gh api repos/…` |
| Ruleset | `main`, active | verified, `gh api …/rulesets` |
| Branches | `main`, `ccr-25ac71d9-h4ry9y` (PR 43), `docs/handover-and-deploy-procedure` | verified, `gh api …/branches` |
| Issues | 33 in total, 24 open | verified, `gh issue list` |
| Pull requests | 12 in total: 10 merged, 1 closed, 1 open (PR 43) | verified, `gh pr list` |
| Code owners | `@mbtiongson1` and `@marco-favor` | verified, `.github/CODEOWNERS` |
| Target name free | The then-chosen repository name (since renamed again) answers 404 to this account | verified, `gh api`. A 404 also covers "exists but hidden from this account". Recheck as an owner |
| `favorchurch/b3-pet` | Created private on 2026-12-09 at Marco's instruction, `main` at `ad0b298` | verified, `gh api` |
| Vercel project | `request-intelligence-preview`, team `favor-church` | verified, `vercel project ls` as `rico-favor` |
| What the Vercel project serves | `/health` only | read, `AGENTS.md` |
| Store | One Upstash database named `request-intelligence-preview`; key prefixes `ri:preview` and `ri:prod` | read, PR 43 |
| GitHub Actions | Disabled for this repository | read, `AGENTS.md` |
| Local clones on Marco's Mac | `~/request-intelligence` with worktrees `ask-rock`, `handover`, `idk-design` | verified, `git worktree list` |

## 2. What a GitHub rename does

Preserved: repository id, history, branches, tags, issues and their numbers, pull requests and their
numbers, labels, rulesets, code owners, collaborators, webhooks, stars and watchers.

Redirected: web addresses and git remotes under the old name, for as long as nobody creates a new
`favorchurch/request-intelligence`. **Creating a repository with the old name breaks every
redirect**, so the old name must stay unused.

Not redirected, so each needs a deliberate change: anything that stores the name as text.

## 3. Every place the old name lives

### In this repository (verified, `git grep -i request-intelligence`)

21 tracked files, 104 mentions, not counting the lockfile.

| File | Mentions | Change |
|---|---|---|
| `docs/planning/issue-map.md` | 60 | Links to this repository's own issues. Redirects cover them; rewrite in one pass |
| `docs/adr/README.md` and 11 decision records | 26 | Same |
| `docs/preflight/evidence-matrix.md` | 4 | Same. Do not rewrite recorded evidence; add a dated note instead |
| `docs/handovers/2026-12-01-founding-initialization.md` | 4 | Leave as written. A handover is a record of its day |
| `docs/architecture/deployment-topology.md` | 3 | Update with the hosting decision |
| `docs/context/founder-intent.md` | 2 | Leave the founder's words. Add the new intent as a dated section |
| `AGENTS.md` | 2 | Update the Vercel project name when it changes |
| `.github/ISSUE_TEMPLATE/config.yml` | 2 | Update the links |
| `.github/CODEOWNERS` | 1 | A comment. Update |
| `package.json` | 1 | `name`. Update, then refresh the lockfile |

**Do not rename** the `RI_*` environment variables or the `ri:` key prefixes. They are identifiers,
not branding, and issue 44 says the same: no storage keys renamed and no secrets rotated for a name.

### Outside this repository

| Where | What names it | Status | Change |
|---|---|---|---|
| `favorchurch/rock-pages` PR 1233 | The Ask Rock block's allow-list holds `request-intelligence-preview.vercel.app`; documents link to this repository | read, PR body | The address changes only if the Vercel project is renamed. Sequence with step 6 below |
| `favorchurch/rock-pages` `AGENTS.md` | Names this repository as the owner of Ask Rock's decisions | read | Update after the rename |
| `favorchurch/rock-auth0` PR 143 | Sign-in host for the service, planned as `ask-preview.favor.church` | read, PR 43 body | Decide the host name before it merges: see section 5 |
| Vercel | Project name, Git connection, the `…vercel.app` address | verified it exists | Git connections follow the repository id. Confirm after the rename; rename the project separately |
| Upstash | Database name | read | Leave |
| Favor Review | Triggered by `/review` on a pull request | read, `AGENTS.md` | Unknown whether it keys on name or id. Test with one `/review` after the rename |
| Wayfinder map, issue 1 | Lives in this repository | verified | Moves with it |
| Agent skills and memory | `rock-favor` repository routing, local notes | unknown | Search after the rename |
| Marco's and other local clones | `origin` URL | verified for this Mac | `git remote set-url`. The redirect works meanwhile |

## 4. Before the rename

1. **Recheck the baseline.** `main` has moved since issue 44 was written. Record the new commit.
2. **Decide what happens to PR 43.** It is 85 files and still open. Renaming with it open is safe
   (it keeps its number), but every later change to the same documents conflicts with it. Merging it
   first is cleaner. See section 6.
3. **Confirm the target name as an organization owner.** This account cannot tell "free" from
   "hidden".
4. **Decide the host names** (section 5), so the rename and the sign-in work do not each pick one.
5. **Approve the product boundary.** Founder intent, `CONTEXT.md` and the architecture documents
   still describe Request Intelligence only. The initial design is approved, which is not the same
   as approving new wording for founder intent. That wording still needs Marco.

## 5. Decisions the rename forces

| Decision | Recommendation | Why |
|---|---|---|
| Production host | `b3.favor.church` | The founder's name for it |
| Preview host | `b3-preview.favor.church`, replacing the planned `ask-preview.favor.church` | One naming scheme; nothing is deployed on the old name yet |
| App and service on one host | Yes | PR 43 allows exactly one origin and refuses all others. With the app on the service's own host, that origin is itself, and the cross-site rule gets simpler |
| Embedding in Rock | An iframe of B3 with `?embed=rock`, allowed by `frame-ancestors` for the two Rock hosts only | `rock.favor.church` and `b3.favor.church` are the same site, so PR 43's `SameSite=Lax` session cookie is still sent inside the frame |
| Vercel project | Keep `request-intelligence-preview` until a production project exists, then create `b3` and `b3-preview` | Renaming changes the public `…vercel.app` address that PR 1233 allow-lists |
| Where the design prototype deploys | Its own project, root directory `prototype/` | It must never share a project with the service or its environment variables |
| Article addresses | Top-level, as `b3.favor.church/basecamp-101`, with a reserved-word list | `prototype/src/app/router.tsx` holds a first list: `ask`, `knowledge`, `review`, `design`, `sign-in`, `api`, `b3`, `fonts`, `assets`, `embed` |

## 6. Reconciling the open work

### PR 43, the service (this repository)

Keep all of it. It is the backend the design assumes.

| PR 43 has | The design needs | Gap |
|---|---|---|
| Turn events: steps, streamed text, the request artifact, scope | The same | None. The prototype's mock mirrors these shapes |
| Artifact states and the submit rule | The same six states | None |
| Field provenance: stated, suggested, derived | "B3 suggested" and "From Rock" labels | None |
| Sign-in on the service host, session cookie | Signed-in, with tiers | Tiers beyond "can see internal Rock" are new |
| One allowed origin: the Rock page | The app itself as the origin, Rock as an embedder | A decision, section 5 |
| Nothing about knowledge | Articles, search, sources, feedback, review | **New work.** Not in PR 43 at all |
| Steps have a label and a status | Steps also drive B3's pose | Add a kind per step, or map in the host |
| No filer | A simulated receipt | Unchanged: filing stays off until its gate opens |

### rock-pages PR 1233, the Rock page

Keep it as the behavioural reference, and decide its future.

- Its tested guarantees are carried into this design one for one: nothing typed while not
  connected; "submit" only asks; a second explicit yes names where and as whom; any edit voids the
  confirmation; one submit at a time; "Submitted" only with a receipt; an unknown outcome blocks
  further sends.
- Its content rule for a Rock block forbids a frame. Embedding B3 in Rock needs that rule changed
  for this one block, by whoever owns `scripts/spec.py`. Until then the existing block stays.
- Its harness and 52 captured states are the best existing test of the request flow. The standalone
  app should reuse the cases.
- Recommended: merge PR 1233 as the truthful "not connected" page, and replace its block with the
  embed only when B3 is live in preview.

### The wayfinder map, issue 1

The map's decision tickets still stand. The umbrella adds a second area, knowledge, that the map
does not cover. Add it to the map when the design is approved, as decisions and fog, not as build
issues.

## 7. Suggested order

1. Marco approves the design direction. Done for the initial design on 2026-12-09; the gold stamp
   was granted on 2026-12-10 for design pass 3 (PR 52).
2. Merge or close PR 43's open documents, so the rename does not fight it.
3. Rename the repository. One click, by an owner.
4. Same day: update `package.json`, `.github/`, `AGENTS.md`, the issue map and the decision-record
   index in one pull request; update local remotes; post one `/review` to confirm Favor Review still
   answers; confirm the Vercel Git connection still shows the repository.
5. Add the umbrella to founder intent, `CONTEXT.md` and the architecture documents, as their own
   pull request with the approved wording.
6. Create the `b3-preview` Vercel project and host, then move the Rock page's allow-list to it in
   `rock-pages`. Only then retire the old project.

## 8. Rolling back

Rename it back. GitHub restores the old name as long as nobody has taken it, and redirects then run
the other way. Nothing in steps 1 to 4 destroys anything. Step 6 is the first step that changes
what a running page talks to, which is why it is last and separate.

## 9. Not verified

- Whether Favor Review, dependabot and any organization webhook key on the repository's name.
- Whether another organization member has a clone or a script that names the repository.
- Auth0 application callbacks and allowed origins: none exist for this service yet (read, PR 43).
- DNS for any `favor.church` host named here.

## 10. After the rename, 2026-12-09

Marco renamed the repository on GitHub. What was checked and changed the same day:

| Item | Result |
|---|---|
| Repository | `favorchurch/b3.favor.church` (then `idk.favor.church`), id `1478970148`, private. **verified**, `gh api` |
| Old name | `favorchurch/request-intelligence` answers with the new repository. **verified**, `gh api` |
| Local clone on Marco's Mac | `origin` now points at the new name, for the main clone and its three worktrees. The folder is still `~/request-intelligence`. **verified** |
| Vercel service project | `request-intelligence-preview` is still connected to repository id `1478970148`. Its stored repository name still read `request-intelligence` minutes after the rename. **verified**, Vercel API. Not renamed, as section 5 recommends |
| Links in the documents | Rewritten to the new name in the issue map, nine decision records, `PRODUCT.md`, `DESIGN.md`, `docs/design/`, the design handover and the issue template |
| `package.json` | `name` was the repository's name at the time. The lockfile does not record it |
| Favor Review | Tested by the `/review` on the pull request that added this section. The result is recorded on that pull request, not here |

Left alone on purpose:

- **Four files that PR 43 also changes**: decision records 0002 and 0008, the decision-record
  index, and the evidence matrix. Their links still use the old name and still work through the
  redirect. Rewrite them after PR 43 merges, so the two do not conflict.
- **The founding handover and the founder's quoted words.** Records of their day.
- **`RI_*` variables, `ri:` key prefixes, the Vercel project name and the Upstash database name.**

Still to do, none of it done here:

1. `favorchurch/rock-pages`: its `AGENTS.md` and PR 1233's documents name this repository.
2. Founder intent, `CONTEXT.md`, `README.md` and the architecture documents still describe Request
   Intelligence only. New wording needs Marco (section 7, step 5).
3. Hosts and the `b3-preview` Vercel project (section 7, step 6).
4. Other people's clones, and any script or skill that names the repository. One local note on
   Marco's Mac was found and updated; nothing else was searched outside this Mac.
