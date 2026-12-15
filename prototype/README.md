# idk.favor.church: design prototype

The interactive design for idk.favor.church, third pass (2026-12-10): idk as a personal assistant
that puts requests first, with your own knowledge and a knowledge base to explore.
**Everything in it is mock.** It calls no service, no model, no Basecamp and no Rock. No file you
choose leaves the browser.

```sh
cd prototype
pnpm install --ignore-workspace
pnpm run dev        # http://localhost:5183
pnpm run check      # typecheck, tests, then build to dist/
```

## Where to look

| Address | What |
|---|---|
| `/design` | **The design stage.** Live previews at desktop, phone and Rock-embedded sizes, the provenance ledger, B3's behaviours, the motion language, attachment states. Start here |
| `/` | A new conversation. Requests to Tech lead, questions follow |
| `/ask/c-form`, `/ask/c-email`, `/ask/c-issue` | A request that needs details, one ready to file, one filed |
| `/ask/c-prayer` | idk did not know, and offers to send the question to B3 |
| `/ask/c-projector` | The question went to B3, with a receipt. B3 is looking into it |
| `/ask/c-tablet` | B3 followed up: an article, and its own work item. A file that expired |
| `/knowledge` | **My knowledge**: keep reading, suggestions, stars, history, questions sent to B3 |
| `/knowledge/explore` | **Explore the knowledge base**: the finder, categories and sections, reading paths |
| `/knowledge/explore/communications/email` | A section, by subtopic |
| `/knowledge/index` | Every article, A to Z |
| `/knowledge/collections/captains-kit` | A reading path, with your own progress |
| `/knowledge/record` | What changed: published, updated, corrected, rolled back, stamped |
| `/knowledge/sent` | Questions you sent to B3 |
| `/article-components` | **Every article component on one page** |
| `/weekend-email`, `/build-your-roster`, `/check-in-wont-start` | A procedure, a tutorial, a troubleshooting guide |
| `/using-ai-at-favor`, `/email-merge-fields`, `/first-30-days-captain` | A policy, a reference, an onboarding guide |
| `/basecamp-101` | An article with the written, checked, stamped ledger |
| `/email-cut-offs` | The rare case: B3 stopped and a person is deciding |
| `/you` | What idk knows about you: Rock usage (off), campus, retention, questions sent to B3 |
| `/knowledge/yours` | A writer's own work (view as Wren Sample) |
| `/knowledge/needs-a-person` | The rare decisions B3 asks a person for (view as Ona Sample) |

**controls**, at the right of the black line across the top, is not part of the product. It
switches who you are, simulates B3 at work, runs a simulated check or rollback of the article you
are on, sets what B3's check does with a writer's correction, sets what B3 decides about the next
question someone sends it, lets 31 days pass so files expire, makes the next reply fail, and
resets the data.

To see the send-to-B3 flow from the start: open `/ask/c-prayer` and choose "send this to B3". The
control "When someone sends B3 a question" sets what B3 then decides.

The plus button in the composer has **sample files**, so no real file ever needs to be chosen:
a screenshot, a PDF, one that is too big, one idk cannot read, and an upload that fails.

Useful parameters:

| Parameter | What it does |
|---|---|
| `?as=visitor\|member\|captain\|staff\|writer\|owner` | Who this window starts as. Each `as` and `frame` pair has its own saved state |
| `?frame=anything` | A separate saved state for this window |
| `?embed=rock` | The embedded-in-Rock layout |
| `?slow=1` | Slows scripted replies and uploads, to study the working states |
| `?bare=1` | Hides the controls button |
| `?settled=1` | Starts with B3 already hatched and greeted, for captures |
| `?panel=open`, `?confirm=1` | Opens a conversation with its request showing, or with the final question asked |
| `?frame=phone` | Also shows B3 at its phone size on a 1x screen, for captures |
| `?typing=1` | The on-screen-keyboard state: B3 steps aside |
| `?start=issue\|feature\|form\|email\|app` | Opens a new conversation with that request started |

The sample conversations belong to Sam Sample (`staff`). Open one as anyone else and you get "idk
that page", the same as an address that does not exist.

## What is real and what is not

| Real | Mock |
|---|---|
| B3's artwork and component (`public/b3/`, unmodified from `b3-pet` at `ad0b298`) | Sign-in and every person |
| Favor's colours and typefaces | Every article, source, version and stamp |
| Layouts, states, copy, motion | idk's replies (scripted in `src/services/askService.ts`) |
| The shape of the access rules (`src/store/access.ts`) | Uploads (`src/services/attachments.ts`): nothing is uploaded or read |
| | Every signal behind a suggestion (`src/data/people.ts`) |
| The article components and their content rules (`src/services/content.ts`) | Pictures in articles: drawn stand-ins (`src/components/Assets.tsx`) |
| | Filing to Basecamp, B3's checks, publishing, rollback, stamping (`src/services/steward.ts`) |
| | Sending a question to B3, its triage, its work item, telling the founder (`src/services/gapService.ts`) |
| | Campuses, the knowledge tree and reading paths (`src/data/taxonomy.ts`) |
| | B3's activity (`src/services/activity.ts`) |

`tests/` pins the rules that matter, in five files: who can see which articles (`access`); that
conversations, files, stars, history and suggestions belong to one person (`personal`); that
written, checked and stamped are never turned into one another (`stewardship`); the request
safeguards, including files (`ask`); and pass 3's rules (`knowledge`): content safety, the tree
and the record, B3's stale-check guard and rollback, consent when sending to B3, Rock usage off by
default, and file expiry.

State lives in the browser's local storage under `idk-prototype-v4`. "Reset sample data" clears it.

## Reading the code

Design decisions are in [`DESIGN.md`](../DESIGN.md), product intent in
[`PRODUCT.md`](../PRODUCT.md), and the rest in [`docs/design/`](../docs/design/): B3
(`b3-integration.md`), Knowledge and Explore (`knowledge.md`), the article components
(`article-components.md`), safe rendering (`content-rendering.md`), sending a question to B3
(`knowledge-gaps.md`), stewardship and stamping (`stewardship.md`), personalization, privacy and
retention (`personalization.md`), what was pruned (`pruning.md`), and the reviews (`critique.md`).
What Sol and Opus need is in
[`idk/handovers/2026-12-10-idk-road-to-gold-handover.md` (private)](https://github.com/favorchurch/b3-private/blob/main/idk/handovers/2026-12-10-idk-road-to-gold-handover.md).

This is a design artifact. It is not the start of the production frontend unless Opus decides it is.
