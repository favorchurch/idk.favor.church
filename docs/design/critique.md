# Critique and refinement results

Status: record of the design reviews. The **third design pass** (2026-12-10, the road to gold) is
first, then the second (the personal assistant), then the first (2026-12-09). The earlier records
are kept because their findings shaped what was kept. One claim in the second pass's record was
wrong and is corrected in place, with a note.

# Third pass, 2026-12-10: the road to gold

## Impeccable: what was found, and the repair

The mission asked for the latest stable canonical Impeccable, starting with `doctor`, and for a
broken installation to be investigated and repaired, not worked around.

| Step | What happened |
|---|---|
| `impeccable doctor`, first run | It could not run as the skill expects. The installed skill was **4.5.0**, with a stray engine binary beside it and reviewer agents from the older version |
| What that means for pass 2 | The second pass's record said 4.13.2 was installed and verified against upstream. On this Mac it was not. That sentence is corrected below |
| Repair | The skill and its agents were replaced with **4.13.2** from `pbakaus/impeccable`, the latest stable release. The stray engine was moved under `~/.impeccable/bin/`. The old installation was kept as a backup until the new one was verified |
| Verify | `impeccable --version`: 4.13.2. `impeccable check`: up to date. `impeccable doctor`: runs and reports |
| Shipped with the repository | On the founder's instruction ("push the tooling"), 4.13.2 is in `.claude/skills/impeccable/` and `.claude/agents/`, commit `9ace792`. `AGENTS.md` names it. `gitleaks` over it: no leaks |
| `doctor`, last run | Two findings, both left on purpose. `design-md-sprawl`: `DESIGN.md` is large enough that Impeccable offers `design-compact`, which needs a person's agreement. `hook-not-installed`: the detector hook is off, and the detector was run by hand. The third, a stale design sidecar, was fixed by refreshing `.impeccable/design.json` from the updated `DESIGN.md` |

## How pass 3 was reviewed

| Step | What happened |
|---|---|
| Direction | Pinned by the founder: a refinement, not a redesign. The contract in `.impeccable/surfaces/prototype-src-main-tsx.md` was extended, not replaced |
| Build | Code-led. No comp, no image generation. Pictures inside articles are drawn stand-ins, labelled |
| Detector | `impeccable detect` over `prototype/src`: **no findings** |
| Verification | Bounded, as Impeccable asks: one batched screenshot round at 1440 by 900 and 390 by 844, one batch of fixes, one confirm round |
| Independent design review | Impeccable's finish reviewer, a separate agent with no access to the build conversation |
| Independent motion review | A separate agent following Impeccable's motion reviewer definition as written. This session could not start that reviewer by name, because its list of agents was read before the repair. The substitution is disclosed here and is the only one |
| Favor Review | For this pass the founder made `/review` optional where the independent critiques return a defensible ship verdict. Its three findings on pass 2 are fixed and pinned by tests |

### What the screenshot rounds caught before any review

| Found | Fixed |
|---|---|
| Explore on a phone scrolled sideways: the kind chips pushed the page to 797px | The finder's row scrolls inside itself, with a fade at its edge |
| A section address answered "B3 doesn't know that page" | Category ids did not match their names. They do now |
| B3's first phone treatment, a soft clearing behind the sprite, looked muddy over text | Replaced by a white tile with an ink border, so content is plainly behind it |
| "New" sat against the last letter of a title | It keeps a space |
| The reading bar's "ask B3" used an up arrow, which reads as "back to top" | A speech mark |
| On a short screen the send-to-B3 sheet's two buttons fell below the fold | They are pinned to the sheet's bottom edge. The detail scrolls |
| The sheet's "What to send" rule was notched by its own legend | The rule sits under the label |

## Independent reviews

Two independent Impeccable reviewers looked at pass 3: a finish reviewer (design) and a motion
reviewer. Each worked from captures in `.impeccable/review/` and the source, not from this
session's opinion of its own work. Each got two rounds, which is Impeccable's limit: a review, then
one verdict pass after the fixes.

