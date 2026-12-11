# Handover: the b3.favor.church design (2026-12-09)

From Fable, the design session, to Marco for approval and then to Opus for engineering.

**Marco approved the initial design on 2026-12-09 and allowed the merge. The gold stamp was not
issued.** His words: "approved initial design, merge allowed, gold stamp not issued. file follow-ups
for motion and pruning." Two follow-ups are open:
[motion review](https://github.com/favorchurch/b3.favor.church/issues/47) and
[pruning](https://github.com/favorchurch/b3.favor.church/issues/48).

**Later the same day Marco renamed this repository to `favorchurch/idk.favor.church`** (renamed again on 2026-12-11, to `favorchurch/b3.favor.church`). What was
checked and changed after the rename is in section 10 of
[the migration readiness assessment](../planning/b3-migration-readiness.md). Where this handover
says the rename is waiting on Marco, it was written before that.

The approval covers the design direction. It does not decide the items in section 2, which are still
proposals, or the items in section 6. No functional engineering has started. Marco provides the
engineering roster separately.

## Where everything is

| What | Where |
|---|---|
| The interactive design | `prototype/`. Run it with `pnpm install --ignore-workspace && pnpm run dev` |
| The approval page | `/design` in the prototype |
| Hosted preview | <https://idk-design-preview-kfs2drbho-favor-church.vercel.app> (start at `/design`). Vercel sign-in required, as a member of the `favor-church` team |
| Product intent | [`PRODUCT.md`](../../PRODUCT.md) |
| The design system | [`DESIGN.md`](../../DESIGN.md) |
| B3: integration and motion | [`docs/design/b3-integration.md`](../design/b3-integration.md) |
| Critique and refinement results | [`docs/design/critique.md`](../design/critique.md) |
| Repository migration readiness | [`docs/planning/b3-migration-readiness.md`](../planning/b3-migration-readiness.md) |
| The direction that was chosen, and why | `.impeccable/surfaces/prototype-src-main-tsx.md` |
| B3's source | [`favorchurch/b3-pet`](https://github.com/favorchurch/b3-pet), private, at `ad0b298`. Published in this session at Marco's request, from Astra's bundle, unchanged |

## What was asked, and what Marco answered in the session

- Primary user: **staff at a desk**. Phone and Rock-embedded are designed, and second.
- The prototype must not be static, because editors and reviewers will exist "in case staff notices
  something wrong". So flagging, correcting, reviewing and publishing all work in it.
- Impeccable: use the latest. Installed 4.13.2, the latest stable release, verified identical to
  upstream's `skill-v4.13.2` tag. (4.13.6 is tagged beta on npm.)
- Impeccable's own review and documentation agents may be used.
- A new, sign-in-protected Vercel preview is wanted for the prototype.
- Visual world: **Favor print, at work**, chosen from four.

## 1. Design decisions made (approved as the initial design)

**The world.** Favor's 2026 campaign print, used as a tool: paper ground, ink type and rules, white
work surfaces, lowercase Favorvetica titles ending in a period, lists and ruled tables instead of
cards.

**Each colour has one job.**

| Colour | Job |
|---|---|
| Yellow `#FFB42A` | Asking: the ask band, what you said, the highlighter on something new |
| Blue `#007FAE` | Knowledge and links |
| Orange `#F45500` | The one action that commits: file a request, publish an article |
| Pajama mint and jade | B3: anything it wrote, suggested or is doing |
| Ink `#121411` | Text, rules, the everyday button, and where you are in the navigation |
| The ink seal | A person reviewed this. Used nowhere else |

**Structure.** Two destinations, `ask` and `knowledge`, plus `review` for editors. Articles live at
the top level (`/basecamp-101`).

**B3.** Used unmodified. It greets on the ask page, is the working indicator in a conversation, and
is the companion in the corner of an article. Work and company are kept apart: see the B3 document.

**Honesty rules, carried from the existing Ask Rock page and extended.**

- Nothing is filed until a second, explicit yes that names where it goes and as whom.
- Any edit voids the confirmation.
- "Submitted" appears only with a receipt.
- B3 says "I don't know" when no reviewed article answers, and offers the next step.
- An article a reader has flagged says so to every reader until it is sorted.
- A person publishes. B3 drafts.

**No leaks.**

- Signed out, every address gives the same sign-in page: no title, no count.
- Signed in, "does not exist" and "not yours to see" are one page with one message.
- A conversation belongs to the person who started it. Nobody else can list it or open it.
- What a reader writes when flagging an article, and who they are, is shown to editors only.
- Lists, search, counts, related links, quick links and topics show only what the viewer may read.
  A topic with nothing visible is not shown at all.
- B3's activity carries no content, and work the viewer may not see produces no event.

**Type.** Favorvetica Bold for titles. Favor Sans for the interface. Helvetica Neue, then Arial, for
long reading, which is what Favor's own system specifies for body copy. Favor Sans Regular is a
sturdy face and reads heavy at paragraph length.

## 2. Proposed features (designed, not decided)

| Feature | In the prototype | Needs |
|---|---|---|
| Three visibility tiers: everyone signed in, leaders and staff, staff only | Yes | Rock Security to say which groups map to which |
| Flag, correct, review, publish | Yes | An editorial policy, revision storage, an audit trail |
| "Fresh from B3" and the change log | Yes | A decision on what counts as a publishable event |
| Sources with a checked date on every article | Yes | A source model |
| "Yes, this helped" and "needs updating" | Yes | A decision on whether "helped" is stored at all |
| "Tell the editors it's missing" | Yes | The same queue as flags |
| Editorial history per article, crediting B3 and people | Yes | Revision storage |
| Sign-in page for every signed-out address | Yes | Issue 44 lists this as undecided |
| B3 reading along and dozing | Yes | Marco's taste |
| A kind on each conversation step, to drive B3 | Mapped in the mock | A change to PR 43's step event, or a host mapping |

## 3. What is mocked

Everything that would touch a system.

| Mocked | How | File |
|---|---|---|
| Sign-in and people | Six synthetic personas | `src/data/people.ts` |
| Articles, sources, history | Eight synthetic articles | `src/data/articles.ts` |
| Storage | The browser's local storage | `src/store/store.ts` |
| Authorization | One function in the browser | `src/store/access.ts` |
| B3's replies | Scripted by keyword. No model | `src/services/askService.ts` |
| Filing to Basecamp | A timer and a fake reference | `submit()` in the same file |
| Publishing | A local state change | `actions.publish` in the store |
| B3's activity | A local emitter | `src/services/activity.ts` |

The interface labels this: a line across the top of every page, a "scripted demo" tag on each
conversation, "simulated" beside every B3 caption, and "Simulated. Nothing was filed in Basecamp."
on the receipt.

## 4. For Opus

### Keep

- **PR 43 is the service.** The mock mirrors its turn events, artifact states and field provenance
  on purpose, so the frontend can be pointed at it with little change.
- **rock-pages PR 1233's tested guarantees.** They are listed in the migration document. The
  standalone frontend should pass the same cases.
- **B3's activity contract**, exactly as Astra wrote it.

### Build new

Nothing about knowledge exists in the service yet.

| Need | Notes |
|---|---|
| Article storage and revisions | Undecided in issue 44. The design assumes: a published version, at most one waiting change per article, and a history |
| Article routes | `GET /{slug}` for a reader; unknown and unauthorized must answer identically |
| Search and listing | Filtered on the server, before ranking and before any count |
| Retrieval for B3's answers | The same filter. An answer may only cite articles the asker may read |
| Feedback and the review queue | Flags, missing-answer reports, waiting changes |
| Edit and publish | Two separate permissions, each checked on the server; publish records who and when |
| The activity stream | Polling is enough to start. Authorize before selecting; send four fields |
| A reserved-word list for slugs | Started in `prototype/src/app/router.tsx` |

### The visibility rule is the security boundary, and the prototype's is not one

`src/store/access.ts` hides things in the browser. That is a design aid. In the real application the
same rule must run on the server for every route, list, search, count, related link, quick link,
preview, export, retrieval call and activity event, and unknown or revoked must mean no. The places
the design relies on it are marked with comments in the pages.

### Small things worth knowing

- The prototype's stack (Vite, React, TypeScript, no router library, plain CSS with custom
  properties) is a prototype's stack. Marco asked for something less static than HTML files; he did
  not choose a production framework.
- `prototype/` has its own `package.json` and lockfile and is excluded from the root ESLint run and
  from the service's Vercel deployment. The root `pnpm run check` does not cover it; `pnpm run check`
  inside it does (typecheck, 19 tests, build).
- `prototype/tests/` states the no-leak and honesty rules as tests: who can see which articles,
  that a restricted article answers like a missing one, that search never returns what the viewer
  may not read, that a published correction changes what B3 answers, that a draft edit made while
  B3 is working is kept, and that a conversation belongs to its owner. They run against the mock,
  and are meant to be carried to the real service.
- Fonts are Favor's own, copied from `favorchurch/rock-dashboards`. They are served as OTF. Convert
  to WOFF2 before production.
- There is no dark theme. Rock has one. See the open decisions.
- The request draft panel becomes a full-screen sheet under 1100 px, as in PR 1233.

## 5. Verified, read, not verified

**Verified in this session**

- The `b3-pet` bundle is complete and its head is `ad0b298a412a330d52017b94daf1cdc049b00c07`.
  `favorchurch/b3-pet` `main` reads back the same commit (`gh api`).
  `prototype/public/b3/pet.js` is byte-identical to it (`cmp`).
- Impeccable 4.13.2 matches upstream's tag file for file (`diff -r`, no differences).
- `pnpm run check` at the repository root: 363 tests pass, boundaries pass, build passes.
- The prototype typechecks, passes its 19 tests, and builds.
- In a browser: the ask landing, a full request from first message to simulated receipt, the
  confirmation stepping back, B3's poses following a turn, simulated activity on an article with its
  caption, the knowledge index, search with no result, an article, the review screens, sign-in, not
  found, the Rock-embedded layout, and the phone layouts at 390 px.
- The editorial loop, end to end: an editor corrected a flagged article and sent it for review; the
  publish button stayed off until the reviewer ticked "I checked this against its sources"; on
  publish the article changed, its flag cleared, the reviewer and date updated, and B3 celebrated
  with "An update was just published".
- Impeccable's detector: no findings. Its first-viewport check: passes at 1440 and 390 wide.

**Read, not rechecked**: everything about PR 43 and rock-pages PR 1233 comes from their
descriptions and documents.

**Not verified**

- Screen reader behaviour. Roles and names are in place; nobody listened to it.
- Any browser other than Chrome. Any real phone.
- Contrast was designed to WCAG AA from the token values and not measured with a tool on the
  rendered pages.
- Astra's hosted playground was not opened. B3 was studied from the source and run locally.
- The "send back" path and the inline field editor in the request panel were built and typechecked
  but not driven in a browser.

## 6. Blockers and decisions waiting on Marco

1. **The gold stamp.** The initial design is approved. The gold stamp is not issued, and the motion
   review and pruning follow-ups are open.
2. **The repository rename.** Ready, with a list. See the migration document.
3. **`favorchurch/b3-pet`.** Done: created private and pushed at `ad0b298` on Marco's instruction.
   It has no ruleset, code owners or README beyond Astra's; those are a follow-up.
4. **Visibility tiers and who may edit and publish.** Rock Security's decision.
5. **Where articles live.** Undecided since issue 44.
6. **Whether B3 may ever publish without a person.** The design says no.
7. **Signed out: sign-in page or 404.** The design says sign-in page.
8. **A dark theme** for Rock's dark mode.
9. **Host names**: `b3.favor.church` and `b3-preview.favor.church` are recommended.
10. **Motion has not been independently reviewed.** Deferred by Marco; tracked as
    [Task: independent motion review of the B3 design](https://github.com/favorchurch/b3.favor.church/issues/47).
11. **Bananabot.** Not touched. The design only names the account where an account is the honest
    answer.

## 7. Two mistakes made while deploying the preview, and what was done

Both are closed. They are written down because "finish honestly" means saying so.

1. **The first deployment was public for about three minutes.** A new Vercel project promotes its
   first deployment to production with no sign-in protection. From about 5:22PM to 5:25PM Manila
   time on 2026-12-09, `idk-design-preview.vercel.app` served the prototype, including Favor's
   proprietary font files, to anyone with the address. Sign-in protection was then switched on for
   every deployment of the project (`ssoProtection: all`), and that first deployment was removed.
   Nothing in the prototype is real data. Whether anyone fetched it in that window was not checked;
   the project's access logs would show.
2. **`vercel link` connected the new project to this repository.** The first push of the design
   branch therefore triggered a build of the repository root, the service, inside the prototype's
   project. It was behind sign-in and had no environment variables. Git was disconnected from the
   project and that deployment was removed. The project now deploys only by hand from `prototype/`.

What remains in Vercel: one project, `idk-design-preview`, with one preview deployment, protected,
not connected to Git, with no environment variables. To remove it entirely:
`vercel project rm idk-design-preview --scope favor-church`.

## 8. What this session did not do

No model call. No Basecamp, Rock, Auth0, DNS or Upstash change. No Rock Security grant. No merge.
No rename. Bananabot was not accessed or configured.

Two things it did create outside this repository, both at Marco's request: the private repository
`favorchurch/b3-pet`, and the Vercel project `idk-design-preview` for the prototype.
