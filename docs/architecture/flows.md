# Flows

How a request moves today, and what changes. The current flow is described
from the live Basecamp templates and the founder's account of how staff work;
see the [SOP audit (private)](https://github.com/favorchurch/b3-private/blob/main/idk/context/basecamp-sop-audit.md). The target flows are
*proposed* until their decision tickets resolve.

## Today

```mermaid
flowchart TB
    idea["A staff member needs something"]
    choose["Find the right template<br/>and the right list"]
    copy["Copy the template, fill every field,<br/>prepare the Google Doc and assets"]
    tag["Tag the right people for this template"]
    file["File the to-do in Basecamp"]
    triage["Tech reviews and categorizes"]
    incomplete["Moved to DRAFTS / INCOMPLETE<br/>Tech asks in a comment"]
    reply["Requester replies in Basecamp"]
    work["Tech does or schedules the work"]
    qa["QA where it applies"]
    done["To-do ticked in Basecamp"]
    learn["Requester finds out when they next<br/>look at Basecamp"]
    workaround["New staff often skip the SOP<br/>and work around it"]

    idea --> choose --> copy --> tag --> file --> triage
    triage -- "something missing" --> incomplete --> reply --> triage
    triage -- "complete" --> work --> qa --> done --> learn
    idea -. "too much to learn" .-> workaround
```

Where the friction is, in the founder's words: templates are hard in general,
new people do not try, QA and template filling are manual habits nobody
questions, and requesters learn of completion "sometimes when they check
basecamp".

What is working and must be kept: the templates are exhaustive on purpose,
because that removed the back-and-forth; and tagging and collaboration in
Basecamp are valued.

## Target, in one picture

The SOP does not change. Two things are added around it.

```mermaid
flowchart TB
    idea["A staff member needs something"]
    manual["File by hand in Basecamp<br/>exactly as today"]
    ask["Ask Rock: describe it in plain words"]
    draft["Complete draft in the right template"]
    confirm["Requester reviews and confirms"]
    basecamp["Request to-do in Basecamp<br/>the record"]
    tech["Tech triages, asks, works, QAs, ticks<br/>unchanged"]
    notify["Private Google Chat notice to the one<br/>person the change concerns"]

    idea --> manual --> basecamp
    idea --> ask --> draft --> confirm --> basecamp
    basecamp --> tech --> basecamp
    basecamp -- "received, mentioned, assigned,<br/>awaiting reply, completed" --> notify
```

## Flow 1: notification bridge

First priority. It works for every request in the pipeline however it was
filed, so it helps before Ask Rock exists.

```mermaid
flowchart TB
    event["Basecamp webhook<br/>unsigned, may repeat, may never arrive"]
    ingress["Check the secret path<br/>keep only: event ID, kind, record pointer"]
    seen{"Event ID seen before?"}
    read["Fresh read of the record<br/>with the bridge's own identity"]
    derive["Work out what changed and who it concerns<br/>structured mentions, added assignees,<br/>completion, QA step, requester"]
    self{"Caused by this system<br/>or by the recipient themselves?"}
    map{"Verified Google Chat identity<br/>and a direct-message space?"}
    policy{"Policy allows it?<br/>preferences, pause switch,<br/>recipient can still see the request"}
    key{"Dedupe key already delivered?"}
    send["One private message from the app<br/>type, request title, link"]
    skip["Skip, with a named reason"]
    receipt["Delivery receipt<br/>no message content"]
    sweep["Reconciliation sweep<br/>re-reads recent changes"]

    event --> ingress --> seen
    seen -- "yes" --> skip
    seen -- "no" --> read --> derive --> self
    self -- "yes" --> skip
    self -- "no" --> map
    map -- "no" --> skip
    map -- "yes" --> policy
    policy -- "no" --> skip
    policy -- "yes" --> key
    key -- "yes" --> skip
    key -- "no" --> send
    send --> receipt
    skip --> receipt
    sweep --> read
```

The five notifications:

| Notification | Triggered by | Goes to |
|---|---|---|
| Request received | A new request to-do in the pipeline | The requester |
| Mentioned | A structured mention in a request or comment | The person mentioned |
| Assigned | A person added as assignee | That person |
| Awaiting reply | Tech signalling that the requester owes an answer | The requester |
| Request completed | The completion tick, with QA evidence where QA applies | The requester |

Nothing else is forwarded. Ordinary comments, edits and list housekeeping stay
in Basecamp, which already notifies its own subscribers.

A notice says what happened and links to the request. It does not carry the
comment or request body. The reader opens Basecamp, which checks their access.

Design detail: [event ingestion](event-ingestion.md),
[ADR 0004](../adr/0004-event-ingestion.md),
[ADR 0005](../adr/0005-notification-policy-and-delivery.md).

## Flow 2: Ask Rock

```mermaid
flowchart TB
    open["Staff member opens Ask Rock in Rock"]
    who["Verify: signed in, a Rock person, staff"]
    connected{"Basecamp connected?"}
    connect["Connect your Basecamp account<br/>their own grant, bound to their Rock person"]
    say["They describe what they need"]
    classify["Pick the request type and template<br/>or point to something that already exists"]
    ask["Ask only for what the template needs<br/>and they have not said"]
    complete{"Every required field answered<br/>by the requester?"}
    review["Show the full draft exactly as it will be filed"]
    confirm{"Requester confirms<br/>this exact content?"}
    drift{"Template unchanged in Basecamp<br/>since the draft began?"}
    submit["Create the to-do in Basecamp as the requester<br/>right list, right title, right people tagged"]
    receipt["Link to the request<br/>and the received notice"]
    stop["Stop and explain"]

    open --> who --> connected
    connected -- "no" --> connect --> say
    connected -- "yes" --> say
    say --> classify --> ask --> complete
    complete -- "no" --> ask
    complete -- "yes" --> review --> confirm
    confirm -- "edit" --> ask
    confirm -- "yes" --> drift
    drift -- "changed" --> stop
    drift -- "unchanged" --> submit --> receipt
```

What the model does: understands the intent, chooses the template, asks
targeted questions, proposes wording. What it never does: supply a fact the
requester did not give, assert an approval, choose who is tagged, or submit.
The list, the title format and the people to tag come from the template
registry and are resolved by code.

Design detail: [template registry](template-registry.md),
[ADR 0006](../adr/0006-template-registry-and-compiler.md).

## Flow 3: authorized fulfillment

Later, and only for staff who are already permitted to do the work. The
founder's example is Marketing staff who can already send email from Rock.

```mermaid
flowchart TB
    ask["An authorized staff member asks for help<br/>preparing an email or a form"]
    allowed{"Does Rock let this person<br/>do this themselves?"}
    route["Prepare a request for Tech instead"]
    draft["Draft the content<br/>in Favor's voice"]
    checks["Run the template's own QA checklists"]
    proposal["Execution proposal: the exact operation,<br/>its scope, a preview, who must approve"]
    preview["Create it in Rock Preview as the staff member<br/>test send to approved test recipients only"]
    qa{"Department head QA<br/>and any required approval?"}
    record["Evidence recorded on the request"]
    prod["Production send or publish:<br/>a separate, explicit, human authorization<br/>outside this system for now"]

    ask --> allowed
    allowed -- "no" --> route
    allowed -- "yes" --> draft --> checks --> proposal --> preview --> qa
    qa -- "revise" --> draft
    qa -- "approved" --> record --> prod
```

Complex work stays with Tech: forms with custom automation, anything tied to
the FamCard QR, workflows, apps and sensitive operations.

Authorization to start work, QA approval, authorization to send and completion
are four different things and are never collapsed into one signal.

Design detail: [ADR 0009](../adr/0009-execution-proposals-and-preview-first.md).

## Who owns the next action

```mermaid
flowchart TB
    submitted["Submitted in Basecamp"]
    triage["Tech triage"]
    awaiting["Awaiting Reply<br/>the requester owns the answer"]
    meeting["Needs a meeting"]
    working["Accepted and being worked"]
    qa["QA where it applies"]
    done["Completed<br/>tick, plus QA stamp where QA applies"]

    submitted --> triage
    triage -- "something missing" --> awaiting
    awaiting -- "requester replies" --> triage
    triage --> meeting --> triage
    triage --> working --> qa
    qa -- "revise" --> working
    qa --> done
```

This is a reading of Basecamp, not a workflow this system runs. See
[lifecycle mapping](lifecycle-mapping.md).
