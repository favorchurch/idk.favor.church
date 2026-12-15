# ADR 0003: Sign in through Auth0; act with the person's own authority

Status: Accepted (founder decision with the Tech lead, 2026-12-01)

Ratified by: [Decision: staff sign-in, session and ownership of the Ask Rock page](https://github.com/favorchurch/idk.favor.church/issues/3)

## Context

The founder's picture is a page "fully integrated in Rock with YOUR profile and
connected with YOUR basecamp account (like the connect to github button in
claude or codex)".

Verified on 2026-12-01:

- Favor apps sign in through Auth0. A post-login Action adds the Rock person ID
  to the token, and the sign-in's host decides which Rock instance is used.
- Basecamp integrations use OAuth 2 with two-week access tokens and refresh
  tokens. A token acts as the person. Basecamp advises against using its OAuth
  as a login, because it does not verify email addresses.
- The Rock Preview maintainer key is an administrator and unsuitable for a
  deployed service.
- `rock-mcp` forwards a caller's sign-in token to Rock so Rock applies that
  person's own permissions.

## Decision

1. **Sign-in is Auth0**, the same sign-in Rock uses. The service reads the Rock
   person claim and then checks staff standing against Rock itself, on the
   server, for every request. Page placement in Rock is a convenience and is
   never the security boundary.
2. **Connecting Basecamp is a separate, deliberate step** by a signed-in staff
   member. It is authorization, never authentication. The grant is bound to the
   Rock person who started the flow.
3. **A person's actions use that person's authority.** A request is filed with
   the requester's own grant. A Rock operation runs as the staff member.
4. **The system's own identities are separate and narrow.** The bridge reads
   Basecamp. The Chat app sends messages. The service's Rock key checks
   standing. None of them can do what a person's grant can.
5. **Everything fails closed.** A missing claim, an expired grant or an
   unreachable system means no access, never a fallback to something stronger.

## Considered options

- **A Rock-signed assertion** from a staff-only Lava endpoint instead of Auth0.
  Avoids a new Auth0 application, but puts a signing secret inside Rock and
  invents a token format. Kept as the fallback if a new Auth0 application is
  refused.
- **One shared Basecamp service account that files everything.** Rejected.
  Every request would be created by a bot, which breaks "the requester owns the
  reply", loses Basecamp's own permission checks, and is not what the founder
  described.
- **Sign in with Basecamp.** Rejected on Basecamp's own advice.
- **Use the maintainer's Rock key in the service.** Rejected. It would let the
  service do anything in Rock regardless of who asked.

## Consequences

- An Auth0 application and a host-table entry are needed in systems this
  repository does not own. Their owner has to agree.
- A dedicated least-privilege Rock key is needed from `rock-security`.
- Stored grants are a liability: they are encrypted, short-lived and deletable.
- Whether Rock accepts a forwarded sign-in token for the operations planned in
  later milestones is unproven and blocks them.

## Evidence

`favorchurch/rock-auth0` (`README.md`, `TOKEN_PASSING.md`); the
`rock-portal-auth` skill; Basecamp API authentication guide; a read-only probe
of Rock Preview. See the [evidence matrix (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md) and
[identity and authorization](../architecture/identity-and-authorization.md).

## Resolution (2026-12-01)

The founder decided, with the Tech lead's agreement: **Auth0** sign-on, resolving
to a Rock person. Recorded in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md).

The founder's record says the Tech lead agreed to "hosting, the Auth0
application and the page shell's home" without naming the home. This record
reads that as agreement to the recommendation: the page shell's provisioner
lives in `rock-pages`. If that reading is wrong, say so before the shell is
built; nothing has been written to `rock-pages`.

Still open: the Auth0 application on the preview tenant and the host mapping,
which is
[Task: Auth0 application and host mapping for Ask Rock in preview](https://github.com/favorchurch/idk.favor.church/issues/21).
