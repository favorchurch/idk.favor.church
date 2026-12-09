# Personal experience: what is yours, what idk may use, and how you control it

Status: **a design proposal, 2026-12-10.** It covers the privacy boundaries of the second design
pass, the permission-aware personalization concept, and the handling of attachments, deletion and
history. Retention periods and storage are engineering and policy decisions that are **still
open**; section 6 lists them. Every signal in the prototype is synthetic. **No Rock signal is
assumed to exist.**

## 1. Eight things that are kept apart

| Concept | Belongs to | Who can read it | Who decides access |
|---|---|---|---|
| Personal conversations | One person | That person | Nobody. There is no grant that opens another person's |
| Attachments | The conversation they were added to | That person | Same. They leave with the conversation |
| Personal preferences (suggestions, B3, quick links) | One person | That person | The person |
| Personal bookmarks, stars and reading history | One person | That person | The person |
| Shared knowledge | Favor | By visibility tier | Rock Security |
| Knowledge contribution permissions (write, own a section) | A person's grant | Shown to that person | Rock Security |
| Bananabot's operational identity | Favor | Named where an account is the honest answer | Whoever onboards Bananabot. Not this design |
| Human endorsements (stamps) | The person who gave it, on one version | Everyone who can read the article | The stamper gives and withdraws it |
| Autonomous publishing authority | Bananabot, within a scope | Stated on each article it published | Opus's policy. See [stewardship.md](stewardship.md) |

Rock Auth0 signs people in. Rock Security stays authoritative. Unknown or revoked means no.

Two boundaries run through the whole product and are never mixed:

- **Tiered**: shared knowledge is filtered by what the viewer may read, on the server, before
  anything is ranked, counted or suggested.
- **Personal**: a personal record is asked for by its owner's id. It is never listed, and no role,
  including a section owner or an administrator of idk, can open someone else's through the product.

Where they meet, both apply. A person's own star on an article they can no longer read simply
drops out of their library, with no trace that it was there.

## 2. What a person sees about themselves

`what idk knows about you` is one page, reached from the account menu. It shows:

- **You**: who you are signed in as, which tiers you can read, and what else you can do (file
  requests, write, own a section). These come from Rock Security and cannot be changed here.
- **Suggestions**: a master switch, and one switch for each kind of signal, with the actual signals
  idk holds about you written out in words.
- **Your history**: your conversations and files, with "delete all"; a switch to stop remembering
  what you read; "clear" for reading history; and an honest line that retention is not decided.
- **Basecamp**: your own connection, and how to take it back.
- **B3**: motion, and whether it stands in the corner.

## 3. Suggestions from your own Rock usage

**The experience.** Your library has a section, "suggested for you". Each row is an article with
one line under it that starts with "Because": *Because you captain a check-in team. Because you
joined staff three weeks ago. Because you reprinted a check-in label three times last Sunday.*
Opening that line says where idk knows it from, and gives three controls on the spot: "not useful"
(this article), "stop using what I use in Rock" (this kind of signal), and a link to all settings.

**What makes it helpful and not invasive:**

1. **Only you.** A signal is about the signed-in person and is used only for that person. Nothing
   is derived from, or shown about, anyone else.
2. **Said back in plain words.** If idk cannot say the reason to your face in one sentence, it does
   not use the signal.
3. **Reason first.** No suggestion appears without its reason.
4. **Yours to stop.** By article, by kind of signal, or altogether. Off means off: the signal is
   not read for you.
5. **Low stakes only.** A suggestion is a link in your own library. It is never a notification, a
   nudge in a conversation, or something a leader can see.
6. **Nothing sensitive.** No pastoral, giving, attendance-of-others, care or family data. See below.

### Proposed signal kinds

| Kind (as the person sees it) | Examples of the sentence | Would need |
|---|---|---|
| My roles and teams | "You captain a check-in team." "You own the requests section." | The person's own group memberships and roles |
| How long I have been here | "You joined staff three weeks ago." | The person's own staff start date |
| What I use in Rock | "You ran check-in on 4 of the last 5 Sundays." "You reprinted a label three times last Sunday." | The person's own feature usage, coarsened to counts over a window |
| My requests in idk | "You started two email requests this month." | idk's own records of that person's requests |

Excluded on purpose, and proposed as a hard rule: anything about another person; pastoral care,
counselling and prayer notes; giving; other people's attendance; family and household records;
free text; exact timestamps; location. A signal is a small, named fact with a count and a window,
not a log.

### Proposed data contract, for Opus to investigate

