# Handover: B3, the personal assistant (second design pass, 2026-12-10)

From Fable, the design session, to Marco for the gold stamp and then to Opus for engineering.

This pass replaces the interaction model of
[the first design](2026-12-09-b3-design-handover.md) on the founder's revised direction: **B3 is
my personal assistant, backed by our collective knowledge.** The visual world is kept. Sections 1
to 4 of the earlier handover are superseded by this document; its sections 7 and 8 (the preview's
history and what that session did not do) still stand as a record.

**This is design and interaction only.** No functional engineering was done. No model was called,
nothing was filed in Basecamp, Bananabot was not touched, no Rock permission changed, no real
telemetry or staff file was used, and nothing was published.

## Where everything is

| What | Where |
|---|---|
| The interactive design | `prototype/`. `pnpm install --ignore-workspace && pnpm run dev` |
| The stamp page | `/design` in the prototype |
| The protected preview | `https://idk-design-preview-qwrbtqbd3-favor-church.vercel.app`, behind Vercel sign-in. A preview deployment of the Vercel project `idk-design-preview`, made by hand from `prototype/`. Not production, not connected to Git, no environment variables |
| Product intent | [`PRODUCT.md`](../../PRODUCT.md) |
| The design system | [`DESIGN.md`](../../DESIGN.md) |
| B3: integration and motion | [`docs/design/b3-integration.md`](../design/b3-integration.md) |
| Autonomous stewardship and the optional stamp | [`docs/design/stewardship.md`](../design/stewardship.md) |
| Personalization, privacy, attachments, retention | [`docs/design/personalization.md`](../design/personalization.md) |
| What was kept, cut and deferred | [`docs/design/pruning.md`](../design/pruning.md) |
| The independent design and motion reviews | [`docs/design/critique.md`](../design/critique.md) |
| The direction contract | `.impeccable/surfaces/prototype-src-main-tsx.md` |

## 1. What changed, in one table

| | First pass | This pass |
|---|---|---|
| Shape | A top bar, two colour bands, pages | A sidebar of your own conversations, one conversation, one composer |
| Who you talk to | B3, the character | **B3.** It is also the steward of the knowledge base, in the corner |
| Landing | A yellow band, B3 at three times size, "fresh from B3", quick links | One yellow field: your name, the composer, request starters |
| Requests | A panel beside the chat | The same safeguards, plus a request card in the conversation, files, and help links |
| Composer | Text | Text, images and files, drop and paste, stop and retry |
| History | "Pick up where you left off" | Your conversations, grouped by day, searchable, renamable, deletable |
| Knowledge | A shared index and a change log | **Your library**: keep reading, suggestions with reasons, stars, bookmarks, recently viewed |
| Who publishes | A person. B3 drafted | **Bananabot, within its scope.** A person decides only what it will not |
| The seal | "A person reviewed this", required | "A person stamped this version", optional |
| Editors and reviewers | A review queue | Gone. Writers have a private "your writing"; section owners have "needs a person" |
| Settings | An account menu | "What B3 knows about you": suggestions, history, Basecamp, B3 |

## 2. What is mocked

Everything that would touch a system.

| Mocked | How | File |
|---|---|---|
| Sign-in and people | Six synthetic personas, all surnamed Sample | `src/data/people.ts` |
| Articles, sources, versions, stamps | Eleven synthetic articles | `src/data/articles.ts` |
| Conversations and a personal library | Seeded for one persona | `src/data/conversations.ts` |
| Storage | The browser's local storage | `src/store/store.ts` |
| Authorization and ownership | Functions in the browser | `src/store/access.ts` |
| B3's replies | Scripted by keyword. No model | `src/services/askService.ts` |
| Uploads | Timers. Nothing is uploaded or read | `src/services/attachments.ts` |
| Rock signals | Hand-written sentences | `SIGNALS` in `src/data/people.ts` |
| Filing to Basecamp | A timer and a fake reference | `submit()` in `askService.ts` |
| Bananabot's checks, publishing, escalating | Timers and local state | `src/services/steward.ts` |
| B3's activity | A local emitter | `src/services/activity.ts` |

