# Founder intent

This is the governing product intent for Request Intelligence. Where an
architecture document, decision record or issue conflicts with a statement
here, this document wins until the founder says otherwise.

Sources: the founder's own messages on 2026-12-01 (Asia/Manila). Wording is
preserved; only spacing and Markdown were cleaned. Nothing was added inside the
quotations.

## December 10: idk engineering foundations

The founder has authorized isolated scaffolding alongside the third design
pass. Ask, Knowledge and Bananabot are separate domains; request and model
safeguards stand. Bananabot may run routine, authorized knowledge operations
without a human stamp; Rock usage personalization defaults off. Retain idk
conversations and reading history indefinitely within capacity, and files
for 30 days. Sharing an unanswered conversation with Bananabot is voluntary.
[ADR 0018](../adr/0018-idk-autonomy-personal-data-and-intake.md) records the
ratified scope and where it supersedes the older decisions below. No change to
gold stamp, merge, production access or deployment authority.

## North star

> The objective is not to replace Basecamp. It is to make Favor's existing
> operational capabilities accessible through intelligence, while preserving
> the rigor of its SOPs and collaboration culture.

> Build the foundations properly before building the product.

## 1. Original request

> Hi. Let's brainstorm.
>
> Currently my new Job description requires me to process "requests" in Basecamp.
>
> Right now, are you able to check basecamp? There should be a ROCK REQUEST PIPELINE over there, and most requests are there.
>
> I want you to analyze what the actual workflow looks like and SOPs of Favor. And potential areas of improvement such that:
>
> 1. Requests are triaged and processed everyday with clear communication to owners
> 2. Emails are sent
> 3. Forms are made
> 4. Apps are created
> 5. People are constantly updated
>
> Now a few things I'm noting while I'm brought into this topic.
>
> 1. What are the current "habits" of people silently forming by this current SOP? Right now, staff has a lot of workspaces to use.
> 2. And what accounts to someone thinking of an idea -> sending a request, and what are the potential friction?
> 3. The official communication channel is Google Chat, but it is NOT the request pipeline. I'm thinking of at least putting the "approved requests" to have automation built in for a bot to send a message to the person (privately, clearly labeled a bot) that their request is finished, or at least submitted. Kind of like how in servicenow, there is an incident and when you have an incident finished, it messages you on "where you are most of the time" instead of just in basecamp. Can this be built? is this something helpful?
> 4. Thinking of how Rock can get into the picture. Right now, I do have some organizational credits for Claude I can wire in to Rock as an application -> a chat interface if you will to do the whole pipeline for you. I think the highest friction is when someone creates a request from a template. But I do not want to remove the template, instead have a way for staff to write up using AI the template for them in a back and forth way such that the AI can help them gauge what kind of request they want.
> 5. Documentation. Is there any, or is it a standalone kind of documentation?
>
> Sorry for the big ask, just want to start getting oriented and getting myself into the role fast. If you can provide your own insights on workflows and what to keep, what to add, and what to prune, that would be most helpful.

## 2. Follow-up after talking to staff

> - When someone submits an incomplete request, whose responsibility is it to follow up?
>   - The one who is making. The owner will be replying. Think of "Awaiting Reply" as a status.
> - What currently determines whether a request is approved?
>   - When basecamp = completed / ticked, and QA if needed stamps approval.
> - Which types of requests consume the most staff time?
>   - App requests I guess, but all requests take time. QA as well when tagging department heads.
> - How frequently do requests begin informally in Google Chat?
>   - Mostly meetings, not google chat, but there are a LOT of requests through google chat for "Global" (or other campuses) instead of in basecamp. For non global requests, there are threads in google chat, but not all of them need requests.
> - Which parts of the templates do staff find difficult?
>   - Request templates in general are difficult
> - Do requesters know when their requests have been completed?
>   - Sometimes when they check basecamp, or when the actual request is crucial. Google chat integration is worth pursuing heavily.
> - Which routine requests could staff safely fulfill themselves?
>   - I would say that for example, 3 people in Marketing (who mostly needs the email automations) have been enabled to use Rock itself with Twilio to start sending emails. Enablement is also worth pursuing, but I do think that AI-assisted email tools is a bigger opportunity.
> - Are there recurring manual processes that ministries have stopped questioning?
>   - QA, filling out templates
>
> Some things I've discovered while talking to others about Basecamp:
>
> 1. The most friction is when a "new person" gets into the basecamp SOPs. There are usually A LOT so new people do not even try to request anymore, and work around it.
> 2. Creatives team LOVES the basecamp systems
> 3. Tech team handles requests. Now more likely than not, not all are "savvy" to do forms and email, thats why there are people who take requests. For example, there are requests that need specific automations, like having a Famcard QR based on user's QR ID. This requires tech team expertise.
> 4. Tech team uses Github
> 5. The people who benefit the most in current SOPs are the ones creating the request. The reason why templates are "exhaustive" are because the need for constant back and forth was removed, thereby making things faster and focused. I would put focus on having the AI assistant to simply translate intention to a fully formalized form request which can directly be put into basecamp.
> 6. Rico (the owner) has vision of a platform even on top of basecamp (and google chat) where people can just select the app needed. he is also considering other platforms, not just basecamp. Maybe in a future scenario, something that involves ticketing best practices for requests. However, basecamp will still stay especially since CREATIVES loves basecamp. Cross collaboration / tagging is also very very useful in basecamp. I suggest having the Google Chat integration involve notifications when you are tagged in basecamp.
> 7. I myself am envisioning a simple chat interface page in Rock for Basecamp AI assistant. Whether you are making forms or email, it is already fully integrated in Rock with YOUR profile and connected with YOUR basecamp account (like the connect to github button in claude or codex) and creates the forms for you, email for you, and other things request related.
> 8. I am thinking of making a favorchurch/request-intelligence repo for all the intelligence. Same boundaries you mentioned about rock, basecamp, and google chat.

