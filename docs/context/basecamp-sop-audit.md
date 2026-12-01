# Basecamp SOP audit

Read-only observations of Favor's request SOP in Basecamp, re-read live on
**2026-12-01** through the founder's connected Basecamp account. Nothing in
Basecamp was changed. Links need authorized Basecamp access.

This is a description of what exists, not a census and not a performance
review. People are referred to by role. Request bodies, comments and personal
details are deliberately not copied here.

Evidence labels used below:

- **Read live** means re-read from Basecamp on 2026-12-01 in this pass.
- **Packet** means reported by the handoff packet and not re-read in this pass.

## Where requests live

**ROCK REQUEST PIPELINE**, project `47278003` in account `5049369`, created
2026-05-14, described as "Centralized database requests and support for Rock
for all teams". *(Read live.)*

Enabled tools: ANNOUNCEMENTS (message board), **ROCK REQUESTS: START HERE**
(to-do set `9891052750`), RESOURCES (docs and files), DREAM IDEA DUMP (message
board). Chat, Schedule, Automatic Check-ins, Email Forwards and Card Table are
disabled. Client access is enabled on the project, and the GUIDE list is
visible to clients.

## The lists

Nine to-do lists. The ratios are whatever Basecamp reported at read time and
include templates and internal tasks.

| List | ID | Done / total | Kind | Stated purpose |
|---|---|---:|---|---|
| GUIDE | `10147818843` | 0 / 7 | Reference | The seven templates and guides |
| [FOR TRIAGE] | `10153537397` | 4 / 5 | Workflow state | Entry point named by most templates |
| GENERAL ISSUE / QUICKFIX REQUESTS | `10143169854` | 186 / 188 | Request type | Live features that need fixing |
| FORM REQUESTS | `10147811686` | 23 / 23 | Request type | "Have a new form? Add your request here!" |
| EMAIL REQUESTS | `9985780633` | 13 / 13 | Request type | Email requests are created here directly |
| [DRAFTS / INCOMPLETE] | `10147956214` | 3 / 10 | Workflow state | "If your request is incomplete, we will place them here." |
| NEW FEATURES / ENHANCEMENTS REQUEST | `10143176314` | 133 / 162 | Request type | Refinement, then prioritization, then sprint planning |
| DASHBOARDS | `10235349426` | 6 / 6 | Request type | Dashboard requests |
| [NEED MEETING] | `10147927178` | 11 / 13 | Workflow state | Requests that need a conversation first |

Two observations that shape the design:

1. **Lists mix two ideas.** Bracketed lists are workflow states. The others are
   request types. A request's list therefore says either what it is or where it
   stands, never both. Request Intelligence must model type and lifecycle
   separately and must not assume the list alone answers either.
2. **The counters move during the day.** Two lists changed between the packet's
   snapshot and this read a few hours later. They are not a basis for
   throughput, turnaround or staffing conclusions.

`[DRAFTS / INCOMPLETE]` is an existing, staff-authored signal that a request is
waiting on its requester. That matters for the founder's "Awaiting Reply"
status. See [lifecycle mapping](../architecture/lifecycle-mapping.md).

## The templates

All seven live in GUIDE. Each was read in full. "Source updated" is Basecamp's
own `updated_at`.

| Template | To-do ID | Source updated | Where it tells staff to file |
|---|---|---|---|
| 📋 ROCK TEMPLATE GUIDE | `10143167651` | 2026-07-30 | Chooses between feature and hotfix templates |
| 📋 HOW TO FILL OUT THE TEMPLATE | `10143176339` | 2026-07-30 | Field-by-field guidance with good and poor examples |
| ⭐ GENERAL ISSUE REQUEST | `10426206268` | 2026-10-21 | A new to-do in [FOR TRIAGE] |
| ⭐ FORM REQUEST TEMPLATE | `10506312604` | **2026-12-01** | Copy into "REQUESTS (TRIAGE)" |
| ⭐ EMAIL REQUEST TEMPLATE | `10122677390` | **2026-12-01** | A new to-do in EMAIL REQUESTS titled `EMAIL \| <DESCRIPTION>` |
| ⭐ FEATURE/ENHANCEMENT REQUEST | `10143176329` | 2026-08-04 | Not stated in the template body |
| ⭐ APP DEPLOYMENT REQUEST TEMPLATE | `10525446348` | 2026-11-19 | Duplicate into "REQUESTS (TRIAGE)", renamed `APP — [App name]` |

Two templates were edited on the day of this audit. **Templates are living
documents.** A registry that hardcodes them will go stale silently, so the
registry records the source version it was built from and refuses to submit
against a template that has since changed. See
[template registry](../architecture/template-registry.md).

### What each template asks for

