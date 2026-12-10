# Data classification and retention

What this system touches, how carefully each kind is handled, and how long
anything is kept. The classes and the handling rules are a working standard for
this repository. **Retention periods are proposals** and need the founder's
decision, with Favor's data protection owner, before a pilot stores anything
real. See [ADR 0012](../adr/0012-observability-audit-and-retention.md).

**idk exception:** [ADR 0018](../adr/0018-idk-autonomy-personal-data-and-intake.md)
sets no default expiry for private idk conversations and reading history,
and limits attachment bytes and derivatives to 30 days. Raise capacity
constraints before reducing retention. The inherited, draft-linked Ask Rock
rows below do not govern idk history; no retention change for unrelated data.

## Classes

| Class | Examples here | May appear in |
|---|---|---|
| **Public or synthetic** | Fixtures in `examples/`, documentation, template field names | Anywhere, including git |
| **Internal** | Request titles, list names, request type, staff roles, opaque record IDs | Deployed storage, notifications, logs (IDs only) |
| **Confidential** | Request bodies, comments, attachments, draft content, staff names and work addresses, Basecamp and Chat user IDs tied to a person | Deployed storage, encrypted; model context only when minimized and needed |
| **Restricted** | OAuth tokens, API keys, signing and encryption keys, webhook secrets; any member or congregant record | Secret store only (credentials); not handled at all (member records) |

Member and congregant data is out of scope for the first three milestones. No
feature planned there needs it, and nothing may put it in front of a model.

**Rock Preview is not a safe place for data.** Since the 2026-09-24 preview
sync it mirrors production, so it contains real people's records. "Preview"
means safe to write to, with care. It does not mean synthetic.

## Handling rules

| Rule | Applies to |
|---|---|
| Never committed to git | Confidential, Restricted |
| Never written to logs | Confidential content, Restricted. Logs carry IDs, kinds, outcomes and timings |
| Never sent to a model | Restricted, without exception. Confidential only as minimized, redacted excerpts the staff member's task needs |
| Never in a notification | Request bodies and comment text. A notice carries the kind, the request title and a link |
| Never in an issue, pull request or chat | Confidential, Restricted. Describe; do not paste |
| Encrypted at rest with a key from the secret store | Grants, identity mappings, drafts |
| Shown only to the person it belongs to | Drafts, a person's own grant status and preferences |

Request titles are classed Internal because Basecamp already sends them to
every subscriber by email. A title can still be sensitive, so the notification
policy can be set to omit titles for a list or a request type.

## What this system stores

| Data | Class | Why it is kept | Proposed retention |
|---|---|---|---|
| Draft in progress | Confidential | So a staff member can finish a request | Deleted 7 days after submission; 30 days after last activity if abandoned |
| Conversation turns in Ask Rock | Confidential | Context for the current draft only | With the draft; not kept separately |
| Template registry versions | Internal | To know what a draft was built against | Indefinitely (it is configuration) |
| Basecamp grant (encrypted tokens) | Restricted | To file as the requester | Until disconnect, or 90 days without use |
| Identity mapping | Confidential | To reach the right person | While connected; removed on disconnect or departure |
| Notification preferences | Internal | To respect the person's choice | While connected |
| Event IDs seen | Internal | To drop repeated deliveries | 30 days |
| Delivery receipts | Internal | Proof a notice was sent, skipped or failed | 90 days |
| Audit of this system's writes | Internal | Who did what through this system, and when | 1 year |
| Model usage records | Internal | Spend and reliability | 1 year |
| Webhook payloads | Confidential | Not kept. Reduced to an ID, a kind and a pointer on arrival | Not stored |
| Model prompts and responses | Confidential | Not kept by this system | Not stored |

Nothing here is the record of a request. If all of it were deleted, every
request would still be intact in Basecamp.

## At the model vendor

Content sent to Claude leaves Favor's systems. Before the first live call the
founder confirms, for Favor's account: the retention period in force, that the
approved model is available under it, and that content is not used for
training. See [model gateway](model-gateway.md).

## People's rights over their own data

- **Disconnect.** A staff member can disconnect Basecamp at any time. Their
  grant and mapping are deleted.
- **Mute.** A staff member can turn off any notification kind, or all of them.
- **Leaving.** When a person is no longer staff in Rock, their grant, mapping,
  preferences and drafts are removed. How this is detected depends on the
  identity decision.
- **Asking.** A staff member can ask what this system holds about them. The
  answer is the rows above that carry their Rock person.

## Fixtures

Every fixture is synthetic: invented, with fictional names, IDs, hosts and
addresses. Anonymized real data is not synthetic and is not allowed, because
request text identifies people by context even with names removed.

`pnpm run check:boundaries` fails if a fixture's file name lacks `.synthetic.`
or if it contains a Favor address, the real Basecamp account or project ID, or
a real Rock host.

## Open questions for the founder and the data protection owner

- Are the proposed retention periods acceptable?
- May a staff member who has not opted in be notified, by resolving their work
  address in the Workspace directory?
- Is the request title acceptable in a Google Chat notice for every request
  type, or should some lists omit it?
- Which jurisdiction's rules govern staff data across campuses, given that
  requests come from more than one country?
