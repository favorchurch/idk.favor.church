# Product

<!-- impeccable:product-schema 1 -->

> **Status: initial design approved by the founder on 2026-12-09. The gold stamp has not been
> issued.** Marco's words: "approved initial design, merge allowed, gold stamp not issued. file
> follow-ups for motion and pruning." The follow-ups are
> [motion review](https://github.com/favorchurch/request-intelligence/issues/47) and
> [pruning](https://github.com/favorchurch/request-intelligence/issues/48).
>
> Written on 2026-12-09 for the idk.favor.church design mission from
> [planning issue 44](https://github.com/favorchurch/request-intelligence/issues/44),
> [docs/context/founder-intent.md](docs/context/founder-intent.md) and the founder's answers in that
> session. Founder intent still governs. The approval covers the design direction. The lines below
> marked proposed or undecided are still proposed or undecided.

## Platform

web

## Stack

The founder's answer (2026-12-09): "I need something less static, since I'm allowing editors and
reviewers in the future in case staff notices something wrong."

Delegated from that: the design prototype in `prototype/` is a client-side app (Vite, React,
TypeScript) whose articles, feedback and editorial states are data, held in an in-browser mock store,
so flagging, editing and reviewing can be tried rather than pictured. It calls no service. The
production stack, hosting and storage are Opus's decision and are not settled by the prototype.

## Users

Founder-confirmed order (2026-12-09): **staff at a desk come first.**

- **Favor staff**, at a desk between other work, with Rock, Basecamp and Google Chat already open.
  They want an answer or a filed request without learning another system. New staff meet many SOPs
  at once and stop asking; they are who the name is for.
- **Leaders, captains and volunteers**, mostly on a phone, reading the knowledge they are allowed to
  see. Fully designed, second in priority.
- **Any signed-in Rock user**, who can read broadly visible articles and nothing else.
- **Editors and reviewers**: selected staff who correct an article or approve a correction.
- **Unauthenticated visitors** see a sign-in page and no article, title or count.

## Product Purpose

idk.favor.church is where someone at Favor goes when they do not know something. It answers from a
living knowledge base, and when the answer is "you need to ask Tech", it helps them file a complete
Basecamp request. Not knowing is treated as the normal way in, not a failure.

It succeeds when a new staff member asks instead of working around the SOP, when a request reaches
Basecamp complete the first time, and when an article that has gone wrong gets noticed and fixed by
the people who read it.

## Positioning

- **idk.favor.church** is the product. Always lowercase.
- **B3** is the character and knowledge worker: a small banana in mint-striped pajamas.
- **Bananabot** (`bananabot@favor.church`) is B3's organizational account, the identity its
  knowledge work runs under. It is separate from every user's delegated permissions.
- **IDK Rock** is the first operational capability, provisionally named: the Ask Rock request
  compiler, presented in idk.

What a neighbouring help centre could not truthfully claim: every answer says where it came from
and when a person last checked it, the worker keeping it fresh is visible, and "I don't know" is an
answer the product is allowed to give.

## Operating Context

- Basecamp stays the request record. Google Chat stays where staff talk. Rock stays the operational
  system and the authority for who someone is and what they may see.
- The standalone app is the primary experience. Rock may embed it instead of keeping a second
  frontend ([rock-pages #1233](https://github.com/favorchurch/rock-pages/pull/1233) is that frontend
  today).
- Requests begin in meetings and in chat more often than in Basecamp. Templates are exhaustive on
  purpose; the difficulty is reaching them.
- "Public" means visible to any signed-in Rock user. Nothing is public on the internet.

## Capabilities and Constraints

Decided by the founder:

- A conversation-first landing page, starting from the existing Ask Rock experience.
- IDK Rock: request templates, validation, a draft to review, and an explicit confirmation before
  anything is filed, under the staff member's own Basecamp connection. Claude Sonnet is the planned
  backend. Existing approval, filing and spend gates stay.
- A Knowledge section: browsable, searchable articles with friendly addresses such as
  `idk.favor.church/basecamp-101`, and quick links.
- A small B3 companion in the lower-right corner of knowledge articles, which moves when knowledge
  work is really happening, can be minimized, and never blocks reading.
- Visibility, editing and publishing are three separate permissions, all decided by Rock Security.
  Rock Auth0 signs people in. Unknown or revoked means no.
- Nothing restricted leaks: not through search, navigation, counts, the companion's movements or
  metadata.
- Editors and reviewers will exist, so that staff who notice something wrong can get it fixed.

Proposed by this design, not yet decided:

- Fresh from B3, last-reviewed dates, source references, "helpful" and "needs updating" feedback,
  related articles, and the friendly "I don't know" state.
- The editorial path: a reader flags, an editor corrects, a reviewer approves, the article is
  published. B3 may draft; a person publishes.
- How B3 is credited in authorship and history.

Not decided anywhere, and not to be assumed:

- Which Rock groups map to which visibility tier, and who may edit or publish.
- Where articles are stored and how they are indexed.
- Whether B3 may ever publish a class of content without a person.
- What an unauthenticated visitor gets for an article address: this design proposes the sign-in
  page, with the same response whether or not the article exists.
- The final product name, the IDK Rock name, and the repository rename.

Words to keep: **request**, **requester**, **template**, **draft**, **confirmation**, **attestation**
(as defined in [CONTEXT.md](CONTEXT.md)); **article**, **quick link**, **source**, **last reviewed**.

## Brand Commitments

- The visual world is "Favor print, at work", approved as the initial design on 2026-12-09 and
  recorded in [DESIGN.md](DESIGN.md).
- Unmistakably Favor: the Favor Church 2026 system (paper `#FEF1E8`, ink `#121411`, orange
  `#F45500`, blue `#007FAE`, yellow `#FFB42A`; Favorvetica and Favor Sans), from
  `favorchurch/rock-dashboards` `design/`.
- Yellow and blue were the founder's exploratory colours. Astra's B3 palette (outline `#3C4133`,
  peel `#FFE674`, cheek `#F2A179`, pajama mint `#A4D9BA`) is the second reference. The final
  direction was the designer's to propose and Marco's to approve.
- B3 is Astra's character at commit `ad0b298`. It is used as it is: silhouette, palette and its
  twelve behaviours. It is never redrawn.
- Not another corporate AI dashboard. Playful and warm, and still fit for daily church operations.
- Voice follows `speak-like-favor`: a peer, plain-spoken, hospitable.

## Evidence on Hand

- B3's source and guide: the `b3-pet` bundle at `ad0b298` (`README.md`, `site/pet.js`,
  `site/art.js`), not yet published to GitHub.
- The Ask Rock page and its 52 captured states: `favorchurch/rock-pages`
  `pages/internal/requests/ask_rock/` on `feat/ask-rock-page`.
- The service contract the page speaks: `docs/architecture/ask-rock-wire-contract.md` on
  [PR #43](https://github.com/favorchurch/request-intelligence/pull/43).
- Favor's tokens, fonts and motifs: `favorchurch/rock-dashboards` `design/`.
- **Absent, and not to be invented:** real knowledge articles, usage data, interviews, any real
  Bananabot activity. Every article, person and event in the prototype is synthetic and labelled so.

## Product Principles

1. **Not knowing is the front door.** The first thing on the page is a place to ask.
2. **Say what is true.** A draft is a draft, a simulation is labelled, and "I don't know" is said
   plainly with a next step.
3. **Nothing happens that you did not confirm.** Filing and publishing each take an explicit yes
   from a person allowed to give it.
4. **Show where it came from.** Every article carries its sources, its author and when a person
   last reviewed it.
5. **Alive, never in the way.** B3 moves because work is happening. Reading and the task always win.

## Accessibility & Inclusion

WCAG 2.2 AA. Everything works with a keyboard alone and on a phone. Motion respects
`prefers-reduced-motion`, and the companion can be paused or minimized by anyone. B3's activity has a
text equivalent; idle movement is never announced. Status never depends on colour alone. English
only.