The interface labels this: a line across the top of every page, "scripted demo" on each
conversation, "simulated" beside every B3 caption and every receipt, "synthetic signal" on every
reason.

## 3. For Opus

### Keep

- **PR 43 is the service.** The mock still mirrors its turn events, artifact states and field
  provenance.
- **Every guarantee of rock-pages PR 1233**: a second explicit yes that names where it goes and as
  whom; any edit voids it; an open edit disables it; "submitted" only with a receipt.
- **B3's activity contract**, exactly as Astra wrote it.
- **The request is filed by the person**, under their own Basecamp connection. Bananabot's identity
  never files, and its knowledge permissions are not a path to filing.

### New in this pass, and not in the service yet

| Need | Notes |
|---|---|
| **Attachments** on a turn | The wire contract has none. Needs upload, a processing or scanning step, per-file state and errors, and limits. Proposed: 5 files, 10 MB each. Files join the request artifact and reach Basecamp only on the confirmed submit |
| **Stop** | Cancel a turn in flight. What had streamed is kept. Nothing is drafted or changed by a stopped turn |
| **Retry** | Answer the last message again, without adding a second copy of it |
| **A kind on each step** | For B3's poses: see the B3 document, section 5 |
| **Conversations as a personal resource** | List, search, rename, delete, delete all. Every one keyed to its owner, with no cross-person read path |
| **A request card event** | The conversation shows the request's state inline. It is the same artifact, rendered twice |
| **Help links on fields and templates** | An article id per field or template, filtered by what the requester may read |
| **Personal library records** | Stars, bookmarks by section, reading position and version read, quick links, preferences |
| **Suggestions** | `GET /me/suggestions`: see the personalization document. Visibility filter first |
| **Article provenance** | Version, written by, published by, check, stamp with its version, watch state |
| **Stewardship events** | Bananabot's checks, updates and escalations, as article state and as B3 activity |
| **Escalations** | A decision record, shown to the section's owner only, with evidence the decider may read |
| **Stamps** | Give and withdraw, by a section owner, on one version |
| **Contributions** | A writer's private drafts and the outcome of B3's check |
| **A newer version, without a reload** | An open article learns that a newer version exists and keeps showing the one it has until the reader asks. The reading record stores the version that was shown |
| **One search** | Over the asker's own conversations and the articles they may read, as two labelled groups |

### Two boundaries, and the prototype's are not real ones

`src/store/access.ts` hides things in the browser. That is a design aid. In the real application:

- **Tiered knowledge**: the visibility rule runs on the server for every route, list, search, count,
  related link, help link, quick link, suggestion, source line, retrieval call and activity event.
  Unknown or revoked means no.
- **Personal records**: every read is by the owner's id. There is no listing endpoint, and no role
  that opens another person's conversations, files, stars, history, suggestions or drafts.

`prototype/tests/` states both as 55 tests. They run against the mock and are meant to be carried
to the real service.

### Decisions this design needs from engineering and policy

Each is written up where it belongs. None is decided.

1. **What Bananabot may publish alone, and what it must escalate.** The proposed rules, the
   contracts and seven open questions: [stewardship.md](../design/stewardship.md), sections 3 and 5.
2. **Which Rock signals exist, and under whose authorization they are read.** The proposed kinds,
   the exclusions, the contract and five open questions:
   [personalization.md](../design/personalization.md), section 3.
3. **Retention and storage** of conversations, attachments and reading history, and what deletion
   leaves behind: [personalization.md](../design/personalization.md), section 6.
4. **Who owns a section**, and how Rock Security expresses "may write" and "owns".
5. **Whether suggestions default to on.**
6. **The real article editor.** The prototype's is a labelled stand-in.

### Small things worth knowing

- The prototype's stack (Vite, React, TypeScript, no router library, plain CSS) is a prototype's
  stack, not a recommendation.
- `prototype/` has its own `package.json` and lockfile and is excluded from the root ESLint run and
  from the service's Vercel deployment. The root `pnpm run check` does not cover it.
- Dates in the sample data are relative to today, so "2 days ago" stays true whenever it is opened.
- Dates use the person's own calendar day, not UTC. After midnight in Manila it is already tomorrow.
- Fonts are still served as OTF. Convert to WOFF2 before production.
- There is no dark theme. Rock has one.
- The request sits beside the conversation from 1101 px. Below that it is a panel from the right.
- `?panel=open` and `?confirm=1` exist so those states can be previewed. Neither files anything.