**Neither returned a ship verdict.** Both said `disposition: fix` in round 1, and both said
`disposition: fix` again at the verdict pass, because the fix batch broke new things. Those were
fixed too, and checked by this session in fresh captures, but no independent reviewer has seen the
final state. That is why Favor Review was requested on the pull request: the mission waived it only
"when independent critiques return a defensible SHIP verdict", and they did not.

One substitution, disclosed: when round 1 started, this harness had not registered
`impeccable-motion-reviewer`, so the motion review ran in a general agent given that reviewer's
own instructions. The registered reviewer was available by the verdict pass. The same agent was
continued so it could score its own findings.

### Design review, round 1: eight material fixes

| # | Found | Done |
|---|---|---|
| 1 | On a phone B3 covered content: the pick-up text, "not useful", a receipt line, the contents list beside the reading bar | B3's options button moved inside its tile. Row actions keep left on a phone. On a phone article the bottom edge is one bar: tools at the left, B3 seated at the right. The direction contract now says corner and bar |
| 2 | An outline seal with a tick stood beside "No person has stamped it" | No seal for a stamp on an earlier version. Words only |
| 3 | The phone landing was busy again | Questions are one quiet line that scrolls sideways. The pick-up is one line of text, no card |
| 4 | Explore was not prominent from My knowledge: the other tab failed contrast at 4.08:1, and the way in sat about 2,300px down | The other tab is the deeper blue, 6.06:1 as the reviewer measured. The way into Explore, with "53 articles, in 8 categories", heads the side rail |
| 5 | Explore had two near-identical search fields, a heading no bigger than what it headed, no statement of its size, and "serving teams." over "serving teams." | One field. "browse by category." is a step larger. One line says how big it is. The category is now "teams and Sundays" |
| 6 | On a phone article, title, tags, actions, and ledger filled the first screen | The ledger folds to one line that still says all three facts and opens on a tap. Star and ask live in the bar |
| 7 | Picture marks covered what they marked. Three right edges. A comparison column without padding. Callouts hard to tell apart, one off-palette, one titled "Important Important". The B3 tag off its baseline | Marks stand beside their targets on a short line, at a distance that scales with the picture. One 39rem measure. Padding added. Four callout forms. A title that repeats the word is not shown. Tag on the baseline |
| 8 | Two pictures had no stand-in label. `/you` said "2 still with B3" when one was answered. `bananabot@favor.church` is on the real domain | Every picture says "drawn stand-in, not a real screen". The count is only what B3 has not answered. The address stays: it is the identity Marco named for B3 in the mission, not sample data |

### Design review, verdict pass

Seven of eight resolved, one partial, and three regressions from the fix batch:

| Found | Done after the verdict pass |
|---|---|
| A. The phone landing overflowed sideways: the composer lost its right border | The sideways question row was widening its grid. The landing's columns are now sized by the screen. Checked in `mobile.png` |
| B. Explore on a phone set category text at about 30px in two cramped columns | A careless edit had put a font size on the whole directory. It is one column again at its own sizes. Checked in `explore-mobile.png` |
| C. The pick-up line showed on the desktop landing, against the contract | Hidden again while the sidebar is pinned. Checked in `desktop.png` |
| 6, partial. The contents list filled the phone article's first screen, and the folded ledger set "B3" without its stripe | The contents list waits at the end of the body, one tap from the bar. The folded line uses the stripe. Checked in `article-procedure-mobile.png` |

The reviewer's scope: the eight scored fixes and the regressions visible in the captures, not a
fresh review of the whole surface. It could not confirm from any capture what an article with an
earlier stamp looks like unfolded, and it could not verify that `bananabot@favor.church` is the
founder's own choice. The composer above a real on-screen keyboard is still unproven.

Its ceiling notes from round 1, none of them material: My knowledge had no focal point (the first
"keep reading" row is now set larger); blue was thin below the header (reading progress is now
drawn in it); section heads are all one size (left alone); the "highlighter" icon reads as a chat
bubble (left alone).

### Motion review, round 1: three material fixes

| Found | Done |
|---|---|
| Minimizing B3 shortened the page by 126px | The room at the end of a page holds whether B3 stands, is a tab, or is away |
| The compact B3 menu appeared with no entrance | It rises 8px over 200ms on the shared curve, like every overlay |
| A page change ran 250ms, not the documented 180ms | The transition group joined the 180ms rule |

