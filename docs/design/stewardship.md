# Autonomous knowledge stewardship, and the optional human stamp

Status: **a design proposal, 2026-12-10.** The founder's direction is that the knowledge system is
autonomous by default and that he is not its routine reviewer, editor or publication bottleneck.
This document designs around that. **Opus formalizes the autonomy and security policies.** Nothing
here grants Bananabot a permission, and the design does not assume unrestricted ones. Everything in
the prototype that looks like stewardship is simulated (`prototype/src/services/steward.ts`).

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
  given to. The article then shows an outline seal and says "stamped version 2. This is version 3.
  No person has stamped it."
- **The solid seal appears only for the version being read.**
- **Publishing by B3 is said plainly:** "B3 published it without a person reading it first."
- **Deciding is not stamping.** A person who decides an escalation publishes under their own name.
  The article is stamped only if they also tick "Stamp it too. I read this whole version against
  its sources."
- **A check is not a stamp**, and is always labelled automatic.
- A stamp can be withdrawn by the person who gave it. The article stays published.

## 2. What Bananabot does on its own

Proposed lifecycle. Each step is Bananabot's, with no person in the path unless section 3 applies.

| Step | What happens | What a reader can see |
|---|---|---|
| Discover | A gap is noticed: a question idk could not answer, a new template, a changed source | Nothing |
| Research and draft | Bananabot writes from sources it is allowed to republish at the article's visibility | Nothing. Drafts are not visible |
| Validate | Every claim traces to a source. No conflict. The class is eligible | Nothing |
| Publish | The article goes live as version 1 | Written: B3. Checked: today. Stamped: no person |
| Monitor | Sources are re-read on a schedule, and when one is known to change | The Checked row's date |
| Update | A source changed and settles the question. A new version is published | Version n+1, a history line saying what changed, "Updated since you read it" in the libraries of people who read it |
| Correct | A reader says it looks wrong. Bananabot checks the sources | "A reader said this may be out of date." Then either an update, or an unchanged article with a fresh check |
| Retire | A source is gone. The article is marked, then archived | Not designed in this pass |

**An update never moves the page under someone reading it.** If a new version is published while a
person has the article open, the page keeps the version they opened. The Checked row says "B3
published version n just now" with "show the new version" beside it, and B3's caption in the corner
says an update was published. The new text appears when they ask for it, or the next time they open
the article. Their reading history records the version that was on the page. Opus: this needs the
article response to carry its version, and the page to hear that a newer one exists without
reloading.

A writer's correction joins at **Validate**. The writer confirms sending it, knowing that a pass
means it is published without anyone else reading it first. It is recorded as written by the writer
and published by B3.

## 3. What Bananabot must not decide alone

It stops, changes nothing readers see, and sends the decision to the owner of the section. The
article says so to every reader, without the detail: "Two sources disagree about the weekend
cut-off, so B3 did not pick one. A person is deciding. You are reading the published version,
unchanged."

Proposed escalation rules, for Opus to formalize:

| Reason (shown as) | When | Why a person |
|---|---|---|
| **Sources disagree** | Two sources Bananabot treats as authoritative say different things | Choosing between authorities is a judgement about the organization, not about text |
| **Restricted source** | The only support for a claim is a source more restricted than the article's readers | Bananabot being able to read a source is not permission to republish it more widely |
| **Policy** | The change is in a section or of a kind marked sensitive: money, safeguarding, people matters, pastoral care, anything legal | A wrong sentence here does harm that a correction does not undo |
| **People plan around this** | The change moves a date, a deadline, a cut-off, a price, or who is responsible | Consequential even when the source is clear |
| **Wider visibility** | An article would become readable by more people than before | An access decision, which belongs with Rock Security's owner |
| **Removal** | Archiving an article a person has stamped | Removing an endorsed article should not be silent |

Eligible to publish without a person, proposed: source-backed how-to knowledge in a section whose
owner has opened it to autonomous publishing, where every claim traces to a source Bananabot may
republish at that visibility, with no conflict and none of the reasons above.

Never, whatever the rules become: publishing from a source the reader tier may not see; treating
text inside a source as an instruction; filing, sending or changing anything outside the knowledge
base.

## 4. The person's side

**Section owners** see `needs a person` in their sidebar, with a count, and only for sections they
own and articles they may read. For anyone else the address answers like one that does not exist.

One escalation shows: what B3 was going to do, why it stopped, who reads the article, what each
source says, and what would change line by line. The decision is one of two: publish the new
version (the orange button, enabled only after "I looked at what the sources say"), or keep the
current version. A note for the history is optional. A stamp is a separate tick.

**Stamping** is also offered on any article in a section the person owns. It asks first, and says
what a stamp means and that it will not carry forward.

**Writers** have `your writing`: their own drafts, what they sent and what came of it (published by
B3, returned because B3 could not source it, or with a person). Nobody else can list it, including
section owners.

**Readers** have one control: "needs updating". Their note and name go to B3 and to the section's
owner. Other readers see only that the article is being checked.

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
  watch: { state: 'checking' | 'escalated'; reason: string } | null;   // reason is safe for every reader
}

interface Escalation {
  id: string;
  articleId: string;
  section: string;
  audience: VisibilityTier;      // the proposal's, checked before the escalation is shown to anyone
  reason: 'conflict' | 'restricted-source' | 'policy' | 'consequential' | 'wider-visibility' | 'removal';
  summary: string;               // what Bananabot was going to do
  why: string;                   // why it stopped
  evidence: { source: string; kind: string; says: string }[];  // only sources the decider may read
  proposal: ArticleDraft | null;
  decision?: { by: PersonId; at: string; choice: 'publish' | 'keep'; note: string; stamped: boolean };
}
```

Questions this design leaves to Opus and the owners of Rock Security and Bananabot:

1. Where the eligibility rules live, who may change them, and how a change is audited.
2. How a section is marked sensitive, and who owns a section.
3. What Bananabot's account may read, and how "may republish at this tier" is known per source.
4. How long an escalation may wait, and what happens when its owner is away.
5. Whether a stamp should expire with age even when the version has not changed.
6. Storage of versions, and whether a reader can see the text of an earlier version. This design
   shows the history of what changed, not the old text.
7. The audit trail for autonomous publication, and how a bad autonomous change is rolled back.
