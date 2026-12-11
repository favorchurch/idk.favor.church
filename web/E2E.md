# web/: end-to-end journeys against the real application

## Access v2.1 verification (2026-12-11)

The local app uses synthetic v2 Rock grants and a fake Basecamp consent and membership
check. The request journey confirms that controls are disabled before connection, connects the
configured account, and then drafts and confirms a request. The new variant journey tests
the visible switcher, a 404 for the hidden variant, the exact Staff and Admins settings,
the Rock role tooltip, and a direct Edit creating a second version on the same variant.
Both journeys run at desktop and emulated phone sizes.

Run 2026-12-10 against the **real B3 application** (`src/service/b3/compose.ts`), composed locally
by `scripts/dev/b3-dev-server.ts`, and the production build of this client (`web/dist`). No model
was called and nothing left the machine.

## What is real and what stands in

| Real | Stand-in (local only, `scripts/dev/`) |
| --- | --- |
| Every route, handler and rule in `src/service/b3/**`: identity sessions and cookies, capability decisions from grant rows, knowledge reads and writes, Ask turns and their stream, drafts, confirmations, the filing refusal, attachments and their scan, gaps, the operator view, own-agent, B3 activity | Rock Auth0 (a page to pick a synthetic person), Rock's person, group and internal-Rock readers (synthetic answers), Basecamp's consent screen (a page that grants a synthetic connection) |
| PostgreSQL schema, roles and row policies: PGlite with the real migrations | The model: a deterministic mock (`scripts/dev/model.ts`), accepted by the gateway only as a mock |
| The built client, served for every non-API address as `vercel.json` does | Storage: in memory, with a type check standing in for a scanner; a second server binds none |
| | Bananabot: two dev routes that call the real control plane (progress, resolve) |

Filing stays **off**, exactly as in a deployment without the filing gate: submitting answers
`503 filing_disabled` and the page says so.

Run it:

```sh
pnpm --dir web run build
PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
AXE_CORE=/path/to/node_modules/axe-core/axe.min.js \
node web/e2e/journeys.mjs
```

This legacy journeys script takes explicit paths to `playwright-core` and `axe-core`; the recorded run used copies already on the machine. The web package now also declares `@playwright/test` and `@axe-core/playwright` for the separate theme suite in `e2e/theme.spec.ts`. Run that suite with `pnpm --dir web run test:e2e`; set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use an installed browser, or install Playwright's Chromium. The journeys run used installed Google Chrome, headless, with `prefers-reduced-motion: reduce`. Its screenshots go to `web/e2e/artifacts/` (git-ignored), with `results.json`.

To click through by hand: `node --experimental-transform-types --no-warnings --import
./scripts/dev/register.mjs scripts/dev/b3-dev-server.ts`, then http://localhost:5199. Sam Sample
(staff, owns "requests"), Rae Reader (in no group), Oli Operator (`operate`) and Ina Inactive (not an
active Rock person) are the synthetic people.

## Results: 49 of 49 passed

At **1440×900 @1x** and **390×844 @3x, touch, mobile** (emulated: this is not proof on a real phone),
each viewport on a fresh service:

| Journey | 1440 | 390 |
| --- | --- | --- |
| Signed out: only the sign-in page, no title, name or count; only `/v1/me` asked | pass | pass |
| Sign in through the sign-in page and land on the address you opened | pass | pass |
| B3 in its corner by default, whole-pixel width, reduced motion on | pass | pass |
| A B3-written article carries the AI line; an unchecked one says "has not checked it" | pass | pass |
| A section link opened cold lands on its heading | pass | pass |
| A link to another article's section lands there | pass | pass |
| Star, "this is useful", a checklist tick and reading history are saved by the service | pass | pass |
| Tree, my knowledge, and search (⌘K) | pass | pass |
| Ask a question; the answer comes from an article and names it as its source | pass | pass |
| Stop a streaming reply part-way; "try again" streams into the same reply | pass | pass |
| A request is drafted with a file, a field edited, Basecamp connected through its consent page, the confirmation names destination, acting-as identity and the file, focus on "keep editing"; submitting says filing is not switched on | pass | pass |
| A file is attached, scanned and sent with a message | pass | pass |
| An unanswered question sent to B3 with a summary; the sheet says Marco may read it; the receipt says deleting the conversation does not take it back | pass | pass |
| Use your own AI: notice, prompt behind a disclosure, version, copied to the clipboard; also offered in an article's request block | pass | pass |
| A non-operator: the operator page is "B3 doesn’t know that page", `/v1/admin/gaps` is 404, no link | pass | pass |
| The operator sees the question without the asker's name and adds an answer | pass | pass |
| B3 gives an expected date, then "not enough evidence"; the receipt shows both | pass | pass |
| Take the question back; the receipt stays, as taken back | pass | pass |
| No errors thrown in the page | pass | pass |
| A person in no group: `/v1/me` 200 with `read-signed-in` only, reads signed-in articles, a staff article is "B3 doesn’t know that page", no composer | pass | pass |
| Not an active Rock person: "B3 can't let you in yet" | pass | pass |
| No storage bound: the upload is refused in words | pass | pass |