### Motion review, verdict pass

All three resolved, measured in the recaptured reports. One regression:

| Found | Done after the verdict pass |
|---|---|
| Choosing "explore the knowledge base" made the header 68px shorter, so the tab just clicked jumped out from under the pointer | Removing Explore's second search field had removed it from the header. The header now holds the finder's own field on Explore, in the same place and at the same size, so one field remains and nothing moves. The recaptured reports show the header at 246.9px and the tabs at y 226.9 before and after, in both modes |

The reviewer's scope: four interactions (the send-to-B3 sheet, the tab switch, the B3 menu,
minimizing B3) at 1000 by 760, normal and reduced motion. Not covered: exits, restoring B3 from
its tab, pause, the questions disclosure, phone width including the new article bar, the
keyboard-up state, minimizing on a conversation page, the tab switch in the other direction,
hover and focus transitions, interruption, and B3's own sprite.

### What nobody independent has checked

- The final state after the verdict-pass fixes above.
- Three of the six pictures with marks. The printer and both pictures on the components page were
  looked at. The email, roster, and schedule pictures were placed by the same arithmetic and not
  looked at.
- A real phone, a real on-screen keyboard, and a screen reader.

## After the founder's review

Marco reviewed pull request 52 and asked for six changes: more separation and hierarchy on
Explore, with the right part as a sidebar; visual separation for the article itself; "Copy link"
on sections; a simple line that AI work can be wrong; one of star and bookmark, not both; and
"This is useful" or "not useful" as the feedback, so B3 gets a signal. They were made with
Impeccable's `clarify` and `colorize` playbooks.

| Asked | Done |
|---|---|
| Explore: separation and hierarchy, a sidebar | The right part is a pale blue side rail. Each category is a block under its own ink rule, with its article count in blue. "start here" leads, full width, on white. What narrows the list is ruled off from the list. Labels say what they open |
| The article: separation | The body is one white sheet. The ledger, sources, history, and further reading stay on paper around it. A deep blue strip at the top of every Knowledge page says where you are |
| Copy link on sections | On every heading and sub-heading. The link carries nothing of the copier |
| An AI disclaimer | "B3 is AI, so this article can be wrong", under the ledger, with a way to its sources and to tell B3 |
| Star or bookmark | Stars only |
| Useful or not useful | "was this useful?" closes the sheet. B3 gets counts, never names. "Not useful" offers a note |

What the screenshots caught along the way: the short answer turned grey on the white sheet (it is
pale blue now); the blue strip painted over the sidebar (it is clipped to the main area); the
ledger came out narrower than the sheet (they share one column); a category name and its count
did not fit on one line (the count sits under the name).

Checked by this session only: desktop and phone screenshots of Explore, My knowledge, a category,
and an article; "Copy link" and "Not useful" pressed in a capture; 120 tests. A copied section link was also opened cold in a separate headless Chrome. That caught a real
fault: the page reached the section, then fonts arrived and pushed the heading off the top of the
screen. The page now lands once more when fonts and pictures are in, and the heading sits under
the bars (measured on two sections and on the question at the end). Not checked: a real phone, a
screen reader. No independent reviewer has seen these changes.

## Favor Review on commit 7fadffb

Favor Review (request `fr-13cca2e9`, a different model family) read commit `7fadffb` and asked for
changes. It found four things, all in the prototype's code and none in the design:

1. Publishing never ran the article check it promised. Fixed: every publish path runs it.
2. A file sent in a conversation was never given its 30 days. Fixed: they start when it is sent.
3. Trying again after the opening reply stopped part-way read the first message as an answer.
   Fixed: the opening is written again and the draft is kept.
4. The block registry accepted inherited names such as "constructor". Fixed: own names only.

Each fix has a test.

## Favor Review on commit c818f4c

Asked again on `c818f4c` (request `fr-ff0df7a8`), it confirmed nothing further on the four above
and found two more, again in the prototype's code:

5. Files expired only when a saved conversation was restored, so a tab left open past the date
   still offered the file. Fixed: the 30 days are applied while the app is open and at the moment
   of filing, and a draft that loses a file says so and has to be read again.
