# When idk does not know: sending a question to Bananabot

Status: **design pass 3, 2026-12-10, gold-stamped by the founder on 2026-12-10.** Everything is
simulated in the prototype (`prototype/src/services/gapService.ts`,
`prototype/src/components/Gap.tsx`). Nothing leaves the browser, Bananabot is not contacted, no
Basecamp item is opened and no Google Chat message is sent.

## 1. The flow

1. A person asks. idk finds no verified answer.
2. idk says so: "idk. I couldn't find an article that answers that, and I'd rather say so than
   guess."
3. Under that, idk offers three ways on. The first, in ink: **send this to B3**. Beside it, the
   two that already existed: search knowledge, and start a request to Tech.
4. The person opens the sheet. **Nothing has been shared yet**, and the sheet says so.
5. They choose what to send, see exactly what will go, and confirm.
6. A receipt appears in the conversation and stays there.
7. Bananabot decides what the question is, works on it, and follows up in the same conversation.

Rock usage plays no part in any of this. A gap is found because a person asked and chose to send
it, never because of telemetry.

## 2. Consent: the sheet

| Part | Design |
|---|---|
| What to send | **A summary** (default): idk's one-sentence summary, in a text box the person can rewrite. Or **this conversation**: every message, exactly as written |
| Files | Each file listed with its size and a tick box that starts **off**. A file that has expired is listed as expired and cannot be sent, because it no longer exists |
| Exactly what B3 will receive | One boxed preview on B3's mint ground, which changes as the choices change: who it is from, the summary or the full conversation, the files |
| Terms, in three lines | B3 may write an article from this and never quotes or names you in one. If it is work for a person, B3 may open a work item under its own name and never files as you. You can take it back |
| Buttons | "never mind" (focused first) and "send to B3" |

Opening the sheet shares nothing. Building the preview shares nothing. The only thing that sends
is the last button, and it sends exactly what the preview showed.

## 3. The receipt and its states

The receipt is a mint box in the conversation, and the same question is a row in My knowledge
(`/knowledge/sent`) and counted on "what idk knows about you".

| Status | Shown as | Meaning |
|---|---|---|
| received | B3 has it | Sent, not started |
| researching | B3 is looking into it | Bananabot decided what it is and is working |
| answered | Answered | An article was written or improved. The receipt links to it |
| working | With Tech, as B3's own item | A person needs to do something. Bananabot opened its own work item |
| closed | Closed | Neither a gap nor work. Nothing was written or opened |
| withdrawn | You took it back | The person took it back. Bananabot stopped and deleted what was shared |

Every receipt says, in one sentence, what was shared ("You shared a summary you approved, and no
files."), and "See what you shared" opens the detail. "take it back" is there while it is open.

## 4. What Bananabot decides

| It is | What Bananabot does | What the person sees |
|---|---|---|
| **A knowledge gap** | Researches, then writes or improves an article on its own and publishes it | A follow-up message with the article linked: checked by B3, not stamped by a person |
| **Work for a person** | Opens a Basecamp work item **under its own identity** | A follow-up saying so, and an offer to start their own request if they want one |
| **Both** | Both of the above | One follow-up naming both |
| **Neither** | Closes it, and deletes what was shared | A follow-up saying nothing was written or opened |
| **No source at all** | May ask the founder in Google Chat, in its own words | The receipt says B3 asked Marco, and that it did not pass on the conversation |

**An article written from a question never quotes the asker and never names them.** Bananabot
writes its own words from its sources. The asker's text is a pointer to a gap, not content.

**B3's work item is not a person's request.** This is the line the design holds hardest:

| | A request a person files | A work item Bananabot opens |
|---|---|---|
| Whose | The person's | Bananabot's |
| Identity in Basecamp | The person's own delegated identity | `bananabot@favor.church` |
| How it starts | The person confirms it, twice | Bananabot decides, after a person chose to send a question |
| How it looks in idk | The request card and panel, with the Basecamp mark | One line on the receipt: "opened in Basecamp by B3 as bananabot@favor.church. B3's own item, not a request from you" |
| Where it appears | The person's conversations, as draft, ready or filed | Only on the receipt |

Bananabot never files a request as a person, and a person's request is never created without
their own confirmation. If the person wants their own request about the same thing, the follow-up
offers the ordinary request flow.

## 5. Following up

Bananabot's follow-up arrives as a message in the conversation the question came from, under the
stripe tag "B3 looked into the question you sent". It carries the article as a source, the way
any answer does. The receipt above it updates in place. The conversation moves to the top of the
person's sidebar, which is how they find out when they come back. A notification outside idk
(Google Chat to the asker) is not designed and is listed below.

## 6. Privacy rules the design holds

Each is pinned by a test in `prototype/tests/knowledge.test.ts`.

- Nothing reaches Bananabot without the person's own send, from their own conversation.
- A summary sends the summary only: no messages, and no files unless ticked.
- A file is included only if ticked, and only if it still exists.
- Nobody else can list or open a question a person sent, whatever their role.
- Taking it back stops the work. Nothing is written or opened afterwards.
- Telling the founder is the exception, and is shown on the receipt when it happens.

## 7. For Opus, and open decisions

1. What Bananabot stores of a shared conversation, where, and for how long after the question is
   closed. The design promises deletion on "take it back" and on "neither". **Founder decision:**
   the retention period for a closed question. The prototype does not state one.
2. Deleting a conversation in idk does not take back a question already sent. The delete dialog
   says so. Whether it should is a decision.
3. The authority for Bananabot's Basecamp identity: which project and list its own work items go
   to, and how they are told apart from staff requests there. No Basecamp change is made by this
   design.
4. The Google Chat message to the founder: its wording, its rate, and that it never carries a
   person's conversation.
5. Whether the asker is notified outside idk when Bananabot follows up.
6. A file shared with Bananabot still expires 30 days after it was attached.
7. Abuse and volume: a limit on how many questions a person can send, if one is needed.
