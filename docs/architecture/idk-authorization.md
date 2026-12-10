# idk identity and authorization

Status: **Rock-owned access map implemented, offline verification only** (2026-12-10). The
access policy is the founder's; rock-security owns the mapping and publishes it into each Rock
instance. The new map, required permissions and migration 0019 have not been verified on hosted
Rock or the hosted database. Earlier 0011 rows are historical, not the active source. Read with
[ADR 0019](../adr/0019-idk-application-runtime.md) section 6,
[ADR 0003](../adr/0003-identity-and-delegated-authorization.md) and the [API map](idk-api.md).

## What exists

| Piece | Where |
|---|---|
| Rules: standing, policy and explicit capabilities, ranked audiences, environment-bound person ids, worker scopes | `src/domain/idk/authorization.ts` |
| Ports: grant table, kill switches, Rock memberships, Rock person standing | `src/ports/idk/identity.ts`; Ask Rock's `InternalRockAccess` in `src/ports/sign-in.ts` |
| Sessions, decisions, worker credential, browser policy, `createIdentity` | `src/service/idk/identity/` |
| Auth0 code flow bound to an idk environment | `src/adapters/auth0/idk.ts` (wraps PR 43's provider and verifier, unchanged) |
| Rock readers, one least-privilege key: person standing, Ask Rock's internal-Rock rule, tier memberships | `src/adapters/rock/idk.ts` (`createIdkRockReaders`), `person-standing.ts`, `internal-access.ts` (PR 43's, reused), `group-memberships.ts` |
| Rock access map, memberships and database kill switch | `src/adapters/rock/access-map.ts`, `principal-memberships.ts`, `src/adapters/postgres/identity-grants.ts` |
| Retired grant table (historical rows retained) | `db/migrations/0019_retire_capability_grants.sql` |
| Tests | `tests/idk-identity.test.ts`, `tests/idk-identity-adapters.test.ts` |

## Person sessions

| Route | What |
|---|---|
| `GET /auth/sign-in?return=/path` | Starts Auth0's code flow with PKCE (S256). Stores the verifier and the checked return path for ten minutes, and binds the attempt to this browser with `__Host-idk_signin` (a hash of `state`). |
| `GET /auth/callback` | Needs that cookie; a pending sign-in is used once. Exchanges the code, verifies the access token (signature, issuer, audience, expiry, active Rock person, **Rock source for this environment**), sets `__Host-idk_session` and redirects to the same-origin path. |
| `POST /auth/sign-out` | Same-origin only. Deletes the stored session and clears the cookie. |
| `GET /v1/me` | `200 { person: { id, name, first, role }, capabilities, audiences }`, `401 signed_out`, `403 no_access` (signed in, but Rock no longer holds the person as active), `503 unavailable` (a source failed). |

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

The founder's policy (idk #55, 2026-12-10), as code decides it on every request:

```
nothing                                   unless Rock holds the person as Active and not deceased now
read-signed-in                            every such person, with no group (never anonymous)
ask, request                              Ask Rock's rule, unchanged: Rock would let them view internal
                                          Rock (Internal Homepage, Page 12, then the Rock RMS site, Site 1)
read-leaders, read-staff,                 a Rock Access Map row naming a SecurityRole group Guid or
contribute, endorse,                      GroupRole Guid for an active membership of an active group
decide-escalation, operate
audiences = ranked from read-*: read-staff -> signed-in, leaders, staff
                                read-leaders -> signed-in, leaders
                                read-signed-in -> signed-in
```

- **Valid user.** Sign-in proves the person (Auth0 token: signature, issuer, audience, expiry,
  `rock_person_found`, `rock_account_status: active`, `rock_source` for this environment). Then, on
  every decision, Rock is asked whether that person is still **Active and not deceased**
  (`GET People`, filtered by id, `IsDeceased eq false` and the Active record status Guid
  `618f906c-…`, selecting `Id` only). Not active: `/v1/me` answers `403 no_access` and nothing else
  is read. This closes the gap where an 8-hour session outlived a person made inactive in Rock: it
  now lasts at most 60 seconds.
