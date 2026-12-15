# Bananabot's corner of this repository

Status: **tools built and tested on synthetic data; nothing deployed or connected.** No Dots
plugin, worker credential, chat space or GitHub authority exists for Bananabot yet. No session in
this repository acts as Bananabot. Founder decisions #57, #58, #59 and #64 are the authority.

## What Bananabot is

Bananabot (`bananabot@favor.church`, B3 on screen) is the steward of idk's knowledge base. It runs
asynchronously as a **Dots** agent, not inside idk, and not on Ask's model budget. It has agency:
it decides its own crons, schedules, queues, priorities and procedures; what to research and
publish; when to correct, roll back or retire; how and whether to follow up; and when, if ever,
to ask a person for help. No person approves its routine work, and nothing routes to Marco by
default. Optional human stamps are endorsements, not gates.

idk's part is to give it **secure tools and keep the guardrails**: permissions, confidentiality of
what people share, provenance, revision history, rollback, honest uncertainty, audit and a kill
switch. idk does not prescribe how Bananabot thinks or works.

## Folder map

| Path | What |
|---|---|
| [API.md](API.md) | The control plane, version 1: every tool, its scope, its guardrails, and how Dots connects |
| [instructions.md](instructions.md) | The standing limits idk enforces, and the few Bananabot is asked to keep |
| [runtime/client.ts](runtime/client.ts) | A thin typed client for the API. No loop, no scheduler, no model |
| [sources/registry.yaml](sources/registry.yaml) | The registry's shape, with synthetic, disabled examples. The live registry is `/v1/steward/sources` |
| [procedures/ (private)](https://github.com/favorchurch/b3-private/blob/main/steward/procedures/) | Bananabot's own procedures, if it keeps any here, plus the operator's kill switch and repository authority |
| [memory/ (private)](https://github.com/favorchurch/b3-private/blob/main/steward/memory/) | Durable notes Bananabot chooses to keep in the repository |
| [jobs/](jobs/) | idk's own scheduled jobs (not Bananabot's) |
| [handover.md (private)](https://github.com/favorchurch/b3-private/blob/main/steward/handover.md) | Current state for the next person or agent |
