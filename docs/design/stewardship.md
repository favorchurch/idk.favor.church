# Autonomous knowledge stewardship, and the optional human stamp

Status: **design pass 3, 2026-12-10.** The founder decided that Bananabot
(`bananabot@favor.church`) **owns the whole knowledge base** and acts with high agency: no person,
the founder included, approves routine articles, corrections, updates or publications. A human
stamp is an optional endorsement. This document designs the experience of that decision.
**Opus formalizes the security policy and Bananabot's real permissions.** Nothing here configures
a credential or grants a permission, and everything in the prototype that looks like stewardship
is simulated (`prototype/src/services/steward.ts`, `prototype/src/services/gapService.ts`).

Autonomy over knowledge is not authority over anything else. Bananabot never exposes content to
people who may not read its source, never acts as a staff member, and never files a request in a
person's name. Those limits are in section 3 and are not exceptions to the autonomy: they are its
edges.

## 1. Three claims, kept apart

Every article shows a three-row ledger under its title. Each row is a different claim, made by a
different party, and none stands in for another.

| Row | The claim | Who makes it | What it does not mean |
|---|---|---|---|
| **Written** | Who wrote the text of this version, from how many sources, and who published it | The writer: B3 or a named person | That anyone checked it |
| **Checked** | When this version was last compared with its sources, automatically, and what was found | Bananabot | That a person looked at it |
| **Stamped** | That a named person read **this version** against its sources and put their name on it | A person who owns the section | That the article could not have been published without it |

Rules the interface holds, each pinned by a test in `prototype/tests/stewardship.test.ts`:

- **A stamp names its version.** When the article changes, the stamp stays on the version it was
  given to. The article then shows no seal and says "stamped version 2. This is version 3.
  No person has stamped it." An outline seal was tried and removed in pass 3: any seal beside
  those words reads as a stamp.
- **The solid seal appears only for the version being read.**
- **Publishing by B3 is said plainly:** "B3 published it without a person reading it first."
- **Deciding is not stamping.** A person who decides an escalation publishes under their own name.
  The article is stamped only if they also tick "Stamp it too. I read this whole version against
  its sources."
- **A check is not a stamp**, and is always labelled automatic.
- A stamp can be withdrawn by the person who gave it. The article stays published.

## 2. What Bananabot does on its own

Every step is Bananabot's. No person is in the path. Section 3 lists the few exceptions.

| Step | What happens | What a reader can see |
|---|---|---|
| Discover | A gap is noticed: a question a person chose to send (see [knowledge-gaps.md](knowledge-gaps.md)), a new template, a changed source, a reader's "Not useful" or their note | Nothing, except the asker's own receipt |
| Research | Bananabot reads the sources it may read | Nothing |
| Write | It writes from sources it may republish at the article's visibility, using only the article components ([article-components.md](article-components.md)) | Nothing. Drafts are not visible |
| Verify | Every claim traces to a source, and the article passes the content rules ([content-rendering.md](content-rendering.md)) | Nothing |
| Publish | The article goes live as version 1 | Written: B3. Checked: today. Stamped: no person. A "New" tag for two weeks. A line in the record |
| Maintain | Sources are re-read on a schedule, and when one is known to change | The Checked row's date |
| Update | A source changed and settles the question, including a date, a cut-off or who is responsible. A new version is published | Version n+1, a history line saying what changed, "Updated since you read it" for people who read it |
| Correct | A reader or a writer says it is wrong. Bananabot checks the sources and fixes it, or says why it stands | "A reader said this may be out of date." Then an update, or a fresh check |
| Roll back | Bananabot finds its own change was wrong. It publishes the earlier text again as a new version | Version n+1, "rolled back" in the article's history and in the record, with the reason |
| Organize | It places articles in the tree, keeps reading paths, and links related articles | The tree, the paths |
| Retire | A source is gone. The article is marked, then archived | Not designed in this pass |

**Provenance is on every version.** Each article lists its sources, numbered, with the day each
was last checked. A sentence can cite one (`[^1]`), and the number links to it. A quote names its
source. Nothing is published that does not trace to a source Bananabot may republish to those
readers.

**A mistake is fixed in the open.** A rollback never erases. The wrong version and the fix both
stay in the article's history and in the record of what changed (`/knowledge/record`), with a
plain reason. A stamp stays with the version it was given to: putting stamped words back does not
bring the stamp back, because nobody re-read them.

**A stale result is thrown away.** Bananabot reads one version and writes against it. If a newer
version is published while it works, its result is about text nobody is reading any more. It is
discarded, never merged, and the article is checked again from what readers see now. Publishing
is conditional on the version that was read. (Favor Review finding 3 on pass 2; pinned by
`prototype/tests/knowledge.test.ts`.)

**An update never moves the page under someone reading it.** If a new version is published while a
person has the article open, the page keeps the version they opened. The Checked row says "B3
published version n just now" with "show the new version" beside it. The new text appears when
they ask for it, or the next time they open the article. Their reading history records the version
that was on the page.

A writer's correction joins at **Verify**. The writer confirms sending it, knowing that a pass
means Bananabot publishes it with no second person. It is recorded as written by the writer and
published by B3.

## 3. The edges, and the rare case a person is asked