- **Broadly available knowledge needs no group.** Any valid person reads articles published for
  signed-in readers. There is no anonymous path: no session, no person context, `401`.
- **`ask` and `request` keep Ask Rock's rule.** Git history: the founder's answer of 2026-12-02
  (commit `0f6fd26`, PR 43) was "anyone who can see the internal version of Rock, not staff", and
  `src/service/ask-rock/routes.ts` gates both the assistant's turns and filing a request
  (`staffOnly`) with that one check, so `request` never differed from `ask`. idk reuses
  `createRockInternalAccess` unchanged in meaning. (PR 43's handoff also noted that the Ask Rock
  page itself, Page 1200 under Page 1071, was narrower than internal Rock; the founder's stated rule
  is internal Rock, and that is what idk follows.)
- **Explicit grants stay explicit.** Rock Access Map rows give only `read-leaders`, `read-staff`,
  `contribute`, `endorse`, `decide-escalation` and `operate`. Invalid rows are dropped and counted;
  policy capabilities cannot be granted by a map row. No tier implies an explicit grant.
- **`operate` sees what was given to it, not chats.** Operators see knowledge gaps people chose to
  submit; a conversation stays private to its person (the gaps and Ask lanes' policies).
- **Memberships counted:** active, unarchived memberships of active, unarchived groups. A
  SecurityRole principal also requires a security group; a GroupRole principal requires the named
  role and matching group type. Queries are bounded and batched. No map rows: no principal read.
- **Caches:** the Rock map is cached at most five minutes and each person's complete decision at most
  60 seconds, so a removed map row can take up to six minutes to disappear from a cached decision.
  Sign-out drops the person's decision. Ask Rock's View rules have a separate five-minute cache.
- **Fails closed:** an unreadable map yields no grantable capabilities and logs a diagnostic; a
  membership or standing failure makes the whole decision unavailable. Missing map Guid grants no
  explicit capability. A missing person-standing reader means nobody is active; missing internal
  access means nobody may ask or request.
- Migration 0019 revokes runtime reads of the historical grant table. Kill switches remain in
  Postgres; the runtime cannot lift them.
- **Rock's OData limit.** Rock refuses a filter of more than 100 nodes (`HTTP 400`, "node count
  limit"), which is about 24 `Id eq N` terms; measured on rock-preview, 2026-12-10. The internal-Rock
  chain names 31 groups there, so PR 43's reader, run live for the first time here, refused
  everyone (fail closed, so no one was wrongly let in). Both readers now ask in batches of 20 ids.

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

## Historical capability mapping research (superseded)

The table below records historical 0011 research, not the current map. Rock-security owns
`data/idk_access_map.csv`; it publishes fixed-Guid SecurityRole and GroupRole principals into Rock.
Connect Group Leader and Assistant Leader roles can grant `read-leaders`; `decide-escalation` has no
initial mapping. Names or numeric IDs below must not be used as runtime grant keys.

Evidence, all read on 2026-12-10:

- **Rock Preview** (`rock-preview.favor.church`): every group with `IsSecurityRole = true` (133;
  `Id`, `Name`, `GroupTypeId`, `IsActive`, `IsArchived`) and the View rules of Page 12 (28 allows,
  no deny) and Site 1 (27 rules ending in Deny all users).
- **Production** (`rock.favor.church`): the same security-role list (128), read-only, organization
  configuration only. No person, membership or Auth row was read in production.
- **`favorchurch/rock-security`** at `4a015ee`: `SECURITY-POLICY.md` §1 (the Org Chart's staff
  nodes are the staff tier; `X Volunteer Staff` are volunteers with staff-level access; Department
  Admins are "staff-like"; the `X Team Rosters` bridge roles are synced from ministry-team Overall
  Head, Unit Head, Team Lead, Captain and Potential Captain; Connect Group leaders hold **no**
  security role by design, §1.5), `data/group_grants.csv`, `data/guids.csv`.

Ids are the same in both environments except where marked; never copy one across without reading it.

| Capability | How | Preview group (id) | Production id |
|---|---|---|---|
| `read-signed-in` | Policy: any valid person, no group | none | none |
| `ask`, `request` | Policy: Ask Rock's internal-Rock rule (Page 12, then Site 1) | none (Rock's View rules) | none |
| `read-staff` | GLB Executive Staff (the Global Staff root) | 46 | 46 |
| `read-staff` | MNL Executive Staff | **171691** | **224744** |
| `read-staff` | GLB Senior Pastors | 103370 | 103370 |
| `read-staff` | MNL Staff, BNE Staff, SEL Staff | 32894, 32899, 32903 | same |
| `read-staff` | MNL Pastors, BNE Pastors, SEL Pastors | 32895, 32900, 33131 | same |
| `read-leaders` | MNL, BNE, SEL Team Rosters (ministry-team leaders and captains) | 24379, 34441, 34442 | same |
| `read-leaders` | BNE, SEL Volunteer Staff (volunteers, not staff) | 33130, 33132 | same |
| `read-leaders` | MNL, BNE, SEL, GLB Department Admins ("staff-like", not staff) | 57919, 57920, 57921, 103375 | same |
| `contribute` | Explicit: proposed new role `GLB \| idk Contributors` | none yet | none yet |
| `endorse` | Explicit: proposed new role `GLB \| idk Endorsers` (section ownership is separate) | none yet | none yet |
| `decide-escalation` | Explicit: proposed new role `GLB \| idk Operators` | none yet | none yet |
| `operate` | Explicit: proposed new role `GLB \| idk Operators`, Marco only | none yet | none yet |

