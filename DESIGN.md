---
name: idk.favor.church
description: Second design pass, 2026-12-10, waiting for the founder's gold stamp. Favor's 2026 campaign print put to work as a personal assistant with a sidebar of your own conversations, one conversation, and your own library.
colors:
  paper: "#fef1e8"
  surface: "#ffffff"
  ink: "#121411"
  ink-2: "#625f59"
  rule: "#ded8d1"
  yellow: "#ffb42a"
  yellow-soft: "#ffe3ae"
  yellow-deep: "#f2a417"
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
    fontSize: "5.5rem"
    fontWeight: 700
    lineHeight: 0.92
    letterSpacing: "-0.035em"
  title-xl:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "4rem"
    fontWeight: 700
    lineHeight: 0.92
    letterSpacing: "-0.03em"
  title-l:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "3rem"
    fontWeight: 700
    lineHeight: 0.96
    letterSpacing: "-0.03em"
  title-m:
    fontFamily: "Favorvetica, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.025em"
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
    padding: "12px 12px 8px"
  send:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    size: "44px"
  new-conversation:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "44px"
  new-conversation-hover:
    backgroundColor: "{colors.yellow-deep}"
    textColor: "{colors.ink}"
  side-link:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-m}"
    padding: "0 14px"
    height: "40px"
  side-link-current:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  attachment:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.r-m}"
    padding: "5px 6px 5px 5px"
  attachment-error:
    backgroundColor: "{colors.bad-bg}"
    textColor: "{colors.bad}"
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

> **Status: second design pass, 2026-12-10, waiting for the founder's gold stamp.** The visual world
> was approved in the first pass on 2026-12-09 and is kept. The interaction model was replaced on
> the founder's revised direction: idk is a personal assistant. This file records what the
> prototype in `prototype/` ships. The values come from `prototype/src/styles/tokens.css`,
> `base.css` and `app.css`. The design stage (`stage.css`) and the prototype controls are not part
> of the product and are not recorded as system.

## Overview

**Creative North Star: "Your own assistant, set in Favor's print"**

The shape is the one people already know from an assistant: a sidebar with your own conversations,
one conversation in the middle, one composer. The material is Favor Church's 2026 print language:
a paper ground, ink type and rules, white work surfaces with ink borders, lowercase titles that end
in a period. Colour arrives in whole fields and in small marks, and each colour does one job, so a
person can tell what a thing is by its colour before reading it.

A new conversation is one yellow field with a greeting by name and the composer. Once you have
asked, the yellow is in your own words and the page is paper. The library opens on a blue header.
Orange appears once, on the button that files or publishes.

Nothing on any page is communal. There is no activity feed, no count of what other people did, and
no list of other people's work. Shared knowledge is read through the reader's own library.

B3 is Astra's character, used unmodified from the `b3-pet` repository at commit `ad0b298`. It lives
in one place, the lower-right corner. How it is embedded, when it moves and what each pose means is
specified in [docs/design/b3-integration.md](docs/design/b3-integration.md). This file does not
repeat that.

The interface moves like print. Colour changes take 160ms on Favor's curve
(`cubic-bezier(0.2, 0.7, 0.2, 1)`). There is no bounce and there are no section entrances. With
reduced motion on, the states still change and the travel is dropped.

**Key Characteristics:**
- A familiar assistant shape: sidebar, conversation, composer.
- Paper ground, ink type, white work surfaces with ink borders.
- One job for each colour.
- Lowercase display titles that end in a period.
- Ruled lists and tables for content.
- Three provenance claims, never merged: written, checked, stamped.
- B3 in one place, at whole multiples of its own pixel grid.
- Flat. Borders and rules carry structure.

## Colors

A warm paper and ink base, three Favor colours used at full strength in one place each, and B3's
two pajama greens.

### Primary
- **Ask Yellow** (`yellow`): asking. It is the ground of a new conversation and of the sign-in
  page, the ground of the new-conversation button, and the text selection colour. Text on it is ink.
