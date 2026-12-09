# B3: integration and motion specification

Status: **initial design approved by the founder on 2026-12-09; gold stamp not issued.** The motion
in section 8 has not been independently reviewed
([issue 47](https://github.com/favorchurch/request-intelligence/issues/47)), and section 10 is still
open. It describes what the prototype in `prototype/` does today and what the real application
should do. Where the two differ, it says so.

B3 is Astra's character. This document never changes it. Read Astra's guide first: `README.md` in the
`b3-pet` repository at commit `ad0b298a412a330d52017b94daf1cdc049b00c07`.

## 1. What is used, and from where

| Thing | Source | In this repository |
|---|---|---|
| The sprite renderer | `b3-pet` `site/art.js` at `ad0b298` | `prototype/public/b3/art.js`, byte-identical |
| The `<b3-pet>` element | `b3-pet` `site/pet.js` at `ad0b298` | `prototype/public/b3/pet.js`, byte-identical |
| Hashes and the rule against editing | | `prototype/public/b3/PROVENANCE.md` |
| The host wrapper (new, ours) | | `prototype/src/components/B3.tsx` |
| The article corner (new, ours) | | `prototype/src/components/B3Dock.tsx` |
| The stand-in activity stream (new, mock) | | `prototype/src/services/activity.ts` |

The two files are served as same-origin ES modules from `/b3/` and are not bundled, so they stay
identical to Astra's. The same commit is published at `favorchurch/b3-pet` (private). The production
frontend should depend on that repository at a pinned commit instead of carrying a copy.

Nothing of the playground is used: the meadow, the field guide and the studio controls belong to it.

## 2. Who B3 is in the product

| Name | What it is | Where it shows |
|---|---|---|
| **B3** | The character and knowledge worker | The companion, bylines, the pajama stripe |
| **Bananabot** | B3's organizational account, `bananabot@favor.church` | The footer, article history, "how idk works" |
| **idk.favor.church** | The product | The wordmark `idk.` |
| **IDK Rock** | The request capability, provisionally named | Not shown as a name in the interface yet |

The interface says "B3" wherever a person would look for who did something, and names the Bananabot
account only where an account is the honest answer: the history page and the footer. Nothing in this
design touches, configures or signs in as Bananabot.

## 3. The pajama stripe

One mark means "B3": a jade and mint stripe, taken from the sprite's pajamas (`#70B7A1`, `#A4D9BA`).
It is the `Stripe` component in `prototype/src/components/ui.tsx`.

| Stripe | Means | Used on |
|---|---|---|
| Still | B3 wrote or suggested this | Bylines, "B3 suggested" on a request field, history rows |
| Moving, with an outline | B3 is working right now | The reply being written, a step in progress, the article caption, "Filing in Basecamp" |

The stripe drifts one period every half second in six steps, which is B3's own 12 frames a second.
A moving stripe always has words beside it and an outline around it, so the state never depends on
motion or colour alone. With reduced motion on, the outline and the words remain and the drift stops.

The stripe is never decoration. If B3 did not do it, there is no stripe.

## 4. Two kinds of movement

This is the rule that keeps B3 honest.

| | **Work** | **Presence** |
|---|---|---|
| Comes from | The activity stream, through `applyActivity` | The page, through `play` and `react` |
| Poses | type, write, research, read, think, check, party, confused | idle, hatch, hello, sleep, and reading along |
| Caption | Always, as text | Never |
| Stripe | Moving | None |
| Announced to a screen reader | Yes, once per change, politely | Never |
| Can it be simulated in the prototype | Yes, and it is labelled "simulated" | Not applicable: it is local and real |

Presence is what makes the page feel lived in while someone is only reading:

- **Hatch.** Once per browser, the first time someone opens the ask page. About 2.5 seconds.
- **Reading along.** While the reader scrolls an article, B3 reads. It settles to idle 2.6 seconds
  after the scrolling stops.
- **Dozing.** After two minutes with no scroll, pointer or key, B3 sleeps. The next input wakes it
  with a wave.
- **Hello.** Tapping or pressing B3 waves for 1.8 seconds, then returns to whatever it was doing.

Work always wins. While an activity is in effect, presence is suppressed, so a real "B3 is checking
a source" is never overwritten by reading along.

## 5. The twelve behaviours

| Behaviour | Activity kind | When |
|---|---|---|
| Idle | `idle`, or any expired activity | Nothing to report |
| Hatch | local | First visit to the ask page |
| Research | `researching` | Looking through articles or sources |
| Reading | `reading`, and local | Reading a source; reading along while you scroll |
| Thinking | `reasoning` | Deciding what kind of request or answer this is |
| Typing | `drafting` | Writing a reply, a draft or new article text |
| Writing | `revising` | Revising something that exists |
| Fact-check | `verifying` | Checking a draft against a template or sources |
| Celebrate | `published` | Only after a confirmed publication or a confirmed filing |
| Unsure | `uncertain` | No reviewed answer exists; also the not-found page |
| Hello | local | You tapped B3, or came back after it dozed |
| Sleeping | local | The page has been still for two minutes |

All twelve are live on the design stage at `/design`.

## 6. Where B3 lives

| Surface | Size | Place | Role |
|---|---|---|---|
| Ask landing, desktop | 288 px (3x) | Standing on the yellow band's bottom edge, right | Greets; hatches on first visit |
| Ask landing, 900 px and under | 192 px (2x) | Same | |
| Ask landing, phone | 96 px (1x) | Right end of the band's bottom edge | |
| Conversation, desktop | 192 px (2x) | Standing on the composer's top right corner | **The working indicator** |
| Conversation, under 1100 px | 96 px | Same | |
| Knowledge index | 288 px, stepping down like the ask landing | Standing on the blue band's bottom edge | Company: idle. Unsure when a search finds nothing, which is a state and not work |
| Article | 96 px | Lower right corner, fixed | The companion |
| Article, phone | a tab | Lower right corner | Opens to the companion when tapped |
| Not found, sign-in | 192 or 288 px | Beside the message | Holds one pose |

**Whole multiples only.** B3 renders at 96, 192 or 288 CSS pixels wide, never between. The layout's
spacing uses multiples of 4 px for the same reason: one module.

### The article corner

- A 96 by 94 px slot, `position: fixed`, 20 px from the right and 16 px from the bottom, plus the
  safe-area insets.
- The reading column is at most 68 characters wide and sits left of it. The article's footer keeps
  120 px of space at the bottom so the last lines are never under B3.
- Two controls sit beside B3 and appear on hover, on keyboard focus, and always on touch screens:
  **pause motion** and **minimize**. Both are real buttons with names.
- Minimized, B3 is a small tab showing the stripe and "B3". The tab's stripe still moves when work
  is happening, so a minimized B3 still tells the truth. The choice is remembered.
- On a phone the corner belongs to the text. B3 starts as the tab, and the tab has a shelf of its
  own: a 48 px paper strip fixed to the bottom of the screen, with the work caption at its left when
  there is one. Text ends at the shelf's edge and never runs under the tab.
- Pause is also in the account menu. It sets the element's `paused` attribute, which shows Astra's
  representative still frame.

### In the conversation

B3 stands on the composer and is the only working indicator. A turn's steps drive the poses:

| The service reports | Kind sent to B3 |
|---|---|
| Deciding whether this is for Tech | `reasoning` |
| Reading a template or an answer | `reading` |
| Searching the articles the viewer can see | `researching` |
| Filling in or writing | `drafting` |
| Checking the draft against the template | `verifying` |
| A verified Basecamp receipt | `published` |
| No reviewed answer found | `uncertain` |

This mapping is a **proposal**. The service in PR #43 reports steps as `activity` events with a
label and a status, and has no kind. Opus needs to add a kind to each step, or keep a small
mapping table in the host adapter.

## 7. The activity contract, as the host uses it

Unchanged from Astra's guide. The host forwards four fields and nothing else:

```json
{ "version": 1, "sequence": 17, "kind": "verifying", "expiresAt": 1765267200000 }
```

What the host is responsible for, and what the prototype does about it:

| Responsibility | Real application | Prototype |
|---|---|---|
| Authenticate the worker | Backend | Not built |
| Authorize the reader for the work | Backend, before selecting an activity | `simulate(…, viewerMaySee)` drops it |
| Choose one activity for this viewer and context | Backend | One at a time |
| Strictly increasing sequence | Backend, per subscription | A counter |
| Heartbeats with fresh sequence numbers | Backend | Every 10 s, 15 s expiry |
| Expire to idle | Component, at expiry or 30 s | Same; the wrapper tracks it |
| Reset on navigation, sign-out, stream loss | Host | The wrapper calls `reset()` on unmount and context change |
| A text equivalent | Host | `CAPTION` in `activity.ts` |

**Captions never carry content.** They are one fixed sentence per kind ("B3 is checking a source").
No title, source, prompt, person or count ever reaches the browser through this channel.

**Restricted work is invisible.** If B3 is working on something the viewer may not see, the backend
sends nothing. The companion does not switch to a vaguer pose; it stays in its ordinary idle, exactly
as when nothing is happening. A viewer cannot tell "nothing is happening" from "something is
happening that I may not see". The prototype controls demonstrate this: tick "the work is on
something this viewer may not see" and the event is dropped upstream.

**Published is earned.** `published` is sent only after a confirmed publication or a verified
Basecamp receipt, with a short expiry.

## 8. Motion language

The interface moves like print. B3 is where the life is.

| Motion | What it explains | Timing |
|---|---|---|
| Colour and state changes | Hover, press, selection | 160 ms, `cubic-bezier(0.2, 0.7, 0.2, 1)` (Favor's curve) |
| A title settling into register | You are on a new page | 300 ms, 3 steps, once per navigation |
| Page change | Continuity between pages | 180 ms cross-fade (View Transitions where supported) |
| Highlighter wash | This field is new or just changed | 1.5 s, fading from yellow |
| Stepping back | A request is being confirmed or filed | 240 ms, to 32% opacity; the conversation is inert |
| The stamp | A person published | 240 ms, lands rotated 8 degrees |
| The stripe | B3 is working | 0.5 s per period, 6 steps |
| B3 | Everything in sections 4 and 5 | 12 frames a second, Astra's |

What the interface does not do: bounce, spring, slide sections in as you scroll, animate layout, or
move anything that is not explaining a change.

### Reduced motion

With `prefers-reduced-motion: reduce`:

- B3 shows Astra's representative still frame for each state, so the state is still visible.
- The stripe stops drifting. Its outline and its words remain.
- The title, the stamp and the page cross-fade do not travel. The result appears at once.
- Stepping back still happens. It is a state, not a flourish.

### Performance

- B3 paints at 12 frames a second on a 96 by 94 canvas, stops when it is off screen or the tab is
  hidden, and stops under pause or reduced motion. This is Astra's behaviour and is not changed.
- Interface motion uses opacity, colour, `text-shadow`, `rotate` and `scale`. Nothing animates
  layout.
- The stage page runs twelve B3s at once on purpose. No product page has more than one.

## 9. Accessibility

- B3 is a real button named "Say hello to B3". It is reachable by keyboard and has a visible focus
  ring (Astra's).
- The caption is the text equivalent of work, in a polite live region. Presence is never announced.
- Pause and minimize have names, work by keyboard, and are also reachable without hovering.
- Nothing about B3 is needed to use the product. Every state B3 shows is also said in words.

## 10. Open for decision

1. Whether B3 reads along while the reader scrolls. It is the main "inhabited" touch. It reuses the
   reading pose, so it is separated from work only by the missing caption and stripe.
2. Whether a step in the conversation should carry an activity kind from the service, or be mapped
   in the host.
3. Whether minimize and pause are remembered per browser (as now) or per person in Rock.
4. A dark theme for when Rock embeds idk in dark mode. B3's sprite has a light ground line and has
   not been checked on a dark ground.
