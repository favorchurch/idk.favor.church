# Request Intelligence

The shared vocabulary of this repository. It names the things staff already do
with requests at Favor, and the few things this system adds, so that code,
documents and issues mean the same thing by the same word.

## B3 terms

- **Ask**: a private conversation used first for preparing a request; also a
  door to the knowledge the person is authorized to see.
- **Knowledge**: permissioned shared articles; a **library** is one person's
  private view and reading state. Broadly visible still means explicitly
  authorized signed-in readers, not anonymous internet access.
- **B3**: the product, at `b3.favor.church`: Ask, Knowledge and the character
  that stands in the corner. **Bananabot** is B3's steward, the service
  identity and runtime that looks after its knowledge base. The two names are
  synonymous: B3 is what people see, Bananabot is the account that acts.
  Neither name is an authorization; Rock Security grants capabilities to
  people.
- **Bananabot**: B3's knowledge steward, a distinct service identity
  (`bananabot@favor.church`) and runtime. Same as **B3**; use Bananabot where
  the account, its credential or its scope is the point.
- **Variant**: one published form of an article, with its own KB number, scope,
  authorship, and revisions.
- **View**, **Edit**, and **Suggest**: read a variant, publish a version within
  your scope, or send a private change for Bananabot's review.
- **Stamp**: Bananabot's optional endorsement of one variant revision.
  Authorship, automated validation, and endorsement are separate claims.
- **Knowledge gap**: an unanswered question a person voluntarily shares as
  reviewed text. Its submission receipt is not a request filing receipt.
- **Protection**: how one Ask conversation is kept, fixed when it starts.
  **Standard protection** is encrypted by B3's server; **device protection**
  is sealed in the person's browser with a key from their passkey, which Favor
  cannot open or recover.
- **Traced read**: the one way someone at Favor opens a person's standard
  conversation: an operator, a written reason, and an entry in the person's
  **access log**, written before anything is decrypted.

## Language

### The request, as Favor already runs it

**Request**:
A piece of work a staff member asks Tech for, recorded as a to-do in Basecamp.
The Basecamp to-do is the request. Nothing else is.
_Avoid_: Ticket, task, incident, case

**Requester**:
The staff member who wants the work and owns the request. They answer when
information is missing.
_Avoid_: Customer, client, reporter, user

**Request processor**:
The staff member in Tech who triages requests and does or routes the work.
_Avoid_: Agent, assignee (assignment is a Basecamp fact, not a role)

**Template**:
One of the authoritative request forms kept in the GUIDE list in Basecamp. The
text in Basecamp is the source; everything here is derived from it.
_Avoid_: Form (a form is something built in Rock), schema, prompt

**Request type**:
What a request is for: general issue, feature or enhancement, form, email,
dashboard, app deployment.
_Avoid_: Category, queue

**Awaiting Reply**:
The state where the next action belongs to the requester because Tech has asked
for something. The requester owns the reply.
_Avoid_: Blocked, on hold, pending, incomplete

**Completion tick**:
The request's to-do being checked off in Basecamp. Together with a QA stamp
where QA applies, it is what "approved" and "done" mean.
_Avoid_: Closed, resolved, approved (on its own)

**QA stamp**:
Recorded evidence that the required quality check passed, for example a
department head's sign-off on content. Separate from the completion tick.
_Avoid_: Approval (ambiguous), review

**Mention**:
A person tagged in Basecamp through Basecamp's own mention feature. A name
typed in text is not a mention.
_Avoid_: Tag (in code), ping, @-reference

### What this system adds

**Ask Rock**:
The chat page in Rock where a staff member describes what they need and gets a
complete request prepared in the right template.
_Avoid_: The bot, the assistant, the AI

**Own-agent path**:
The second way to use Request Intelligence: from the staff member's own AI
(ChatGPT or Claude), with their own Basecamp connector, and through rock-mcp
where it offers request tools. Offered as "Use your own AI" (founder,
2026-12-10). The same templates and rules apply as in B3 Ask; the person
confirms in their own app, and files as themselves.
_Avoid_: BYO, plugin, integration

**Copy prompt**:
The text a staff member copies into their own AI. B3's (`GET /v1/own-agent`)
carries the workflow and the templates they may use; the Ask Rock page's sets up
rock-mcp. Neither contains a secret.
_Avoid_: Setup script, API key

**Draft**:
A request being prepared in Ask Rock, or through the own-agent path, that has not been submitted. It is
temporary and is never the record.
_Avoid_: Ticket, pending request

**Confirmation**:
The requester's explicit agreement to submit one exact version of a draft. Any
change to the draft voids it.
_Avoid_: Approval, consent, acknowledgement

**Attestation**:
A statement only the requester can make about the world, such as "my department
head has QA'd this". The model never supplies one.
_Avoid_: Approval field, checkbox

**Template registry**:
The versioned, machine-readable form of each template, each version tied to the
Basecamp source it was built from.
_Avoid_: Schema store, prompt library, service catalog

**Filing target**:
Where a template's requests are filed, in the request system's own IDs, verified
by a person and supplied by the deployment. A template without one is drafted
but never filed.
_Avoid_: Destination ID, routing table

**Template drift**:
The Basecamp source of a template having changed since the registry version was
built from it.
_Avoid_: Staleness, mismatch

**Notification**:
One private message in Google Chat telling one staff member one thing that
concerns them: their request was received, they were mentioned, they were
assigned, a reply is awaited from them, or their request is complete.
_Avoid_: Alert, update, mirror, digest

**Bridge**:
The part of this system that turns a Basecamp event into at most one
notification per person per change.
_Avoid_: Sync, integration, bot

**Grant**:
A staff member's own authorization for this system to act in Basecamp as them.
It is theirs, bound to their Rock person, and they can withdraw it.
_Avoid_: Token (the token is how a grant is exercised), connection, login

**Lifecycle projection**:
A read-only view of where a request stands and who owns the next action,
derived from Basecamp. It never changes Basecamp and is never the truth.
_Avoid_: Status, state machine, workflow

**Execution proposal**:
A specific operation this system offers to perform in Rock for a staff member,
shown with a preview and performed only after the required approval.
_Avoid_: Action, automation, job

**Request provider**:
Whichever system holds requests. Today that is Basecamp. The core talks to it
only through a port.
_Avoid_: Backend, tracker, Basecamp (in core code)

**Deployed environment**:
An authorized hosted environment. The only place the application may call a
live model.
_Avoid_: Server, prod (preview is deployed too)

**Synthetic**:
Invented for testing, with no real person, record or identifier in it. Every
fixture in this repository is synthetic.
_Avoid_: Sample, anonymized (anonymized real data is not synthetic)