- **Ask Yellow, pressed** (`yellow-deep`): the hover ground of the new-conversation button.
  Derived for this product. Ink on it measures 9.4:1.
- **Highlighter** (`yellow-soft`): what you said in a conversation, the wash on a newly filled
  request field, an added line in a diff, and the page while a file is held over it.

### Secondary
- **Knowledge Blue** (`blue`): the ground of the library's header. Text on it is paper, and only at
  display or large sizes (24px and up), because paper on this blue measures 4.08:1.
- **Link Blue** (`blue-text`): text links on paper and on white, and the "Updated" tag. It measures
  6.06:1 on paper. Links turn ink on hover.

### Tertiary
- **Commit Orange** (`orange`): the one action that commits. It fills the button that files a
  request, the button that publishes an escalated decision, and the yes on sending a correction
  that may be published. Its label is ink.
- **Commit Orange, pressed** (`orange-deep`): the hover ground of that button.
- **Pajama Mint** (`mint`) and **Jade** (`jade`): B3. Together they make the pajama stripe.
- **Mint Ground** (`mint-soft`): the ground of a B3 tag.
- **Jade Outline** (`jade-deep`): the outline on a B3 tag while B3 is working.

### Neutral
- **Paper** (`paper`): the ground of the sidebar and of every page after you have asked.
- **Surface White** (`surface`): work surfaces. The composer, the request panel, inputs, menus,
  dialogs, callouts, tags, status pills, attachments, and the hover state of a list row.
- **Ink** (`ink`): text, the 2px rules, borders, the everyday button, the send button, a switch
  that is on, and "you are here" in the sidebar.
- **Ink Hover** (`ink-hover`): the hover ground of an ink button.
- **Muted Ink** (`ink-2`): secondary text, labels, dates and placeholders. On paper and on white
  only. On yellow, secondary text is ink tinted from the ground (`color-mix` of ink 78% and yellow).
- **Rule** (`rule`): the 1px line between rows.
- **Hover Tint** (`color-mix(in srgb, ink 6%, transparent)`): the hover ground of sidebar items,
  icon buttons and menu items.
- **Focus** (`focus`): the focus ring on buttons, links and inputs. On the blue header and in the
  prototype controls it is paper or yellow. The composer is the one exception: its focus is a second
  2px ink rule, so blue never becomes the loudest edge on the yellow field.
- **Positive**, **Warning**, **Bad**: the dot in a status pill. Warning is also the border of a
  warning callout. Bad is the border and text of an attachment that failed, and of "Delete" in a menu.
- **Warning Ground** (`warn-bg`), **Bad Ground** (`bad-bg`): a warning callout, a "Needed" tag, a
  removed line in a diff, a failed attachment. Text on both is ink, or `bad` at 6:1 on `bad-bg`.

### Named Rules
**The One Job Rule.** Each colour has one job. Yellow is asking. Blue is knowledge. Orange is the
action that commits. Mint and jade are B3's knowledge work. Ink is text, rules, the everyday button
and where you are. Before using a colour, name the job. If the job is not on this list, use ink.

**The One Orange Rule.** A view shows at most one orange button, and it files a request or
publishes knowledge. Deleting, stamping and disconnecting are confirmed with ink, never orange.

**The Mint Is B3 Rule.** No status, success state or decoration uses a mint or green ground. What
idk filled in on your request is marked with an ink-outlined "idk suggested" tag, not the stripe:
your request is not B3's work.

## Typography

**Display Font:** Favorvetica Bold (with Helvetica Neue, Arial)
**Body Font:** Favor Sans (with Helvetica Neue, Arial)
**Reading Font:** Helvetica Neue (with Helvetica, Arial)
**Mono Font:** the system monospace stack, for code only

