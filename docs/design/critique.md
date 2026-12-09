# Critique and refinement results

Status: record of the design review on 2026-12-09. Marco approved the initial design the same day
and did not issue the gold stamp. Motion review and pruning are open follow-ups.

## How it was reviewed

The design was built with [Impeccable](https://github.com/pbakaus/impeccable) 4.13.2, the latest
stable release, verified file for file against upstream's `skill-v4.13.2` tag. Its workflow was
followed in order:

| Step | What happened |
|---|---|
| Product interview | Four questions to Marco. Answers are in `PRODUCT.md` and the handover |
| Direction | Seven grounded directions were written, the roll assigned the third (Favor's 2026 campaign print), and six catalog challengers were weighed against it. Marco chose the assigned direction from four options |
| Build | Code-led. No image generation was available, so there was no comp |
| Self-inspection | One batched look at desktop, phone and embedded sizes, one batch of fixes |
| Detector | `impeccable detect` over `prototype/src`: **no findings** |
| First viewport | `impeccable first-viewport` at 1440 and 390 wide: every check passes |
| Independent review | Impeccable's finish reviewer, a separate agent with no access to the build conversation, working only from screenshots and the code |
| Documentation | Impeccable's documenter wrote `DESIGN.md` from the shipped code |

The direction round was answered through a question in the conversation rather than Impeccable's
decision page, because the page cannot open in a remote session. The same four options were shown.

## What the direction kept from the hands it beat

Each challenger that lost gave one discipline to the chosen direction.

| From | Kept |
|---|---|
| A design annual's plate section | One mark reserved for a person's review: the ink seal |
| An orienteering map | Each colour has one job, and B3's layer never edits the reading layer |
| A gridded type specimen | B3 renders only at whole multiples of its pixel grid |
| A streaming title wall | While a request is being confirmed, everything else steps back |
| A black-and-white data field | Template fields at table density, not padded into cards |

One challenger, an airport sign system, was judged competitive: clearer than the chosen direction at
telling someone their next step, but not recognisably Favor, with nowhere for B3 to live. It was
offered to Marco as a full alternative.

## Round one: the evidence was sent back

The reviewer's first answer was **recapture**, not a verdict. Five of nineteen screenshots were
invalid: four showed B3 mid-hatch as an egg, and the "working" screenshot had been taken after the
turn finished. It also saw two real phone bugs in the valid ones. All were fixed before retaking:

- The phone search field collapsed to a sliver.
- Row details ran together on a phone ("updated yesterdayreviewed by…").
- The minimized B3 tab sat on top of a line of body text on a phone. B3 now has a shelf of its own
  there.
- Leaving the ask page mid-hatch replayed the hatch next time.
- After a request was submitted the conversation stayed dimmed.

## Round two: eight material fixes

The full review returned **fix**, with eight items. All eight were applied in one batch and scored
**resolved** on the retaken screenshots.

| # | Finding | What changed |
|---|---|---|
| 1 | **A leak.** The landing listed every conversation to every viewer, so a member without request access saw staff request titles | A conversation now belongs to its owner. Nobody else can list it or open it, and someone else's address answers like one that does not exist |
| 2 | B3 was not visibly working during a turn | Its work pose now holds for the whole step; B3 stands at twice size on the composer on a desktop; steps read in the present ("Reading the template") |
| 3 | Colours were doing more than one job: yellow marked the current page everywhere, and green status pills read as B3's mint | The current page is marked in ink. Status is a white pill with an ink outline, a word and a dot. The green tint is gone from the tokens |
| 4 | A noise filter over the bands shifted both brand colours | Removed. Both bands are the exact brand flats |
| 5 | A small label sat above the request title | "Goes to" and "Filed as" are now the first two rows of the request's table |
| 6 | The headline broke in the middle of its phrase and the band was 625 px tall against a promised 440 | One line on a desktop, breaking only after "know?" on a phone. The band is 470 px and two article rows are above the fold |
| 7 | Before a draft existed the conversation was a centred column, the assistant layout the design set out to refuse, and it jumped when the draft arrived | It holds the page's left margin from the first message |
| 8 | Real-content faults: titles cut mid-phrase, the review diff showing raw markup, an orphaned date on a phone, one misaligned rule | Titles cut at a word with an ellipsis; the diff reads in plain labelled lines; the byline keeps its date together; the rules align |

### One regression, caught by the same review

To fill the empty half of the knowledge band, B3 was placed there holding the reading pose. The
reviewer pointed out that reading is a work pose, and a work pose with no work behind it breaks the
design's own rule. B3 now idles there, and is unsure only when a search finds nothing.

## The verdict, at its scope

The reviewer's final word was **ship**: "All eight material fixes and the one regression are
resolved in the captures." In its own words, that "covers those scored fixes, not the whole
surface".

## Favor Review, the repository's code review

Separate from the design review. Favor Review (Terra) read the pull request and asked for changes
with five warnings, all in the prototype's mock logic. Marco's instruction was to use judgement, as
that reviewer is meticulous. All five were judged worth doing and were fixed in one pass:

| Finding | Fix |
|---|---|
| After a correction was published, B3 kept giving the article's old answer while citing the new review | B3's answer and the search words are now taken from the published text |
| An edit made in the request panel while B3 was working could be overwritten when the turn finished | The turn's result is applied to the draft as it is now, and only to fields still empty |
| A reload during a simulated submission left the request stuck on "submitting" | On reload it returns to "ready for review", to be confirmed again |
| Any reply to B3's questions filled in the same sample facts, even when the person typed something else | Sample facts apply only to the sample answer. To anything else B3 says it is a scripted demo and will not guess |
| Stateful behaviour had no tests | 17 tests in `prototype/tests/`, covering visibility, search, publishing, drafts and conversation ownership |

A second pass over the fixed head raised three more, each small and each against a rule the design
states for itself, so they were fixed too. That was the last fix round.

| Finding | Fix |
|---|---|
| A field edit opened after "submit" could be left unsaved while the final yes was pressed | Opening an edit withdraws the confirmation, and the final button is off while any edit is open |
| The article history showed a reader's flag note and name to every reader | Readers see only that it was flagged. The note and the name stay with editors |
| A reload during a reply left B3 looking like it was still working | The reply is marked stopped and offers "try again" |

The prototype now has 19 tests.

## What the review did not judge

Said plainly, because a score on a fix list is not approval of the whole surface.

- **Motion.** The reviewer works from still screenshots. The title settling, the highlighter wash,
  the stamp, the stripe's drift and B3's animation were checked by hand in a browser, not reviewed
  independently. Impeccable ships a separate motion reviewer. Marco deferred it on 2026-12-09, and
  it is tracked as
  [Task: independent motion review of the idk design](https://github.com/favorchurch/request-intelligence/issues/47).
- **Reduced motion** was checked by hand with the browser's emulation: the title and stripe stop
  travelling, the stripe keeps its outline, and nothing errors.
- **The editor screen** and a sourced answer in conversation have no screenshot in the review set.
- **Accessibility** was designed to WCAG 2.2 AA and not audited. No screen reader was used.

## The reviewer's notes on ambition, and what was done

These were observations, not required fixes.

| Note | Response |
|---|---|
| Every page runs one display size | The "idk." no-answer state is now set at the top of the display scale |
| The seal read as an icon, not a stamp | It is 76 px and sits across the byline's rule |
| The knowledge band was half empty | B3 stands on it |
| B3 was faint in the workspace | Twice size on a desktop |
| Colour blocking stops at two bands; review and article pages are paper only | **Left as it is.** Articles are for reading and review is for working. More colour there would cost more than it gives |

## What the reviewer said to keep

"The 'idk' voice set in heavy lowercase Favorvetica on flat paper and yellow, with B3 unmodified at
whole multiples and the ink seal reserved for a person's review."
