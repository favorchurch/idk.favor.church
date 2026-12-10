# Knowledge: what is yours, and the whole knowledge base

Status: **design pass 3, 2026-12-10, a proposal for the founder's gold stamp.** Everything in the
prototype is synthetic. The real tree, the real articles and the real campus list are Bananabot's
and the founder's to settle. "Library" is retired as a product word. The word is **Knowledge**.

## 1. Two halves under one header

Knowledge is one place in the sidebar and one blue header, with two tabs on its bottom rule.

| Half | Address | Whose | What it answers |
|---|---|---|---|
| **my knowledge** | `/knowledge` | One person's | "Where was I, and what did I keep?" |
| **explore the knowledge base** | `/knowledge/explore` | Everyone's, as far as each may read | "What does Favor know about this?" |

The knowledge base is shared and permission-controlled. The experience of it is personal. Neither
half is buried: the second is one tab away from the first on every screen size, and the first page
of each ends with a way into the other.

## 2. My knowledge

In reading order. Each part appears only when it has something in it, except stars and bookmarks,
which say how to fill them.

| Part | What it shows | Where it comes from |
|---|---|---|
| **keep reading** | Articles you started, with how far you got as a knowledge-blue rule on the row, and articles updated since you read them. The first one is set larger: it is the page's focal point | Your reading history |
| **suggested for you** | Up to four articles, each with its reason and "not useful" | Your role and your own requests. Rock usage only if you turned it on |
| **starred** | Articles you starred | Your stars |
| **bookmarks** | Sections you saved, grouped under their article | Your bookmarks |
| **recently viewed** | The last five you finished, then "show all" for the full history | Your reading history |
| **questions you sent to B3** | The last three, with status | [knowledge-gaps.md](knowledge-gaps.md) |
| aside, first: **explore the knowledge base** | How many articles and categories you can read, the categories, and one ink button into Explore | The shared tree |
| aside: **quick links** | Your own short list, editable | Your choice |
| aside: **your campus** | One select | Your choice. Not read from Rock |
| aside: **your writing** | A count and a link, for writers only | Your contributions |

A person with nothing yet sees "this half is yours" and three places to start. Everything personal
is read through the access check, so an article that stopped being yours to read leaves your
stars, bookmarks and history without a trace.

## 3. Explore the knowledge base

**The tree is three levels:** category, section, subtopic. An article lives in exactly one section
and at most one subtopic. Proposed starting tree, for Bananabot to grow:

| Category | Sections |
|---|---|
| start here | new here, about idk |
| work with Tech | requests, tools and accounts |
| Rock | people and groups, forms and workflows, reports |
| teams and Sundays | serving teams, sundays |
| communications | email, text messages, web and social |
| campuses | central standards, campus guides |
| policies | data and privacy, using AI |
| reference | glossary, technical reference |

**The pages:**

| Page | Address | What is on it |
|---|---|---|
| Explore | `/knowledge/explore` | The finder, the categories as a directory with each section and its count, reading paths, your campus, the five most recent changes |
| A category | `/knowledge/explore/<category>` | Each section with its articles grouped by subtopic, and the other categories beside it |
| A section | `/knowledge/explore/<category>/<section>` | Its articles by subtopic, a finder once there are more than four, who may stamp there |
| Every article | `/knowledge/index` | A to Z, with a letter strip and the finder |
| Reading paths | `/knowledge/collections`, `/knowledge/collections/<id>` | Short ordered sets, numbered, with your own progress and "continue" |
| What changed | `/knowledge/record` | Published, updated, corrected, rolled back and stamped, by day, filterable |

**Finding.** The finder is a search field, kind chips (guides, procedures, tutorials,
troubleshooting, policies, reference, onboarding) and a campus select (every campus, central
standards only, or one campus). Filters live in the address, so a filtered view can be shared and
Back undoes it. Filtering narrows what you may already read. It never widens it. The command
search (Cmd K) still searches conversations and knowledge together.

**Breadcrumbs** on every article and tree page: knowledge, category, section. The last step is the
page and is not a link. An article also shows a row of tags (its kind, its subtopic, its campus,
who can read it), "keep reading" for related articles, and "more in <section>".

**Central standards and campus guidance.** A central standard applies everywhere. A campus guide
says only what differs at one campus. A campus guide is tagged "<campus> only" and a standard
"Every campus". Inside an article, the campus component puts the standard first and then your
campus's difference, when you have chosen one. Choosing a campus is a preference on this device's
account, set in My knowledge, Explore or "what idk knows about you". It is never inferred.

**Kept, not busy.** The knowledge base says it is growing and maintained through facts about
articles: a "New" tag for two weeks after first publication, "Updated since you read it", the
checked date on every row, and the record of what changed. There are no counts of activity, no
charts, no streaks and no names of readers. The record is the same history each article already
shows, gathered by day.

## 4. Access, as the design holds it

Each rule is pinned by a test in `prototype/tests/`.

- Every list, count, filter, breadcrumb target and record line is built from the articles the
  viewer may read. A category or section with nothing they may read is not shown empty: it is
  not shown, and its address answers like one that does not exist.
- A reading path lists only the articles in it that the reader may open, and disappears when fewer
  than two are left.
- The record never includes a reader's flag, a reader's name, or an article the viewer cannot open.
- Progress on a path, ticks on a checklist, stars, bookmarks and history are the reader's alone.

## 5. For Opus

1. The tree needs a stable id per category, section and subtopic that survives a rename, so
   addresses and bookmarks do not break. The prototype uses the lowercase name.
2. The index and the finder need a server-side list that is already filtered by permission. Counts
   must be counted after that filter.
3. "New" and "Updated since you read it" need the publication date of version 1 and the version
   the reader last had on screen.
4. The record is a read of article history across articles. It must be permission-filtered per
   reader and must not become an audit log of people.
5. Reading paths are Bananabot-authored lists of article ids. Whether a person can make their own
   is not designed.
6. A link with a fragment must land on its section whether or not the page is already rendered
   (Favor Review finding 2 on pass 2). The behaviour is in `prototype/src/app/fragment.ts` with
   tests.
