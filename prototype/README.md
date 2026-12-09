# idk.favor.church: design prototype

The interactive design for idk.favor.church, second pass (2026-12-10): idk as a personal assistant.
**Everything in it is mock.** It calls no service, no model, no Basecamp and no Rock. No file you
choose leaves the browser.

```sh
cd prototype
pnpm install --ignore-workspace
pnpm run dev        # http://localhost:5183
pnpm run check      # typecheck, 55 tests, then build to dist/
```

## Where to look

| Address | What |
|---|---|
| `/design` | **The design stage.** Live previews at desktop, phone and Rock-embedded sizes, the provenance ledger, B3's behaviours, the motion language, attachment states. Start here |
| `/` | A new conversation |
| `/ask/c-form`, `/ask/c-email`, `/ask/c-issue` | A request that needs details, one ready to file, one filed |
| `/knowledge` | Your library |
| `/basecamp-101` | An article, with the written, checked, stamped ledger |
| `/email-cut-offs` | An article where B3 stopped and a person is deciding |
| `/you` | What idk knows about you |
| `/knowledge/yours` | A writer's own work (view as Wren Sample) |
| `/knowledge/needs-a-person` | What B3 escalated (view as Ona Sample) |

**controls**, at the right of the black line across the top, is not part of the product. It
switches who you are, simulates B3 at work, runs a simulated check of the article you are on, sets
what B3's check does with a writer's correction, makes the next reply fail, and resets the data.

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
| | Filing to Basecamp, B3's checks, publishing, stamping (`src/services/steward.ts`) |
| | B3's activity (`src/services/activity.ts`) |

`tests/` pins the rules that matter, in four files: who can see which articles (`access`); that
conversations, files, stars, history and suggestions belong to one person (`personal`); that
written, checked and stamped are never turned into one another (`stewardship`); and the request
safeguards, including files (`ask`).

State lives in the browser's local storage under `idk-prototype-v2`. "Reset sample data" clears it.

## Reading the code

Design decisions are in [`DESIGN.md`](../DESIGN.md), product intent in
[`PRODUCT.md`](../PRODUCT.md), and the rest in [`docs/design/`](../docs/design/): B3
(`b3-integration.md`), stewardship and stamping (`stewardship.md`), personalization and privacy
(`personalization.md`), what was pruned (`pruning.md`), and the reviews (`critique.md`). What Opus
needs is in
[`docs/handovers/2026-12-10-idk-personal-redesign-handover.md`](../docs/handovers/2026-12-10-idk-personal-redesign-handover.md).

This is a design artifact. It is not the start of the production frontend unless Opus decides it is.