## 4. Verified, read, not verified

**Verified by running it**

- `pnpm run check` in `prototype/`: typecheck, 55 tests, build. Passes.
- `pnpm run check` at the root: typecheck, lint, boundaries, 363 tests, build. Passes. It does not
  cover `prototype/`.
- `gitleaks dir . --config .gitleaks.toml --redact`: no leaks. `git diff --check`: clean.
- Impeccable's detector over `prototype/src`: no findings. Its first-viewport checks at 1440 by 900
  and 390 by 844: all pass.
- In a browser, by hand and by script: a request from a new conversation with a file attached,
  through a sample answer, to ready, to the second yes (not armed for 700 ms, focus on "keep
  editing"), to a simulated receipt. Stop and retry. An upload that is refused and one that fails.
  Search. Starring, bookmarking, a suggestion dismissed and a signal switched off. A stamp given.
  A simulated check that ends in a published update, and one that ends in an escalation. A
  writer's correction published by B3. The layouts at 1440, 1000 and 390 px wide and embedded.
- Measured in captured motion: nothing on the page moves when the drawer opens, when a seal lands,
  or while B3 checks and publishes; the highlighter wash survives reduced motion; a new fact below
  the fold is brought into view.

**Reviewed independently**

- Design: Impeccable's finish reviewer, five runs, ending in **ship** for the eight fixes and two
  regressions it scored. Not a judgment of the whole surface.
- Motion: Impeccable's motion reviewer, from recorded motion at 1440, 1000 and 390 px and embedded,
  with reduced motion on and off. It ended in **ship**: its ten fixes and two later defects are all
  resolved. This closes issue 47. It covers what was captured, not every motion in the product.
- Code: **Favor Review has not run.** `/review` was posted twice on pull request 50 and was not
  acknowledged. The same happened on pull request 49. The service has not answered in this
  repository since it was renamed, so it is probably still enabled under the old name; that is a
  guess, and only the owner can check. It was escalated on `favorchurch/rock-steward` issue 321.
  Nothing was substituted for it. Post `/review` again on the current head once the service answers.

Both records, with every finding and what was done: [critique.md](../design/critique.md).

**Read, not run**

- PR 43's wire contract, rock-pages PR 1233's safeguards and Astra's `b3-pet` activity contract.
  The mock follows them as read. Nothing here was run against the service.

**Not verified**

- Anything on a real device, in a real Rock page, with a screen reader, or with real staff.
- Cloud CI. GitHub Actions is disabled for this repository, so no CI ran.
- Frame pacing on a slow machine, hover states, and motion driven by a real pointer or keyboard.
- Whether any Rock signal named in the personalization document exists. None was looked at.
- Contrast was computed for the palette in the first pass. The new pairs in this pass (the ink ring
  on yellow, muted ink on the paper sidebar) reuse those colours and were not re-measured.

## 5. What is waiting on Marco

Only what changes product authority, privacy, security or an irreversible commitment. Routine
design decisions were made and are recorded in the pruning document.

0. **Favor Review for this repository.** It needs re-enabling on the service before pull request
   50 can have its mandatory review. See section 4.
1. **The gold stamp** on this pass.
2. **Bananabot's real authority.** This design shows it publishing on its own. Nothing was granted.
   The rules in [stewardship.md](../design/stewardship.md) need his agreement in principle before
   Opus formalizes them, because they decide what goes out with no person in the path.
3. **Using a person's Rock usage for suggestions at all.** Designed to be explained and switchable.
   Whether it is acceptable, and whether it starts on or off, is his call.
4. **Retention**: how long conversations, files and reading history are kept.
5. **Whether an unanswered question may tell Bananabot what is missing.** This design does not send
   it.

## 6. What this session did not do

No model call. No Basecamp, Rock, Auth0, DNS or Upstash change. No Rock Security grant. No real
telemetry. No real staff file. Bananabot was not accessed or configured. Nothing was published. No
merge, and no production deployment. The repository was not renamed again.