**Character:** Favorvetica and Favor Sans are Favor's proprietary faces, self-hosted from
`prototype/public/fonts/`. Titles are heavy, tight and lowercase. The interface is set in Favor
Sans. Long-form reading is set in Helvetica Neue, which is what Favor's own system specifies for
body copy.

The scale is fixed, in rem, because this is a tool people work in. It steps down once, at 640px.

### Hierarchy
- **Hero** (700, 5.5rem, 0.92, -0.035em; 3.25rem on a phone): the sign-in line only.
- **Title XL** (700, 4rem, 0.92; 3rem on a phone): `your library.` and the greeting on a new
  conversation. "idk that page." is set at 6rem, the top of the scale.
- **Title L** (700, 3rem, 0.96; 2.25rem on a phone): article and task page titles. Article titles
  hold to 18ch.
- **Title M** (700, 1.75rem, 1; 1.5rem on a phone): section titles on a page.
- **Title S** (700, 1.5rem, 1.05, -0.02em): small section titles and dialog titles.
- **Article heading** (700, 2rem, 1.05, -0.025em): an h2 inside an article.
- **Lede** (400, 1.25rem, 1.45, muted ink, 62ch): the sentence under a title. Reading font.
- **Reading** (400, 1.125rem, 1.65, 68ch): article text. What you said and what idk replied use the
  same font at 1.0625rem and 1.55.
- **Body** (400, 1rem, 1.5): the interface. Favor Sans. Row titles are bold at 1.1875rem.
- **Label** (700, 0.875rem, muted ink): the heading of a small list, ledger and field labels, and
  table column heads. Sentence case.
- **Meta** (700, 0.8125rem): tags, status pills, B3 tags, and the day labels in the sidebar.

Dates, sizes, table cells and row meta use tabular figures.

### Named Rules
**The Period Rule.** A title is Favorvetica Bold, lowercase, and ends in a period. A question mark
also ends it. Proper nouns keep their capitals: `kept by B3.` The `Title` component adds the period.

**The Two Voices Rule.** Favor Sans is for things you operate. Helvetica Neue is for things you
read: ledes, articles, what you said, what idk replied, the values in a request, and the body of a
confirmation. Favorvetica is for titles, the wordmark, and the working mark `idk...`.

**The Sentence Case Rule.** Labels, buttons and tags are never uppercase and never letter-spaced.
Buttons and sidebar items are lowercase. Labels and tags are sentence case.

## Layout

A 288px paper sidebar behind a 2px ink rule, and one main area. The sidebar holds, top to bottom:
the `idk.` wordmark and its close button, `new conversation`, `search`, `library`, `needs a person`
(section owners only), then "Your conversations" grouped by day, and the account at the foot. It
is sticky and full height. Spacing is in multiples of 4px (`s1` to `s9`), the same module B3's
pixels scale by.

- **A new conversation:** the main area is one yellow field. The greeting, the composer (720px at
  most), request starters as chips, questions as a quieter row of links, and one line for a request
  of yours that is not filed yet. Nothing else.
- **A conversation:** a 56px sticky head (title, the request toggle), a message column 760px wide
  centred in the main area, and the composer sticky at the bottom. When a request exists, a 440px
  panel opens at the right, full height, behind a 2px ink rule, and the conversation makes room.
- **Request fields:** table density. A 148px label column and a value column, 12px of padding,
  1px rules.
- **Library and task pages:** content in a column 1120px wide at most. The library is a main column
  of ruled sections and a 300px aside. Task pages hold to 860px.
- **Article:** a 68ch reading column with "On this page" beside it, 64px apart. The provenance
  ledger sits under the title, 760px at most.

Responsive behaviour, as built:
- **1100px and below:** the request is a panel from the right, over the conversation behind a
  scrim: 440px wide, or the whole screen on a phone. The article and the library collapse to one
  column.
- **900px and below, and whenever idk is embedded in Rock:** the sidebar is a drawer that starts
  shut. A 52px bar keeps the way back, the wordmark, search and new conversation.
