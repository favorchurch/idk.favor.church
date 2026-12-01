# Handover: the founder's decisions, and the first build issues

Date: 2026-12-01, after the
[founding initialization](2026-12-01-founding-initialization.md).

## What happened

The founder recorded decisions in
[founder actions](../preflight/founder-actions.md) and made Sonnet and Opus
agents available for implementation. This session wrote those decisions into
the decision records, checked the facts the founder asked to have checked,
closed the tickets they answered, and filed the first build issues.

## Decisions recorded

| Decision | Answer | Record |
|---|---|---|
| Hosting | Vercel, in the shape `rock-mcp` uses | [ADR 0002](../adr/0002-runtime-and-deployment.md) |
| Sign-in | Auth0, resolving to a Rock person | [ADR 0003](../adr/0003-identity-and-delegated-authorization.md) |
| Model | Sonnet at medium effort | [ADR 0008](../adr/0008-model-gateway-and-credit-boundary.md) |
| Spend limit | US$120 a month, resetting on the 23rd | ADR 0008 |
| Retention | 30 days; a staff member's history is theirs | ADR 0008, [ADR 0012](../adr/0012-observability-audit-and-retention.md) |
| Notifications | Opt-in | [ADR 0005](../adr/0005-notification-policy-and-delivery.md) |
| Awaiting Reply | A mention of the requester on an open request | [ADR 0007](../adr/0007-lifecycle-projection-and-qa.md) |
| Review | No required approvals; local checks; both founder accounts own the code | [ADR 0011](../adr/0011-engineering-governance.md) |
| Entering bot credentials | A founder-only settings surface | [ADR 0013](../adr/0013-founder-only-credential-settings.md), new |

## Readings to confirm

Four places where the founder's words were short and this session chose a
reading. Each is written into its record so it can be corrected.

1. **"Sonnet"** means `claude-sonnet-5-5`.
2. **"History is the user's"** means a staff member's conversation history is
   visible only to them, deletable by them, and gone after 30 days.
3. **The page shell's home** is `rock-pages`, because the Tech lead "agreed" and
   that was the recommendation.
4. **"Proceed with squash commit"** means the founding pull request is merged
   now, by the account that opened it.

## What was checked, and what it showed

| The founder asked | Result |
|---|---|
| Is there an existing Basecamp integration to reuse? | No. The events dashboard reads a hand-captured file and holds no credential |
| What do Favor's Vercel services use for state? | Upstash Redis, in six repositories |
| Is `marco-favor` added? | Not to this repository. It has write on `rock-steward` and `rock-dashboards` only |
| Can Vercel authenticate to Claude without a key? | Both sides document it. Not exercised |

## What was not done, and why

- **No Vercel project was created.** The connector can do it, but it adds a
  project to a shared team, and a git-connected project would deploy on merge.
  It waits for the founder's go-ahead and for the service shell to exist.
- **No Google Chat app or Cloud project was created.** The founder's note
  allows a signed-in browser for it. Workspace approval is "not yet handled",
  and creating cloud resources under the founder's login deserves a direct
  yes.
- **No Basecamp sandbox project, webhook or integration was created.**
- **No Rock call was made** in this session.
- **No model call was made and no credential was read.**
- **The issue map's tables were not regenerated.** A status section was added
  above them instead.

## Next

The four build issues are on the map as #26 to #29. Each is delegated to one
agent on its own branch and comes back as a pull request for the founder to
merge. Nothing merges itself.