6. Landing on a section started before the destination page had rendered, so a section with the
   same id on the page being left could be found instead. Fixed: landing waits for the
   destination.

Both have tests.

## Favor Review on commit 3d0a0e2

Asked a third time (request `fr-ad1724a6`), it found four more, in parts of the diff the earlier
passes had not read:

7. A correction could erase an update published while it was being written. Fixed: a correction
   records the version it was written against, and a stale one goes back to its writer.
8. A question sent to B3 was marked answered even when publishing failed. Fixed: it stays with B3
   and the asker is told there is no article yet.
9. Saving a correction removed the closing period from headings. Fixed: headings come back
   exactly as written.
10. A vendored Impeccable agent tells an agent to generate images with a model, against the hard
    limit on model calls. Fixed by a rule in `AGENTS.md`; the vendored file stays identical to
    upstream, as `AGENTS.md` requires.

Three have tests and one is a rule.

## Favor Review on commit c131ce7

Asked a fourth time (request `fr-14aeac6d`), it found four more:

11. An owner could publish an escalated proposal over a newer version. Fixed: the owner is told,
    and nothing is published unless they had the current version on screen.
12. A correction that went back to its writer was still announced as published. Fixed.
13. A question sent just before a reload waited for ever. Fixed: it is picked up on start.
14. B3's work on a question used whoever was signed in when it finished. Fixed: it uses the
    person who asked.

All four have tests. After this pass the services were also searched for the same three kinds of
fault (an outcome announced without checking the result, the signed-in person read after a wait,
work that does not survive a reload) and no more were found.

## Favor Review on commit 903ef9f

Asked a fifth time (request `fr-d924d163`), it found two more and repeated one:

15. With an edited summary, B3's record still held the question as first typed. Fixed: B3 is
    given only what the person confirmed.
16. A streaming reply could overwrite a follow-up from B3 that arrived mid-turn. Fixed: a turn
    writes to its own reply.

It also raised the image-generation point again (number 10). The rule is now in `CLAUDE.md` as
well as `AGENTS.md`. The vendored agent file is still not edited, because `AGENTS.md` keeps the
vendored set identical to upstream. If the founder would rather remove that agent from the
repository, that is a one-line decision.

## Favor Review on commit 4204083

Asked a sixth time (request `fr-a44578bd`), it found three more, all about promises to delete:

17. A question that was taken back kept its words in B3's record. Fixed.
18. A question B3 closed as "not ours" kept its words and file names, after telling the asker
    they were deleted. Fixed.
19. Picture previews were never released, so a deleted or expired file stayed alive in the tab.
    Fixed.

It raised the image-generation point a third time. The rule stands in `AGENTS.md` and
`CLAUDE.md`. Whether to also remove or edit the vendored agent is with the founder.

The review has been asked for a seventh time. Six passes have each read a different part of a
diff of about 48,000 lines and found something new, and none has approved. This record does not
claim the code is clean. It claims that what was found is fixed.

# Second pass, 2026-12-10

## How it was reviewed

> **Correction, added in the third pass.** The paragraph below was wrong about this Mac. The third
> pass began with `impeccable doctor` and found version 4.5.0 installed here, not 4.13.2. Whatever
> was verified against the archive, the second pass was built and reviewed with what was installed.
> Its reviews stand as reviews of the work. The claim about the version does not. The repair is
> recorded at the top of this file.