- **Wherever B3 cannot stand** (under 1040px of main area): B3 is a tab. It has a 46px shelf along
  the bottom edge, or in a conversation a strip of the composer's own dock. It never sits on a line
  of text. Where there is room, pages keep a gutter for B3, standing or minimized.
- **640px and below:** type steps down once. Rows, ledger rows and request fields stack.

**The Lists Not Cards Rule.** Repeated content is a ruled list or a table: a 2px ink rule on top and
a 1px rule under each row. It is never a grid of cards. A bordered white box is used only for one
object a person is working on or must notice: the composer, the request card in a conversation, an
attachment, an input, a callout, a diff, a dialog.

**The Yours First Rule.** A page shows what belongs to the reader before anything shared: their
unfinished reading, their suggestions, their stars and bookmarks, then everything they can read. No
page lists what other people did.

## Elevation & Depth

The system is flat. Structure comes from 2px ink rules, 1.5px and 2px ink borders, and white
surfaces on paper. There is one shadow, and it is only for something that floats above the page and
can be dismissed.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 2px 4px rgb(18 20 17 / 0.08), 0 14px 32px -12px rgb(18 20 17 / 0.28)`):
  menus, dialogs, search, the sidebar when it is a drawer, and B3's peek. Each also keeps its 2px
  ink border.

### Named Rules
**The Step Back Rule.** Emphasis is made by quieting everything else, never by lifting the thing.
While a request is being confirmed or filed, the conversation, the sidebar and B3 drop to 32%
opacity and half saturation over 240ms, and the conversation is inert.

## Shapes

Three shapes. Things you press are pills (999px): buttons, chips, status pills, the search field,
the new-conversation button. The send button is a 44px circle. Things you work in have soft
corners: 18px for the composer, message bubbles and dialogs; 10px for inputs, callouts, menus,
attachments, the request card and sidebar items; 6px for small hit areas inside them. Marks on data
are nearly square (4px): tags, B3 tags, inline code, `kbd`, and the focus ring.

Borders are ink. They are 2px on the things that carry a page (the sidebar's edge, the library
header, the composer, the request panel, inputs, section rules) and 1.5px on small things (chips,
status pills, callouts, attachments). Row dividers are 1px in the rule colour.

Two silhouettes belong to the system. The **ink seal** is a twelve-lobed scalloped circle with a
paper tick, tilted 8 degrees, drawn to match Favor's Scalloped Circle motif. Its outline form marks
a stamp given to an earlier version. The **pajama stripe** is an 18px by 12px swatch of 3px jade
and mint bars.

## Components

### Buttons
Lowercase pills with a 2px ink border, bold at 0.9375rem.
- **Shape:** pill (999px), 44px tall, 20px side padding. Small is 36px. Large is 52px.
- **Ink:** the everyday button. Ink ground, paper label. Hover is `ink-hover`.
- **Go:** orange ground, ink label, ink border. Only for filing a request or publishing knowledge.
- **Line:** transparent with an ink border. Hover fills with ink. Pressed (a toggle that is on,
  such as `starred` or the request toggle) is ink.
- **Ghost:** no border, 12px side padding. Hover is the hover tint.
- **Icon button:** a 36px circle in muted ink. Hover is the hover tint and ink.
- **Tool:** `copy` and `retry` under a reply. A 32px muted pill with a 15px icon.
- **Focus:** a 3px `focus` outline, 2px away. **Disabled:** 40% opacity.

### Sidebar
- **New conversation:** a 44px yellow pill with a 2px ink border and a plus. Hover is `yellow-deep`.
- **Links:** 40px, 10px corners, bold lowercase, a leading icon. Hover is the hover tint. The
  current page is ink with paper text. `search` carries its shortcut; `needs a person` its count.
- **A conversation:** one line, truncated, at 0.9375rem. One muted word names its request when it
  has one: draft, ready, filed. The current one is ink. A "more" button appears on hover and focus,
  and always on touch: rename, delete.
- **Account:** an initial in an ink ring, the name and role, and a menu above it.

### Composer
White, 2px ink border, 18px corners. What you type is set in the reading font at 1.0625rem, the
same as your message once sent; the placeholder stays in Favor Sans. Focus is a second 2px ink
rule, 2px away. Under the text: a 40px outlined plus button (add files, add photos, start from a
request template), a hint in muted ink, and the send button, a 44px circle. With nothing to send it
is an ink ring; with something, it fills with ink: the period at the end of your sentence. While
idk is replying the send button becomes stop. In a conversation the composer sits in a dock with a
1px rule along its top edge, and the conversation opens at its latest message. Attachments sit above the text as chips. A file held over the page turns the composer
into a dashed highlighter drop area that says "drop to attach".

### Attachment
A 1.5px ink-bordered chip, 10px corners: a 40px thumbnail or file icon, the name in bold, and one
line of state.
- **Uploading:** "Uploading, 42%" and a 3px ink rule growing along the bottom edge.
- **Processing:** "Checking the file".
- **Ready:** the size.
- **Error:** `bad` border, `bad-bg` ground, and words that say what happened and what to do. A
  failed upload offers retry. A message cannot be sent while a file is still attaching or has failed.

### Conversation
- **What you said:** a `yellow-soft` bubble at the right, 82% wide at most, 18px corners with a 4px
  lower-right corner. Reading font. Attached files sit above it.
- **What idk said:** no bubble and no name. Text in the reading font up to 68ch.
- **idk is working:** the word `idk` in Favorvetica with three ink periods filling in one at a
  time, and the step in words beside it.
- **A reply arriving:** an ink period blinks after the last word.
- **Sources:** "From", the article's title, a still stripe tag with when B3 last checked it, and the
  stamper's name when a person stamped the current version.
- **The request card:** one white, ink-bordered row in the conversation: Basecamp's mark, the
  title, the template and how many details are in, a status pill, `open`.
- **Request panel:** white, with a 2px ink rule on its left edge, a field list at table density,
  the files that go with it, and a foot behind a 2px ink rule that holds the one orange button.

### Status pill, tag and callout
- **Status pill:** a white pill with a 1.5px ink outline, a word, and an 8px dot whose colour
  repeats the word. The ground is never tinted.
- **Tag:** a small label on data. White, 1px rule border, 4px corners, bold muted ink. "Needed" is
  on `warn-bg`. "idk suggested" has an ink outline. "Updated" is link blue.
- **Callout:** a note a person must see. White, 1.5px ink border, 10px corners, an icon at the
  start. The warning form uses `warn-bg`. The B3 form uses `mint-soft` with a `jade-deep` border and
  a live stripe, and appears only while B3 is really working on that page.

### The provenance ledger
Three rows under an article's title, at table density, behind a 2px ink rule.
- **Written:** who wrote this version, from how many sources, and who published it. If B3
  published it, it says "without a person reading it first".
- **Checked:** when B3 last compared it with its sources, automatically, and what it found.
- **Stamped:** one of three states. A solid seal and "*name* read this version and stamped it on
  *date*". An outline seal and "stamped version *n*. This is version *m*. No person has stamped
  it." Or no seal and "No person has stamped this version."

### The ink seal
A person stamped this version. Solid at 44px in the ledger, where it lands as a stamp (240ms, from
140% scale and a 16 degree tilt) when it is given. Outline at 44px for a stamp on an earlier
version. 18px beside "stamped" in an article's history.

### The pajama stripe (B3 tag)
The mark for B3's knowledge work. It is a `mint-soft` tag with the stripe swatch and bold ink words.
- **Still:** B3 wrote, checked or keeps this. Bylines, the "checked" line, history rows.
- **Moving:** B3 is working right now. The stripe drifts one period every 0.5s in six steps, and
  the tag gains a 1.5px `jade-deep` outline. It always has words beside it.

### Switch
A 68 by 32px pill with a 2px ink border and a 22px thumb. Off is white with an ink thumb and the
word "off". On is ink with a paper thumb and the word "on".

### Lists and tables
- **Rows:** a 2px ink rule above the list and a 1px rule under each row. A row is a bold title with
  one muted line under it, and right-aligned meta. A linked row turns white on hover and underlines
  its title. An unfinished article's row draws how far you read as a 3px ink rule over its divider.
- **Empty:** one sentence under a 2px ink rule that says what would put something there.

### Menus, dialogs and search
White, 2px ink border, the float shadow. A menu has 10px corners; "Delete" is in `bad`. A
confirmation dialog has 18px corners, a Title S question, the consequences in the reading font, and
two buttons with the way out focused first. Search is a dialog 660px wide: a field, then "Your
conversations" and "Knowledge" as two labelled groups, the selected row in ink.

### B3
B3 is a `<b3-pet>` element at 96px wide in the lower-right corner, or a small tab with the stripe
when the corner is needed. See [docs/design/b3-integration.md](docs/design/b3-integration.md).

### Authored motion
- **The request arrives:** the panel's column opens from 0 to 440px over 240ms and the conversation
  makes room. Below 1100px the request slides in from the right over 240ms, opaque from its first
  frame.
- **The second yes:** "yes, submit to Basecamp" appears where "submit to Basecamp" was, so it is not
  armed for 700ms and focus lands on "keep editing". A double click can never be the second yes.
- **Nothing moves under a reader:** the ledger's rows keep their height when a seal lands and while
  B3 checks. If B3 publishes a new version while you are reading, the page keeps the version you
  opened; the Checked row says a new one is out, and it appears when you ask for it. Minimizing B3
  moves nothing either: its gutter stays.
- **Wash:** a newly filled request field holds `yellow-soft` and fades over 1.5s.
- **Step back** and **stamp:** as described above.
- **Overlays:** search, dialogs and B3's peek rise 8px over 200ms. The drawer slides in over 220ms.
- **Page change:** a 180ms cross-fade.
- **Loops, only while true:** the working periods (1.2s, stepped), the streaming period (0.9s,
  stepped), the live stripe (0.5s, six steps).

## Do's and Don'ts

### Do:
- **Do** name the job before using a colour: yellow asks, blue is knowledge, orange commits, mint
  and jade are B3, ink is everything else.
- **Do** set titles in lowercase Favorvetica Bold ending in a period.
- **Do** set repeated content as ruled rows or a table.
- **Do** show what is the reader's own before what is shared.
- **Do** keep written, checked and stamped on three rows, and draw the solid seal only for the
  version being read.
- **Do** say why, wherever idk suggests something, and put the off switch beside the reason.
- **Do** confirm what cannot be taken back, naming what happens and what does not.
- **Do** render B3 at 96px, 192px or 288px wide and nothing between.
- **Do** keep every state change working with reduced motion on.

### Don't:
- **Don't** show a feed, a count or a list of what other people asked, read or published.
- **Don't** use the ink seal for anything except "a person stamped this version", and don't let a
  check or a decision stand in for a stamp.
- **Don't** put a mint or green ground on a status or a success message. Mint is B3.
- **Don't** show a second orange button in a view, and don't use orange to delete.
- **Don't** set repeated content as a grid of cards.
- **Don't** set labels, buttons or tags in uppercase or with letter-spacing.
- **Don't** add a shadow to anything that is part of the page.
- **Don't** add bounce, entrance animations on sections, or motion on scroll.
- **Don't** put B3 anywhere but the corner, and don't redraw, recolour, crop or fractionally scale it.
- **Don't** move the pajama stripe as decoration. If B3 is not working, it is still.
