# Identity and authorization

Who a person is, what they have connected, and what this system may do for
them. Everything here is *proposed* until
[ADR 0003](../adr/0003-identity-and-delegated-authorization.md) is ratified,
except where marked **verified**.

## The identities involved

| Identity | Belongs to | Used for | Status |
|---|---|---|---|
| Staff sign-in | The staff member | Proving who is using Ask Rock | Auth0 is Favor's existing sign-in for apps (**verified** in rock-auth0) |
| Rock person | Rock | The staff member's canonical identity and permissions | Reached through the Auth0 Rock person claim (**verified** mechanism) |
| Basecamp grant | The staff member | Filing a request as themselves | Greenfield: no Basecamp integration is registered |
| Bridge identity in Basecamp | This system | Reading requests so events can be verified | Greenfield, and an open decision |
| Chat app identity | This system | Sending private messages | Greenfield: no Chat app exists |
| Service identity in Rock | This system | Checking staff standing | Needs a dedicated least-privilege key |
| Model credential | This system, in a deployed environment | Calling Claude | Not provisioned |

Two principles keep these apart:

- **A person's actions use that person's authority.** Filing a request uses the
  requester's own Basecamp grant. A Rock operation done for a staff member runs
  as that staff member.
- **The system's own identities are narrow and separate.** The bridge reads.
  The Chat app sends. Neither can do what a person's grant can.

## Signing in to Ask Rock

**Verified today.** Favor apps authenticate through Auth0. A post-login Action
looks up the Rock person and adds two claims to the token: the Rock person ID
and whether a person was found. Which Rock instance it resolves against is
decided by the sign-in's redirect host, and that host table is a safety
control: preview hosts resolve against Rock Preview.
(Sources: `favorchurch/rock-auth0`, the `rock-portal-auth` skill.)

**Proposed.** Ask Rock uses the same mechanism:

1. The staff member opens the Ask Rock page in Rock. The page sits under the
   staff-only page root, so Rock already limits who can open it.
2. The page loads the chat interface from the service.
3. The service signs the staff member in through Auth0. Rock itself signs in
   through Auth0, so they are normally already signed in and see no prompt.
4. The service reads the Rock person claim and then **checks staff standing in
   Rock itself**, on the server, for this request.

Page placement is convenience, not security. The service makes its own check
every time and fails closed: no claim, no person, no internal-Rock access,
or Rock
unreachable all mean no access.

The alternative considered is a Rock-signed assertion issued by a staff-only
Lava endpoint. It avoids a new Auth0 application but adds a shared signing
secret inside Rock and a home-grown token format. See ADR 0003.

**Needs the system owner.** A new Auth0 application, and an entry for its hosts
in the rock-auth0 host table, are changes to systems this repository does not
own.

## Connecting Basecamp

The founder's picture: "connected with YOUR basecamp account (like the connect
to github button in claude or codex)".

**Verified from Basecamp's documentation (read 2026-12-01).**

- Integrations use OAuth 2 and are registered at
  `launchpad.37signals.com/integrations`, which issues a client ID and secret
  for a redirect URI.
- Access tokens last two weeks. Refresh tokens are issued.
- A token acts as the person, with that person's own access.
- Basecamp says **not** to use its OAuth to sign people in to other services,
  because it does not verify email addresses.
- Every API call must send a `User-Agent` naming the app and a contact.

**Proposed.**

- Connecting is a separate step taken by an already signed-in staff member. It
  is never how they sign in.
- The grant is bound to three things at once: the Rock person who started the
  flow, the Basecamp identity that approved it, and Favor's Basecamp account.
  The OAuth `state` value ties the callback to the signed-in session.
- If the Basecamp identity's email and the Rock person's email differ, the
  staff member is told and must confirm. Email equality is a hint and never
  proof, because Basecamp does not verify email.
- Tokens are encrypted before storage with a key held only in the deployed
  secret store, are never logged, and never reach a model.
- Before every write the service reads the target with the grant. If Basecamp
  refuses, the write does not happen. Basecamp's own permission check is the
  authority.
- Disconnecting deletes the stored tokens. An expired or revoked grant sends
  the staff member back to "connect", never to a fallback credential.

**Open.** Whether narrower, scoped tokens are available to a registered
integration. Basecamp documents token scopes for tokens it issues itself, while
tokens issued through Launchpad predate scopes. This is part of the Basecamp
identity research ticket.

