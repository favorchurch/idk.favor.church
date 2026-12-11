# B3: integration and motion specification

Status: **design pass 3, 2026-12-10, gold-stamped by the founder on 2026-12-10.** It describes what
the prototype in `prototype/` does today and what the real application should do. Where the two
differ, it says so. Section 10 is what is still open.

B3 is Astra's character. This document never changes it. Read Astra's guide first: `README.md` in
[`favorchurch/b3-pet`](https://github.com/favorchurch/b3-pet) at commit
`ad0b298a412a330d52017b94daf1cdc049b00c07`.

## What changed in this pass

| Before | Now |
|---|---|
| B3 at three times size on the ask and knowledge bands, on the composer, beside state messages, and in the article corner | **One place: the lower-right corner, at 96 px, on every page** |
| B3 was the working indicator in a conversation | The conversation has its own working line. B3 follows your turn from the corner |
| "Ask B3"; replies carried B3's stripe | **You talk to B3**, which is also the steward of the knowledge base |
| B3 read along while you scrolled | Removed. Reading is a work pose, and nothing was being read |
| A person published; B3 drafted | B3 works on its own within its scope, and its real work is what moves it |

## 1. What is used, and from where

| Thing | Source | In this repository |
|---|---|---|
| The sprite renderer | `b3-pet` `site/art.js` at `ad0b298` | `prototype/public/b3/art.js`, byte-identical |
| The `<b3-pet>` element | `b3-pet` `site/pet.js` at `ad0b298` | `prototype/public/b3/pet.js`, byte-identical |
| Hashes and the rule against editing | | `prototype/public/b3/PROVENANCE.md` |
| The host wrapper (ours) | | `prototype/src/components/B3.tsx` |
| The corner (ours) | | `prototype/src/components/Dock.tsx` |
| What a page tells the corner (ours) | | `prototype/src/store/layout.ts` |
| The stand-in activity stream (mock) | | `prototype/src/services/activity.ts` |
| The stand-in for Bananabot's checks (mock) | | `prototype/src/services/steward.ts` |

The two files are served as same-origin ES modules from `/b3/` and are not bundled, so they stay
identical to Astra's. The production frontend should depend on `favorchurch/b3-pet` at a pinned
commit instead of carrying a copy. Nothing of Astra's playground is used.

## 2. Who is who

| Name | What it is | Where it shows |
|---|---|---|
| **B3** | The product, and the assistant a person talks to | The wordmark, the working line, every reply |
| **B3** | The character, and the steward of the shared knowledge base | The corner, the pajama stripe, the "Written" and "Checked" rows of an article |
| **Bananabot** | B3's operational identity, `bananabot@favor.church` | "How B3 works", and wherever an account is the honest answer |

Two identities act in this product and they never borrow from each other. A request is filed by the
**person**, under their own Basecamp connection, after their explicit yes. Knowledge is written,
checked and published by **Bananabot**, within its authorized scope. Bananabot's ability to do
knowledge work gives it no authority to file anything for anyone, and the interface never shows B3
doing so. Nothing in this design touches, configures or signs in as Bananabot.

## 3. The pajama stripe

One mark means "B3's knowledge work": a jade and mint stripe, taken from the sprite's pajamas
(`#70B7A1`, `#A4D9BA`). It is the `Stripe` component in `prototype/src/components/ui.tsx`.

| Stripe | Means | Used on |
|---|---|---|
| Still | B3 wrote, checked or keeps this | An article's Written and Checked rows, history rows, the "checked" tag on a source line in a conversation |
| Moving, with an outline | B3 is working right now | The corner caption, the Checked row of an article being checked, a correction being checked, the minimized tab |

The stripe drifts one period every half second in six steps, which is B3's own 12 frames a second.
A moving stripe always has words beside it and an outline around it, so the state never depends on
motion or colour alone. With reduced motion on, the outline and the words remain and the drift stops.

The stripe is not used on a person's request. What B3 filled in there is tagged "B3 suggested" in
ink.

## 4. Two kinds of movement

This is the rule that keeps B3 honest.

| | **Work** | **Presence** |
|---|---|---|
| Comes from | An authorized activity event, through `applyActivity` | The page, through `play` and `react` |
| Poses | type, write, research, read, think, check, party, confused | idle, hatch, hello, sleep |
| Text equivalent | Always | Never |
| Announced to a screen reader | Yes, once per change, politely | Never |
| Can it be simulated in the prototype | Yes, and it is labelled "simulated" | Not applicable: it is local and real |

Presence is what makes the corner feel lived in:

- **Hatch.** Once per browser, the first time someone opens B3. About 2.5 seconds.
- **Hello.** One wave when you arrive, once a visit. Tapping or pressing B3 waves for 1.8 seconds.
- **Resting.** After two minutes with no scroll, pointer or key, B3 sleeps. The next input wakes it
  with a wave.

Presence never uses a work pose. A pose that means work appears only when an event says work is
happening. Work always wins: while an activity is in effect, presence is suppressed.

One exception is not presence and not work: a **state** page may ask B3 to hold a pose. "B3 doesn't know that
page" asks for unsure, and the sign-in page for hello. No caption, no stripe.

## 5. Where work events come from

There are two streams. A page listens to exactly one.

| Stream | Context | What it carries | Who may receive it |
|---|---|---|---|
| **Your own turn** | `conversation:{id}` | The steps of the reply B3 is writing for you | The owner of that conversation, and nobody else |
| **Bananabot's stewardship** | `article:{slug}` | Checks, revisions and publications of an article | Anyone who may read that article |

Elsewhere (a new conversation, knowledge, settings) B3 has no stream and only keeps company.

### Your own turn

The conversation has its own working indicator: the line `B3...` with the step in words. That
line is the text equivalent, so the corner shows no caption in a conversation. B3 follows the turn:

| The service reports | Kind sent to B3 | Pose |
|---|---|---|
| Deciding whether this is for Tech | `reasoning` | think |
| Reading a template, an article or your answer | `reading` | read |
| Searching the articles you may read | `researching` | research |
| Filling in the request, or writing the reply | `drafting` | type |
| Checking the draft against the template | `verifying` | check |
| A verified Basecamp receipt | `published` | party |
| No answer found | `uncertain` | confused |

This mapping is a **proposal**. The service in PR #43 reports steps as `activity` events with a
label and a status, and has no kind. Opus needs to add a kind to each step, or keep a small mapping
table in the host adapter. These events are about one person's private conversation. They must be
delivered on that person's own session and never fanned out.

### Bananabot's stewardship

When Bananabot works on an article the reader has open, B3 shows it, with a caption beside it. The
article's own "Checked" row says the same words, from the same event, so the two can never
disagree, and nothing is inserted above the text being read:

| Bananabot is | Kind | Caption |
|---|---|---|
| Reading the article's sources | `reading` | B3 is reading the sources |
| Comparing the article with them | `verifying` | B3 is checking a source |
| Revising the article | `revising` | B3 is revising a draft |
| Finished, and the new version is live | `published` | An update was just published |
| Stopping for a person | `uncertain` | B3 is not sure about something |

`published` is sent only after the new version is really in front of readers, with a short expiry.

### What changed in pass 3

The founder's direction: B3 is enabled and visible by default on desktop **and** on mobile, in the
lower-right corner, and is not removed from small screens to simplify them.

| Pass 2 | Pass 3 |
|---|---|
| B3 stood only with 1040 px of main area. At a common laptop width with the sidebar open, and on every phone, it was a tab | **B3 stands on every screen.** The gutter starts at 880 px. Below that B3 stands at its compact size |
| On a phone, a 46 px shelf held a tab, and B3 itself appeared only when the tab was tapped | Compact B3 in the corner, or on the composer's edge. The shelf and the "peek" are gone |
| The tab was the default on small screens | The tab appears only when the person minimizes B3 |
| Nothing about the keyboard | B3 is not shown while an on-screen keyboard is up |

## 6. The corner

B3 is in the lower-right corner on every page and every screen size, by default. The only things
that take it away are the person minimizing it, and an on-screen keyboard.

**Size.** B3 is drawn on a 96 by 94 grid and is only ever shown at a whole number of device pixels
per sprite pixel, so Astra's art stays exact.

| Screen | Full | Compact |
|---|---|---|
| 1x | 96 px | 96 px (there is no smaller exact size) |
| 2x | 96 px | 48 px |
| 3x | 96 px | 64 px |

The rule is `compactWidth` in `prototype/src/app/b3size.ts`, with a test: the smallest exact width
that is at least 44 CSS px. `<b3-pet>` is unmodified. Only its width is set.

**Where it stands.**

| Situation | B3 is |
|---|---|
| The main area is at least 880 px wide, clear of any request panel | Standing free at 96 px, 20 px from the right and 14 px from the bottom. Pages keep a 116 px gutter for it, so it never stands on content |
| Narrower than that: a phone, a small window, a conversation with its request open beside it | Standing at its compact size in a white tile (2 px ink border, 18 px corners), 12 px from the corner and inside the safe-area insets. Every page ends with room for it |
| A conversation, without a gutter | The tile stands on the top rule of the composer's dock, at its right end. It is part of the dock, so it moves with the composer and can never drift onto it. The thread leaves room above the dock, so the last message clears it |
| Reading an article on a phone | The tile keeps the bottom right. The article's own tools are an ink bar at the bottom left ("on this page", star, "ask B3"). The article ends with room for both |
| An on-screen keyboard is up | Not shown. The screen is too short to share. B3 returns when the keyboard closes. Detected from the visual viewport, and from a focused text field on a touch screen. `?typing=1` shows the state at any width |
| Minimized by the person | A small tab with the stripe and "B3", in the same place, so nothing moves. The choice is remembered. The stripe still moves when work is happening |
| A request is being confirmed | Stepped back with everything else |
| A dialog, the search, the drawer or the request sheet is open | Underneath it, like the rest of the page |

Why a tile on small screens: a fixed sprite with a transparent ground would put B3's pixels on top
of whatever line of text scrolls under it. The tile gives it an edge, so content is plainly behind
it, the way it is behind any floating control. Where there is a gutter, B3 needs no tile and
stands free.

**Controls.**

- With a gutter: **pause** and **minimize** sit beside B3 and appear on hover and on keyboard focus.
- Compact: one button inside the tile's top left corner, in the part of the sprite B3 leaves
  empty (24 px to look at, and the touch target grows inward over the tile, never outward over
  the page), opens a menu: pause or resume
  B3's motion, minimize B3, and "What B3 does". There is no hover on a phone, so nothing is hidden
  behind one.
- Tapping B3 itself still says hello: that is Astra's own button.
- On a phone article B3 has no tile. It stands in the article's bottom bar, at the right, with the
  same options button beside it at 40 px. The bar is its ground, so nothing scrolls under it. The
  page hands B3 a slot (`setCorner({ slot })`) exactly as a conversation's composer does.
- Both settings are also in "what B3 knows about you", and pause is in the account menu.
- Minimizing moves focus to the tab, and restoring moves it back, so a keyboard user is never
  dropped at the top of the page.

The page tells the corner what it needs (`store/layout.ts`): which stream to listen to, how much
of the right edge a request panel takes, and, in a conversation, the dock B3 stands on.

## 7. The activity contract, as the host uses it

Unchanged from Astra's guide. The host forwards four fields and nothing else:

```json
{ "version": 1, "sequence": 17, "kind": "verifying", "expiresAt": 1765267200000 }
```

| Responsibility | Real application | Prototype |
|---|---|---|
| Authenticate the worker | Backend | Not built |
| Authorize the viewer for the work | Backend, before selecting an activity | `simulate(…, viewerMaySee)` drops it |
| Keep a conversation's events to its owner | Backend, per session | The conversation page is only reachable by its owner |
| Choose one activity for this viewer and context | Backend | One at a time |
| Strictly increasing sequence | Backend, per subscription | A counter |
| Heartbeats with fresh sequence numbers | Backend | Every 10 s, 15 s expiry |
| Expire to idle | Component, at expiry or 30 s | Same; the wrapper tracks it |
| Reset on navigation, sign-out, stream loss | Host | The wrapper calls `reset()` on unmount and context change |
| A text equivalent | Host | `CAPTION` in `activity.ts`, or the conversation's working line |

**Captions never carry content.** They are one fixed sentence per kind. No title, source, prompt,
person or count ever reaches the browser through this channel.

**Restricted work is invisible.** If Bananabot is working on something the viewer may not see, the
backend sends nothing. The companion does not switch to a vaguer pose; it stays in its ordinary
idle. A viewer cannot tell "nothing is happening" from "something is happening that I may not see".
The prototype controls demonstrate this.

**Another person's conversation is invisible.** There is no context a second person can subscribe
to for someone else's turn.

## 8. Motion language

The interface moves like print. B3 is where the life is.

| Motion | What it explains | Timing |
|---|---|---|
| Colour and state changes | Hover, press, selection | 160 ms, `cubic-bezier(0.2, 0.7, 0.2, 1)` (Favor's curve) |
| The request arrives | A request now exists beside this conversation | 240 ms; below 1100 px it slides in from the right, opaque, over 240 ms |
| Highlighter wash | This field is new or just changed | 1.5 s, fading from yellow |
| Stepping back | A request is being confirmed or filed | 240 ms, to 32% opacity |
| The stamp | A person stamped this version | 240 ms, lands rotated 8 degrees |
| Overlays | Search, a confirmation, the drawer, a menu | 200 to 220 ms |
| Page change | Continuity between pages | 180 ms cross-fade |
| `B3...` | B3 is working on your turn | 1.2 s, stepped, only while true |
| The stripe | B3 is working | 0.5 s per period, 6 steps, only while true |
| B3 | Sections 4 and 5 | 12 frames a second, Astra's |

What the interface does not do: bounce, spring, slide sections in as you scroll, or move anything
that is not explaining a change. The first pass's title "register" animation was removed.

### Reduced motion

With `prefers-reduced-motion: reduce`:

- B3 shows Astra's representative still frame for each state, so the state is still visible.
- The stripe stops drifting and the working periods stand still. Their words remain.
- The request panel, overlays, the stamp and the page change do not travel.
- A newly filled request field still holds its highlighter wash and lets it go. The wash is colour, not travel.
- Stepping back still happens. It is a state, not a flourish.

The independent motion review of this pass, and what it found, is in
[docs/design/critique.md](critique.md).

## 9. Accessibility

- B3 is a real button named "Say hello to B3". It is reachable by keyboard and has a visible focus
  ring (Astra's).
- Work has a text equivalent in a polite live region: the caption, or the conversation's working
  line. Presence is never announced.
- Pause and minimize have names, work by keyboard and by touch, and are reachable without
  hovering. On a small screen they are one tap away, in a menu with a 44 px target.
- B3 never covers a control: the reading bar, the composer and the send button each keep their own
  place, and B3 leaves while the keyboard is up.
- Nothing about B3 is needed to use the product. Every state B3 shows is also said in words.

## 10. Open for decision

1. Whether a step in the conversation carries an activity kind from the service, or is mapped in
   the host.
2. Whether pause and minimize are remembered per browser (as now) or per person in Rock.
3. A dark theme for when Rock embeds B3 in dark mode. B3's sprite has a light ground line and has
   not been checked on a dark ground.
4. How Bananabot's real worker emits stewardship events, and which of its jobs count as "working on
   this article". Opus and whoever onboards Bananabot decide.
5. On a 1x screen without a gutter (a small desktop window) compact B3 is 96 px, because no
   smaller exact size exists. A person there can minimize it. Whether a 1x compact size is wanted
   is Astra's call: it would need a smaller sprite, not a scaled one.
6. Inside Rock's own frame on a phone, whether Rock's chrome leaves the corner free.