All production ids were read active on 2026-12-10. Migration 0011's rows are historical and
migration 0019 removes the runtime's ability to read them.

**Deliberately left out** (fail closed; each still gets `ask` and `request` when Rock lets them see
internal Rock): `RSR - Rock Administration` (2: superadmins and service accounts, not a staff
tier), `RSR - Staff Workers` (3) and `RSR - Staff Like Workers` (33) (legacy stock roles being
fenced off), `GLB EA Access` (103372), the finance, check-in, dashboard, Favor Calls, API and form
roles (functional access, not a reading tier), and the inactive `X | Finance` and
`X | Database Access` roles.

**Seen on preview for the founder (person 405), for calibration:** active members of
`RSR - Rock Administration` and `MNL Team Rosters`, so `read-signed-in`, `ask`, `request` and
`read-leaders`, not `read-staff`. Production memberships were not read.

## Rock read credential (idk #63)

The six permissions below describe the old reader only. The new access map also needs least-privilege
GET access to `DefinedTypes`, `DefinedValues`, `Attributes`, `AttributeValues` and `GroupTypeRoles`.
Those additional grants and real response shapes are **not verified**; rock-security must provision
and verify them before activation. Do not widen the key to an administrator or reuse a maintainer key.

**Rock Preview: created and verified, 2026-12-10.** REST account `API - idk.favor.church`
(person 23500, alias 35712, RecordType RestUser, Active), one Database-provider API login (UserLogin
5756, key fingerprint `sha256[:12] = 2cdecc11bfc0`). It is a member of **no** group. Its whole grant
is six person-scoped `View` Allows on exact GET RestActions, written with rock-security's k19
functions and Guid convention (`REST KEY::API - idk.favor.church|Rock.Model.RestAction|<id>|View`):

| RestAction (preview id) | Why | Auth id |
|---|---|---|
| `GET api/People` (486) | person standing: one id, `$select=Id` | 18815 |
| `GET api/GroupMembers` (543) | tier memberships; Ask Rock's rule | 18813 |
| `GET api/Groups` (425) | are those groups active security roles | 18814 |
| `GET api/EntityTypes` (786) | Page and Site type ids for Ask Rock's rule | 18816 |
| `GET api/Auths` (3974) | View rules of Page 12 and Site 1 | 18817 |
| `GET api/PersonAlias` (17) | a person's aliases, only if a chain rule names a person | 18818 |

