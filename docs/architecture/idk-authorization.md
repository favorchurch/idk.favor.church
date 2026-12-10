# idk identity and authorization

Status: **built and tested offline**. Nothing here has run against a real Auth0 tenant, a real
Rock or a real database. The capability-to-group mapping is **not decided**: every group id is
"owner to provide". Read with [ADR 0019](../adr/0019-idk-application-runtime.md) section 6,
[ADR 0003](../adr/0003-identity-and-delegated-authorization.md) and the
[API map](idk-api.md).

## What exists

| Piece | Where |
|---|---|
| Rules: capabilities from memberships, ranked audiences, environment-bound person ids, worker scopes | `src/domain/idk/authorization.ts` |
| Ports: grant table, kill switches, Rock memberships | `src/ports/idk/identity.ts` (new) |
| Sessions, decisions, worker credential, browser policy, `createIdentity` | `src/service/idk/identity/` |
| Auth0 code flow bound to an idk environment | `src/adapters/auth0/idk.ts` (wraps PR 43's provider and verifier, unchanged) |
| Rock Security membership reader | `src/adapters/rock/group-memberships.ts` |
| `idk.capability_grants` and `idk.kill_switches` reader | `src/adapters/postgres/identity-grants.ts` |
| Tests | `tests/idk-identity.test.ts`, `tests/idk-identity-adapters.test.ts` |

No migration was needed: 0004 and 0005 already hold both tables and the read-only policies.

## Person sessions

| Route | What |
|---|---|
| `GET /auth/sign-in?return=/path` | Starts Auth0's code flow with PKCE (S256). Stores the verifier and the checked return path for ten minutes, and binds the attempt to this browser with `__Host-idk_signin` (a hash of `state`). |
| `GET /auth/callback` | Needs that cookie; a pending sign-in is used once. Exchanges the code, verifies the access token (signature, issuer, audience, expiry, active Rock person, **Rock source for this environment**), sets `__Host-idk_session` and redirects to the same-origin path. |
| `POST /auth/sign-out` | Same-origin only. Deletes the stored session and clears the cookie. |
| `GET /v1/me` | `200 { person: { id, name, first, role }, capabilities, audiences }`, `401 signed_out`, `403 no_access` (signed in, no capability), `503 unavailable` (a source failed). |

- The cookie is `HttpOnly; Secure; SameSite=Lax; Path=/`, host-only (`__Host-`), holding a random
  32-byte id. The store keeps a SHA-256 of the id under `idk:session:<environment>:`, never the id.
- A session lasts as long as the access token, and never more than eight hours.
- A request carrying two `__Host-idk_session` cookies is treated as signed out.
- Ask Rock's `/v1/auth/*` routes and `__Host-ri_session` cookie are untouched and separate.

**Return paths.** Only a path on idk's own origin: it must start with one `/`, contain no `\` or
control character, resolve to the same origin, and not point into `/auth/`. Anything else returns
to `/`. Tested against absolute URLs, `//host`, `/\host`, `javascript:`, CRLF and look-alike
origins.

**Environment binding, three layers.**

1. rock-auth0's host table decides the Rock source from the callback host, and the verifier for a
   preview idk requires `rock_source: preview` (production requires `production`). Tested: a
   preview token is refused by a production sign-in and the reverse.
2. The session record names its environment, and a record from the other environment is refused
   even if found in a shared store. Keys are also namespaced by environment.
3. Person ids are `person:<environment>:<rockPersonId>`, so a preview person can never match a
   production row.

## Authorization

```
capabilities = { grant.capability | grant in idk.capability_grants for this environment,
                                    grant.rock_group_id in person's active security roles now }
audiences    = ranked from read-*: read-staff -> signed-in, leaders, staff
                                   read-leaders -> signed-in, leaders
                                   read-signed-in -> signed-in
```

- **A Rock account alone grants nothing.** No matching grant: `RequestAuthenticator.person` returns
  null and `/v1/me` answers `403 no_access`, so the client can say so instead of looping to sign-in.
- **Memberships counted:** active (`GroupMemberStatus` 1) and unarchived memberships of groups that
  are active, unarchived and `IsSecurityRole`, and only among the groups the grant table names.
  Rock is never asked about other groups. No grant rows: Rock is not asked at all.
- **Decision cache:** per Rock person, at most 60 seconds (configuration cannot raise it), per
  function instance. A removed membership or grant row stops working within 60 seconds. Sign-out
  drops the person's cached decision.
- **Fails closed:** a Rock error, a database error, a session-store error or an unreadable answer
  is `unavailable`, which is null for every caller. An error also drops any cached decision, so an
  outage never extends an old allow beyond its 60 seconds.
- The grant table is read as `idk_app` with the person as actor; 0005 lets that role SELECT only.
  Tested: the runtime cannot insert a grant or lift a kill switch.

## Bananabot's credential

A separate verifier, `createWorkerTokenVerifier`:

- `Authorization: Bearer <JWT>` only. The person path never reads that header; the worker path
  never reads cookies.
- Header `alg: EdDSA` (Ed25519), `typ: idk-worker+jwt`, a `kid` naming a configured **public** key
  (a JWK with a private part is refused at start-up). An Auth0 token (RS256) cannot pass.
- Exact `iss` and `aud` from configuration (per environment), `sub` on an allowlist, `jti`, `iat`
  and `exp` required, issued for at most 300 seconds by default (never more than 900).
- `scope` is space-separated; only `jobs:run knowledge:read knowledge:publish gaps:read gaps:write
  escalations:write signals:read activity:write health:read` are kept. None left: refused.
- The kill switch row `steward` in `idk.kill_switches`, read as `idk_worker`: engaged, or
  unreadable, makes `worker()` return null.

Who mints the token is the steward runtime's concern (ADR 0019 item 9). Its private key lives only
in that runtime's secret store; idk holds only the public key.

## Opening idk inside Rock

**Chosen: same-site framing with the ordinary session cookie, sign-in in a top-level window.**

- `idk.favor.church` and `rock.favor.church` (and the two `-preview` hosts) share the site
  `favor.church`. `SameSite` is about the site, not the origin, so the `Lax`, host-only cookie is
  sent to idk inside a Rock frame. No `SameSite=None` cookie is needed.
- **Not chosen: `SameSite=None; Secure; Partitioned`.** A partitioned cookie set inside the frame
  lives in a separate jar keyed to Rock's site, so a sign-in done top-level (which it must be:
  Auth0's login page refuses framing) would not be seen in the frame. And `SameSite=None` sends the
  session on cross-site requests, which widens the CSRF surface for nothing.
- **Not chosen: no embed at all.** It would work, but same-site framing costs only a header.
- The framed document is idk's own origin, so its API calls are same-origin. **There is no CORS for
  Rock**: no `Access-Control-Allow-Origin` is ever sent, a cross-origin preflight is refused, and an
  unsafe method needs `Origin` equal to idk's origin (Rock's origin is refused). Tested.
