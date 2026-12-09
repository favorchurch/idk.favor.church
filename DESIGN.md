---
name: idk.favor.church
description: Initial design, approved by the founder on 2026-12-09; gold stamp not issued. Favor's 2026 campaign print put to work as a tool for asking, reading and filing.
colors:
  paper: "#fef1e8"
  surface: "#ffffff"
  ink: "#121411"
  ink-2: "#625f59"
  rule: "#ded8d1"
  yellow: "#ffb42a"
  yellow-soft: "#ffe3ae"
  blue: "#007fae"
  blue-text: "#00647f"
  orange: "#f45500"
  orange-deep: "#e65000"
  mint: "#a4d9ba"
  jade: "#70b7a1"
  jade-deep: "#325746"
  mint-soft: "#dff1e5"
  ink-hover: "#2e302b"
  focus: "#005eb8"
  positive: "#34735a"
  warning: "#a65b00"
  warn-bg: "#fdeed3"
  warn-text: "#8a4b00"
  bad: "#a3271f"
  bad-bg: "#fbe5e2"
typography:
  hero:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(3.25rem, 7.4vw, 6rem)"
    fontWeight: 700
    lineHeight: 0.92
    letterSpacing: "-0.035em"
  title-xl:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(3rem, 6.4vw, 5.5rem)"
    fontWeight: 700
    lineHeight: 0.92
    letterSpacing: "-0.03em"
  title-l:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(2.5rem, 4.8vw, 4rem)"
    fontWeight: 700
    lineHeight: 0.96
    letterSpacing: "-0.03em"
  title-m:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.875rem, 3vw, 2.5rem)"
    fontWeight: 700
    lineHeight: 0.96
    letterSpacing: "-0.03em"
  title-s:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.02em"
  article-heading:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.025em"
  lede:
    fontFamily: "Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 400
    lineHeight: 1.45
  reading:
    fontFamily: "Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.65
  body:
    fontFamily: "Favor Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Favor Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.5
  meta:
    fontFamily: "Favor Sans, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
    lineHeight: 1.5
rounded:
  mark: "4px"
  r-s: "6px"
  r-m: "10px"
  r-l: "18px"
  pill: "999px"
spacing:
  s1: "4px"
  s2: "8px"
  s3: "12px"
  s4: "16px"
  s5: "24px"
  s6: "32px"
  s7: "48px"
  s8: "64px"
  s9: "96px"
components:
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-ink-hover:
    backgroundColor: "{colors.ink-hover}"
    textColor: "{colors.paper}"
  button-go:
    backgroundColor: "{colors.orange}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-line:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-line-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "44px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "36px"
  chip-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  status-pill:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.meta}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
  tag:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-2}"
    typography: "{typography.meta}"
    rounded: "{rounded.mark}"
    padding: "1px 7px"
  b3-tag:
    backgroundColor: "{colors.mint-soft}"
    textColor: "{colors.ink}"
    typography: "{typography.meta}"
    rounded: "{rounded.mark}"
    padding: "1px 8px 1px 4px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-m}"
    padding: "10px 12px"
  composer:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-l}"
    padding: "16px 16px 12px 24px"
  send:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    size: "48px"
  nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "40px"
  nav-link-current:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  callout:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-m}"
    padding: "12px 16px"
  message-you:
    backgroundColor: "{colors.yellow-soft}"
    textColor: "{colors.ink}"
    padding: "12px 16px"
---

# Design System: idk.favor.church