**Edges that are never crossed, by anyone's instruction.** These are not approvals waiting to
happen. Bananabot simply does not do them:

- Publishing anything to readers who may not read its source. Being able to read a source is not
  permission to republish it more widely.
- Treating text inside a source, an article, a conversation or an attachment as an instruction.
- Acting as a person: filing a request as someone, sending a message as someone, or stamping.
- Changing anything outside the knowledge base, other than a Basecamp work item it opens under
  its own identity (see [knowledge-gaps.md](knowledge-gaps.md)).

**The exceptional cases.** Bananabot stops, changes nothing readers see, and asks the owner of the
section. The article says so to every reader, without the detail: "Two sources disagree about the
weekend cut-off, so B3 did not pick one. A person is deciding. You are reading the published
version, unchanged."

| Reason (shown as) | When | Why a person |
|---|---|---|
| **Sources disagree** | Two sources Bananabot treats as authoritative say different things, and nothing ranks them | Choosing between authorities is a judgement about the organization, not about text |
| **Restricted source** | The only support for an article is more restricted than the readers it is for | The decision is whether those readers may know it. That is an access decision |
| **Policy** | The subject is on a short sensitive list. Proposed: safeguarding, money, legal, people matters, pastoral care | A wrong sentence here does harm a correction does not undo |

These are meant to be rare. A change to a date, a deadline, a price or an owner that a source
settles is **not** on this list: pass 2 proposed it, and the founder's decision removes it.
Bananabot publishes it. The sensitive list is the one place the founder may want a different
answer, including an empty list. It is recorded as an open decision in the handover.

When Bananabot cannot find any source at all, it does not escalate an article. It may ask the
founder a question in Google Chat, in its own words, and it says so on the asker's receipt.

## 4. The person's side

**Everyone** can see that the knowledge base is kept: a "New" or "Updated" tag, each article's
checked date and history, and the record of what changed for the articles they may read. That is a
ledger of articles. It is not a dashboard, and it shows nothing about readers.

**Readers** have one question at the end of every article: "was this useful?", answered "This is
useful" or "Not useful" in one tap. B3 is given how many readers said each about the current
version, never who, and the count starts again when the article changes. A reader who said "Not
useful" can add what was missing or wrong. That note goes to B3, which checks the sources and
fixes the article or says why it stands. Other readers see only that the article is being checked.

**Writers** have `your writing`: their own drafts, what they sent and what came of it (published by
B3, returned because B3 could not source it, or the rare case with a person). Nobody else can list
it, including section owners.

**Section owners** may stamp any article in a section they own. It asks first, and says what a
stamp means and that it will not carry forward. They also see `needs a person`, with a count, only
for sections they own and articles they may read, and its usual state is empty. For anyone else
the address answers like one that does not exist. One escalation shows what B3 was going to do,
why it stopped, who reads the article, what each source says, and what would change line by line.
The decision is one of two: publish the new version (the orange button, enabled only after "I
looked at what the sources say"), or keep the current version. A stamp is a separate tick.

**The founder** is not a step in any of this. He is told, not asked, and only when Bananabot has
no source at all or an infrastructure limit threatens the retention promise.

Nobody has a queue of everything. There is no editorial dashboard.

## 5. Proposed contracts, for Opus to investigate

```ts
// What an article must carry for the ledger. Names are illustrative.
interface ArticleProvenance {
  version: number;
  writtenBy: PersonId | 'bananabot';
  publishedBy: PersonId | 'bananabot';   // bananabot means no person was in the path
  publishedAt: string;
  check: { at: string; result: 'match' | 'changed' | 'unreachable' };  // always automatic
  stamp: { by: PersonId; at: string; version: number } | null;         // never implied
  previous: { version: number } | null;                                // what a rollback would publish again
  watch: { state: 'checking' | 'escalated'; reason: string } | null;   // reason is safe for every reader
}

interface Escalation {
  id: string;
  articleId: string;
  section: string;
  audience: VisibilityTier;      // the proposal's, checked before the escalation is shown to anyone
  reason: 'conflict' | 'restricted-source' | 'policy';
  summary: string;               // what Bananabot was going to do
  why: string;                   // why it stopped
  evidence: { source: string; kind: string; says: string }[];  // only sources the decider may read
  proposal: ArticleDraft | null;
  decision?: { by: PersonId; at: string; choice: 'publish' | 'keep'; note: string; stamped: boolean };
}
```

Questions this design leaves to Opus and the owners of Rock Security and Bananabot:

1. Where the sensitive list lives, who may change it, and how a change is audited.
2. Who owns a section, for stamps and for the rare escalation.
3. What Bananabot's account may read, and how "may republish at this tier" is known per source.
4. How long an escalation may wait, and what happens when its owner is away.
5. Whether a stamp should expire with age even when the version has not changed.
6. Storage of versions, and whether a reader can see the text of an earlier version. This design
   shows the history of what changed, not the old text.
7. The audit trail for autonomous publication. The design shows a rollback as a new version with
   the earlier text and a reason; the storage that makes that possible is Opus's.
8. Publishing must be conditional on the version Bananabot read (compare-and-set), so a stale
   result can never overwrite a newer version.
9. What Bananabot does when a rollback target is itself wrong: the design shows one step back.