**Keyboard only** (1440×900, no pointer): sign in; ask and reach the source link; star and tick with
Space, with a visible focus outline; search with ⌘K and open a hit with Enter; reach "submit to
Basecamp", land on "keep editing", Tab stays inside the confirmation, Escape closes it and focus
returns to "submit to Basecamp". All passed.

## Privacy journeys (2026-12-10, privacy lane): 9 of 9 passed

Desktop only, after the keyboard pass, on the same fresh service. Device protection uses Chrome's
**virtual authenticator** (DevTools protocol `WebAuthn.addVirtualAuthenticator` with `hasPrf`, CTAP
2.1, internal transport, user verification): it is a software passkey inside Chrome 158, not a
real phone, Touch ID, Windows Hello, Safari or iCloud Keychain. If a Chrome offers no PRF
authenticator, the device journeys are recorded as not run, never as passed.

| Journey | 1440 |
| --- | --- |
| The composer says how a message is kept and that Claude may keep it up to 30 days | pass |
| "your privacy": both modes, Claude's 30 days, an empty access log (axe: no violations) | pass |
| The operator's traced read needs a reason (400 without), answers `no-store`, a non-operator gets 404; the person's log says "Favor accessed “…” on …: reason" | pass |
| Turning device protection on says there is no recovery; a passkey with PRF turns it on | pass |
| A new conversation is device-protected: the service returns only ciphertext (no title, no words), the page shows the words | pass |
| A fresh load has no key: "locked on another device, or lost"; the passkey unlocks it (axe: no violations) | pass |
| The operator's traced read of a device conversation gets 409 and nothing; the person's log shows the attempt | pass |
| Turning protection off (a lost passkey) leaves the conversation locked with delete only; new conversations are standard | pass |
| No errors thrown in the page | pass |

Whole run with these: **58 of 58** passed. One earlier run under heavy machine load failed the five
keyboard journeys (the page had not drawn before 60 Tab presses); a rerun passed them unchanged.
Found by running it: the privacy line under the composer failed contrast on the home page's yellow
(ink-2); it is ink now.

## Model journeys (models lane): 4 of 4 passed

On both the 1440×900 desktop and emulated 390×844 phone, a non-operator gets 404 from the settings
API, sees “B3 doesn’t know that page” at the direct address, and has no Model link in the navigation. An
operator opens Model, saves a synthetic key, sees the empty password field and metadata-only
response, switches live answers on and off, and clears the key. On the phone the journey opens
the sidebar drawer first. The local app never uses the stored key for a model call; its gateway
stays the mock even when the journey arms the switch.

Whole run: **62 of 62 passed**, with 30 axe scans. The four Model scans (empty and on, both sizes)
had no violations. The filing confirmation still reported contrast at both sizes; the Model
lane did not change it.

## Accessibility

**Automated (before the privacy and Model additions):** axe-core 4.14.1, WCAG 2.0, 2.1 and 2.2 A and AA rules, 24 scans of 12 screens at both
sizes (signed out, home, conversation, article, explore, my knowledge, the filing confirmation, the
send-to-B3 sheet, the own-AI sheet, the operator list and question, no access).

Found and fixed in this pass:
- The account button's name ("Your account") did not contain its visible words (2.5.3, on every
  signed-in screen). It is now named by what it shows; the menu keeps "Your account".
- The provenance ledger put `role="status"` on a `<dd>`, which breaks the list (1.3.1). The live
  region is now inside the `<dd>`.

Still reported, both on the filing confirmation only, both from the approved design, not changed:
- `color-contrast`: while the second yes is asked, the disarmed "yes, submit to Basecamp" (it arms
  after a moment, on purpose) and the inert page behind it are below 4.5:1.
- `definition-list`: the request's fields put the edit button beside `<dt>`/`<dd>` inside each row.

**Manual:** the keyboard-only pass above. **Not done:** no screen reader was used (none available
here), no real phone, no colour measurement beyond axe, no Lighthouse.

## Found by running it end to end

- **Cold section links on a phone landed 431 px past the heading** with the real service: the article
  arrives after first paint, its fonts load only then, after `document.fonts.ready` had settled, and
  nothing landed again. `coldLanding` now also lands when a font finishes loading (unit-tested).
- **The saved-answer check opens a second transaction while a conversation is being read.** On
  Postgres with a pool that is a second connection per request; on PGlite it deadlocked the whole
  server. The dev server runs such a nested transaction inside the open one
  (`scripts/dev/database.ts`); the service itself is unchanged and the backend lane should know.
- The composer offered types the service refuses (HEIC, GIF, CSV, Word, Excel); it now offers the
  service's list.
- A request confirmed without a Basecamp connection was silently not shown as needing one; it now
  offers "connect Basecamp".
