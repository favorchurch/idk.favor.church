# web/: fidelity to the gold prototype, and what the client assumes of the API

The web client is the gold-stamped prototype (`prototype/`, PR 52) promoted to production paths
(ADR 0019, section 8). `prototype/` stays the design authority until parity, and was not changed.

```sh
cd web
pnpm install --ignore-workspace
pnpm run dev       # http://localhost:5184, against the in-memory fake API (src/dev/)
pnpm run check     # typecheck, tests, production build, then scripts/check-bundle.mjs
```

In development `?as=member|captain|staff|writer|owner|none` picks who the fake signs in. That
parameter, the fake and its synthetic data exist only behind `import.meta.env.DEV`.
`VITE_IDK_API=real pnpm run dev` turns the fake off.

## How fidelity was checked (2026-12-10)

Both apps were run from their dev servers with the same synthetic data (the prototype's own seed,
which the web client receives through the fake API). Screens were captured with Playwright
(`playwright-core` 1.65.2 driving the installed Google Chrome, headless, reduced motion) at
**1440×900 @1x** and **390×844 @3x**. The prototype was opened with `?bare=1&settled=1`. Captures
were compared pixel by pixel, shifting the prototype up by its 28 px ink "mockline", which the web
client does not have. A pixel counts as different when its RGB distance exceeds 30.

| Screen | 1440×900 | 390×844 |
| --- | --- | --- |
| `/` new conversation | 8.42% | 1.56% |
| `/knowledge` my knowledge | 0.94% | 1.57% |
| `/knowledge/explore` | 1.02% | 0.93% |
| `/knowledge/index` | 0.94% | 1.57% |
| `/knowledge/record` | 2.18% | 3.34% |
| `/basecamp-101` article | 0.94% | 4.58% |
| `/article-components` (all 29 components) | 0.94% | 4.58% |
| `/ask/c-email` request ready | 14.48% | 26.57% |
| `/ask/c-prayer` idk did not know | 4.57% | 22.57% |
| `/you` | 1.04% | 1.90% |

Every difference was then looked at side by side. All of them come from three causes, none from a
change of design:

1. **The mockline is gone.** The sidebar is pinned to the top of the window, so the bottom 28 px of
   the sidebar differ on every desktop screen (the 0.94% floor). Pages that centre vertically
   (`/`) or scroll to their end (conversations) shift by 14 or 28 px, which moves every line.
2. **Prototype-only labels are gone**: "scripted demo", "simulated", "synthetic signal",
   "placeholder campuses", "drawn stand-in, not a real screen", the controls button. Where one
   sat inside a line, the line wraps a little differently.
3. **Dates are relative to now**, so "3 days ago" and the record's day headings depend on the
   moment of capture (the record pages).

Interaction states were captured too: the send-to-B3 sheet, the filing confirmation, and B3
working on an article (`flow-*` captures). They match the prototype apart from the removed labels.
The captures themselves are not committed (they hold synthetic data only, but are large); the
scripts that made them live outside the repository and are described here so they can be re-run.

### Re-checked after reconciling with the real API (second pass, 2026-12-10)

