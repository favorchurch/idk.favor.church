# B3 preview activation runbook (for the orchestrating session)

Date: 2026-12-11. Written for the Claude session that orchestrates B3, so activation is a straight run once
Marco says the inputs are ready. Preview only. Production stays deferred until Favor's due process for the
`favor.church` domain is done.

## State when this was written

The addresses below are the live ones. The target preview address is `b3-preview.favor.church`; the live
alias stays `idk-preview.favor.church` until the infrastructure rename (Phase B).

- `main` at `207ea3d` is deployed to the Vercel project `idk-favor-church`, aliased to `idk-preview.favor.church`
  (deployment `dpl_HtZu2yVuqPyr6M4zUyaa1nFK7e13`). Rollback target for the alias: `idk-favor-church-8a5ieosu6-favor-church.vercel.app`.
- Preview database `idk` schema is migrated through `0026`. Migrations are forward-only.
- Preview variables set (names): `IDK_CRON_SECRET`, `IDK_DATA_KEYS`, `IDK_DATABASE_APP_URL`, `IDK_DATABASE_SYSTEM_URL`,
  `IDK_DATABASE_WORKER_URL`, `IDK_EMBED_ORIGINS`, `IDK_FILING`, `IDK_ROCK_API_KEY`, `IDK_ROCK_API_URL`,
  `IDK_SERVICE_ORIGIN`, `IDK_STEWARD_DELIVERY`, `RI_ENVIRONMENT`, `RI_MODEL_CALLS` (`mock`).
- The app shell renders "B3 can't reach itself" because sign-in is not configured.

## Inputs Marco provides first

1. **Auth0, from Rico's session:** the client used by automerge has these on the main tenant
   ([#62 update](https://github.com/favorchurch/b3.favor.church/issues/62#issuecomment-7587284266)):
   callback `https://idk-preview.favor.church/auth/callback`; logout URL and web origin
   `https://idk-preview.favor.church`; a B3 API audience (RS256, not the Management API). Marco gives the
   audience identifier. Its value is not a secret.
2. **Keys:** Marco has the model key and the admin key ready. They are entered by Marco in the browser, never
   passed through chat, files or environment variables (a deployment with `RI_CLAUDE_CREDENTIAL` or `ANTHROPIC_*` is refused).
3. **Rock key registry:** rock-security [#1089](https://github.com/favorchurch/rock-security/pull/1089) can stay a draft;
   the 11 preview grants are already live. It is not a blocker for preview sign-in.

## Update: operator sign-in with Vercel first (Marco, 2026-12-11)

Auth0 no longer blocks the preview. Marco approved Sign in with Vercel for the preview's operators and turning
off Vercel Authentication on the B3 preview, so that the Dots bridge's OAuth calls can reach B3. B3's own sign-in
is then the gate. When both are configured, Auth0 wins; Sign in with Vercel never runs in production.

1. **Marco, in Vercel:** team favor-church → Settings → Apps → create the app. Callback URL
   `https://idk-preview.favor.church/auth/callback` (add `https://b3-preview.favor.church/auth/callback` once that domain
   exists). Scopes `openid` and `profile`. Sign-In Access: **Members of the team**. Generate a client secret.
2. **Judge, Preview only:** `B3_VERCEL_CLIENT_ID` and `B3_VERCEL_CLIENT_SECRET` (Marco pastes the secret into the
   `vercel env add` prompt himself, or it is piped from a file he writes; never chat), and `B3_VERCEL_OPERATORS` as
   `<Marco's Vercel subject>=<Marco's Rock person ID on preview>`. To learn the subject, set a placeholder pair, have Marco
   sign in once, and read the runtime log line "Sign in with Vercel refused an account that is not listed (subject …)".
   A subject is an identifier, not a secret.
3. Add `IDK_ROCK_ACCESS_MAP_GUID` (step 2 below), redeploy (step 3), and only then have Marco turn off Vercel
   Authentication for the project (Settings → Deployment Protection). Confirm `/health` and that every `/v1/*` data
   route answers 401 without a session.
4. Marco signs in, sees the knowledge base, then continues with the Bananabot bridge (step 7). Skip steps 1 and 6
   until Auth0 is ready.

## Execute

Announce the environment on every step. Never print a value.

1. **Sign-in variables (Preview only).** From `~/idk.favor.church/.env.auth0` (it holds `AUTH0_DOMAIN`,
   `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`), pipe each value into `vercel env add <NAME> preview --scope favor-church`
   without echoing it. Add `AUTH0_AUDIENCE` from Marco's message. Confirm with `vercel env ls preview` (names only).
2. **Access map.** Add `IDK_ROCK_ACCESS_MAP_GUID` on Preview, set to the Guid of the Defined Type "idk Access Map"
   (published on rock-preview; the Guid is in the first handover's access section). Without it, no capability can be granted.
3. **Redeploy** `origin/main` from a clean detached checkout with `.vercel/project.json` for `idk-favor-church`:
   `pnpm install --frozen-lockfile --ignore-scripts`, `vercel deploy --target preview --yes --scope favor-church`
   (never `--prod`), record the current alias target, `vercel alias set <url> idk-preview.favor.church --scope favor-church`,
   then `vercel curl /health --deployment <url> --scope favor-church` (expect `ok`, `deployed-preview`, `mock`).
4. **Sign in (judge in the browser, ego-browser, Marco's session).** Open `https://idk-preview.favor.church`, sign in,
   confirm the app loads past "can't reach itself". Then open `/knowledge/model` and let Marco paste the model key
   and the admin key himself. Do not read the fields.
5. **Model calls stay `mock`** until Marco separately says to switch `RI_MODEL_CALLS` to `enabled` and sets the
   monthly limit. That is its own decision.
6. **Rock embed.** On rock-preview, open `/idk` (Page 1202) and confirm the iframe loads signed in.
7. **Bananabot bridge**, only after 4 works, in this order ([steward/ONBOARDING.md](../../steward/ONBOARDING.md)):
   `IDK_STEWARD_SUBJECT`, `IDK_MCP_CLIENT_IDS`, `IDK_MCP_REDIRECT_URIS`, `IDK_MCP_ALLOWED_ORIGINS` on Preview,
   redeploy, then Marco creates the connector and consents with read scopes only. Write tools and the replay of
   Bananabot's local article bundle ([follow-up handover](2026-12-11-b3-bananabot-followup-local-kb.md)) wait for Marco.
8. **Close out:** update `docs/preflight/evidence-matrix.md` and the Deploy facts in `AGENTS.md` in one PR, comment on
   #62 and close it, and tell Bananabot on its follow-up issue.

## Rollback

Point the alias back to the previous deployment with `vercel alias set <previous-url> idk-preview.favor.church --scope favor-church`.
Remove a bad variable with `vercel env rm <NAME> preview --scope favor-church` and redeploy. Database changes are not rolled back.

## Not in scope

Production, any other `favor.church` address, `idk_prod`, Rock production writes, and the real B3 page.
