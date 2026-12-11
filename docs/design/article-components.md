# Article components: B3's publishing canvas

Status: **design pass 3, 2026-12-10, gold-stamped by the founder on 2026-12-10.** The gold stamp is
for this design language and component set, which Bananabot and writers then build every article
from. All of it is live on one page of the prototype: `/article-components`. The type is in
`prototype/src/data/types.ts` (`Block`), the renderer in `prototype/src/components/ArticleBody.tsx`,
the styles in `prototype/src/styles/article.css`, and the rules in
`prototype/src/services/content.ts`. How content is kept safe is in
[content-rendering.md](content-rendering.md).

## 1. The page around the body

Every article has the same frame, so a reader always knows where to look.

| Part | What it is |
|---|---|
| Breadcrumbs | knowledge, category, section |
| Title | Favorvetica, lowercase, ending in a period |
| Summary | One line under the title, in the reading face |
| Tags | The kind of article in ink, then subtopic, campus, and who can read it |
| Actions | star, ask idk about this, and for a writer, write a correction |
| Provenance | Written, Checked, Stamped: three rows, never merged. Author attribution, freshness, B3's verification and an optional human stamp all live here |
| On this page | The section headings, with sub-headings for the section you are in, |
| Body | The components below |
| Where this came from | The numbered sources, each with its kind and the day it was last checked |
| How this has changed | The revision history: every version, who did what, and why |
| was this useful? | The last thing on the sheet: "This is useful" or "Not useful". B3 gets the count, not the name. "Not useful" offers "say what was missing or wrong" |
| Keep reading, More in this section | Related articles, and the rest of the shelf |

On a phone the contents list moves to the end of the body, the ledger folds to one line that opens
on a tap, and one bar along the bottom edge holds "on this page", star and "ask idk" at the left and B3
at the right.

## 2. The components

Twenty-nine, in six groups. A name in `code` is the component's type.

### Structure

| Component | Use it for | Rules |
|---|---|---|
| `lead` Lead | One opening paragraph, set larger | At most one |
| `h2` Section heading | Opens a section. Carries "Copy link", and is listed in "On this page" | Headings step down one level at a time |
| `h3` Heading | Organizes inside a section | |
| `h4` Small heading | One more level, for reference pages | |
| `p` Paragraph | Running text | 4,000 characters at most |
| `ul` List | Things in no order | One nested level |
| `ol` Numbered list | Things in order, when each needs only a line | If a step needs explaining, use Steps |

### Emphasis

| Component | Use it for | Rules |
|---|---|---|
| `answer` Short answer | The answer in two sentences, first. idk gives the same one in a conversation | At most one. The one blue wash in a body |
| `callout` Callout | A **note**, a **tip**, something **important**, or a **warning** | Told apart by its word, its icon and its form, not by colour: a tip has no box, a note a hairline, important a 2px ink edge and an ink disc. The warning is ink with paper text, and is rare. A title that only repeats the word is not shown |
| `quote` Source quote | The exact words of a source, when exact words matter | Must name one of the article's sources |
| `note` Note | The older form of a note callout | Still shown, not used for new articles |

### Doing

| Component | Use it for | Rules |
|---|---|---|
| `prereqs` Before you start | What a reader needs before step one | |
| `steps` Steps | A procedure. Each step has a title, and may carry text, a picture and a closing tip | Ink numerals joined by a rule |
| `checklist` Checklist | Things to tick off | Ticks are the reader's own, kept per person. Needs a unique id |
| `trouble` Troubleshooting | What you see, what is usually behind it, what to try | Each symptom is listed in "On this page" |
| `request` Start a request | The way from reading to a request: an issue, a feature, a form, an email, an app | The one yellow thing in a body. It opens the composer. The reader still confirms before anything is filed. Someone who may not file sees the words and no button |

### Reference

