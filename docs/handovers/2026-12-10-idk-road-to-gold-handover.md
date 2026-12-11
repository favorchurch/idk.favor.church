# Handover: idk, the road to gold (third design pass, 2026-12-10)

From Fable, the design session, to Marco for the gold stamp, to Sol who is scaffolding engineering
in parallel, and to Opus who completes engineering after the stamp.

This pass is a refinement of
[the second pass](2026-12-10-idk-personal-redesign-handover.md), not a redesign. The assistant
shape, the visual world and B3's character are kept. What changed follows the founder's "road to
gold" direction: Ask puts requests first again, B3 stands on every screen, "Library" is now
**Knowledge**, Knowledge grew into **My knowledge** and **Explore the knowledge base**, B3 has a
full set of article components to publish with, Bananabot owns the knowledge base with nobody
approving routine work, and a question idk cannot answer can be sent to Bananabot with consent.
The earlier handover still stands for everything it says that this one does not change.

**This is design and interaction only.** No model was called. Nothing was filed in Basecamp or
sent in Google Chat. Bananabot was not accessed or configured. No Rock call was made and no
telemetry collected. No permission changed. Nothing was published, merged or deployed to
production. Sol's branch (`engineering/idk-foundations`) was not touched.

**Closeout update:** Marco granted the Gold Stamp for
[pull request 52](https://github.com/favorchurch/idk.favor.church/pull/52) and allowed image
generation for design work. The application model restrictions are unchanged.
[Pull request 53](https://github.com/favorchurch/idk.favor.church/pull/53) clarified that Favor
Review is optional, not a merge gate.

## Where everything is

| What | Where |
|---|---|
| The pull request | Branch `design/idk-gold`. Its number, exact head and the preview address are in the pull request description, which is the one place they are kept current |
| The interactive design | `prototype/`. `pnpm install --ignore-workspace && pnpm run dev` |
| The stamp page | `/design` in the prototype |
| Product intent | [`PRODUCT.md`](../../PRODUCT.md) |
| The design system | [`DESIGN.md`](../../DESIGN.md) |
| Knowledge: My knowledge and Explore | [`docs/design/knowledge.md`](../design/knowledge.md) |
| Article components | [`docs/design/article-components.md`](../design/article-components.md) |
| Safe content rendering | [`docs/design/content-rendering.md`](../design/content-rendering.md) |
| Sending a question to Bananabot | [`docs/design/knowledge-gaps.md`](../design/knowledge-gaps.md) |
| Bananabot's autonomy and the optional stamp | [`docs/design/stewardship.md`](../design/stewardship.md) |
| Personalization, privacy, retention | [`docs/design/personalization.md`](../design/personalization.md) |
| B3: where it stands, at what size | [`docs/design/b3-integration.md`](../design/b3-integration.md) |
| What was cut, kept and reversed | [`docs/design/pruning.md`](../design/pruning.md) |
| The independent reviews | [`docs/design/critique.md`](../design/critique.md) |
| The direction contract | `.impeccable/surfaces/prototype-src-main-tsx.md` |
| Impeccable itself | `.claude/skills/impeccable/` and `.claude/agents/`, version 4.13.2, shipped with the repository |

## 1. What changed, in one table

| | Pass 2 | Pass 3 |
|---|---|---|
| The word | library | **knowledge** |
| Landing | Greeting, composer, mixed starters | One line of scope, then **"Start a request to Tech"** with the Basecamp mark and the five request kinds. Questions are a quieter row |
| Knowledge | One personal page | **My knowledge** and **Explore the knowledge base**, as two tabs on one blue header |
| Finding things | Search | A tree (category, section, subtopic), an A to Z index, filters by kind and campus, breadcrumbs, reading paths, a dated record of what changed |
| Articles | Six block types | **Twenty-nine components** in six groups, six kinds of article, numbered citations, a safe rendering contract |
| B3 on a phone | A tab on a shelf | **Standing**, at a compact pixel-exact size, on the composer's edge in a conversation. Away while the keyboard is up |
| B3 on a laptop | A tab under 1040px of main area | Standing from 880px in a gutter, compact below that |
| Who approves knowledge | A person, for dates and rules people plan around | **Nobody, for routine work.** Three rare exceptions remain |
| Mistakes | Not designed | B3 rolls back in the open. A stale check is thrown away |
| When idk does not know | It says so | It says so, and offers **send this to B3**, with a consent sheet, a receipt, status and a follow-up |
| Rock usage for suggestions | Shown as on | **Off unless the person turns it on** |
| Retention | Open | **Decided:** conversations and reading history until removed, files 30 days |
| Files | Kept with the conversation | "Kept until Jan 6", then an honest expired chip. No hidden copy |

## 2. Founder decisions this pass designs around

These are decided. The design shows them. Opus implements them.

1. **Bananabot (`bananabot@favor.church`) owns the knowledge base.** No person approves routine
   articles, corrections, updates or publications. A stamp is an optional endorsement.
2. **Rock usage-based personalization is off by default.**
3. **Retention:** conversations indefinitely, reading history indefinitely, files and attachments
   30 days. All subject to infrastructure and plan limits, and Marco is told if a limit threatens
   them.
4. **An unanswered question reaches Bananabot only when the person sends it**, after seeing what
   is shared. Bananabot may tell Marco in Google Chat, and may open a Basecamp work item under its
   own identity, which is never a request filed as the person.
5. **B3 is visible by default on desktop and mobile.**
6. **Knowledge, not library.**

## 3. For Sol and Opus

Sol: nothing in this pass changes the service's wire contract that pull request 43 defines. It
adds needs on top of it, listed below, so the scaffolding can leave room for them. Nothing here
asks for a change to your branch, and none was made.

### New needs, on top of the pass 2 list

| Need | Notes | Specified in |
|---|---|---|
| **The knowledge tree** | Category, section, subtopic, with stable ids that survive a rename. Lists and counts filtered by permission on the server, before counting | knowledge.md, section 5 |
| **Article kind and campus** | Two properties on an article, used as tags and filters | knowledge.md |
| **Reading paths** | Ordered lists of article ids, authored by Bananabot, filtered per reader | knowledge.md |
| **The record of what changed** | A permission-filtered read of article history across articles. About articles, never about readers | knowledge.md |
| **Articles as typed components** | A versioned, closed registry. Validation at publish and again at render. No HTML, no URLs for pictures or files | content-rendering.md |
| **An asset pipeline** | How a screenshot becomes an approved asset id, and how personal data is kept out of it | content-rendering.md, section 4 |
| **Conditional publish** | Bananabot publishes against the version it read. A stale result is discarded | stewardship.md, section 5, item 8 |
| **Rollback** | A new version carrying the earlier text and a reason. History is never erased | stewardship.md |
| **Questions sent to Bananabot** | Consent payload (summary or conversation, ticked files), a receipt, six statuses, follow-up into the same conversation, take it back | knowledge-gaps.md |
| **Bananabot's own work items** | Opened under its identity, marked apart from a person's request everywhere | knowledge-gaps.md, section 4 |
| **Retention jobs** | Files deleted at 30 days everywhere, including processing stores. A monitor that warns Marco before a limit threatens the promise | personalization.md, section 6 |
| **Rock usage opt-in** | Nothing read for a person who has not turned it on | personalization.md, section 3 |
| **A campus preference** | Chosen by the person. Not read from Rock | knowledge.md |
| **Per-reader checklist ticks** | A reader's own, per article and list | article-components.md |
| **A link to a section lands on it** | Whether or not the page is already on screen. Favor Review finding 2 on pass 2 | `prototype/src/app/fragment.ts` |
| **B3's size** | `<b3-pet>` at a whole number of device pixels per sprite pixel. 48px at 2x, 64px at 3x, 96px in the gutter | b3-integration.md, section 6 |

### Favor Review's findings on pass 2, and where they went

Favor Review ran on pull request 50 (request `fr-efdd3031`, head `b1c491b`) and asked for changes.
Its three findings are addressed in this pass and pinned by tests in
`prototype/tests/knowledge.test.ts`. The service should keep the same three rules.

1. A reply still in flight could finish after the person submitted, and put a submitting or
   filed request back into an editable state. A request that is submitting or filed is now
   locked: a late turn cannot change it.
2. A link with a fragment did not land on its section. It does now, whether the page is already
   on screen or not.
3. A check could publish text it read before a correction over that correction. Bananabot now
   publishes against the version it read, and a stale result is discarded.

### What the prototype is, and is not

- `prototype/src/services/content.ts` acts out the content rules in the browser. The real
  boundary is on the server. The approved host list, the asset ids and the limits in it are
  **placeholders**.
- `prototype/src/services/gapService.ts` simulates Bananabot's triage with a timer and a control.
  The work item reference it shows is synthetic.
- The three campuses, the eight categories and every article are synthetic. The real tree is
  Bananabot's to grow.
- `prototype/tests/` is 99 tests in five files. They run against the mock and state the rules the
  real service should keep.
- The prototype's stack is a prototype's stack. Pass 2's recommendation stands: build the
  production frontend fresh, and retire `prototype/` at parity.

## 3a. After Marco's review of the pull request

Marco reviewed pull request 52 and asked for six changes. All six are in the prototype and the
specs. What they mean for engineering:

| Change | What to build |
|---|---|
| **Stars only.** Bookmarks are gone | No bookmark record. A person's corner holds stars, reading history, quick links, campus, ticks, and "useful" answers |
| **Copy link on every section** | The link is the article's canonical address with the section as its fragment, and nothing of the copier in it: no filters, no preview settings, no identity. Opening it checks permission as any article link does. Section ids must stay stable when a heading is reworded, or old links break: keep an alias when a heading changes. A link opened cold must land again after fonts and pictures load, or the heading ends up off screen (the prototype does this in `src/app/router.tsx`) |
| **"was this useful?"** | One answer per person per article version: useful, not useful, or none. The person can change it or take it back. B3 is given counts only, never who. When the article's version changes, the count starts again. "Not useful" may carry a note, which is the same record as a reader's flag today |
| **The AI line** | Shown on every article B3 wrote or published. It is part of the article frame, not of the content, so B3 cannot leave it out |
| **Three grounds** | A deep blue strip for where you are, a pale blue side rail, a white sheet for the article. See "The Three Grounds Rule" in `DESIGN.md` |
| **Explore, clarified** | Each category shows how many articles it holds. The first category leads. Labels say what they open: "all paths", "all changes", "5 articles, in order" |

Nobody independent has reviewed these six changes. They were checked by the session that made
them, in screenshots at desktop and phone sizes, and by the prototype's tests.

## 3b. What Favor Review found, and what changed

Favor Review read commit `7fadffb` and asked for changes, with four findings. It read `c818f4c`
and found two more, then `3d0a0e2` and found four more, then `c131ce7` and found four more, then
`903ef9f` and found two more, then `4204083` and found three more. All nineteen were real.
Eighteen are fixed in the prototype with tests, and one is a rule in `AGENTS.md` and `CLAUDE.md`
that the review has raised three times (see "What is waiting on Marco"). Each pass reads a
different part of a very large diff, so a later pass may find more. They matter to engineering because the real service needs the same
rules.

| Finding | Fix in the prototype | Rule for the real build |
|---|---|---|
| Publishing never ran the article check | Every path to readers (B3's update, a rollback, an owner's decision, a contribution) runs it. Text that fails is not published. A contribution goes back to its writer with what to fix | Validate at the publish boundary, on the server, whoever is asking. The renderer's check is the second line, not the first |
| A file sent in a conversation never got an expiry date, so it never expired | The 30 days start when the file is sent | Set the expiry when the file is stored, not when it is read |
| Trying again after the opening reply stopped part-way treated the first message as an answer | The reply records that it opened the draft. Trying again writes the opening again, and keeps the draft and any edits | A retry replays the interrupted turn. It never re-classifies the message from what exists now |
| The block registry accepted inherited names such as "constructor" | Only the registry's own names count, and a kind with no rule is refused | Look block kinds up in a closed list, never with a test that follows inheritance |
| Files expired only when a saved conversation was restored. A tab left open past the date still offered the file and could file it | The 30 days are applied each minute, on coming back to the tab, before a turn, and at the moment of filing. A file that expires comes off an unfiled draft, the draft says so, and a filing that was confirmed before that is not sent | Check expiry on the server at the moment of filing, whatever the browser believes. A confirmation covers one revision of the request and nothing else |
| Landing on a section started before the destination page had rendered, so a section with the same id on the page being left could be found instead | Landing waits until the destination has rendered | Resolve a fragment against the destination document only |
| A correction carried no base version, so publishing it could erase an update published while it was being written | A correction records the version its writer had open. If the article has moved on, it is not published and goes back to its writer with the reason | Every write names the version it was written against, and a stale one is rejected or rebased. The same holds when an owner publishes a proposal from an escalation (next rows) |
| A question was marked answered, with "published", even when publishing had failed | B3 reads the article again and tries once more. If nothing was published, the question stays with B3 and the asker is told there is no article yet | Report an outcome only from what actually happened. "Answered" needs a published version to point at |
| Saving a correction removed the closing period from headings it did not touch | Headings come back from the editor exactly as written | A round trip through the editor changes nothing the writer did not change |
| The vendored `impeccable-asset-producer` agent tells an agent to generate images with a model, against the hard limit on model calls | `AGENTS.md` says Impeccable's image steps do not run here and that agent is not started. The vendored file is left identical to upstream | Keep that rule when Impeccable is updated |
| An owner could publish an escalated proposal over a version published while it waited | A proposal records the version it was written against. The owner is told the article has moved on, their tick is cleared when it changes, and the store publishes only when the owner had the current version on screen | A decision names the version the decider saw. If that is not the current one, nothing is decided and they look again |
| A correction that went back to its writer was still announced as published | The store says whether it published, and B3 announces it only then | Announce an outcome from the result of the write, never from having asked for it |
| A question sent just before a reload waited for ever, because its timers went with the page | Questions still with B3 are picked up when the app starts, once each | Work in progress lives in a queue that survives a restart, not in a browser timer |
| B3's work on a question used whoever was signed in when it finished, not the person who asked | The asker is read from the question for the whole of the work | A background job carries its owner's identity and access with it. It never reads "the current user" |
| With an edited summary, B3's record still held the question as first typed, and B3's work item was titled with it | B3's record is built only from what the consent sheet showed and the person confirmed | Everything B3 receives comes from the confirmed payload. Nothing is read from the conversation behind it |
| A streaming reply was written into "the last message from idk", so a follow-up from B3 that arrived mid-turn was overwritten | A turn writes to its own reply by id, and trying again replaces only that reply | Address a streamed message by its id. Never by position |
| A question that was taken back, or closed as "not ours", kept its words and file names in B3's record after the person was told they were deleted | Taking a question back, and B3 closing one, both clear the question, the summary, and the file names from the record. The person's own conversation still has their words | "Deleted from B3's side" means the stored record no longer holds the content. Keep the asker's receipt and B3's record as two things, so one can be emptied without the other |
| A picture's preview was never released, so a removed, deleted, or expired file stayed alive in the tab | Previews are released when a file is taken off the composer, when a change removes it from the conversations, and when it expires | Release every local copy at the same moments the server copy is deleted |

## 4. Impeccable

The mission asked for the canonical Impeccable, repaired and verified. What was found and done:

- **Found:** version 4.5.0 was installed on this Mac, not the 4.13.2 that pass 2's record claimed.
  That record was wrong, and [critique.md](../design/critique.md) now says so. A stray engine
  binary sat beside it.
- **Done:** replaced with 4.13.2 from `pbakaus/impeccable`, verified with its own `check` and
  `doctor`, and shipped with this repository in commit `9ace792` so every contributor and agent
  uses the same one. `AGENTS.md` says so.
- **Doctor now reports two things, both left on purpose:** `DESIGN.md` is large enough that
  Impeccable offers to compact it (`impeccable design-compact`), which needs a person's
  agreement, and the detector hook is not installed. The detector was run by hand over
  `prototype/src` instead: no findings.
- **One substitution, disclosed:** this session could start Impeccable's finish reviewer by name,
  but not its motion reviewer, because the session's list of agents was read before the repair.
  The motion review was run by a fresh agent given the canonical reviewer definition from
  `.claude/agents/impeccable-motion-reviewer.md` to follow as written.
- **The reviews did not return a ship verdict.** Both independent reviewers said `fix` in round 1
  and `fix` again at the verdict pass, because the fix batch broke four new things (three in the
  design review, one in motion). Those are fixed and were checked by this session in fresh
  captures, but no independent reviewer has seen the final state, and Impeccable allows two
  rounds. So Favor Review was requested on the pull request with `/review`, as the repository
  requires when the waiver's condition is not met. The full record, finding by finding, is in
  [critique.md](../design/critique.md).

## 5. Verified, read, not verified

See the pull request description for the output of each command, and
[critique.md](../design/critique.md) for the independent reviews and their verdicts at their
scope.

**Verified by running it**

- `pnpm run check` in `prototype/`: typecheck, 120 tests, build.
- `pnpm run check` at the root: typecheck, lint, boundaries, 363 tests, build. It does not cover
  `prototype/`.
- `gitleaks dir . --config .gitleaks.toml --redact`: no leaks. `git diff --check`: clean.
- Impeccable's detector over `prototype/src`: no findings.
- In a headless browser, by capture: every new page at 1440 by 900 and 390 by 844, the
  send-to-B3 sheet, receipt and follow-up, the expired file, and the keyboard-up state.

**Not verified**

- Anything on a real phone, including the safe area, a real on-screen keyboard, and B3's compact
  size on a real 2x or 3x screen. The captures are at device pixel ratio 1, with the phone size
  previewed by `?frame=phone`.
- A screen reader. The structure is there (landmarks, native disclosures, named controls, live
  regions). Nobody listened to it.
- Inside a real Rock page.
- Cloud CI. GitHub Actions is disabled for this repository, so no CI ran.
- Contrast for the pairs new in this pass (paper on the blue tabs, the mint receipt) was not
  re-measured. They reuse the palette measured in pass 1.
- Whether any Rock usage signal exists. None was looked at.

## 6. What is waiting on Marco

Only what needs founder authority. Routine design decisions were made and are in
[pruning.md](../design/pruning.md).

1. **The gold stamp.** Granted after this handover (see closeout update).
2. **The sensitive list.** The design keeps three rare cases where Bananabot asks a person:
   sources that disagree, a source more restricted than the readers, and a short list of
   sensitive subjects (proposed: safeguarding, money, legal, people matters, pastoral care). If
   you want that list shorter, or empty, say so. Everything else Bananabot publishes alone.
3. **How long a question sent to Bananabot is kept** after it is closed. Not proposed.
4. **Whether the asker is told outside idk** (Google Chat) when Bananabot follows up. Contacting
   staff needs your say-so, so the design stops at the conversation.
5. **Where Bananabot's own Basecamp work items go**, and that it may open them. No Basecamp change
   was made.
6. **Whether deleting a conversation should also take back a question already sent from it.**
   Today it does not, and the dialog says so.
7. **`impeccable design-compact`**, if you want `DESIGN.md` compacted.
8. **Pull request 50** is superseded by this one. It was left open, with a note, for you to close.
9. **The image-generation agent.** Resolved after this handover: Marco allowed
   image generation for design work. The vendored Impeccable asset-producer
   remains identical to upstream, subject to the data and credential limits in
   `AGENTS.md`.

## 7. What this session did not do

No model call. No Basecamp, Rock, Google Chat, Auth0 or DNS change. No Bananabot credential. No
real telemetry or staff data. No merge. No production deployment. No change to
`engineering/idk-foundations`. The Gold Stamp arrived after this session.