## The bridge's identity in Basecamp

The bridge has to re-read a request to learn what happened, because webhook
payloads are unsigned and incomplete. It must not borrow a staff member's
grant to do so: that grant exists for that person's actions, and it disappears
when they disconnect.

**Verified from documentation.**

- Webhooks are per project. Only the person who created a webhook, or an
  account admin, can read or change it.
- Basecamp has an `Agent` person type: an AI agent added to the account that
  authenticates with its own client-credentials token and "sees and does what
  a non-admin team member on the same projects sees and does". An agent cannot
  currently read or change webhooks.
- A person type `Integration` exists for chatbots and service integrations.

**Options, to be decided after research.**

| Option | For | Against |
|---|---|---|
| A dedicated Basecamp agent on the request pipeline project | Purpose-built, least privilege, clearly not a human, own credential | Availability and cost on Favor's plan unverified; cannot manage the webhook itself |
| A dedicated human-type service seat | Works with ordinary OAuth today | Consumes a seat; looks like a person; a long-lived refresh token to protect |
| The founder's own grant | Nothing to provision | Ties the bridge to one person; mixes personal and system authority. Not recommended beyond a short sandbox test |

In every option a human creates the webhook, and it points at an endpoint
whose URL contains an unguessable secret.

## Reaching a person in Google Chat

**Verified from Google's documentation (read 2026-12-01).**

- A Chat app authenticates as itself with a service account and the
  `chat.bot` scope.
- It can post only in a space it is a member of.
- `spaces.findDirectMessage` returns the existing direct-message space between
  the app and a user, or `NOT_FOUND`.
- Creating a direct message with the app through `spaces.setup` requires
  **user** authentication.
- With app authentication, a user is addressed by their numeric user ID, not
  their email address.
- Chat apps need a Business or Enterprise Google Workspace account.

**Not yet verified.** Whether a direct-message space exists for every staff
member once a Workspace administrator installs the app, or only after each
person messages it. This decides how onboarding works and is a research ticket.

**Proposed mapping from a Basecamp person to a Chat user.**

1. The staff member is signed in, so their Rock person is known.
2. Their Basecamp person comes from their own grant.
3. Their Google Workspace user ID is resolved from their Favor work address
   through the Workspace directory, and stored.
4. People who have not connected are resolved, if at all, by matching the
   Basecamp account's work email to the Workspace directory **only inside
   Favor's own domain**, and only if policy allows notifying people who have
   not opted in. This is a policy decision for the founder.

A recipient is never chosen by display name. If the mapping is missing or
ambiguous, the notification is skipped and recorded as such.

## Acting in Rock

**Verified on Rock Preview (2026-12-01).** The maintainer key in the
rock-favor credentials file resolves to a dedicated REST user that belongs to
the Rock administration role. It is the right key for a maintainer running
provisioners by hand. It is the wrong key for a deployed service.

**Proposed.**

- The deployed service gets its **own** Rock REST key, limited to what it
  needs to check staff standing and campus. `rock-security` owns Rock grants,
  so the key is requested there.
- Operations for a staff member run **as that staff member**. Favor's Rock MCP
  already forwards the caller's sign-in token to Rock so Rock resolves the
  person and applies their own permissions. Whether the same works for the
  email and form operations planned here is a research ticket.
- Until that is proven, no execution feature is built.

## Authorization, in one place

Every operation the service performs passes the same checks, in code, on the
server:

1. **Who.** A valid session resolving to a Rock person.
2. **Standing.** That person can see the internal version of Rock (the
   founder's rule, 2026-12-02), checked against Rock now, not cached from
   sign-in. Rock's own View rules decide it: Internal Homepage (Page 12), then
   the Rock RMS site (Site 1), first matching rule wins, through active
   members of active security roles only. `src/adapters/rock/internal-access.ts`.
3. **Ownership.** For a draft or a request: the acting person is the
   requester.
4. **Grant.** For a Basecamp write: a live grant bound to this Rock person.
5. **Freshness.** The target has not changed since it was shown.
6. **Approval.** For execution: the named approver has approved this exact
   proposal and it has not expired.

A model's output is an input to step 0, "what is being asked for". It is never
an answer to any of the six.
