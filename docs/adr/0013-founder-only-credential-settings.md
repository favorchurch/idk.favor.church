# ADR 0013: Founder-only settings for entering bot credentials

Status: Accepted in part

**Accepted** (founder instruction, 2026-12-01): there is a hidden settings
surface, limited to the founder's security profile and the Tech lead, where the
founder can enter the application's bot credentials. **Proposed**: everything
about how it works, below.

Ratified by: [Decision: founder-only settings for bot credentials](https://github.com/favorchurch/idk.favor.church/issues/25)

## Context

The founder's note in [founder actions (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md), against the fallback of a workspace-scoped Claude
key: "add hidden admin settings scoped to the founder's `rock-security`
profile, including Rico Tiongson, so the founder can enter bot API keys."

Until now the rule was that a secret is entered by its owner straight into the
host's secret store. That needs access to the hosting dashboard for every
rotation. The founder wants to do it from inside the application.

This is the most sensitive surface the application will have. Whoever reaches
it can replace the credentials the bots act with.

## Decision

1. **Keyless first.** Where a credential can be replaced by workload identity
   federation, it is, and then there is nothing to enter. This surface is for
   the credentials that cannot be.
2. **Authorization is a Rock security role, checked by the server on every
   request.** The role is defined and owned in `rock-security` and holds the
   founder and the Tech lead. Being signed in as staff is not enough. "Hidden"
   means the page is not linked from anywhere; it is not what protects it.
3. **Write-only.** A credential can be set, replaced or revoked. It is never
   shown again, in full or in part. The page shows its name, whether it is
   set, who set it and when.
4. **Encrypted at rest** with the key that lives only in the host's secret
   store (`RI_TOKEN_ENCRYPTION_KEY`), in the application's state store. The
   encryption key itself can never be entered through this surface.
5. **Never logged, never sent to a model, never returned by an API.**
6. **Every change is recorded:** which credential, who, when, from which
   environment. Never the value.
7. **One environment at a time.** Preview and production hold separate values.
   A value entered in preview cannot be read by production.
8. **The credit boundary is unchanged.** A Claude key entered here is used only
   by the gateway and only in an authorized deployed environment
   ([ADR 0008](0008-model-gateway-and-credit-boundary.md)).

## Considered options

- **Host secret store only.** Simplest and the smallest attack surface. Not
  what the founder asked for.
- **Any staff administrator.** Rejected. Rock administration is broader than
  the two people who should hold bot credentials.
- **Showing the last characters of a stored key.** Rejected. It helps nobody
  enough to justify returning any part of a secret.

## Consequences

- A new role has to exist in `rock-security` before this surface can be used.
  That is the Tech lead's repository.
- The application's own store now holds live credentials, so the encryption
  key and the role check carry more weight. The
  [threat model](../architecture/threat-model.md) gains this surface when it
  is designed in detail.
- [SECURITY.md](../../SECURITY.md) is amended: a secret may be entered through
  this surface as well as through the host's secret store. Every other rule
  about secrets stands.
- Nothing is built yet. The design above is the starting point for its ticket.
