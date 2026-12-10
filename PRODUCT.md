# Product

<!-- impeccable:product-schema 1 -->

> **Status: second design pass, 2026-12-10, waiting for the founder's gold stamp.** The first pass
> was approved as an initial design on 2026-12-09 without the stamp. The founder then revised the
> direction: "idk is my personal assistant, backed by our collective knowledge." This file records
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

idk is each person's own assistant at Favor, backed by what Favor collectively knows. You tell it
what you need. If that is work for Tech, it gets a complete Basecamp request ready with you and
files it when you say so. If it is a question, it answers from the knowledge base and says where
the answer came from. Not knowing is treated as the normal way in, not a failure.

It succeeds when a new staff member asks instead of working around the SOP, when a request reaches
Basecamp complete the first time, when someone comes back to their own conversations and their own
corner of the library, and when the knowledge base stays right without anyone being its bottleneck.

## Positioning

- **idk** is the product and the assistant you talk to. Always lowercase. It is yours: your
  conversations, your history, your library.
- **B3** is the character and the steward of the shared knowledge base: a small banana in
  mint-striped pajamas. It lives in the lower-right corner.
- **Bananabot** (`bananabot@favor.church`) is B3's operational identity, the account its knowledge
  work runs under. It is separate from every person's delegated permissions, and its authority
  never extends to filing a request for someone.
- **Your library** is one person's view of the shared knowledge base.

What a neighbouring assistant or help centre could not truthfully claim: it is request-first and
never files without a second explicit yes; every article keeps three claims apart (who wrote it,
what checked it, whether a person stamped it); what it suggests to you comes with its reason and an
off switch; and "idk" is an answer it is allowed to give.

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
  Basecamp pipeline is the primary use. Questions are a valued second.
- **Attachments**: images and files, several at a time, with clear uploading, processing and error
  states. Streaming answers, stop and retry.
- **The request appears when it is relevant**, beside the conversation, and consequential actions
  take an explicit confirmation. The existing safeguards stay: a second explicit yes that names
  where it goes and as whom, any edit voids it, and "submitted" appears only with a receipt. Filing
  is under the person's own delegated Basecamp identity.
- **Knowledge is a personal library**: starred articles, bookmarks by section, recently viewed,
  resume reading, suggestions, quick links, search, related knowledge, and for writers a private
  view of their own contributions. Communal publication activity is not the primary experience.
- **Suggestions may draw on the person's own Rock usage**, must say why, and must be the person's
  to control. They never expose a restricted article, a private record, another person's behaviour
  or sensitive telemetry.
- **B3 is an autonomous steward.** Bananabot discovers, drafts, validates, publishes, updates and
  maintains eligible knowledge within its authorized scope. A person's stamp is an endorsement, not
  a prerequisite. Editorial provenance, automated verification and human endorsement are kept
  apart, and nothing implies a person reviewed what they did not. Sensitive and exceptional
  decisions escalate to a person.
- **B3 lives in the lower-right corner**, alive and unobtrusive, minimizable, and honest: work
  states come only from authorized activity events.
- **Privacy**: nobody sees another person's conversations, attachments, history or suggestions.
  Rock Auth0 signs people in and Rock Security is the authority. Knowledge visibility stays tiered.
  Unknown or revoked means no.

Proposed by this design, not yet decided:

- The three-row provenance ledger (written, checked, stamped), and a stamp that names its version
  and does not carry forward when the article changes.
- What B3 may publish alone and what it must escalate: see
  [docs/design/stewardship.md](docs/design/stewardship.md).
- Section owners as the people who decide escalations and may stamp.
- The signals behind suggestions and their contract: see
  [docs/design/personalization.md](docs/design/personalization.md). No Rock signal is assumed to exist.
- Attachment limits, and how long conversations, files and reading history are kept.
- A writer's correction being published without a second person when B3's check passes.

Not decided anywhere, and not to be assumed:

- Which Rock groups map to which visibility tier, who may write, and who owns a section.
- Where articles, conversations and attachments are stored, and for how long.
- Bananabot's real publication permissions. This design does not assume unrestricted ones.
- A dark theme for Rock's dark mode.

Words to keep: **request**, **requester**, **template**, **draft**, **confirmation**, **attestation**
(as defined in [CONTEXT.md](CONTEXT.md)); **article**, **source**, **written**, **checked**,
**stamped**, **section**, **library**, **star**, **bookmark**, **suggestion**.

## Brand Commitments

- The visual world is Favor's 2026 campaign print, put to work: approved in the first pass and kept.
  It is recorded in [DESIGN.md](DESIGN.md).
- The playful lowercase `idk` voice stays, and is used where it is true: the wordmark, the working
  line, "idk." when there is no answer, "idk who you are yet.", "idk that page.", and "what idk
  knows about you."
- B3 is Astra's character at commit `ad0b298` of `favorchurch/b3-pet`. It is used as it is and
  never redrawn.
- Claude is the reference for familiarity and usability, not for looks. idk does not look like it.
- Not another corporate AI dashboard, and not a communal workspace. Playful and warm, and still
  fit for daily church operations.
- Voice follows `speak-like-favor`: a peer, plain-spoken, hospitable.

## Evidence on Hand

- B3's source and guide: `favorchurch/b3-pet` at `ad0b298`.
- The Ask Rock page and its guarantees: `favorchurch/rock-pages` PR 1233.
- The service contract the conversation speaks:
  `docs/architecture/ask-rock-wire-contract.md` on
  [PR #43](https://github.com/favorchurch/idk.favor.church/pull/43). It has no attachments, stop
  or retry yet.
- Favor's tokens, fonts and motifs: `favorchurch/rock-dashboards` `design/`.
- **Absent, and not to be invented:** real knowledge articles, real usage data, any real Rock
  signal, any real Bananabot activity, interviews. Every article, person, signal and event in the
  prototype is synthetic and labelled so.

## Product Principles

1. **It is yours.** Your name, your conversations, your library. Shared knowledge is read through
   your own corner of it.
2. **Requests first.** The fastest path on the page is from "what I need" to a complete request.
3. **Nothing happens that you did not confirm.** Filing, sending a correction, deleting and
   stamping each take an explicit yes from the person allowed to give it.
4. **Say what is true.** A draft is a draft, a simulation is labelled, written is not checked,
   checked is not stamped, and "idk" is said plainly with a next step.
5. **Explain yourself.** A suggestion says why. An article says where it came from. A stopped
   decision says why B3 stopped.
6. **Alive, never in the way.** B3 moves because work is happening. The conversation and the
   reading always win.

## Accessibility & Inclusion

WCAG 2.2 AA. Everything works with a keyboard alone and on a phone. Motion respects
`prefers-reduced-motion`, and B3 can be paused or minimized by anyone. B3's activity has a text
equivalent; idle movement is never announced. Status never depends on colour alone: a switch says
on or off, a status pill carries its word. English only.
