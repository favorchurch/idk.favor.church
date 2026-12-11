# Product

<!-- impeccable:product-schema 1 -->

> **Status: third design pass, 2026-12-10. Gold Stamp granted by the founder on 2026-12-10 ([PR 52](https://github.com/favorchurch/b3.favor.church/pull/52)); engineering authorized. The stamp is design approval, not production release authority, and the final design had no independent ship verdict.** The first pass
> was approved as an initial design on 2026-12-09 without the stamp. The founder then revised the
> direction: "B3 is my personal assistant, backed by our collective knowledge." This file records
> that direction. [Founder intent](docs/context/founder-intent.md) still governs requests,
> Basecamp and the standing limits. Lines marked proposed or undecided are still proposed or
> undecided, whatever happens to the stamp.

## Platform

web

## Stack

The design prototype in `prototype/` is a client-side app (Vite, React, TypeScript) with an
in-browser mock store, so a conversation, an attachment, a star, a stamp and an escalation can be
tried rather than pictured. It calls no service. The production stack, hosting and storage are
Opus's decision and are not settled by the prototype.

## Users

Founder-confirmed order: **staff at a desk come first.**

- **Favor staff**, at a desk between other work, with Rock, Basecamp and Google Chat already open.
  They want a request filed, or an answer, without learning another system. New staff meet many
  SOPs at once and stop asking; they are who the name is for.
- **Leaders, captains and volunteers**, mostly on a phone, reading the knowledge they may see and
  asking questions. Fully designed, second in priority.
- **Any signed-in Rock user**, who can read broadly visible articles and ask about them.
- **Writers**: people with the contribution permission, who write and correct articles.
- **Section owners**: people who decide what B3 will not decide alone in their section, and who may
  stamp an article there.
- **Unauthenticated visitors** see a sign-in page and no article, title or count.

Every one of them is one person with their own assistant. Nobody is "the team" in this product.

## Product Purpose

B3 is each person's own assistant at Favor, backed by what Favor collectively knows. You tell it
what you need. If that is work for Tech, it gets a complete Basecamp request ready with you and
files it when you say so. If it is a question, it answers from the knowledge base and says where
the answer came from. Not knowing is treated as the normal way in, not a failure.

It succeeds when a new staff member asks instead of working around the SOP, when a request reaches
Basecamp complete the first time, when someone comes back to their own conversations and their own
knowledge, when a question nobody could answer becomes an article the next person finds, and when
the knowledge base stays right without anyone being its bottleneck.

## Positioning

- **B3** is the product and the assistant you talk to. Always lowercase. It is yours: your
  conversations, your history, your knowledge.
- **B3** is the character and the steward of the shared knowledge base: a small banana in
  mint-striped pajamas. It is in the lower-right corner of every screen, phone and desktop, unless
  the person minimizes it.
- **Bananabot** (`bananabot@favor.church`) is B3's operational identity, the account its knowledge
  work runs under. It is separate from every person's delegated permissions, and its authority
  never extends to filing a request for someone.
- **Knowledge** is the product's word for what Favor knows. It has two halves. **My knowledge** is
  one person's own: what they read, starred and sent to B3. **The knowledge base** is
  shared and permission-controlled, and **Explore** is how anyone browses it. "Library" is retired.

What a neighbouring assistant or help centre could not truthfully claim: it is request-first and
never files without a second explicit yes; every article keeps three claims apart (who wrote it,
what checked it, whether a person stamped it); what it suggests to you comes with its reason and an
off switch; and "I don't know" is an answer it is allowed to give.

## Operating Context

- Basecamp stays the request record. Google Chat stays where staff talk. Rock stays the operational
  system and the authority for who someone is and what they may see or do.
- The standalone app is the primary experience. Rock may embed it.
- Requests begin in meetings and in chat more often than in Basecamp. Templates are exhaustive on
  purpose; the difficulty is reaching them.
- "Public" means visible to any signed-in Rock user. Nothing is public on the internet.
- The knowledge system is meant to run without the founder's daily involvement.

## Capabilities and Constraints

Decided by the founder:

- **Ask is a conversation**, in the shape people already know: a sidebar with new conversation,
  search and their own history; one conversation; one composer. No modes to choose first.
- **Requests come first.** Helping someone create a complete, accurate request for the existing
  Basecamp pipeline is the primary use, and the one operational action B3 endorses. A person may
  ask broadly and knowledge questions are a valued second. Nothing on the page implies B3 will
  take any other action for them. The five request kinds of the original Ask Rock page (an issue,
  a feature, a form, an email, an app) are the first thing offered under the composer.
- **Attachments**: images and files, several at a time, with clear uploading, processing and error
  states. Streaming answers, stop and retry.
- **The request appears when it is relevant**, beside the conversation, and consequential actions
  take an explicit confirmation. The existing safeguards stay: a second explicit yes that names
  where it goes and as whom, any edit voids it, and "submitted" appears only with a receipt. Filing
  is under the person's own delegated Basecamp identity.
- **Knowledge is personal first, and the whole base is one step away.** My knowledge: continue
  reading, starred articles, recently viewed and full reading history, quick
  links, suggestions where permitted, questions sent to B3, and for writers a private view of
  their own contributions. Explore the knowledge base: categories, sections and subtopics, an A to
  Z index, search and filtering by kind and campus, breadcrumbs, related articles, reading paths,
  central standards beside campus guidance, and the record of what changed. The knowledge base
  shows that it is kept, without becoming a feed of who did what.
- **Rock usage-based personalization is off by default.** Suggestions come from a person's role
  and their own requests in B3. What a person does in Rock is used only after they turn that on,
  and never assumed. Every suggestion says why, and can be dismissed or switched off. Nothing
  suggested exposes a restricted article, a private record or another person's behaviour.
- **B3 owns the knowledge base.** Bananabot (`bananabot@favor.church`) discovers, researches,
  writes, verifies, publishes, corrects, updates and rolls back knowledge on its own. No person,
  including the founder, approves routine articles, corrections, updates or publications. A
  person's stamp is an optional endorsement, never a prerequisite. Editorial provenance, automated
  verification and human endorsement are kept apart, and nothing implies a person reviewed what
  they did not. Escalation to a person is the exception. Stewardship is not authority to expose
  restricted content or to act as a staff member.
- **A question B3 cannot answer can become knowledge.** B3 says it does not know. The person may
  then send the conversation, or a summary, to Bananabot. They see exactly what would go and
  choose it, files included, before anything is shared. Bananabot decides whether it is a
  knowledge gap, work for a person, both or neither, researches it, follows up in the same
  conversation, and may write or improve an article on its own. Work for a person may become a
  Basecamp item that Bananabot owns under its own identity, which is kept visibly apart from a
  request a person files as themselves. Bananabot may tell the founder in Google Chat. Nothing is
  shared with Bananabot silently.
- **B3 is present by default** in the lower-right corner on desktop and phone, alive and
  unobtrusive, minimizable by the person, and honest: work states come only from authorized
  activity events. On a phone it stands at a compact, pixel-exact size, on the composer's edge in
  a conversation, and steps aside while the on-screen keyboard is up.
- **Articles are built from a closed set of components**, never from markup. B3 can lay out a
  procedure, a tutorial, a troubleshooting guide, a policy, a reference or an onboarding guide
  from the same vocabulary. Knowledge content cannot carry HTML or scripts: see
  [docs/design/content-rendering.md](docs/design/content-rendering.md).
- **Retention**: conversations are kept until the person deletes them. Reading history is kept
  until the person clears it. Files and attachments are kept for 30 days and then deleted, with no
  hidden copy: an expired file is shown as expired and is never recreated. These hold subject to
  infrastructure and plan limits, and the founder is told if a limit threatens them.
- **Privacy**: nobody sees another person's conversations, attachments, history or suggestions.
  Rock Auth0 signs people in and Rock Security is the authority. Knowledge visibility stays tiered.
  Unknown or revoked means no.

Proposed by this design, not yet decided:

- The three-row provenance ledger (written, checked, stamped), and a stamp that names its version
  and does not carry forward when the article changes.
- The exceptional cases where B3 stops for a person: see
  [docs/design/stewardship.md](docs/design/stewardship.md).
- Section owners as the people who may stamp, and who receive those exceptional decisions.
- The article component vocabulary and the safe rendering contract: see
  [docs/design/article-components.md](docs/design/article-components.md) and
  [docs/design/content-rendering.md](docs/design/content-rendering.md).
- The knowledge tree (eight categories, their sections and subtopics) and the reading paths: see
  [docs/design/knowledge.md](docs/design/knowledge.md). The real tree is Bananabot's to grow.
- What Bananabot does with a question it is sent, and what the asker is told: see
  [docs/design/knowledge-gaps.md](docs/design/knowledge-gaps.md).
- A person choosing their own campus, so campus guidance can lead. Campus is not read from Rock.
- The signals behind suggestions and their contract: see
  [docs/design/personalization.md](docs/design/personalization.md). No Rock signal is assumed to exist.
- Attachment limits (five files a message, 10 MB each).
- How long a question sent to Bananabot, and what was shared with it, is kept after it is closed.
- A writer's correction being published without a second person when B3's check passes.

Not decided anywhere, and not to be assumed:

- Which Rock groups map to which visibility tier, who may write, and who owns a section.
- Where articles, conversations and attachments are stored.
- The real campus list. The prototype's three campuses are placeholders.
- Bananabot's real publication permissions. This design does not assume unrestricted ones.
- A dark theme for Rock's dark mode.

Words to keep: **request**, **requester**, **template**, **draft**, **confirmation**, **attestation**
(as defined in [CONTEXT.md](CONTEXT.md)); **article**, **source**, **written**, **checked**,
**stamped**, **section**, **category**, **knowledge**, **my knowledge**, **the knowledge base**,
**explore**, **reading path**, **star**, **suggestion**, **component**. Not "library".

## Brand Commitments

- The visual world is Favor's 2026 campaign print, put to work: approved in the first pass and kept.
  It is recorded in [DESIGN.md](DESIGN.md).
- The playful voice stays, and is used where it is true: the `B3.` wordmark, the working
  line, "I don't know." when there is no answer, "B3 doesn't know who you are yet.",
  "B3 doesn't know that page.", and "what B3 knows about you."
- B3 is Astra's character at commit `ad0b298` of `favorchurch/b3-pet`. It is used as it is and
  never redrawn.
- Claude is the reference for familiarity and usability, not for looks. B3 does not look like it.
- Not another corporate AI dashboard, and not a communal workspace. Playful and warm, and still
  fit for daily church operations.
- Voice follows `speak-like-favor`: a peer, plain-spoken, hospitable.

## Evidence on Hand

- B3's source and guide: `favorchurch/b3-pet` at `ad0b298`.
- The Ask Rock page and its guarantees: `favorchurch/rock-pages` PR 1233.
- The service contract the conversation speaks:
  `docs/architecture/ask-rock-wire-contract.md` on
  [PR #43](https://github.com/favorchurch/b3.favor.church/pull/43). It has no attachments, stop
  or retry yet.
- Favor's tokens, fonts and motifs: `favorchurch/rock-dashboards` `design/`.
- **Absent, and not to be invented:** real knowledge articles, real usage data, any real Rock
  signal, any real Bananabot activity, interviews. Every article, person, signal and event in the
  prototype is synthetic and labelled so.

## Product Principles

1. **It is yours.** Your name, your conversations, your knowledge. The knowledge base is shared;
   your experience of it is your own.
2. **Requests first.** The fastest path on the page is from "what I need" to a complete request.
3. **Nothing of yours moves that you did not confirm.** Filing, sending a correction, sending a
   question to B3, deleting and stamping each take an explicit yes from the person allowed to give
   it. B3's own knowledge work needs nobody's yes.
4. **Say what is true.** A draft is a draft, a simulation is labelled, written is not checked,
   checked is not stamped, and "I don't know" is said plainly with a next step.
5. **Explain yourself.** A suggestion says why. An article says where it came from. A stopped
   decision says why B3 stopped.
6. **Present, never in the way.** B3 is there on every screen and moves because work is
   happening. The page is designed around it, and the conversation and the reading always win.

## Accessibility & Inclusion

WCAG 2.2 AA. Everything works with a keyboard alone and on a phone. Motion respects
`prefers-reduced-motion`, and B3 can be paused or minimized by anyone, by touch or keyboard. B3's activity has a text
equivalent; idle movement is never announced. Status never depends on colour alone: a switch says
on or off, a status pill carries its word. English only.
