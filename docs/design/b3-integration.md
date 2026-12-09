# B3: integration and motion specification

Status: **second design pass, 2026-12-10, waiting for the founder's gold stamp.** It describes what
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
| "Ask B3"; replies carried B3's stripe | **You talk to idk.** B3 is the steward of the knowledge base |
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
| **idk** | The product, and the assistant a person talks to | The wordmark, the working line, every reply |
| **B3** | The character, and the steward of the shared knowledge base | The corner, the pajama stripe, the "Written" and "Checked" rows of an article |
| **Bananabot** | B3's operational identity, `bananabot@favor.church` | "How idk works", and wherever an account is the honest answer |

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

The stripe is not used on a person's request. What idk filled in there is tagged "idk suggested" in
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

- **Hatch.** Once per browser, the first time someone opens idk. About 2.5 seconds.
- **Hello.** One wave when you arrive, once a visit. Tapping or pressing B3 waves for 1.8 seconds.
- **Resting.** After two minutes with no scroll, pointer or key, B3 sleeps. The next input wakes it
  with a wave.

Presence never uses a work pose. A pose that means work appears only when an event says work is
happening. Work always wins: while an activity is in effect, presence is suppressed.

One exception is not presence and not work: a **state** page may ask B3 to hold a pose. "idk that
page" asks for unsure, and the sign-in page for hello. No caption, no stripe.

## 5. Where work events come from

There are two streams. A page listens to exactly one.

| Stream | Context | What it carries | Who may receive it |
|---|---|---|---|
| **Your own turn** | `conversation:{id}` | The steps of the reply idk is writing for you | The owner of that conversation, and nobody else |
| **Bananabot's stewardship** | `article:{slug}` | Checks, revisions and publications of an article | Anyone who may read that article |

Elsewhere (a new conversation, the library, settings) B3 has no stream and only keeps company.

### Your own turn

The conversation has its own working indicator: the line `idk...` with the step in words. That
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

## 6. The corner

- A 96 by 94 px slot, `position: fixed`, 20 px from the right and 14 px from the bottom, plus the
  safe-area insets. Whole multiples only: B3 renders at 96 px here and nowhere between sizes.
- **Pause** and **minimize** sit beside B3 and appear on hover, on keyboard focus, and always on
  touch screens. Both are real buttons with names. Both are also in "what idk knows about you", and
  pause is in the account menu.
- The page tells the corner what it needs (`store/layout.ts`): which stream to listen to, how much
  of the right edge a request panel takes, and, in a conversation, the strip of the composer's dock
  where B3's tab goes.

**B3 stands when the corner is free, and folds into a tab when it is not.**

| Situation | B3 is |
|---|---|
| The main area is at least 1040 px wide, clear of any request panel | Standing, at 96 px |
| Narrower than that, or a request panel leaves less than 1040 px | A tab: the stripe and "B3" |
| A conversation, as a tab | The tab is in a strip of the composer's own dock, in the page's flow, so it cannot drift onto a reply or the composer |
| Anywhere else, as a tab | The tab has a 46 px shelf along the bottom edge, with the caption at its left. Text ends at the shelf |
| Standing | Pages keep a 116 px gutter at the right for it, so it never stands on content |
| Minimized by the person, where there is room to stand | The tab, in the same gutter B3 stood in, so the page does not move. The choice is remembered |
| A request is being confirmed | Stepped back with everything else |

Tapping the tab opens B3 in a small white panel above it, with the same two controls. The tab's
stripe moves when work is happening, so a minimized B3 still tells the truth.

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
| Overlays | Search, a confirmation, the drawer, B3's peek | 200 to 220 ms |
| Page change | Continuity between pages | 180 ms cross-fade |
| `idk...` | idk is working on your turn | 1.2 s, stepped, only while true |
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
- Pause and minimize have names, work by keyboard, and are reachable without hovering.
- Nothing about B3 is needed to use the product. Every state B3 shows is also said in words.

## 10. Open for decision

1. Whether a step in the conversation carries an activity kind from the service, or is mapped in
   the host.
2. Whether pause and minimize are remembered per browser (as now) or per person in Rock.
3. A dark theme for when Rock embeds idk in dark mode. B3's sprite has a light ground line and has
   not been checked on a dark ground.
4. How Bananabot's real worker emits stewardship events, and which of its jobs count as "working on
   this article". Opus and whoever onboards Bananabot decide.