## 3. Dispatch and initialization authority

> Great work. I will hand this over to Fable Max for initializing and full planning, including preflights on available connectors, APIs, architecture docs, ADRs, creating the repository, Issue fog distribution, scaffholding, initializing CLAUDE.md, domain boundaries, setting up rock deployments based on rock-pages, rock-favor credentials, and setting up with me the claude API credits for testing -> this will be used only on rock deployed. It can play with rock preview as long as it has the rock-favor skill with api key enabled. Have it also read my responses verbatim (slightly polished is fine) so it can truly capture my intent. If you have a zip that includes some diagrams to help it get some reference, much much better. It will work on a new folder called request-intelligence, and it should do usual git initialization and branch protections. This is a squash only repo, and it will inherit the usual triage setup of rock-steward for example.

## 4. Product priorities stated at initialization

In the founder's order:

1. Basecamp-to-Google Chat notification bridge, including direct mentions,
   assignments, Awaiting Reply and completion notifications.
2. A simple Rock chat interface that connects the staff member's own Basecamp
   account.
3. An intelligence layer that translates staff intent into complete, validated
   Favor request templates.
4. AI-assisted email and form capabilities, respecting existing staff
   permissions and QA requirements.
5. Provider-independent architecture compatible with Rico's future unified
   platform vision.

> Preserve Basecamp, Google Chat, Rock RMS and GitHub domain ownership. Do not
> build a competing task-management system.

## 5. Standing limits stated at initialization

- Rock Preview experiments are allowed only after confirming the canonical
  `rock-favor` skill is available, its API key is enabled, and the environment
  and permissions are correct.
- Claude API credits are exclusively for use by the deployed Rock application.
  They are not consumed from local development, agent sessions or CI. Local
  testing uses mocks.
- Production release, production data mutations and actual mass email sending
  are not authorized by the initialization task.
- Models, credentials, skills and environments are never substituted silently.

## 6. A second way in: the staff member's own agent (2026-12-01)

Added by the founder after the first decisions, and introduced with "listen
carefully":

> Add a path where the user uses rock-mcp (and have it set up) so they can utilize request intelligence directly using their own agent. Simply put "Already subscribed? Use your own agent" and can work well with their own harness like Claude, ChatGPT/Codex, Antigravity as long as their MCP is set up (which the copy prompt will do)

What this fixes, in the founder's terms:

- There is a second way to use Request Intelligence besides the chat page in
  Rock: the staff member's own AI agent.
- It goes through **rock-mcp**.
- It is offered with the words **"Already subscribed? Use your own agent"**.
- It has to work with the harness the person already has: Claude, ChatGPT or
  Codex, Antigravity.
- The only precondition is that their MCP connection is set up, and **a prompt
  they copy does that setup**.

The founder then answered the design's open questions, the same day:

> Confirmation needed -- best if we can showcase it through design.

> All are okay as long as they have rock mcp. If they cannot access rock mcp, they probably are not authorized. It is gated there, not here.

> Additional: they need a basecamp connector either through our own assistant app (linked to their account) or through their own harness connector (like ours). Otherwise, nothing works. So make sure they understand this and they are logged in. Fallback is simply a downloadable page the agent will share--but this is in the agent's discretion. So allow downloads on our end as long as it is for the topic.

And on what "history is the user's" meant in the model policy:

> Now History is the user's history is the chat history. Thats what I mean.

How it is designed is in
[ADR 0014](../adr/0014-own-agent-path-through-rock-mcp.md).

## How to read this

The founder's clarification in section 2 supersedes the earlier suggestion that
the SOP itself is the main problem. The problem is **access to a proven SOP**,
especially for people new to it. The templates are exhaustive on purpose: they
removed the back-and-forth.

What the founder decided, and what is still only a design suggestion:

| Decided by the founder | Still a proposal until ratified |
|---|---|
| Basecamp stays the request record and collaboration space | Notification event model and message wording |
| Templates stay; AI helps staff fill them | Template schemas, registry layout and versioning scheme |
| "Awaiting Reply" is a status and the requester owns the reply | How Awaiting Reply is detected or recorded |
| Completion is the Basecamp tick, plus a QA stamp where QA applies | Lifecycle state names and mapping |
| Google Chat notifications are worth pursuing heavily, including when tagged | Hosting, runtime, storage and the staff sign-in mechanism |
| A simple chat page in Rock, with the staff member's own profile and own Basecamp connection | Phase order beyond the stated priorities |
| Tech engineering stays in GitHub | Retention periods and pilot measures |
| The repo is squash-only and inherits rock-steward triage | |
| Claude credits are used only from the deployed Rock application | |
| Staff can use Request Intelligence from their own agent, through rock-mcp, set up by a copy prompt | Which operations the agent gets, how confirmation works there, and where the tools live |

The founder did not authorize production release, autonomous mass sends,
arbitrary production writes or replacing Basecamp. Where those boundaries need
to move, ask the founder first.