```ts
// Produced by a Rock-side source the person's own token is allowed to read, or by idk itself.
interface PersonalSignal {
  id: string;
  kind: 'role' | 'tenure' | 'feature' | 'requests';
  label: string;       // the sentence shown to the person. Written for them, about them only
  source: string;      // where it comes from, in plain words
  window?: string;     // "last 30 days"
  observedAt: string;
  // No subject other than the signed-in person. No free text from Rock. No identifiers of others.
}

interface Suggestion {
  articleId: string;
  signalId: string;    // the reason. A suggestion without one is not shown
}

// GET /me/suggestions
// 1. Authorize the person. 2. Read only the signal kinds they left on.
// 3. Map signals to candidate articles (a table Bananabot or a person maintains).
// 4. FILTER BY WHAT THE PERSON MAY READ, before ranking and before any count.
// 5. Drop what they dismissed and what they have finished at the current version.
// Never cached across people. Never logged with the article list attached.
```

What Opus needs to find out before any of it is real:

1. Which of these facts Rock can actually provide, through which interface, under whose
   authorization. The design does not assume any of them exists.
2. Whether usage facts can be read with the person's own delegated token, so that idk never holds a
   credential that can read other people's usage.
3. Who approves each kind of signal before it is switched on, and where that approval is recorded.
4. Whether suggestions default to on. This design shows them on, with the reason always visible. If
   the answer is opt-in, the library shows one line offering to turn them on, and nothing else changes.
5. How a person's "off" is enforced at the source, not only hidden in the interface.

The rule in the prototype (`suggestionsFor` in `prototype/src/store/access.ts`) and its tests
(`prototype/tests/personal.test.ts`) pin the shape: visibility first, the person's own signal as
the reason, off means none, a dismissed article stays gone, and one person's settings change
nothing for another.

## 4. Conversations, history and deletion

- **A conversation belongs to the person who started it.** Someone else's address answers exactly
  like one that does not exist. Search covers only your own. A section owner cannot see what
  readers asked.
- **Rename and delete** are on each conversation in the sidebar. **Delete all** is in your settings.
- **Deleting asks first**, and says what goes: the messages, the request draft, and anything you
  attached. It also says what does not: "The request you filed from it stays in Basecamp. Deleting
  here does not touch it."
- **Reading history** powers "keep reading" and "recently viewed". It can be paused, which means
  nothing you open is recorded at all, and cleared, which leaves your stars and bookmarks alone.
- **B3 never reveals a conversation.** Its movement during your turn goes to your session only.
  There is no stream anyone else can subscribe to.
- **What other people's activity shows up as: nothing.** No feed, no "trending", no counts.

One honest exception is stated in the product, not hidden: an unanswered question may be a useful
signal for Bananabot to learn what is missing. This design does **not** send it. Whether a
question's topic may be used that way, stripped of the person, is an open policy decision.

## 5. Attachments

**The experience.** The composer's plus button adds files or photos; you can also drop a file
anywhere on the page or paste an image. Each file is a chip that passes through four states in
words: "Uploading, 42%", "Checking the file", its size when ready, or an error that says what
happened and what to do ("Too big at 45.8 MB. The limit is 10 MB."). A message cannot be sent while
a file is still attaching or has failed, so nothing is dropped silently.

**In a request.** Files you send while a request is being drafted join it, shown as "Files that go
with it". They go to Basecamp only with the request, and only on the explicit yes, which names the
count: "File this in … as Sam Sample, with 1 file?" Adding or removing a file is a change, so it
voids a confirmation in progress. A filed request's files cannot be changed from idk.

**Proposed limits**, for Opus to settle: 5 files a message; 10 MB each; images (PNG, JPEG, WebP,
HEIC, GIF), PDF, plain text, CSV, Word and Excel documents.

**In the prototype nothing is uploaded or read.** A chosen file gives the browser its name, size
and type, and an image gets a preview that lives in that tab only and is never stored. The
"sample files" in the plus menu exist so a reviewer never has to choose a real file.

## 6. Engineering and retention decisions still open

| Decision | This design proposes | Owner |
|---|---|---|
| How long conversations are kept | Until the person deletes them | Policy, then Opus. Revisit [the retention ADR](../adr/0012-observability-audit-and-retention.md) |
| How long attachments are kept | As long as their conversation. Deleted with it, including from any processing store | Opus |
| How long reading history is kept | 12 months, rolling | Policy |
| Whether deletion is immediate or has a grace period | Immediate for the person; any backup window stated in plain words | Opus |
| What a deleted conversation leaves in audit logs | Enough to show a request was filed and confirmed. Not its text | Opus, with [SECURITY.md](../../SECURITY.md) |
| Where attachments are stored and scanned | Not designed. The "Checking the file" state exists for it | Opus |
| Whether the model may see an attachment's content | Yes, for the turn it was sent in. Not retained for training. To be confirmed against the model policy | Opus |
| Whether attachments reach Basecamp as files or links | As files on the to-do, under the person's own connection | Opus, with the Basecamp adapter |
| Where personal preferences live | Per person in idk's store, keyed by the Rock person | Opus |
| What an administrator can see of a person's data | Nothing through the product. Any break-glass path is a separate, audited decision | The founder |
| Export of a person's own data | Not designed in this pass | Later |
