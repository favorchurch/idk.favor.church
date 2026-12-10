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

## API assumptions the backend lanes must match

All are in `src/api/types.ts`, built from contract types. Anything settled moves into
`src/contract/idk.ts` and out of that file.

- **`GET /v1/me`** returns `owns: string[]` (sections the person owns) as well as `person`,
  `capabilities`, `audiences`. Tier is read from `audiences`; `request` → may file, `contribute` →
  may write, `endorse`/`decide-escalation` → `owns` applies.
- **Article ids.** Summaries and articles carry an opaque `id`. `/v1/me/knowledge` keys stars,
  reading and useful answers by that id; `/v1/me/stars/:articleId` etc. take it. B3's person id is
  `b3` (the AI line keys on it).
- **People.** Lists and articles carry `people: { id, name, role?, isBot?, account? }[]` for every
  id they name (writer, publisher, stamper, history). An id not named shows as "Someone".
- **`/v1/knowledge/index`** → `{ articles: ArticleSummary[] }`, where a summary is an Article
  without `blocks`, `sources`, `history`, `previous`, `keywords`, `answer`, `related`,
  `startsRequest`, plus `id` and `firstPublishedAt`.
- **`/v1/knowledge/tree`** → `{ categories, campuses }`; sections carry `slug`, `blurb`, `subs`,
  and `owners`. **`/paths`** → `{ paths: { id, name, blurb, slugs }[] }`.
  **`/changes`** → `{ changes: { slug, entry }[], people }`, `entry.by` null when hidden.
  **`/search`** → `{ hits: ArticleSummary[] }`.
- **Articles** include `history` already redacted for flags, and `related` filtered.
- **`/v1/me/knowledge`** → `{ stars, reading, ticks, useful, contributions, gaps, signals? }`.
  **`/v1/me/preferences`** also takes and returns `dismissed` and `signalsOff`.
- **Conversations.** `GET /v1/conversations` → `{ conversations: ConversationItem[] }` (a
  Conversation without `messages`/`busy`, plus `files: { kept, expired }`), hiding empty ones.
  `POST` takes `{ title }` and returns the Conversation. Renaming is assumed as `PATCH
  /v1/conversations/:id { title }` (not in the route map).
- **Turn stream events** (JSON in `data`): `message {youId, replyId, attachments?}`,
  `delta {replyId, text}` (appended), `step {replyId, step, kind?}` (a step replaces one with the
  same id), `artifact {replyId, artifact}`, `sources {replyId, sources, help?}`,
  `done {replyId, message, artifact?}` (the final message replaces the reply),
  `error {replyId?, error, message?}`. A stopped reply ends with `done` and `message.stopped`.
  Retry streams the same events into the same `replyId`.
- **The request.** The Artifact carries a `fingerprint`, sent back on confirm and submit. `PATCH
  …/request` takes `{ revision, fields, detach? }` and returns the Artifact; 409 when stale.
  Confirm returns `{ revision, fingerprint, destination, actingAs, files }`. Submit and status
  return `{ outcome: 'filed' | 'uncertain' | 'refused', artifact }`; a refusal for a lost
  connection uses `error: 'basecamp_disconnected'`.
- **Basecamp.** `GET /v1/connections/basecamp` → `{ connected }`; `POST …/start` → `{ redirect }`.
- **Attachments.** Reserve returns `{ id, uploadUrl, keptUntil }`; a same-origin `uploadUrl` is
  PUT to directly, anything else falls back to `/v1/attachments/:id/content`. The PUT answers
  `{ id, status, keptUntil?, error? }` after scanning. `keptUntil` may be a date or an instant.
- **Gaps.** Preview → `{ digest, from, shared, summary?, messages?, files }`; send → the Gap, and
  the receipt message appears in the conversation; withdraw → the Gap.
- **B3 activity.** `GET /v1/b3/activity?after=cursor` → `{ cursor, events: { articleId, slug?,
  sequence, kind, expiresAt }[] }`.
- **Escalations.** `GET` → `{ escalations }`; decide takes `{ choice, note, stamp, seenVersion }`
  and returns `{ escalation }`; 409 when the article moved on. Endorse takes `{ version }`.

## Remaining gaps

- No end-to-end run against the real service: the backend lanes had committed nothing when this
  was built. Every route above is exercised only against the fake.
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
- Sign-in, Basecamp connection and session expiry depend on the identity lane's routes, which are
  not built.