**General issue.** Title, requester and team, first reported by and date, site
URL, description of actual versus expected, severity, attachments, workarounds
taken. Severity carries the stated lead time: S1 (weekly operations affected)
within seven business days, S2 (workaround available) within fourteen. Tag the
PM and the related team.

**Feature or enhancement.** Title, type (new feature, enhancement,
configuration change, other), requester and team, first reported by, site URL,
problem, what success looks like, why it matters (nine choices), who uses it
and how many, how it is done today, optional proposed solution, expected
improvements, when it is needed, story points written as user-journey
sentences, attachments. Work starts only once the full template is answered.
Stages: story points by the requester and refined by the developer, then an
agreement meeting and a timeline meeting with the PM.

**Form.** 48 hours lead time. Duplicate and fill a Google Doc that holds the
form's details, say whether RSVP or check-in is needed, and upload every image
and font into Basecamp, compressed to roughly 1 to 2 MB each. Tag the Tech
lead, the request processor, yourself and your department head. The template
carries one to-do step: **"Content: QA Approved"**.

**Email.** Tag your department head for initial QA and assign the request
processor, the Tech lead and the Marketing contact. Cut-off for a Saturday or
Sunday send is Thursday 11:59 PM; otherwise 48 hours notice; QA takes about 48
hours. Fields: requesting team or person, whether the department head has
already QA'd it, publish date (which may differ from the due date), context,
banner (or a design request, which lives in a different Basecamp project), test
recipients (with a named contact for Global), a copy of the email content
Google Doc, graphics. It ends with a writer's QA checklist of eight questions
and a Tech team QA checklist covering sender, subject, header, greeting, body
and footer.

**App deployment.** One request per app. An external or volunteer developer may
supply the technical detail, but a Favor staff member must submit and own the
request. The full questionnaire is a Google Doc. No API keys, passwords, tokens
or connection strings in the request. Tag the requesting staff member and
department head, and the Tech lead for deployment approval.

### Things a newcomer has to already know

These are the procedural-literacy costs the founder described. None is a flaw
in the SOP. Each is something the assistant can carry so the requester does not
have to.

- **Which template.** Five request templates, chosen by the nature of the
  request, with a separate guide to pick between them.
- **Which list.** Templates name the entry list three different ways
  ("FOR TRIAGE", "REQUESTS (TRIAGE)", and the list itself is "[FOR TRIAGE]").
  Email requests skip triage and go straight to EMAIL REQUESTS.
- **Who to tag.** The set differs per template and mixes named people with
  roles ("@Yourself", "@DeptHead").
- **Title conventions.** `EMAIL | <DESCRIPTION>`, `APP — [App name]`.
- **Lead times and cut-offs.** Different per template, and for email they
  depend on the day of the week.
- **Out-of-band artifacts.** Form and email requests need a duplicated Google
  Doc. Email banners may need a design request in another project.
- **Completeness rules.** Feature work does not start until the whole template
  is answered.

## How mentions and QA are recorded

**Mentions are structured.** A real mention is stored in the rich text as a
`bc-attachment` element with content type `application/vnd.basecamp.mention`
carrying the mentioned person's signed global ID. Placeholder text such as
"@Yourself" or "@DeptHead" is plain text and is not a mention. Request
Intelligence detects mentions from the structure only and never from a display
name. *(Read live in template bodies.)*

**QA appears in more than one form.** The form template uses a to-do step
("Content: QA Approved"). The email template uses a yes/no field plus two
checklists. The founder states the rule: a request is approved when Basecamp is
ticked, and QA stamps approval where QA applies. How consistently the step is
used on real requests was **not** sampled in this pass.

## Process statements

*(Packet; not re-read in this pass.)* The "Rock Requests & Workflow Update"
announcement of 2026-07-30 describes: submit in Basecamp, review and
categorize, prioritize by impact, urgency, dependencies and effort, assign a
target timeline or sprint, develop, test and validate, share status. It
discourages requests by private message or chat. The RESOURCES vault holds the
full app deployment resource. A completed email request separates approval of
the bulk send from the implementation work.

## What was not verified

- Real request to-dos, comments and attachments were not read. No sampling of
  how staff actually fill templates, tag people or use steps.
- The Google Docs that the form, email and app templates point to were not
  opened.
- The announcement, RESOURCES documents and DREAM IDEA DUMP were not re-read.
- Founder-reported findings (newcomer avoidance, Creatives' attachment to
  Basecamp, Global requests arriving in Google Chat, three enabled Marketing
  senders) come from staff conversations and are recorded in
  [founder intent](founder-intent.md). They were not independently measured.

## Hypotheses to test in the pilots

Not findings. Measure a baseline before claiming any of them.

- A conversational path lowers the barrier for first-time requesters.
- Private completion notices in Google Chat raise completion awareness.
- Complete first submissions reduce clarification rounds and time spent in
  `[DRAFTS / INCOMPLETE]`.