- `Content-Security-Policy: frame-ancestors <configured Rock origins>` on every identity response,
  `'none'` when none are configured. Origins must be exact `https:` origins. Tested.
- In a frame, a signed-out person gets a "Sign in" control that opens `/auth/sign-in` in a new
  top-level window; when it finishes, the frame re-reads `/v1/me`. That control is the web lane's.
- Vercel preview hash URLs (`*.vercel.app`) are cross-site to Rock; framing them will not carry a
  session, by design.

## Capability to Rock group mapping

**Nothing below is decided.** No row may be inserted into `idk.capability_grants` until the founder
and Rock Security choose the groups. The ids in the last column are evidence of what exists, not a
mapping.

| Capability | What it opens | Preview group id | Production group id |
|---|---|---|---|
| `read-signed-in` | Knowledge for everyone signed in | owner to provide | owner to provide |
| `read-leaders` | Leaders' knowledge (and signed-in) | owner to provide | owner to provide |
| `read-staff` | Staff-restricted knowledge (and the rest) | owner to provide | owner to provide |
| `ask` | Ask idk | owner to provide | owner to provide |
| `request` | Compile and file a request | owner to provide | owner to provide |
| `contribute` | Write corrections and new articles | owner to provide | owner to provide |
| `endorse` | Stamp an article (section ownership is decided separately) | owner to provide | owner to provide |
| `decide-escalation` | Decide what Bananabot escalates | owner to provide | owner to provide |
| `operate` | Operator views, usage, kill switches | owner to provide | owner to provide |