Built with [Impeccable](https://github.com/pbakaus/impeccable) 4.13.2, the latest stable release
(4.13.4 to 4.13.6 are pre-releases). The installed skill was verified against upstream before use:
the release archive `universal.zip` for `skill-v4.13.2` matches its published SHA-256
(`92cc0f6b…0385`), and the installed files are identical to the archive's, file for file
(`diff -r`, no differences).

| Step | What happened |
|---|---|
| Direction | Pinned by the founder's brief, so there was no direction round and no interview: "Redesign the Ask experience around the familiar interaction patterns of Claude", "B3 should occupy the lower-right corner", "Knowledge: a personal library". The contract is in `.impeccable/surfaces/prototype-src-main-tsx.md` |
| Build | Code-led. No image generation was available, so there was no comp |
| Detector | `impeccable detect` over `prototype/src`: **no findings** |
| First viewport | `impeccable first-viewport` at 1440 by 900 and 390 by 844: every check passes |
| Independent design review | Impeccable's finish reviewer, a separate agent with no access to the build conversation, working only from screenshots, the contract and the code |
| Independent motion review | Impeccable's motion reviewer, a separate agent, working only from captured motion |
| Documentation | Written by the design session from the shipped code, not by Impeccable's documenter. This repository allows sub-agents only where the founder asks for them, and he asked for the two independent reviews |

## The independent design review

Five runs by Impeccable's finish reviewer. Each was a separate agent that saw only screenshots, the
direction contract, the brief and the code.

| Run | Result | What it said |
|---|---|---|
| 1 | Evidence sent back | Six captures predated the last source edits. No findings were issued |
| 2 | Evidence sent back | One capture was framed on the wrong section and one caught B3's tab mid-travel. It also named two real defects visible in valid captures |
| 3 | **Fix**, eight material fixes | The full review, on 37 captures from one build |
| 4 | **Fix**, two regressions | All eight resolved. Two new defects came from the fixes themselves |
| 5 | **Ship** | Both regressions resolved, no new defect in the retaken captures |

### What the evidence rounds caught before any review

| Defect | Fix |
|---|---|
| On a fresh load under 1040px, which is every phone, B3's tab overlapped the composer. Its position was measured once, before the composer's dock had its final height | B3's tab is no longer positioned by measurement. In a conversation it is rendered in a strip of the composer's own dock, in the page's flow |
| Embedded in Rock, the orange "submit to Basecamp" was cut off by the bottom of the window. The request panel ignored the 52px bar above it | The panel's height and offset account for the bar |
| B3's tab travelled across the request panel when the panel opened | The dock no longer animates its position |

### Run 3: eight material fixes

| # | Finding | What was done |
|---|---|---|
| 1 | A conversation opened at its first message, so the newest reply and the request card were cut off by the composer, and the composer's dock had no edge | A conversation opens at its latest message and follows a reply as it arrives, unless you have scrolled up. The dock runs the full width with a 1px rule along its top |
| 2 | The send button at rest was a grey disc, on the first screen anyone sees | With nothing to send it is an ink ring with an ink arrow. With something to send it fills with ink |
| 3 | The composer autofocuses, so a blue focus ring was the loudest edge on the yellow field. Blue is knowledge's colour | The composer's focus is a second 2px ink rule. The blue ring stays on buttons and links |
| 4 | The brief asks for suggestions "with the reason shown and with control". The control was hidden behind the reason line, which did not look like something to open | "not useful" is on every row. The reason line has a chevron. The heading carries a link, "what B3 uses, and how to stop it" |
| 5 | What you typed was in Favor Sans and became Helvetica Neue once sent | The composer's text is set in the reading face at the bubble's size. The placeholder stays in Favor Sans |
| 6 | With the sidebar pinned, the "pick it up" card repeated the sidebar's first line as a third call to action | The card shows only where the sidebar is a drawer: on a phone and inside Rock |
| 7 | Stray edges: a title that jumped 130px between a list and its detail page; a left border on the full-width phone panel; a 70px empty scroll on the phone's first screen; B3's tab overhanging the composer | Task pages keep the list's left edge. The phone panel has no border. The phone's first screen fits. The tab is in flow |
| 8 | The contract's FORM line pinned the experience with quotes from the brief, and not the visual world | The brief's line is quoted there: "Preserve the strongest elements of the approved visual identity while substantially reconsidering the experience." |

### Run 4: two regressions from those fixes

| Finding | What was done |
|---|---|
| Embedded in Rock, while a request was being confirmed, the scrolled conversation showed through the dimmed top bar and collided with the wordmark. Fix 1 scrolls the page to its end; the step back had made the whole bar translucent | The bar's ground stays opaque. Only its contents step back |
| On a phone the new heading link shared a row with "suggested for you." and both wrapped | Under 640px the link drops to its own line |

### The verdict, at its scope

**Ship**, for the eight scored fixes and the two regressions, on the captures listed. It is not a
judgment of the whole surface, and the reviewer said so.

After that verdict, the motion review (below) changed the ledger: its rows now keep one height
whether or not a seal is there, and the "Checked" row says what B3 is doing on one line. Those
changes were checked by the design session in recaptured stills and measured in captured motion.
They were not sent back to the finish reviewer.

### What the design review did not judge

- **The send button filled with ink**, and **a suggestion's reason line opened** with "stop using …"
  inside it. The reviewer saw neither. Both were captured afterwards and checked by the design
  session, not by the reviewer.
- **Hover and keyboard states.**
- **The library below the fold**: starred, bookmarks by section, recently viewed, everything you can
  read. Built, and exercised by hand in the browser, and in no capture the reviewer saw.
- **A real Rock page.** The 1180 by 720 frame is a simulation.
- **Real devices and real staff.** Nobody has used this.
- **Raster provenance of B3's artwork.** Unmodified from `b3-pet` at `ad0b298`; the reviewer did
  not verify that.

## The independent motion review

This closes issue 47. Impeccable's motion reviewer is a separate agent that reads recorded motion
and nothing else. It ran twice from scratch and was brought back twice to re-check.

### How motion was captured

- **Round one:** Impeccable's own `motion-capture` at 1000 by 760, plus screen recordings from
  Chrome for the looping states it cannot capture (a running turn, B3).
- **Rounds two and three:** every frame Chrome's compositor produced, saved with its own timestamp,
  at the size it ships at: 1440 by 900, 1000 by 760, 390 by 844 on a touch profile, and 1180 by 720
  embedded. Each with reduced motion on and off. B3's corner was photographed at twice the pixel
  density, about 20 times a second. Positions of the moving elements were also read in the page on
  every animation frame, so travel is measured, not estimated from pictures.

Twenty-six sequences in the final set. The recordings are working material and are not committed.

### Round one: fix, ten material fixes

| # | Finding | What was done |
|---|---|---|
| 1 | "yes, submit to Basecamp" appeared exactly where "submit to Basecamp" had been, so a double click could be both yeses | The second yes is not armed for 700 ms, and focus lands on "keep editing". When the foot grows, the fields above scroll by the same amount |
| 2 | Opening the drawer jumped the page 52 px, because the top bar unmounted | The bar stays mounted wherever the sidebar is a drawer |
| 3 | Reduced motion removed the highlighter wash on a newly filled field, and with it the only sign that a fact had landed | The wash is colour, not travel. It stays under reduced motion |
| 4 | B3's check inserted a callout above the article and pushed the text down 92 px, then again at publish | The callout is gone. The article's own Checked row says what B3 is doing, on one line |
| 5 | B3's caption sat over "On this page", and its tab over list text | Where B3 stands, pages keep a gutter for it. Elsewhere it is a tab on its own shelf, or in a strip of the composer's dock |
| 6 | Below 1100 px the request rose as a see-through dissolve over the conversation | It is an opaque panel that slides in from the right behind a scrim |
| 7 | The "Stamped" label dropped 31 px when the seal landed | The stamp row keeps one height, with or without a seal |
| 8 | A second new fact could land below the fold of the request | A newly filled field is brought into view, instantly under reduced motion |
| 9 | B3's caption and the article's status disagreed about what B3 was doing | Both read the same event |
| 10 | At 1000 px the request covered the whole screen, against "the conversation makes room" | At that width it is a 440 px panel. It takes the whole screen only on a phone |

### Round two: fix, two new jumps

Nine of the ten were resolved and one partly. The reviewer also found:

| Finding | What was done |
|---|---|
| **A published update moved the article under the reader.** When B3's check ended in a new version, the text below the first paragraph dropped 29 px in one frame, and the seal changed to its outline | The page now holds the version you opened. The Checked row says "B3 published version n just now" with "show the new version". The new text appears when you ask |
| **Minimizing B3 moved the page about 116 px sideways**, because the gutter kept for B3 was released. A regression from fix 5 | The gutter stays wherever there is room for B3, and minimized B3 is a tab in that same gutter |
| On a phone, the second yes: the request is longer than the screen, so its last field is below the fold before and after | Kept as built, on purpose: the rows just above the foot are still the rows just above it. The alternative is the foot covering them |
| Evidence: three recordings predated the last edit, and the screencast had dropped frames mid-slide | Every affected sequence was recorded again, one at a time, with positions read on every frame |
| After an update the Checked row said the sources "still match" | It says "it matches both sources" |

The reviewer said to keep: the single curve and 160 to 240 ms durations with no bounce; the 700 ms
unarmed yes with its pale button; the step back to 32%; the fixed-height ledger rows; the opaque
panel; the top bar staying mounted; every reduced-motion alternative; B3 at 96 px in the corner
only, with work poses only on events, a quiet doze, and still across page changes.

### Round three: ship

The reviewer re-read the recordings twice more. First it confirmed both jumps resolved and sent back
four recordings that were older than the last source edit. Then the whole set was recorded again in
one sequential run from the finished build, 26 sequences, and it returned **ship**: every one of the
ten fixes and both later defects resolved, no material fix remaining.

Measured on the final build:

| What | Measurement |
|---|---|
| The second yes | Not armed at 250 ms, armed by 1600 ms, focus on "keep editing", at 1440, 1000 and 390 px |
| The drawer | 320 px in about 200 ms, decelerating. The top bar and the conversation's header do not move |
| The request below 1101 px | 440 px in about 230 ms at 1000 px wide; the full width in about 230 ms on a phone. Opaque in every frame |
| A seal landing, a check, a published update | The second heading of the article holds its position to the pixel until the reader presses "show the new version" |
| Minimizing B3 | The paragraph, the heading and the scroll position do not change |
| The wash | Solid when a fact lands, faint by 600 ms, gone by 1.5 s. The same under reduced motion |
| A fact landing below the fold | In view within 300 ms; at once under reduced motion |
| Reduced motion | Drawer, panel and seal are placed in one frame. B3 holds one still pose per state and one pose change when it dozes |

Two things came out of the review that were not motion:

- **Focus was dropped when B3 was minimized**, because the button that did it unmounts. Focus now
  goes to the tab, and back to the minimize button when B3 returns. Measured from script, not with a
  real keyboard.
- **On a phone the second yes said "exactly as shown above"** while the request's last field was
  below the fold. It now says "exactly as this request reads". This one line of copy changed after
  the recordings were made.

The verdict covers the scored fixes at the captured sizes. It is not a judgment of every motion in
the product.

### What the motion review did not measure

- A real pointer, including a real double click on the second yes. Clicks and focus were set from
  script.
- Visible focus rings and hover.
- Real devices, a real Rock page, and frame pacing on a slow machine.
- Widths between 1101 and 1440 px with a caption showing, an article on a phone, and layouts with
  no room for B3's gutter.
- The drift of the pajama stripe, which is below what frame comparison resolves.
- Search opening and closing, the return from the step back, and the request closing were recorded
  and not judged.
- The reviewer did not play the videos or open every contact sheet. In round three it worked from
  the measurements and from frames it chose.


---

# First pass, 2026-12-09

Marco approved the first pass as an initial design and did not issue the gold stamp. Motion review
and pruning were left as follow-ups; both are closed by the second pass above.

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
  [Task: independent motion review of the B3 design](https://github.com/favorchurch/b3.favor.church/issues/47).
- **Reduced motion** was checked by hand with the browser's emulation: the title and stripe stop
  travelling, the stripe keeps its outline, and nothing errors.
- **The editor screen** and a sourced answer in conversation have no screenshot in the review set.
- **Accessibility** was designed to WCAG 2.2 AA and not audited. No screen reader was used.

## The reviewer's notes on ambition, and what was done

These were observations, not required fixes.

| Note | Response |
|---|---|
| Every page runs one display size | The "I don't know." no-answer state is now set at the top of the display scale |
| The seal read as an icon, not a stamp | It is 76 px and sits across the byline's rule |
| The knowledge band was half empty | B3 stands on it |
| B3 was faint in the workspace | Twice size on a desktop |
| Colour blocking stops at two bands; review and article pages are paper only | **Left as it is.** Articles are for reading and review is for working. More colour there would cost more than it gives |

## What the reviewer said to keep

"The 'B3' voice set in heavy lowercase Favorvetica on flat paper and yellow, with B3 unmodified at
whole multiples and the ink seal reserved for a person's review."