The same ten screens, both sizes, captured the same way from the dev fake (which now answers in the
service's wire shapes), compared with the captures above from before this pass. Every screen is
**0.00%** different (the record: 0.00% / 0.01%, relative dates) except the home page, **8.58%** at
1440×900 and **2.26%** at 390×844: the new "or file it with your own AI" line under the request
starters moves the question links down one row. Against the prototype the figures are the table's
own, within 0.1%, plus that line.

New UI, all from existing components and classes, nothing restyled: the own-AI sheet is the `ask`
dialog (as "send this to B3?") with a `why` disclosure and the article code block for the prompt;
its entry points are an `asklink` under the starters and a `textbtn` inside an article's request
block. Receipt lines are `gap__line`/`gap__what`. The operator view is the escalations layout
(`rows`, `ledger`, `crumbs`, `form`). The no-access page is the `Unavailable` page's pattern. The only
CSS added is two rules in `styles/runtime.css` so the prompt wraps.

## Impeccable

Vendored skill, `.claude/skills/impeccable/scripts/impeccable --version` → `4.13.2`.

- `impeccable detect --json web/src` → `[]` (no findings). The same on `prototype/src` → `[]`.
- `impeccable detect --json <url>` on the running apps, same five screens each:

| Screen | web | prototype |
| --- | --- | --- |
| `/` | cream-palette | cream-palette |
| `/basecamp-101` | nested-cards, cream-palette, repeating-stripes-gradient | same |
| `/ask/c-email` | straggler, flat-type-hierarchy, cream-palette | same |
| `/knowledge/explore` | straggler ×2, cream-palette, repeating-stripes-gradient | straggler ×1, otherwise same |
| `/knowledge` | cream-palette | cream-palette |

Parity. The findings are the approved design's own (Favor paper `#fef1e8` is pinned in DESIGN.md;
the stripe is B3's pajama mark; the callout-in-sheet is the article frame). The one extra
straggler on Explore is the campus note, which wraps differently now its "placeholder campuses"
label is gone. No redesign was made to answer any of them.

## Accessibility checks

Automated, in `tests/` (jsdom):

- The filing confirmation is `role="alertdialog"`, `aria-modal="true"`, labelled ("Confirm
  filing") and described by the sentence that names the destination, the acting-as identity and
  the files, **as the service returned them** from `POST …/request/confirm`. "keep editing" has
  focus first, as the design says. Tab and Shift+Tab stay inside it; Escape closes it; the
  conversation behind is `inert`. Focus returns to "submit to Basecamp" when it closes.
- The signed-out page shows no title, name or count, and only `/v1/me` was requested.
- An article the viewer may not read renders exactly like one that does not exist.
- No "bookmark" text or accessible name on the article, knowledge, explore or "you" pages.

By capture (Playwright, real Chrome): focus lands on "keep editing" when the confirmation opens.

**Not done:** no screen reader was used (none was available to this session), no axe or Lighthouse
run, no keyboard-only walkthrough of every page, no colour-contrast measurement. The prototype's
own accessibility work carries over unchanged with its components; that is read, not re-verified.

## What moved unchanged, and what changed

Unchanged in look and behaviour: every component, page and stylesheet (`tokens`, `base`, `app`,
`article`, `knowledge`), the router, fragment landing (direct, cross-article, and cold-open after
fonts and pictures), B3's wrapper, corner, sizes, minimizing, pausing, keyboard-up behaviour and
reduced motion, the content renderer and its second-line checks.

Changed, and why:

| Change | Why |
| --- | --- |
| `src/store/store.ts` is a cache of server answers, same `State` shape; writes go to the API | ADR 0019 §8: mock services become API clients. Pages read it as before |
| `src/store/access.ts` no longer filters by tier | The service decides access before it returns anything; the client shapes what arrived |
| Article lists come from `/v1/knowledge/index`; full text is read when an article opens | The route map splits list and article; a loading state holds the page until it arrives |
| Search asks `/v1/knowledge/search` and `/v1/conversations?q=`; conversation hits show no snippet | The route map searches conversation titles only (Favor Review fr-f8d2a7f1) |
| Replies are addressed by the id the service gives in the `message` event | Never "the last message from idk" (Favor Review on pass 3) |
| The second yes shows the service's confirmation, and lists file names | "Shows destination, acting-as and files"; the prototype said "with N files" |
| An uncertain filing shows "check status"; nothing can file it again until reconciled | Only server-verified receipts count |
| The send-to-B3 sheet shows the service's preview and sends its digest | Stores nothing until sent; a changed payload is refused |
| Pictures and downloads are `<img>`/`<a>` to `/v1/knowledge/assets/:id`; the renderer accepts any id-shaped asset | Approval is the publisher's; the placeholder list would refuse real assets |
| The Checked row follows the activity feed as well as `watch` | "Says the same words, from the same event" (b3-integration §5) |
| "Not useful" with a note is the helpfulness write | The route map: the note is the same record as a flag |
| Contribution drafts stay in the tab until sent | There is no drafts route |
| `--mock-h: 0px` in `styles/runtime.css`, `img.drawing` sizing, `.loading` | The only CSS added; the prototype's files are untouched |
| Removed: persona switch, controls, mockline, design stage (`/design`), sample files, scripted starters, simulated labels and receipts, `?as ?frame ?bare ?slow ?settled ?typing ?panel ?confirm` | Prototype controls, not product. `?embed=rock` stays |

## The API, reconciled (2026-12-10)

The client was built against the in-memory fake before the backend lanes landed. It now talks to the
composed service (`src/service/idk/compose.ts`), and was run end to end against it (web/E2E.md).
Every answer passes through `src/api/wire.ts`, which holds the service's real shapes and turns each
into what the pages read (`src/api/types.ts`); the dev fake answers in those same wire shapes, so
every web test exercises the translation (`tests/wire.test.ts` covers it directly).

| Where the client assumed | What the service does | Resolved by |
| --- | --- | --- |
| `/v1/me` carries `owns` | It does not | The tree marks the reader's own sections (`owned`, additive); `owns` is their names. Without `endorse` or `decide-escalation` it is empty |
| `/v1/me` other than 401 is "unavailable" | `403 no_access`: not an active Rock person | A "can't let you in yet" page with sign out (`States.tsx`) |
| Tree is categories → sections → subs with blurbs, owners and campuses | `TreeNode` with `children`, `summary`, `count`, no campuses | Adapter; campuses come from the readable articles |
| Summaries carry writer, check, stamp, watch | They carry `aiAuthored` only | Adapter fills honest blanks (`check: null`); the article fills the rest when opened |
| `Article.topic` is the section name | It is the section's node id | Named from the tree in the store and in search |
| Search returns summaries | `{ hits: [{ article, snippet }] }`, at most 25 | Adapter; limit capped |
| Paths `{ name, blurb, slugs }`; changes `{ slug, entry }` and `people` | `{ title, summary, articles }`; `{ entries, next, people }` | Adapters; `people` (from the names directory, migration 0017) also comes with an article and the escalations list |
| `/v1/me/knowledge` keyed by id, with sent questions and signals | Keyed by slug, `{ personal, articles, contributions }`, no questions, no signals | Adapter; questions from `/v1/me/gaps`; no signals shown |
| Ticks by checklist id | Per article, then checklist (contract change) | Checklist reads ticks under its article |
| Headings get ids from their words in the client | The service gives each heading a stable `id` | `headingId()` prefers it; reading history records the anchor, not the words |
| A contribution names a version; endorse `{ version }`; decide `{ seenVersion, stamp }` | `{ articleId, baseRevisionId, … }`; `{ revisionId }`; `{ choice, sawRevisionId, note? }`; no new articles | Article carries `revisionId` (additive); a new-article draft is kept and says it cannot be sent yet; a stamp after a decision is a separate endorse |
| Conversation list carries artifacts and file counts | Ids, titles and dates | List names the request's state (`requestState`, additive); the rest is read with the conversation |
| `POST`/`GET` a conversation return it; delete `{ gapsKept }` | `{ conversation }`; delete `{ deleted, sentQuestions, note }` | Unwrapped |
| Rename `PATCH /v1/conversations/:id` | Did not exist | Added (`ask/rename.ts`) |
| Turn events `message {youId}`, `step {step}`, `done {message}`, `error {error}` | `message {messageId}`, `step {id,label,status}`, `done {status, uncertain?}`, `error {code,message,retryable}` | Adapter; on `done` the conversation is read back so the saved reply (sources, card, decline) replaces what streamed |
| `PATCH …/request` takes `detach` | It does not | The "take off the request" button is gone; a file is removed from the conversation instead |
| Confirm returns revision and fingerprint | Returns destination, acting-as, files and the artifact; `409 not_connected` without Basecamp | Taken from the artifact; not connected offers "connect Basecamp" |
| Submit/status `{ outcome }` | `{ filing, artifact }`; `503 filing_disabled` while filing is off | Adapter; filing off says so in words and changes nothing |
| Basecamp `{ connected }`; start `{ redirect }` with no body | `{ status, account? }`; start takes `{ return }` and answers `{ authorizeUrl }` | Adapter |
| Upload answers `{ id, status, error }` | `{ status: 'ready' }`, or 422 with a code | Codes become words; the composer accepts only the service's types (png, jpeg, webp, pdf, plain text) |
| Gap preview flat; send and withdraw return the Gap | Preview `{ digest, payload, sharedDescription, expiredFiles }`; `{ receipt }` | Adapter; receipts show resolution, expected date and the retention note |
| Activity `{ cursor, events [{ sequence }] }` | `{ items, idle, cursor: number }` | The cursor is each event's sequence |

## Remaining gaps after reconciliation

- **Names.** The service names people from its directory (`idk.people`, filled when each person
  signs in). Someone who has not signed in to idk since it was added still shows as "Someone".
- **The request list.** The home page's "not filed yet" line only knows requests whose conversation
  has been opened in this tab; the list carries the state, not the title.
- **Detaching a file from a request** is not in the API.
- **New articles** cannot be contributed by a person (the knowledge lane's documented limit).
- **Uploads with no storage bound** are refused as `rejected`, the same code as a bad file, so the
  composer cannot say storage is the reason; it says both.
- **Escalation evidence** arrives untyped; anything not `{ source, kind, says }` shows as "A source".
- The section owners' names, and anyone else's ownership, are never sent (only the reader's own).

## Remaining gaps (from the first pass)

- ~~No end-to-end run against the real service.~~ Done: web/E2E.md.
- Readers cannot see that someone else flagged an article (no route lists it), so the "a reader
  said this may be out of date" callout shows only through `watch`.
- Upload progress is coarse (reserve, then done): `fetch` has no upload progress.
- Turn steps without a `kind` are mapped in the host (`kindOfStep`), as b3-integration.md §10
  item 1 allows.
- `ALLOWED_HOSTS` in `src/services/content.ts` is still the prototype's placeholder list and must
  match the service's.
- `app.css` still holds the (now unused) `.mockline` and `.proto` rules; the file is unchanged on
  purpose.
- The web package has no ESLint of its own; root ESLint ignores `web/` as it does `prototype/`.
- Sign-in and the Basecamp connection run end to end locally through stand-ins for Auth0 and
  Basecamp's consent screen (scripts/dev/); session expiry was not exercised.
