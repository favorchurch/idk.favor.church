# idk.favor.church: design prototype

The interactive design for idk.favor.church. Marco approved it as the initial design on 2026-12-09;
the gold stamp is not issued. **Everything in it is mock.** It calls no service, no model, no Basecamp and no Rock.

```sh
cd prototype
pnpm install --ignore-workspace
pnpm run dev        # http://localhost:5183
pnpm run check      # typecheck, tests, then build to dist/
```

## Where to look

| Address | What |
|---|---|
| `/design` | **The design stage.** Live previews at desktop, phone and Rock-embedded sizes, B3's twelve behaviours, the motion language, the colour jobs. Start here |
| `/` | The ask landing |
| `/knowledge` | The knowledge index and search |
| `/basecamp-101` | An article, with B3 in the corner |
| `/email-cut-offs` | An article a reader flagged |
| `/review` | The editorial queue (sign in as an editor or reviewer) |

The dark **Prototype controls** button, bottom left, is not part of the product. It switches who you
are viewing as, simulates B3 at work, and resets the sample data.

Useful parameters: `?as=visitor|member|captain|staff|editor|reviewer` pins a viewer for one window,
`?embed=rock` shows the embedded-in-Rock layout, `?slow=1` slows the scripted replies so the working
state can be studied, `?bare=1` hides the prototype controls.

## What is real and what is not

| Real | Mock |
|---|---|
| B3's artwork and component (`public/b3/`, unmodified from `b3-pet` at `ad0b298`) | Sign-in and every person |
| Favor's colours and typefaces | Every article and its sources |
| Layouts, states, copy, motion | B3's replies (scripted in `src/services/askService.ts`) |
| The visibility rule's shape (`src/store/access.ts`) | Filing to Basecamp and publishing |
| | B3's activity (`src/services/activity.ts`) |

`tests/` pins the rules that matter: who can see which articles, that nothing restricted is listed
or found, that a correction changes what B3 answers, that a draft edit is never overwritten, and that
a conversation belongs to its owner.

State lives in the browser's local storage under `idk-prototype-v1`, so a flag, a correction or a
publication survives a reload. "Reset sample data" clears it.

## Reading the code

Design decisions are in [`DESIGN.md`](../DESIGN.md), product intent in
[`PRODUCT.md`](../PRODUCT.md), B3 in [`docs/design/b3-integration.md`](../docs/design/b3-integration.md),
and what Opus needs in
[`docs/handovers/2026-12-09-idk-design-handover.md`](../docs/handovers/2026-12-09-idk-design-handover.md).

This is a design artifact. It is not the start of the production frontend unless Opus decides it is.
