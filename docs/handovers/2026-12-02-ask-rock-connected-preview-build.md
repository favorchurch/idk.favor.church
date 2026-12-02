# Ask Rock: review follow-ups and the connected-preview build

Date: 2026-12-02. Follows `2026-12-02-ask-rock-preview-deploy.md`, after the
review verdict "PASS WITH FOLLOW-UPS". Status: **BLOCKED** on owner steps for a
connected preview. Everything that could be built and tested without them is
built and tested.

## Review follow-ups

| Finding | Outcome | Evidence |
|---|---|---|
| rock-pages #1233 non-mergeable | GitHub's transient `UNKNOWN`, not a conflict. Clean against `main`; no change made | `gh pr view 1233` |
| Both PR descriptions | Updated with deployment and validation evidence | PR #43, rock-pages #1233 |
| Quiet-hour hint | Changes on its own at the hour (timer, focus and visibility), still only a suggestion. Comment now says the hour matches the cache of the shared instructions, and that the conversation is kept separately | rock-pages `d331eeb1`, harness `quiet` with a fake clock |
| Unknown-call estimate | US$0.72 for `claude-sonnet-5-5`: 100,000 input tokens at the one-hour cache-write rate plus 32,000 output. A test keeps every default price at or above that floor | `7964dd1`, `tests/spend-guard.test.ts` |
| Concurrent overshoot | Documented as bounded, not zero: the calls in flight when the limit is reached, plus the one that crossed it | `spend-guard.ts`, `docs/architecture/model-gateway.md` |
| Durable usage accounting | Was **missing**: only an in-memory ledger existed. Built `UpstashUsageLedger`; the gateway now waits for the record to be stored before answering | `19db3ee`, `tests/upstash-usage-ledger.test.ts` |
| Inherited Rock authorization | Unauthorized: a synthetic signed-in non-staff person on rock-preview was **denied** both `/ask-rock` and `/page/1200`, and anonymous lands on login. Authorized: the founder's signed-in session, plus Page 1200's inheritance of staff anchor Page 1071. An ordinary staff persona cannot be impersonated, because Rock refuses tokens for members of security-role groups and every granting group is one. Synthetic person inactivated afterwards | rock-pages `CURRENT-STATE.md` |
| Real Rock mobile dark | Verified signed in on Rock Preview at 390 wide, dark: drawer, Escape, own-AI panel | screenshots in rock-pages `findings/` (gitignored: they show a real name) |

## Built since

| Piece | Where | State |
|---|---|---|
| Durable usage ledger | `src/adapters/upstash/usage-ledger.ts` | Tested on the fake transport. Not connected to a database (see blockers) |
| Wire-contract routes: readiness, turns, draft read, edit, submit | `src/service/ask-rock/routes.ts` | 28 behaviour tests. **Not mounted by any deployment** |
| Scope check (guardrail layers 2 to 4) | `prompts.ts`, `routes.ts`, contract `scope` event, rock-pages notice | Built and tested. The scope step runs before drafting; other-team and unrelated turns get one fixed line and no drafting call |
| Sign-in on the service host (5A) | `src/service/session.ts`, `src/adapters/auth0/code-flow.ts` | 9 tests: PKCE, one-use state, return only to the Rock origin, `__Host-` HttpOnly Secure SameSite=Lax cookie, wrong-instance tokens refused, staff asked on every request |
| Structural drift (D6) | `src/domain/template-structure.ts` | Wording edits no longer stop a draft; structure changes do |
| ADR renumber (H1) | `docs/adr/0016-ask-rock-wire-contract.md` | Done, with a "Since proposed" section |
| Auth0 host entry | [rock-auth0 #143](https://github.com/favorchurch/rock-auth0/pull/143) | Open, `rico-favor` requested, **not merged** |
| Page scope notice | rock-pages `85df48f6`, `4b152316` | Applied to Rock Preview, verify OK, second apply `Changes: 0` |

Not built: the Basecamp filer (7A), counts by scope kind (guardrail layer 6),
the download route, and the page's allow-list change to the new host. Each
waits on something below.

## Correction

The Gate 1 record says ticket 21 is wrong that the tenants are separate. That
was too strong. rock-auth0's `docs/sso/auth0-tenants.md` records two tenants:
production `favorchurch.au.auth0.com` and preview
`favorchurch-preview.au.auth0.com`, whose Actions are pushed by hand. What the
Gate 1 record read, that Rock Preview's own sign-in runs through the production
tenant's host table, may still hold. So which tenant the Ask Rock preview
application lives on is a choice for Rico:

- **Preview tenant:** keeps preview apart from production. Staff sign in once
  more, because their Rock sign-in session is on the other tenant.
- **Production tenant:** sign-in is near-silent for someone already in Rock.
  It adds a preview application to the tenant production runs on.

[rock-auth0 #143](https://github.com/favorchurch/rock-auth0/pull/143) works
for either.

## Blockers and owner steps

Each names who acts and where. No secret should be pasted into chat; each is
entered by its owner directly into the store named.

1. **State store (founder decision, spends money).** The Upstash marketplace
   offers no free plan to this team: every plan needs a payment method, the
   cheapest being pay-as-you-go at US$0.20 per 100,000 commands. Not
   provisioned. If approved: `vercel integration add upstash/upstash-kv
   --plan paid --prefix UPSTASH_ -e preview -e production --no-env-pull`
   against `request-intelligence-preview`. The variables then appear in Vercel
   only.
2. **Auth0 application (Rico).** Choose the tenant (above). Create a Regular
   Web Application there with callback
   `https://ask-preview.favor.church/v1/auth/callback`. Review and merge
   [rock-auth0 #143](https://github.com/favorchurch/rock-auth0/pull/143), and if
   the preview tenant is chosen, push the rebuilt Post-Login Action to it by
   hand. The client secret goes straight into Vercel as
   `AUTH0_CLIENT_SECRET`.
3. **DNS (whoever holds Cloudflare for favor.church).** CNAME
   `ask-preview.favor.church` to Vercel, then add the domain to the project.
4. **Which Rock check defines staff (founder decision).** The service asks a
   `StaffDirectory` on every request. Proposed: a member of any group that
   grants View on Page 1071, read with a preview Rock key the service holds.
   That key is a further secret for its owner to enter.
5. **Basecamp sandbox (founder).** Name or create the sandbox project that
   filing may write to, register the Launchpad integration, and enter its
   secret in Vercel. Until then the routes draft and never file.
6. **Spend alert below US$120 (founder),** and whether the Console shows
   rate-limit hits. Both still unverified.

When 1 to 4 are done, the entrypoint can mount the routes and a connected
preview can be checked signed in with the Vercel CLI and ego-browser. Until
then the deployed service answers `/health` only, as `AGENTS.md` says.

## Verified, read, not done

- **Verified:** `pnpm run check` (438 tests), rock-pages package tests (55),
  the `scope` harness section with axe at zero violations in desktop light and
  mobile dark, `pnpm test` in rock-auth0, the Rock Preview apply and verify,
  the Vercel deployments listed in PR #43.
- **Read, not verified:** that Upstash offers no free plan beyond the plans
  the marketplace API lists for this team's installation.
- **Not done:** anything signed in against the service, because no deployment
  can sign anyone in yet; any Basecamp write; any model call.