> **Status: initial design approved by the founder on 2026-12-09. The gold stamp has not been
> issued.** Two follow-ups are open and may change what is written here:
> [motion review](https://github.com/favorchurch/request-intelligence/issues/47) and
> [pruning](https://github.com/favorchurch/request-intelligence/issues/48). This file records what
> the prototype in `prototype/` ships as of 2026-12-09.
> The values come from `prototype/src/styles/tokens.css`, `base.css` and `app.css`. The design stage
> page (`stage.css`) and the prototype controls are not part of the product and are not recorded as
> system.

## Overview

**Creative North Star: "Campaign print, put to work"**

The system is Favor Church's 2026 print language used as a working tool. The ground is paper, the
type and rules are ink, and the work happens on white surfaces with ink borders. Colour arrives in
full-width bands and in small marks, and each colour does one job, so a person can tell what a thing
is by its colour before reading it.

Asking comes first. The ask page opens on a yellow band with the question, the composer and B3
standing on the band's lower edge. Knowledge opens on a blue band. Below the bands, content is set
as ruled lists and tables. The density is that of a printed schedule: generous at the top of a page,
tight where the work is.

B3 is Astra's character, used unmodified from the `b3-pet` repository at commit `ad0b298`. Its
outline, peel, cheek, mint and jade colours are its own and are not ours to change. How it is
embedded, when it moves and what each pose means is specified in
[docs/design/b3-integration.md](docs/design/b3-integration.md). This file does not repeat that.

The interface moves like print. Colour changes take 160ms on Favor's curve
(`cubic-bezier(0.2, 0.7, 0.2, 1)`). There is no bounce and there are no section entrances. Four
moments are authored: a new page's title settles into register, a new fact gets a highlighter wash,
the screen steps back while a request is confirmed, and a person's review lands as a stamp. With
reduced motion on, the states still change and the travel is dropped.

**Key Characteristics:**
- Paper ground, ink type, white work surfaces with ink borders.
- One job for each colour.
- Lowercase display titles that end in a period.
- Ruled lists and tables for content.
- B3 at whole multiples of its own pixel grid, with the pajama stripe as its mark.
- Flat. Borders and rules carry structure.

## Colors

A warm paper and ink base, three Favor colours used at full strength in one place each, and B3's
two pajama greens.

### Primary
- **Ask Yellow** (`yellow`): asking. It is the ground of the ask band and of the sign-in band, and
  the text selection colour. Text on it is ink.
- **Highlighter** (`yellow-soft`): what you said in a conversation, the wash on a newly filled
  request field, and an added line in a review diff. Derived for this product.

### Secondary
- **Knowledge Blue** (`blue`): the ground of the knowledge band. Text on it is paper, and only at
  display or large sizes (24px and up), because paper on this blue measures 4.08:1.
- **Link Blue** (`blue-text`): the colour of text links on paper and on white. It is Favor's darker
  blue for small text and measures 6.06:1 on paper. Links turn ink on hover.

### Tertiary
- **Commit Orange** (`orange`): the one action that commits. It fills the button that files a
  request and the button that publishes an article. Its label is ink.
- **Commit Orange, pressed** (`orange-deep`): the hover ground of that button. Ink on it measures
  4.86:1.
- **Pajama Mint** (`mint`) and **Jade** (`jade`): B3. Together they make the pajama stripe. They
  come from Astra's sprite.
- **Mint Ground** (`mint-soft`): the ground of a B3 tag. Derived for this product.
- **Jade Outline** (`jade-deep`): the outline on a B3 tag while B3 is working. Derived for this
  product.

### Neutral
- **Paper** (`paper`): the ground of every page, the top bar and the conversation dock. Also the
  text colour on ink and on blue.
- **Surface White** (`surface`): work surfaces. The composer, inputs, the request panel, menus,
  callouts, tags, status pills, and the hover state of a list row.
- **Ink** (`ink`): text, the 2px rules, borders, the everyday button, the send button, and the
  "you are here" state in navigation.
- **Ink Hover** (`ink-hover`): the hover ground of an ink button.
- **Muted Ink** (`ink-2`): secondary text, labels, dates and placeholders. On paper and on white
  only.
- **Rule** (`rule`): the 1px line between rows.
- **Hover Tint** (`color-mix(in srgb, ink 6%, transparent)`): the hover ground of ghost buttons,
  navigation links, icon buttons and menu items.
- **Focus** (`focus`): the focus ring. On the blue band the ring is paper.
- **Positive** (`positive`), **Warning** (`warning`), **Bad** (`bad`): the dot in a status pill.
  Warning is also the border of a warning callout.
- **Warning Ground** (`warn-bg`) and **Bad Ground** (`bad-bg`): the ground of a warning callout,
  and of a removed line in a diff. Text on both is ink.
- **Warning Text** (`warn-text`): the word in a "Needed" tag, on the warning ground. 5.94:1.

### Named Rules
**The One Job Rule.** Each colour has one job. Yellow is asking. Blue is knowledge. Orange is the
action that commits. Mint and jade are B3. Ink is text, rules, the everyday button and where you
are. Before using a colour, name the job. If the job is not on this list, use ink.

**The One Orange Rule.** A view shows at most one orange button, and it is the one that files or
publishes. Every other button is ink, outlined or ghost.

**The Mint Is B3 Rule.** No status, success state or decoration uses a mint or green ground. A
status pill stays white with an ink outline, so a status is never read as B3.

## Typography

**Display Font:** Favorvetica Bold (with Helvetica Neue, Arial)
**Body Font:** Favor Sans (with Helvetica Neue, Arial)
**Reading Font:** Helvetica Neue (with Helvetica, Arial)
**Mono Font:** the system monospace stack (`ui-monospace, SF Mono, Menlo, Consolas`), for code only

**Character:** Favorvetica and Favor Sans are Favor's proprietary faces, self-hosted from
`prototype/public/fonts/`. Titles are heavy, tight and lowercase. The interface is set in Favor
Sans. Long-form reading is set in Helvetica Neue, which is what Favor's own system specifies for
body copy.

### Hierarchy
- **Hero** (700, `clamp(3.25rem, 7.4vw, 6rem)`, 0.92, -0.035em): the one line at the top of the ask
  and sign-in bands.
- **Title XL** (700, `clamp(3rem, 6.4vw, 5.5rem)`, 0.92, -0.03em): a section's own page title, such
  as `knowledge.` The friendly "idk." state sets it at `clamp(4.5rem, 11vw, 6rem)`, the top of the
  display scale.
- **Title L** (700, `clamp(2.5rem, 4.8vw, 4rem)`, 0.96): article and task page titles. Article
  titles hold to 18ch.
- **Title M** (700, `clamp(1.875rem, 3vw, 2.5rem)`, 0.96): section titles on a page, such as
  `fresh from B3.`
- **Title S** (700, 1.5rem, 1.05, -0.02em): small section titles and topic headings.
- **Article heading** (700, 2rem, 1.05, -0.025em): an h2 inside an article.
- **Lede** (400, 1.25rem, 1.45, muted ink, 62ch): the sentence under a title. Reading font.
- **Reading** (400, 1.125rem, 1.65, 68ch): article text. Reading font. B3's replies use the same
  font at 1.0625rem and 1.55.
- **Body** (400, 1rem, 1.5): the interface. Favor Sans. Row titles are bold at 1.1875rem.
- **Label** (700, 0.875rem, muted ink): the heading of a small list, such as "On this page", and
  table column heads. Sentence case.
- **Meta** (700, 0.8125rem): tags, status pills and B3 tags. Secondary text beside it is regular at
  0.9375rem in muted ink.

Dates, table cells and row meta use tabular figures.

### Named Rules
**The Period Rule.** A title is Favorvetica Bold, lowercase, and ends in a period. A question mark
or an exclamation mark also ends it. Proper nouns keep their capitals: `fresh from B3.` The `Title`
component adds the period.

**The Two Voices Rule.** Favor Sans is for things you operate. Helvetica Neue is for things you
read: ledes, articles, what you said, what B3 replied, and the values in a request. Favorvetica is
for titles only.

**The Sentence Case Rule.** Labels, buttons and tags are never uppercase and never letter-spaced.
Buttons and navigation are lowercase. Labels and tags are sentence case.

## Layout

Pages sit in a container 1248px wide at most, with side gutters of `clamp(20px, 4vw, 48px)`. A
sticky paper top bar, 64px tall with a 2px ink rule under it, holds the `idk.` wordmark, navigation,
find, the Basecamp status and the account menu. Spacing is in multiples of 4px (`s1` to `s9`), the
same module B3's pixels scale by.

A band is full-bleed colour with a 2px ink rule at its foot. Inside it, the text column takes the
width and B3 stands at the right, pulled down so its feet meet the rule. Below a band, content is a
main column and a narrow aside (260px to 340px) with 64px between them.

- **Article:** three columns of 200px, 68ch and the remainder, 48px apart. The contents list and
  the side notes stay in view while the reading column scrolls.
- **Conversation:** one column up to 800px on the page's left margin. When a draft exists, a
  request panel 380px to 460px wide joins at the right and stays full height. The conversation does
  not move when the panel arrives.
- **Request fields:** table density. A 148px label column and a value column, 12px of padding,
  1px rules.

Responsive behaviour, as built:
- **1100px and below:** the request panel becomes a full-screen sheet. The article collapses to one
  68ch column.
- **900px and below:** B3 in a band drops to two times size. The aside moves under the main column.
  The account name and the status pill leave the bar.
- **720px and below:** on articles B3 gets a shelf along the bottom edge so it never covers a line
  of text.
- **640px and below:** the bar is 56px and find is removed. B3 drops to single size. Rows stack
  their meta under the title.

**The Lists Not Cards Rule.** Repeated content is a ruled list or a table: a 2px ink rule on top and
a 1px rule under each row. It is never a grid of cards. A bordered white box is used only for one
object a person is working on or must notice: the composer, an input, a callout, a diff.

## Elevation & Depth

The system is flat. Structure comes from 2px ink rules, 1.5px and 2px ink borders, and white
surfaces on paper. There is one shadow, and it is only for something that floats above the page and
can be dismissed.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 2px 4px rgb(18 20 17 / 0.08), 0 14px 32px -12px rgb(18 20 17 / 0.28)`):
  the account menu, which also keeps its 2px ink border.

### Named Rules
**The Step Back Rule.** Emphasis is made by quieting everything else, never by lifting the thing.
While a request is being confirmed, the conversation drops to 32% opacity and half saturation over
240ms.

## Shapes

Three shapes. Things you press are pills (999px): buttons, chips, navigation links, status pills,
the search field. The send button is a 48px circle. Things you work in have soft corners: 18px for
the composer and for message bubbles, 10px for inputs, callouts, menus and the diff, 6px for small
hit areas inside them. Marks on data are nearly square (4px): tags, B3 tags, inline code, and the
focus ring.

Borders are ink. They are 2px on the things that carry a page (the bar, bands, the composer,
inputs, section rules) and 1.5px on small things (chips, status pills, callouts). Row dividers are
1px in the rule colour.

Two silhouettes belong to the system. The **ink seal** is a twelve-lobed scalloped circle with a
paper tick, tilted 8 degrees, drawn to match Favor's Scalloped Circle motif. The **pajama stripe**
is an 18px by 12px swatch of 3px jade and mint bars.

## Components

### Buttons
Lowercase pills with a 2px ink border, bold at 0.9375rem.
- **Shape:** pill (999px), 44px tall, 20px side padding. Small is 36px. Large is 52px.
- **Ink:** the everyday button. Ink ground, paper label. Hover is `ink-hover`.
- **Go:** orange ground, ink label, ink border. Only for filing a request or publishing an article.
- **Line:** transparent with an ink border. Hover fills with ink.
- **Ghost:** no border, 12px side padding. Hover is the hover tint.
- **Icon button:** a 36px circle in muted ink. Hover is the hover tint and ink.
- **Focus:** a 3px `focus` outline, 2px away. **Disabled:** 40% opacity.
- **Transitions:** colour only, 160ms.

### Chips
- **Style:** a 36px pill with a 1.5px ink border and bold ink text. Transparent on the yellow band,
  white when it offers a suggested reply in a conversation.
- **State:** hover fills with ink. A chip fills the composer. It does not send.

### Status pill, tag and callout
- **Status pill:** a white pill with a 1.5px ink outline, a word, and an 8px dot whose colour
  repeats the word (`positive`, `warning`, `bad`, or muted ink). The ground is never tinted.
- **Tag:** a small label on data. White, 1px rule border, 4px corners, bold muted ink.
- **Callout:** a note a person must see. White, 1.5px ink border, 10px corners, an icon at the
  start, 72ch at most. The warning form uses `warn-bg` and a `warning` border.

### Lists and tables
- **Rows:** a 2px ink rule above the list and a 1px rule under each row. A row is a bold title with
  one muted line under it, and right-aligned meta. A linked row turns white on hover and underlines
  its title. There is no radius and no shadow.
- **Tables:** column heads in label type over a 2px ink rule. Cells have a 1px rule under them and
  align to the top.
- **Empty:** one muted sentence under a 2px ink rule.

### Inputs / Fields
- **Style:** white, 2px ink border, 10px corners, 10px by 12px padding. Labels are bold and sit
  above. The knowledge search field is a 52px pill. The find field in the bar is a 40px pill with
  a 1.5px border.
- **Focus:** the 3px `focus` outline, on the composer too.
- **Composer:** white, 2px ink border, 18px corners, 680px at most on the ask band. The text is
  1.125rem. A hint in muted ink sits at the lower left. The send button is a 48px ink circle at the
  lower right: the period at the end of your sentence. It dims when there is nothing to send and
  presses to 94% scale.

### Navigation
- **Top bar:** paper, sticky, 64px, 2px ink rule beneath. The wordmark `idk.` is Favorvetica Bold
  at 2rem.
- **Links:** bold lowercase pills, 40px tall. Hover is the hover tint. The current page is an ink
  pill with paper text, on every page. A count is a small ink circle that inverts on the current
  page.
- **Breadcrumbs:** bold ink links with a chevron between, in muted 0.9375rem text.
- **Contents list:** plain ink links at 0.9375rem behind a 2px ink rule on the left.

### Conversation
- **What you said:** a `yellow-soft` bubble at the right, 82% wide at most, 18px corners with a 4px
  lower-right corner. Reading font.
- **What B3 said:** no bubble. A B3 tag, then text in the reading font up to 68ch.
- **Request panel:** white, with a 2px ink rule on its left edge, a field list at table density,
  and a foot behind a 2px ink rule that holds the one orange button.

### The pajama stripe (B3 tag)
The mark for everything B3 wrote, suggested or is doing. It is a `mint-soft` tag with the stripe
swatch and bold ink words.
- **Still:** B3 made this. Bylines, history rows, a suggested field.
- **Moving:** B3 is working right now. The stripe drifts one period every 0.5s in six steps, and
  the tag gains a 1.5px `jade-deep` outline. It always has words beside it.
- With reduced motion on, the outline and the words stay and the drift stops.
- The rest of B3's behaviour is in [docs/design/b3-integration.md](docs/design/b3-integration.md).

### The ink seal
A person reviewed this. It sits across the rule above an article's review line at 76px, beside
"reviewed and published" in an article's history at 22px, and on the confirmation after a reviewer
publishes at 72px, where it lands as a stamp (240ms, from 140% scale and a 16 degree tilt).

### B3
B3 is a `<b3-pet>` element, 96px, 192px or 288px wide. No other size is allowed, because the sprite
is a 96 by 94 pixel grid drawn nearest-neighbour. It is three times size in a band on a desktop,
single size on a phone and in the article corner. See
[docs/design/b3-integration.md](docs/design/b3-integration.md) for placement, poses and motion.

### Authored motion
- **Register:** on a new page, the hero or the XL or L title starts with two hard colour offsets
  and settles to none in 300ms over three steps, like a print lining up. The offsets are yellow and
  blue on paper, orange and blue on the yellow band, yellow and ink on the blue band.
- **Wash:** a newly filled request field holds `yellow-soft` and fades over 1.5s.
- **Step back** and **stamp:** as described above.
- **Page change:** a 180ms cross-fade.

## Do's and Don'ts

### Do:
- **Do** name the job before using a colour: yellow asks, blue is knowledge, orange commits, mint
  and jade are B3, ink is everything else.
- **Do** set titles in lowercase Favorvetica Bold ending in a period, and keep the capitals of
  proper nouns such as B3 and Basecamp.
- **Do** set repeated content as ruled rows or a table, with a 2px ink rule on top and 1px rules
  between.
- **Do** use the ink button for everyday actions and keep the orange button for filing a request or
  publishing an article.
- **Do** put the pajama stripe on anything B3 wrote, suggested or is doing, and move it only while
  work is really happening.
- **Do** render B3 at 96px, 192px or 288px wide and nothing between.
- **Do** set long-form reading in Helvetica Neue at 1.125rem and 1.65, 68ch at most.
- **Do** keep muted ink on paper or on white, and keep paper text on the blue band at 24px or
  larger.
- **Do** keep every state change working with reduced motion on.

### Don't:
- **Don't** use the ink seal for anything except "a person reviewed this".
- **Don't** put a mint or green ground on a status, a success message or a decoration. Mint is B3.
- **Don't** show a second orange button in a view, and don't use orange for emphasis.
- **Don't** set repeated content as a grid of cards.
- **Don't** set labels, buttons or tags in uppercase or with letter-spacing.
- **Don't** add a shadow to anything that is part of the page. Only a thing that floats above the
  page has one.
- **Don't** add bounce or entrance animations on sections.
- **Don't** redraw, recolour, crop or fractionally scale B3, and don't restate its integration
  rules here. Change `docs/design/b3-integration.md`.
- **Don't** move the pajama stripe as decoration. If B3 is not working, it is still.