Verified with the new key after a Cache Manager clear (preview): the six reads answer 200; refused
with 401 are `GET People/{id}`, `People/GetCurrentPerson`, `GroupMembers/{id}`, `UserLogins`,
`FinancialTransactions`, `DefinedValues`, `AttributeValues`, `Communications`, and the writes
`PATCH Groups/{id}`, `POST GroupMembers` and `PATCH People/{id}` (each with an empty body). A second
run of the provisioning plans zero changes. idk's own adapters, run live with this key, decided
correctly for the founder and for a person with no groups.

**Narrower is not possible on Rock v1.** A generic v1 GET checks only the RestAction (rock-security
`docs/security/rest-api-auth-mapping.md`, `V1-R`): Rock cannot limit a key to some People fields or
some people, so this key could read any person's whole record, every membership and every Auth row.
idk asks only for what it needs. rock-security's preview-only `api/Favor/CampusPeople/{id}` twin
(15 fields, no contact details) would narrow the People read once it is in production.

The key value lives only in `~/.config/rock-favor/idk-preview.env` (0600, outside git) on the
maintainer's machine, as `IDK_ROCK_API_URL` and `IDK_ROCK_API_KEY`. Next: set those two names on the
idk preview Vercel target (sensitive), by whoever holds that project.

**Cleanup plan (disable, never delete):** revoke the six Auth rows by Guid (the provisioning
script's `--revoke`), then clear the preview cache from the Cache Manager; lock the UserLogin
(`IsLockedOut`); set the person Inactive.

**Production: not created.** Steps for production activation, in `rock-security`, by its owner:

1. Add `API - idk.favor.church` to rock-security's REST-key ledgers (`data/rest_key_accounts.csv`
   and a grants file like `data/staff_hr_rest_grants.csv` with the six rows above), reviewed there.
2. `k7_provision_preview_account.py --env prod --account "API - idk.favor.church" --sibling
   "API - hr.favor.church" --dry-run`, then `--yes-prod` (mints a login; deliver the key the k20/k21
   way, straight to the idk production Vercel target, never printed).
3. The k19-style grant script with `--env prod --dry-run`, then `--yes-prod`; production RestAction
   ids are resolved there by controller and path, never copied from preview.
