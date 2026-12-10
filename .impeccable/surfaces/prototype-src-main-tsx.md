---
version: 1
slug: "prototype-src-main-tsx"
primary_target: "prototype/src/main.tsx"
related_targets: []
---

# idk.favor.church: the personal assistant (third design pass)

Scope: the whole prototype app in `prototype/`. The first surface is a new conversation (`/`).
Visitor mode: Operate for the conversation, the request, settings and the steward's escalations;
Read for articles, My knowledge and Explore, which inherit this world.

Audience and job: Favor staff at a desk between other work, who want a complete Basecamp request
filed, or an answer, without learning another system. Leaders and volunteers read on a phone.
Each of them should feel the assistant, the history and their knowledge are their own, and should
be able to browse everything Favor knows that they may read.
Constraints: mock data only, B3 used unmodified from `ad0b298`, nothing restricted leaks, nobody
sees another person's conversations, attachments, history or recommendations, WCAG 2.2 AA.

Pass 3 is a refinement on the founder's "road to gold" direction: preserve the shape and the
world, put requests first on the landing again, keep B3 standing on every screen, and make
Knowledge exceptional (My knowledge, Explore, B3's article components, sending an unanswered
question to B3). It is not a redesign.

Pass 2 replaced the first pass's interaction model on the founder's direction of 2026-12-10. The
visual world (Favor's 2026 campaign print) is kept. The first pass refused the sidebar and centred
composer; this pass adopts them because the founder asked for the familiar assistant shape.

## Direction contract

THESIS: Your own assistant, set in Favor's print. The assistant shape people already know (a
sidebar of your conversations, one centred conversation, one composer) carries Favor's print
language in its details. It refuses the communal help-centre dashboard: no activity feed, no
shared-publication bands, no mascot hero.

OWN-WORLD: Paper `#FEF1E8` ground, ink `#121411` type and 2px rules, white work surfaces. Yellow
`#FFB42A` is asking: the new-conversation screen is one yellow field, the new-conversation button
is yellow, what you said is highlighter. Blue `#007FAE` is knowledge: its header, its links and an
article's short answer. Orange `#F45500` is the one action that commits. The jade and mint pajama stripe is B3's
knowledge work. The ink scalloped seal is a person's stamp on a version. Favorvetica Bold lowercase
titles ending in a period; Favor Sans to operate; Helvetica Neue to read. Ruled lists, not cards.

STORY: The visitor opens idk and it is theirs: their name, their conversations, their knowledge.
They say what they need from Tech; idk gets the request ready, and nothing is filed until they
confirm it. My knowledge shows what they starred, where they stopped reading and what suits their
work, with the reason. Explore opens the whole knowledge base as a tree they can browse. B3 owns
that knowledge base and keeps it on its own: each article says who wrote it, what checked it and
whether a person stamped it. When idk does not know, the visitor can send the question to B3,
seeing exactly what goes.

FIRST VIEWPORT: Left, a 288px paper sidebar behind a 2px ink rule: `idk.` wordmark, a yellow
`new conversation` pill, search, knowledge, then the visitor's own conversations by day, the
account at the foot. Right, the main area is one yellow field: `what do you need, sam?` in
Favorvetica at about 64px, centred above a white ink-bordered composer 720px wide with attach at
its left and the round ink send button at its right. Over it, one line of scope. Under it, "Start a
request to Tech" with the Basecamp mark and five white chips, then questions as a quieter row. B3
stands at 96px in the lower-right corner. On a phone it stands in the same corner at its compact
size, in an ink-bordered tile that holds its one control: on the composer's top edge in a
conversation, and inside the reading bar on an article. Where the sidebar is a
drawer (a phone, or inside Rock), one line under the starters picks up a request of yours that is
not filed yet; with the sidebar pinned, that request is already its first line.

FORM: the familiar assistant workspace; seed: none (pinned). "Redesign the Ask experience around
the familiar interaction patterns of Claude." "A familiar conversation sidebar." "B3 should occupy
the lower-right corner." Pass 3: "Use Knowledge, not Library." "Restore the strong request-first
emphasis of the original Ask Rock." "Do not make the landing experience busy again." "Do not
automatically remove it on mobile." The visual world is pinned too: "Preserve the
strongest elements of the approved visual identity while substantially reconsidering the
experience."

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Signature interaction and motion grammar

Signature interaction: the request grows beside the conversation. When idk recognises a request, a
request card appears in the conversation and its panel opens at the right; each fact the visitor
gives lands in its field with a highlighter wash. Filing takes a second explicit yes, and while
that question is open everything else steps back.

Signature mark: the provenance ledger on every article, three rows: written, checked, stamped. The
seal appears only when a person stamped the version being read.

Motion grammar: the interface moves like print, quietly. Colour and state changes take 160ms on
Favor's curve. Panels and the sidebar drawer travel 200 to 240ms with no bounce. A reply streams in
behind an ink period. New facts get the highlighter wash. Confirming a request makes the rest step
back. A person's stamp lands. B3 is where the life is, at its own 12 frames a second: it works only
on authorized events and otherwise only keeps company. Reduced motion keeps every state change and
drops the travel.

## Unresolved

- A dark theme for Rock's dark mode when embedded.
- Whether a person's B3 and personalization preferences are stored per browser or per person in Rock.