**Candidates seen in `favorchurch/rock-security`** (read through `gh` at `5505768`,
`data/group_grants.csv`, rows marked "backfilled from live prod state"; production ids only):
`GLB Executive Staff` 46, `MNL Staff` 32894, `BNE Staff` 32899, `SEL Staff` 32903,
`MNL Pastors` 32895, `BNE Pastors` 32900, `SEL Pastors` 33131, `GLB Senior Pastors` 103370,
`GLB Department Admins` 103375, `MNL Department Admins` 57919, `BNE Department Admins` 57920,
`SEL Department Admins` 57921. `data/guids.csv` also names per-campus `Ministry Leader` and
`Connect Group Leader` roles by GUID, without ids. Rock Preview ids were **not** read and are not
assumed to equal production's.

**What the owners must create or confirm**

1. **Founder and Rock Security:** which group(s) open each capability, per environment. In
   particular who counts as a "leader", and whether `ask` and `request` follow the Ask Rock rule
   ("can see internal Rock") or a narrower group.
2. **Rock Security (`rock-security`):** if new groups are wanted (for example an "idk contributors"
   role), create them as active security roles in both environments, and record ids.
3. **Rock Security:** a least-privilege REST key for the deployed service with `GET` on
   `GroupMembers` and `Groups` (Ask Rock's key additionally needs `EntityTypes`, `Auths` and
   `PersonAlias`). Never the maintainer key.
4. **Database owner:** insert the agreed rows through a reviewed migration or an audited admin
   script; 0005 gives the runtime no write.
5. **rock-auth0 owner:** add `idk-preview.favor.church` (source `preview`) and, when production is
   authorized, `idk.favor.church` (source `production`) to `SOURCE_CONFIG_BY_HOST`. Neither is
   there on `main` at `6a04532` (read 2026-12-10). `localhost` already maps to preview.
6. **Auth0 tenant owner:** an application (or the existing Ask Rock one) listing
   `https://idk-preview.favor.church/auth/callback` (and the production one later), with the API
   audience idk will use.
7. **Steward runtime owner:** an Ed25519 key pair for Bananabot; the public JWK, issuer, audience
   and subject go into idk's configuration.

## Wiring (for the integration owner)

`createIdentity(deps)` returns `{ authenticator, routes, policy, forget }`. In `api/index.ts`:

```ts
const environment = deployed === 'deployed-production' ? 'production' : 'preview';
const identity = createIdentity({
  environment,
  serviceOrigin: process.env.IDK_SERVICE_ORIGIN,           // proposed name
  embedOrigins: split(process.env.IDK_EMBED_ORIGINS),      // proposed name
  signIn: createIdkSignInFromEnv(process.env, environment, fetch),
  sessions: store,                                          // the env-prefixed StateStore
  grants: new PostgresCapabilityGrants(database),
  memberships: createRockGroupMemberships({ apiUrl, apiKey, transport: fetch }),
  workerTokens: createWorkerTokenVerifier({ issuer, audience, publicKeys, subjects, now: Date.now }),
});
// routes: [...identity.routes, ...other lanes], each given identity.authenticator.
// Wrap the whole handler so every response carries the framing policy:
//   (request) => handler(request).then((r) => withHeaders(r, identity.policy.headers))
// and call identity.policy.checkOrigin(request) before any unsafe method on other routes.
```

Proposed names (not yet in `.env.example`): `IDK_SERVICE_ORIGIN`, `IDK_EMBED_ORIGINS`,
`IDK_WORKER_ISSUER`, `IDK_WORKER_AUDIENCE`, `IDK_WORKER_PUBLIC_KEYS` (a JSON array of public JWKs),
`IDK_WORKER_SUBJECTS`.

## Known gaps

- Sessions use the `StateStore` port (Upstash in preview, PR 43's store). ADR 0019 keeps Redis
  optional; a Postgres-backed session store would need a new table and a policy for lookup before
  the actor is known. Not built.
- The decision cache is per function instance. Each instance honours the 60-second bound; there is
  no cross-instance invalidation, so sign-out drops the cache only on the instance that served it.
- A Rock person's record status (inactive, deceased) is not read; removal from the security role is
  what revokes. Auth0's `rock_account_status: active` is checked at sign-in only.
- Section ownership (who may `endorse` or `decide-escalation` in which section) is not modelled
  here; capability is necessary, not sufficient.
- No `AccessAuthority` implementation is provided; `PersonContext.capabilities` and `audiences` are
  what other lanes decide from.