4. A production Cache Manager clear (needs the approver's go), then the same probes as above.

## Auth0 (idk #62)

- **Claims.** idk's verifier reads `https://auth.favor.church/rock_person_id` (integer),
  `rock_person_found` (not false), `rock_account_status` (`active`) and `rock_source` (`preview` or
  `production`, per environment). Checked against rock-auth0 `src/post-login.js` (`setRockClaims`)
  and `TOKEN_PASSING.md` §2 on `main` at `c1573c2`: names and types match.
- **Host mapping.** [rock-auth0 #149](https://github.com/favorchurch/rock-auth0/pull/149), open, not
  merged: `idk-preview.favor.church` → rock-preview, and in a separate commit `idk.favor.church` →
  production, gated. Merging deploys nothing; the Action is redeployed by hand per tenant.
- **Tenant steps (not automatable from this session: no Auth0 CLI here, and rock-auth0 requires the
  operator's approval for tenant writes).** On `favorchurch-preview.au.auth0.com`: an application
  for idk preview (the shared "Favor Church Apps (Preview)" client, or a dedicated Regular Web App
  plus a `SOURCE_CONFIG_BY_CLIENT_ID` entry for its signups); Allowed Callback URL
  `https://idk-preview.favor.church/auth/callback`; Allowed Logout URL and Allowed Web Origin
  `https://idk-preview.favor.church`; an API for idk's audience (RS256); the Post-Login Action
  redeployed after #149 merges. Then set `AUTH0_DOMAIN` (the issuer host the tokens carry),
  `AUTH0_AUDIENCE`, `AUTH0_CLIENT_ID` and `AUTH0_CLIENT_SECRET` on the idk preview target.
  Production repeats this on `favorchurch.au.auth0.com` (custom domain `auth.favor.church`) at
  activation.
- **Not verified:** any real sign-in. The preview host is not yet in DNS or on Vercel (idk #60).

## What still needs an owner

The following older checklist predates the Rock-owned access map and the current tenant decision;
use the access-map runbook and current handover for activation instead of these historical steps.

1. **Founder:** the two mapping questions below, and creating or naming the explicit roles.
2. **rock-security owner:** the `GLB | idk Contributors`, `GLB | idk Endorsers` and
   `GLB | idk Operators` roles if agreed (both environments, ids recorded), and the production key
   steps above.
3. **Database owner:** apply 0011 to the hosted schema with the other migrations.
4. **rock-auth0 owner:** review and merge #149, then redeploy the Post-Login Action to the preview
   tenant.
5. **Auth0 tenant owner:** the tenant steps above.
6. **Vercel (idk preview target):** `IDK_ROCK_API_URL`, `IDK_ROCK_API_KEY` from the local secret file.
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
  grants: rockAccessMap, // createRockAccessMap; kill switch remains in Postgres
  // rock = createIdkRockReaders({ apiUrl, apiKey, transport: fetch }): one least-privilege key
  // (IDK_ROCK_API_URL, IDK_ROCK_API_KEY) for all three Rock readers.
  memberships: rock.memberships,
  personStanding: rock.personStanding,
  internalAccess: rock.internalAccess,
  workerTokens: createWorkerTokenVerifier({ issuer, audience, publicKeys, subjects, now: Date.now }),
});
// routes: [...identity.routes, ...other lanes], each given identity.authenticator.
// Wrap the whole handler so every response carries the framing policy:
//   (request) => handler(request).then((r) => withHeaders(r, identity.policy.headers))
// and call identity.policy.checkOrigin(request) before any unsafe method on other routes.
```

`api/idk.ts` already does this. Proposed names: `IDK_ROCK_API_URL` and `IDK_ROCK_API_KEY` (now in
`.env.example`), `IDK_SERVICE_ORIGIN`, `IDK_EMBED_ORIGINS`, `IDK_WORKER_ISSUER`,
`IDK_WORKER_AUDIENCE`, `IDK_WORKER_PUBLIC_KEYS` (a JSON array of public JWKs), `IDK_WORKER_SUBJECTS`.

## Known gaps

- Sessions use the `StateStore` port, bound in a deployment to idk's own Postgres store
  (`PostgresSessionStore`, migration 0017), so idk needs no Redis; Ask Rock keeps its Upstash store.
  Lookup happens before the actor is known, so no row policy can name one: no runtime role has any
  grant on `idk.sessions`, and `idk_app` reaches it only through SECURITY DEFINER functions that
  take one exact key hash (a hash of the key, which itself holds only a hash of the session id)
  and the environment. Nothing can list, count or scan sessions. Values are sealed with
  `IDK_DATA_KEYS`, bound to the row, and every row expires within a day. Only `idk_system` purges.
  The `data.rewrap` job does not cover sessions: they outlive no key by more than eight hours, and
  one that will not open is simply signed out.
- The decision cache is per function instance. Each instance honours the 60-second bound; there is
  no cross-instance invalidation, so sign-out drops the cache only on the instance that served it.
- Connect Group leaders need their GroupRole Guids published in the Rock access map; until then
  this route grants no leader capability.
- Section ownership (who may `endorse` or `decide-escalation` in which section) is not modelled
  here; capability is necessary, not sufficient.
- No `AccessAuthority` implementation is provided; `PersonContext.capabilities` and `audiences` are
  what other lanes decide from.

## Historical questions (superseded by the Rock-owned access-map contract)

1. **Connect Group and section leaders.** Rock Security gives them no security role (leader access
   is group-role security, rock-security §1.5), so the proposal's internal tier holds ministry-team
   leaders and captains (Team Rosters) but not Connect Group leaders. Should Connect Group leaders
   read leaders' knowledge? If yes, that is a second mechanism (an active leader role in a Connect
   Group), not a grant row, and is built separately.
2. **Who operates.** Proposed: a new `GLB | idk Operators` security role with only you in it (also
   `decide-escalation`), rather than `RSR - Rock Administration`, which also holds the other
   superadmins and service accounts. Until a role is named, nobody holds `operate`,
   `decide-escalation`, `contribute` or `endorse`.
