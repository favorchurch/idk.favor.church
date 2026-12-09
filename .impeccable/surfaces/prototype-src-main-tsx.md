---
version: 1
slug: "prototype-src-main-tsx"
primary_target: "prototype/src/main.tsx"
related_targets: []
---

# idk.favor.church: app shell and ask landing

Scope: the whole prototype app in `prototype/`. The first surface is the ask landing (`/`).
Visitor mode: Operate for ask, the conversation workspace, the editor and review; Read for
articles and the knowledge index, which inherit this world.

Audience and job: Favor staff at a desk between other work, who need an answer or a filed Basecamp
request without learning another system. Leaders, volunteers and members read what they may see.
Constraints: mock data only, B3 used unmodified from `ad0b298`, nothing restricted leaks, WCAG 2.2 AA.

## Direction contract

THESIS: Favor's own 2026 campaign print, put to work as a tool. Asking is the first thing on the
page and B3 is visibly on shift. It refuses the grey sidebar-and-centred-composer assistant and the
card-grid help centre.

OWN-WORLD: Paper ground `#FEF1E8`, ink `#121411` type and 2px rules, white work surfaces. Each
colour has one job: yellow `#FFB42A` is asking, blue `#007FAE` is knowledge and wayfinding, orange
`#F45500` is the one committing action, pajama mint and jade (`#A4D9BA`, `#70B7A1`) are B3. An ink
scalloped seal means a person reviewed it and appears nowhere else. Favorvetica Bold lowercase
titles ending in a period; Favor Sans for everything else. Lists and ruled tables, not cards.

STORY: The visitor sees that not knowing is expected, asks in plain words, and gets a sourced
answer or a request draft they confirm before anything is filed. They can see who wrote an article,
who reviewed it and when, and say when it is wrong.

FIRST VIEWPORT: A 64px paper top bar: `idk.` wordmark, `ask` and `knowledge`, find, Basecamp status,
account. Below it a full-bleed yellow band about 440px tall. Left: `don't know? ask.` at up to 96px,
one line of support, the white ink-bordered composer about 640px wide with its round ink send
button, and a row of starter chips. Right: B3 at three times size, standing on the band's bottom
edge. Under the band on paper: `fresh from B3.` as ruled rows, and `quick links.` beside it.

FORM: Favor Church 2026 campaign print system, position 3 of 7 on the ordered list;
seed:536c66d5cf088a03.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Signature interaction and motion grammar

Signature move: the pajama stripe. A jade and mint stripe marks everything B3 wrote, suggested or is
doing. It is still at rest and drifts, stepped at B3's 12 frames a second, only while work is
really happening. A moving stripe with a caption is work; B3 moving without one is only company.

Signature interaction: B3 is the working indicator. Sending a message puts B3 through the poses
that match the turn's real steps (reading, thinking, typing, checking), and a confirmed filing or
publication is the only thing that earns the celebration.

Motion grammar: the interface moves like print, quietly: 160ms colour changes on Favor's curve,
no bounce, no section entrances. One authored moment per page: a new page's title settles into
register. New facts in a draft get a highlighter wash that fades. Confirming a request makes the
rest of the screen step back. A person's review lands as a stamp. Reduced motion keeps the state
changes and drops the travel.

## Raises kept from the dealt hand

- One mark reserved for a person's review (design annual plates).
- Each colour has one job, and B3's layer never edits the reading layer (orienteering map).
- B3 renders only at whole multiples of its pixel grid (grid specimen).
- While a request is being confirmed, everything else steps back (title card wall).
- Template fields at table density, not padded into cards (data field).

## Unresolved

- A dark theme for Rock's dark mode when embedded.
- Whether the yellow band appears when embedded in Rock or becomes a contained panel.