| Component | Use it for | Rules |
|---|---|---|
| `facts` Key facts | Up to four facts a reader scans for | Four at most |
| `table` Table | Look-up data | Eight columns at most. A caption. Scrolls sideways on a phone |
| `compare` Comparison | Options side by side, with the usual choice marked | |
| `defs` Definitions | Terms and what they mean. A glossary is a page of these | |
| `faq` Questions and answers | Questions people really ask. Each opens | Native disclosure, keyboard-operable |
| `timeline` Timeline | Moments in order: lead times, a path, how a policy changed | |
| `campus` Campus guidance | The central standard first, then what differs at each campus | Your own campus is shown first when you have chosen one |

### Technical

| Component | Use it for | Rules |
|---|---|---|
| `code` Code | A snippet, shown and copyable | Never run, never interpreted. Angle brackets are allowed here because it is shown as text |
| `params` Fields | A field or parameter: name, type, required or not, what it holds | |

### Pictures and files

| Component | Use it for | Rules |
|---|---|---|
| `figure` Picture | A screenshot or diagram, with numbered marks and a key under it | An approved asset id only. A description is required. Nine marks at most. Each mark names the point it marks and the side it stands on (`e` or `w`), and stands in empty space beside it on a short line, at a distance that scales with the picture. A mark never covers what it marks |
| `gallery` Gallery | Several pictures in a row | Scrolls sideways, snapping |
| `links` Links | Related articles and approved outside pages | Internal paths, or https on the approved host list |
| `downloads` Downloads | Templates and files | An approved asset id only. Shows format and size |

### Inline, inside any text

Four marks and nothing else: `**bold**`, `` `code` ``, `[words](address)` and `[^1]` for a
citation to the article's numbered sources. A citation is a small superscript link to the source
at the foot of the page.

## 3. Six kinds of article

The kind is a property of the article. It is shown as a tag, used as a filter, and suggests which
components lead. One representative of each is in the prototype.

| Kind | Leads with | Usually built from | In the prototype |
|---|---|---|---|
| **Procedure** (SOP) | Short answer, key facts | Before you start, steps with pictures, checklist, timeline, start a request | `/weekend-email` |
| **Tutorial** | Lead, before you start | Steps with marked pictures, tips, gallery, questions and answers | `/build-your-roster` |
| **Troubleshooting** | Short answer | Troubleshooting, warning, marked picture, start a request | `/check-in-wont-start` |
| **Policy** | Short answer, a quote from the source | Table, comparison, important callout, timeline of how it changed | `/using-ai-at-favor` |
| **Reference** | Lead | Fields, code, table, definitions, downloads | `/email-merge-fields` |
| **Onboarding** | Lead | Timeline, checklist, links, campus guidance | `/first-30-days-captain` |
| Guide | Lead | Anything that explains how something works | `/how-b3-keeps-knowledge` |

Also in the prototype: a glossary (`/favor-words`), a privacy policy written with the same
components (`/your-privacy-in-idk`), and the specimen sheet (`/article-components`).

## 4. Rules that hold across components

- **One thing per colour.** Blue is the short answer. Yellow is the way to a request. Ink is the
  warning. Mint is never used in a body: it is B3's.
- **Words before icons, icons before colour.** Every callout, tag and status says what it is.
- **No nested boxes.** A bordered box is one object. Components do not sit inside callouts.
- **Numbers are ink discs**, 24px for marks and 34px for steps, the same shape everywhere.
- **One measure, 39rem.** The ledger, the body and the foot of an article share a right edge. Tables and galleries may scroll sideways inside it. Nothing else does.
- **Everything works without motion and with a keyboard.** Disclosures are native. Copy says
  "copied". Ticks are checkboxes.
- **A component that cannot be shown says so** in one plain line, and the rest of the article
  still reads.

## 5. Adding a component

The set is closed on purpose. A new component is a design change, not a content change:

1. Name it, say what it is for, and say what existing component it is not.
2. Add its type, its rule in the validator, its renderer and its style together.
3. Add it to the specimen sheet, and to this file.
4. Until every reader's app knows it, it shows as "could not be shown". So ship the renderer
   before any article uses it.

What a writer types by hand is the small plain subset (headings, paragraphs, flat lists, notes,
simple tables). Richer components appear in the stand-in editor as one line such as
`{{ steps #4 }}`, which can be moved or deleted and otherwise comes back exactly as it was. The
real editor is not designed in this pass.
