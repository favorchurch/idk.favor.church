# Design pruning assessment

Status: decided at the design level on 2026-12-10, in the second design pass, and amended in the
third (see "Design pass 3" below). The founder
authorized these calls: "make design-level pruning decisions using your own judgment rather than
waiting for Marco to approve each individual candidate." This closes the design half of
[Task: prune the idk design before engineering starts](https://github.com/favorchurch/idk.favor.church/issues/48).
The repository rows that are Opus's or the founder's to carry out say so.

The test for each thing: does it duplicate another interface, make idk feel communal, distract
from the conversation, create editorial administration, need the founder's ongoing involvement, or
cost more than it gives.

## The candidates in issue 48

| # | Candidate | Decision | Why |
|---|---|---|---|
| 1 | B3 reading along while an article scrolls, and dozing | **Cut** reading along. **Kept** dozing | Reading is a work pose, and nothing was being read. Resting is honest and says nothing false |
| 2 | "Yes, this helped" | **Cut** | It stored a click nothing read. "Needs updating" does a job and stays |
| 3 | "Tell the editors it's missing", and the unanswered-questions queue | **Cut** | A second inbox, and editorial administration. A missing answer is a signal Bananabot can take from the conversation itself; that is Opus's to design, not a button |
| 4 | "Fresh from B3" in two places | **Cut**, both | Communal publication activity. What is kept is personal: "Updated since you read it" on your own articles |
| 5 | Quick links in three places | **Kept, in one place** | Your library's aside, chosen from your role and editable by you. Gone from the landing and from articles |
| 6 | The per-article history page | **Kept, folded into the article** | Autonomous publishing makes version history matter more. It is a disclosure at the foot of the article, not a page |
| 7 | "Pick up where you left off" on the ask landing | **Kept, as one line, only where the sidebar is a drawer** | For a request of yours that is not filed yet, on a phone or inside Rock. With the sidebar pinned, that request is already its first line, so the card would be a second call to the same thing |
| 8 | Two searches | **Merged into one** | One search, opened from the sidebar, the library or the keyboard, over your conversations and the knowledge base |
| 9 | The title settling into register | **Cut** | The one decorative motion. A tool people open many times a day should not perform on arrival |
| 10 | Pause B3 in two places | **Kept**, beside B3 and in your settings | Astra asks for it within reach of B3. Settings is where a person looks later. The account menu keeps a shortcut |
| 11 | The editor's plain-text markup | **Kept as a labelled stand-in** | Writers must be able to write. The page says the real editor is not decided |
| 12 | `prototype/public/b3/` | **Deferred to Opus** | Still a byte-identical copy with its hashes. Replace with a pinned dependency on `favorchurch/b3-pet` when the production frontend starts |
| 13 | Favor's font files in `prototype/public/fonts/` | **Deferred to Opus** | Decide one home in the organization and serve WOFF2 |
| 14 | The prototype controls, the design stage, `?slow`, `?bare`, `?as` | **Kept until the stamp, then cut** | Review tools. They leave with the prototype. Their two bugs are fixed below |
| 15 | The Vercel project `idk-design-preview` | **Removed** | The founder removed it on 2026-12-15, at the Tech lead's request not to use it. The prototype is not deployed anywhere; run it locally |
| 16 | `prototype/` itself | **Kept as a reference, not as the seed** | Recommended: Opus builds the production frontend fresh against the service and retires this folder when it reaches parity. The decision is Opus's |
| 17 | `.impeccable/` in the repository | **Kept**: the surface brief and the design sidecar | Captures, mocks and builds are already ignored |

## The three items carried over from Favor Review

| Item | Decision |
|---|---|
| Windows overwrite each other's saved state | **Fixed.** `?as=` and `?frame=` give a window its own saved state, so the three previews on the design stage no longer share one record |
| A pinned `?as=` viewer ignores sign-in and sign-out | **Fixed.** `?as=` now only chooses who a window starts as. Sign-in and sign-out work in it |
| A sent-back correction cannot be reopened and resubmitted | **Fixed by redesign.** A returned correction keeps its text. "Fix it and send again" reopens the writer's own draft |

## Pruned in this pass, beyond the list

| Removed | Why |
|---|---|
| The `review` destination and the editorial queue (flag, edit, review, publish by a person) | The founder is not the bottleneck and nobody else should be. Bananabot publishes what its sources settle. A person sees only what it will not decide alone |
| "Editor" and "reviewer" as roles | Replaced by two smaller things: a **writer** (the contribution permission) and a **section owner** (decides escalations, may stamp) |
| The top bar, with its navigation, its find field and its Basecamp status pill | The sidebar is the navigation. Basecamp's status is shown where it matters: on the request, and in your settings |
| The yellow band with B3 at three times size, and the blue band with B3 on it | "Do not make the mascot dominate the landing page." The yellow is now the whole asking screen. B3 is in the corner |
| The page footer | It repeated the wordmark and a link to one article |
| B3's name and stripe on every reply | You talk to idk. The stripe is for B3's knowledge work |
| B3 beside the "not found" and sign-in messages | B3 lives in one place. In the corner it is unsure, or says hello |
| "Start here" as a fixed, shared list on the knowledge index | Replaced by suggestions with a reason, and a short starter list only for someone with nothing personal yet |
| Per-article quick links | The article's own text and "On this page" do that job |
| "Sign out" as a section of the settings page | It is in the account menu |

## Design pass 3: what changed about these calls

Pass 3 (2026-12-10) follows the founder's later direction. Four calls above are superseded. They
are left as written so the record is honest, and corrected here.

| Call above | Now | Why |
|---|---|---|
| 3. "Tell the editors it's missing" cut, and "a missing answer is a signal Bananabot can take from the conversation itself" | **Replaced by "send this to B3", with consent** | The founder decided the flow: the person is offered the option, inspects what is shared, and chooses. Nothing is taken from a conversation by itself. There is still no queue for editors: the question goes to Bananabot, and the asker gets a receipt. See [knowledge-gaps.md](knowledge-gaps.md) |
| 4. "Fresh from B3" cut as communal publication activity | **Still cut as a feed.** A dated record of what changed to articles exists at `/knowledge/record`, and "New" and "Updated" tags on rows | The mission asks that the knowledge base be seen to grow and be maintained, "without turning it into an organizational activity dashboard". The record is about articles, never readers, with no counts |
| "Start here" as a fixed shared list, cut | **Back as a category** in Explore, and as the fallback when someone has no suggestions | Explore needs a front door for new people. It is a place in the tree, not a pinned list on a personal page |
| B3 as a tab wherever the corner was needed | **B3 stands on every screen** | The founder: enabled and visible by default on desktop and mobile. See [b3-integration.md](b3-integration.md) |

Also in pass 3:

| Changed | Why |
|---|---|
| "Library" retired for "Knowledge" | The founder's word |
| The landing's starters are the five request kinds again, under "Start a request to Tech" | The request-first emphasis of the original Ask Rock. One labelled row, so the landing is not busy |
| "People plan around this" removed as a reason B3 stops | It made a person approve routine updates. Bananabot publishes what a source settles |
| The 46px shelf and B3's "peek" panel | Removed with the tab-by-default. Compact B3 needs neither |
| Reading history "12 months, rolling" | Replaced by the founder's decision: kept until cleared |

Considered and left out of pass 3:

| Left out | Why |
|---|---|
| A count of articles published this week, a "B3 has been busy" strip, charts | That is the dashboard the mission rules out |
| Notifying the asker outside idk when Bananabot follows up | Contacting staff needs the founder's say-so. Listed as open |
| A person rolling back an article | Bananabot owns corrections and rollback. A person's lever is "needs updating" |
| People making their own reading paths | Stars and bookmarks already do the personal job |
| Tags as a second taxonomy | Three levels, a kind and a campus already filter. A fourth axis costs more than it gives |
| Syntax colouring in code | Colour is spoken for in this system |

## Kept on purpose

Attachments, your history, search, stars, bookmarks, reading history, suggestions with their
reason and their off switch, every request safeguard, the two-step filing confirmation, version
history, sources on every article, "needs updating", the three visibility tiers, keyboard access,
reduced motion, pause and minimize for B3, and every "simulated" label.

## Deferred, with a reason

| Deferred | Why |
|---|---|
| Shelves you name yourself, for bookmarks | Bookmarks are grouped by the library's sections. Named shelves add a manager to maintain. Add them if people ask |
| Editing or re-asking an earlier message | Retry and stop cover the common cases. Branching a conversation is a large feature for a small need |
| Starring or pinning a conversation | The history is short and searchable. Rename and delete are enough to start |
| Sharing a conversation | It contradicts "nobody else can see it" until there is a designed, deliberate way to do it |
| A list of all your requests and their status | That is Basecamp's job, and the notification bridge's. idk marks which of your conversations carry a request, and stops there |
| A dark theme | Needed for Rock's dark mode. Not designed in this pass |
| Notifications from idk | Google Chat is where staff are told things. That is the bridge's work |

## After the founder's review of pass 3

Marco reviewed pull request 52 and made these calls. They replace what the tables above say.

| Was | Now | Why |
|---|---|---|
| Stars for articles and bookmarks for sections | **Stars only.** Bookmarks are removed | "Star and bookmark seems the same thing, keep only one." A section is now reached by its own link |
| A bookmark control on each section heading | **Copy link** on each section heading and sub-heading | The copied link is shareable: it opens that section for anyone who may read the article |
| "Yes, this helped" was cut in pass 2 because nothing read the click. Readers had "needs updating" | **"was this useful?"** with "This is useful" and "Not useful". The note to B3 sits behind "Not useful" | Something reads the click now: B3 gets the counts as a signal. One tap is asked of everyone, a note of nobody |
| Provenance said B3 wrote the article, and left it there | **A plain line on every article B3 wrote or published:** "B3 is AI, so this article can be wrong" | A simple disclaimer, said before the reading starts |
| One ground, paper, for everything in Knowledge | **Three grounds:** a deep blue strip for where you are, a pale blue side rail, a white sheet for the article | "Not everything needs to look super cohesive." Separation helps a reader keep to the article |
