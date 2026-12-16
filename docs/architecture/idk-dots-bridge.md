# The Dots bridge: OAuth and MCP for Bananabot

Status: **built and tested on synthetic data; not deployed; never connected to ChatGPT.** Off unless
`IDK_MCP_CLIENT_IDS` and `IDK_MCP_REDIRECT_URIS` are both set, or `IDK_MCP_IDENTITIES` names another
bot (see "More than one bot"). Founder decisions
[#57](https://github.com/favorchurch/idk.favor.church/issues/57),
[#58](https://github.com/favorchurch/idk.favor.church/issues/58),
[#59](https://github.com/favorchurch/idk.favor.church/issues/59) and
[#64](https://github.com/favorchurch/idk.favor.church/issues/64) govern: Bananabot runs in Dots as
`bananabot@favor.church`, and idk gives it secure tools, not a competing runtime. The control plane it
reaches is [steward/API.md](../../steward/API.md); the steps for Marco and Bananabot are
[steward/ONBOARDING.md](../../steward/ONBOARDING.md).

## Why a bridge

A dot connects to tools through ChatGPT plugins, which for a custom server means a remote MCP
server with OAuth. Nothing OpenAI documents gives a dot a secret store for a raw private key, so a
dot must never hold idk's Ed25519 worker key (steward lane's finding, in
[steward/API.md](../../steward/API.md), "Connecting from Dots"). The bridge closes that gap:

1. idk runs a small **OAuth 2.1 authorization server**. ChatGPT is the client and holds the tokens,
   outside the model's context.
2. An **operator** (a person holding `operate`, Marco) approves the link once, in idk, choosing the
   scopes. The link is to Bananabot's **worker subject** (`IDK_STEWARD_SUBJECT`); the operator's own
   identity is never delegated.
3. idk runs an **MCP endpoint** at `/mcp`. Each tool call runs the matching `/v1/steward/*` route,
   in-process, with a 5-minute worker credential minted for that call.

## What was checked, and where (read 2026-12-10)

| Requirement | Source | What idk does |
|---|---|---|
| OAuth 2.1, PKCE, RFC 8414 or OIDC discovery, RFC 9728 protected resource metadata (MUST) | [MCP authorization, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) | All of them. PKCE `S256` only |
| PRM at the path-inserted URL or the root; `resource_metadata` in `WWW-Authenticate` on 401 | [Authorization server discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery) | Both URLs, and the header |
| AS metadata `issuer` identical to the URL it was fetched from | same | Issuer is idk's origin, metadata at `/.well-known/oauth-authorization-server` |
| Client ID Metadata Documents SHOULD; pre-registration; Dynamic Client Registration **deprecated** in 2026-07-28 | [Client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration) | CIMD and pre-registered public clients, both on an exact allowlist. **No DCR** |
| `iss` in authorization responses (SHOULD; MUST if advertised); RFC 9207 | MCP authorization; [OpenAI Apps SDK auth](https://developers.openai.com/apps-sdk/build/auth) | `iss` on every redirect, success and error; advertised |
| `resource` (RFC 8707) in authorize and token requests; tokens bound to the audience; 401 for invalid or expired | MCP authorization | Grant stores the resource; `/mcp` refuses a token for any other |
| 403 `insufficient_scope` with `scope` and `resource_metadata` | MCP authorization, "Scope Challenge Handling" | On a tool the link was not granted |
| `offline_access` not in PRM or challenges; AS may list it | MCP authorization, "Refresh Tokens" | AS lists it; PRM does not |
| `code_challenge_methods_supported` **must include `S256`** or ChatGPT will not connect | OpenAI Apps SDK auth | `["S256"]` |
| ChatGPT prefers CIMD; client id `https://chatgpt.com/oauth/client.json` or `https://chatgpt.com/oauth/{callback_id}/client.json`; DCR "when you publish `registration_endpoint`"; token auth `none` or `private_key_jwt` for CIMD | OpenAI Apps SDK auth | CIMD with `none`. `private_key_jwt` not supported |
| Redirect URI: `https://chatgpt.com/connector_platform_oauth_redirect` (stable) or `https://chatgpt.com/connector/oauth/{callback_id}` | OpenAI Apps SDK auth | Exact allowlist from `IDK_MCP_REDIRECT_URIS`; use the per-connector one |
| Refresh tokens are requested with `offline_access`; without it "ChatGPT may lose access" | [Connecting custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) | Refresh tokens only when `offline_access` is granted |
| Full MCP (write tools) in ChatGPT Business and Enterprise/Edu; only admins and owners create the plugin | same | A prerequisite for Marco |
| ChatGPT respects `readOnlyHint`; tools without it are write actions and ask for confirmation by default | [Custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server) | `readOnlyHint` on every read tool |
| ChatGPT speaks "SSE and streaming HTTP"; links the 2025-06-18 lifecycle | same | Dual-era server (below) |
| Streamable HTTP 2026-07-28: one message per POST, `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` headers checked against the body (`-32020`), unsupported version `-32022`, no sessions, no GET stream, Origin validated (403) | [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [Versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning), [Base protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic) | As specified; GET and DELETE answer 405 |
| `server/discover` MUST be implemented | [server/discover](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) | Implemented |
| Dots: proactive research "cannot ... change content through plugins", and "those same rules apply to tasks you've already authorized that continue in the background" | [Dots FAQ](https://help.openai.com/articles/20001529) | Not something idk can change. See "Untested" |

OAuth references: [OAuth 2.1 draft 13](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13),
[RFC 7636](https://www.rfc-editor.org/rfc/rfc7636) (PKCE), [RFC 7009](https://www.rfc-editor.org/rfc/rfc7009)
(revocation), [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414), [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707),
[RFC 9207](https://www.rfc-editor.org/rfc/rfc9207), [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728),
[RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) section 4.14 (refresh token rotation and reuse).
The Dots pages the steward lane read (Introducing dots, the safety page, Managing dots in
workspaces) are cited in [steward/API.md](../../steward/API.md); this lane re-read only the Dots FAQ.

## Routes

| Route | Who | What |
|---|---|---|
| `GET /.well-known/oauth-authorization-server` | anyone | RFC 8414 metadata |
| `GET /.well-known/oauth-protected-resource`, `.../oauth-protected-resource/mcp` | anyone | RFC 9728 metadata for `/mcp` |
| `GET /oauth/authorize` | the client's browser | Checks the request, then: signed out, to `/auth/sign-in`; an operator, the consent page; anyone else, 403 |
| `POST /oauth/authorize` | an operator, same origin | Approve (with ticked scopes) or deny, once |
| `POST /oauth/token` | the client | `authorization_code` with PKCE, `refresh_token` with rotation |
| `POST /oauth/revoke` | the client | RFC 7009 |
| `POST /mcp` | a bridge access token | MCP (below) |
| `GET /v1/admin/mcp/grants`, `POST /v1/admin/mcp/grants/:id/revoke` | an operator | Live links, and revoking one. 404 for everyone else |

Not offered: implicit, password, client credentials, device code, DCR, `private_key_jwt`,
`client_secret_*`, OpenID Connect. A token request carrying a client secret or assertion is
refused (`invalid_client`), not ignored.

## The authorization server

- **Clients.** `IDK_MCP_CLIENT_IDS`, exact. An `https:` id with a path is a Client ID Metadata
  Document: idk fetches it from that configured URL only (never one a request names), with
  redirects refused, a 5-second timeout and a 5 KB cap, and requires `client_id` to equal the URL
  and `redirect_uris` to list the redirect. Anything else is a pre-registered public client.
- **Redirects.** `IDK_MCP_REDIRECT_URIS`, exact. An unknown client or redirect gets an error page,
  never a redirect (OAuth 2.1 section 4.1.2.1). Later errors go back with `error`, `state`, `iss`.
- **Request, then consent.** A valid request is stored (hashed id, 10 minutes, single use) and the
  browser carries only its id, so sign-in can come back to it with a short return path. An operator
  sees who is asking, which subject, which environment, the resource, and one checkbox per
  requested scope; they can only narrow. A signed-in person without `operate` gets 403, also when
  posting someone else's request id. Coming back from sign-in still without access is a 403, not a
  loop. The decision POST must carry idk's own `Origin`, and the session cookie is `SameSite=Lax`.
- **Grant.** One consent is one grant row: client, subject, scopes, resource, approver. Approving
  supersedes any live grant for the same client and subject. Codes live 60 seconds and work once;
  a reused code revokes its grant.
- **Tokens.** Opaque: 32 random bytes behind `idk_<environment>_at_` / `_rt_`. Only SHA-256 hashes
  are stored. Access tokens last `IDK_MCP_ACCESS_TOKEN_SECONDS` (default 300, at most 600; the
  database also refuses more than 10 minutes). Refresh tokens last `IDK_MCP_REFRESH_TOKEN_SECONDS`
  (default 30 days), rotate on every use, and a spent one presented again revokes the whole grant.
- **Revocation.** A refresh token takes its grant (every token) with it; an access token goes
  alone; another client's token, or an unknown one, changes nothing and still answers 200.
- **Kill switch.** `steward` engaged (or unreadable): authorize redirects `temporarily_unavailable`,
  the token endpoint answers 503, every tool call answers `switched_off`. Grants are not revoked,
  so disengaging restores the link.
- **Environment.** Each row names its environment and every lookup filters on it; tokens carry it
  in their prefix; the issuer and resource are the deployment's own origin; the minting key is per
  process. A preview token is refused by production even over a shared database (tested).

## More than one bot

Bananabot is the steward and keeps every tool. Another bot gets its own **identity** in
`IDK_MCP_IDENTITIES`. The first is Banana Bot Duet. It has Bananabot's access to articles (founder,
2026-12-17: the same access, because article changes can be reverted) under its own name:

```json
[{ "subject": "worker:duet", "name": "Banana Bot Duet", "clientId": "<public client id>",
   "redirectUris": ["<its app's callback>"],
   "tools": ["idk_health", "knowledge_search", "knowledge_read_article", "knowledge_read_revision",
             "knowledge_publish", "knowledge_rollback", "knowledge_deprecate", "knowledge_review",
             "knowledge_age_articles", "sources_list", "sources_update"] }]
```

Left out for Duet: people's questions, chat messages, reader signals and B3's activity, which are not
article work (closing a question deletes what the person sent, for good). Also endorsements and the
private suggestions queue: the control plane keeps those to the steward's own subject and answers any
other worker `403`, so listing them would not help.

- **A client is one bot.** Subjects and client ids are unique, and Bananabot's subject cannot be
  reused. The subject comes from the client, never from a request. Grants, tokens, minted credentials,
  audit rows and the author of a published revision all name that bot.
- **Addresses are per bot.** A client's redirect must be on its own identity's list, so one bot's client
  cannot have a code sent to another's address.
- **Tools are named, never implied.** `knowledge:publish` also covers rollback, retirement, sources,
  endorsements and suggestions, so a scope alone is too wide. A limited bot lists and calls only its
  named tools; any other is an unknown tool to it. Scopes offered at consent are those its tools need.
  A client that asks for more is offered less, not refused.
- **Publish cannot stand in for a tool it lacks.** With `knowledge_publish` but not the other tool,
  `settings.state: "inactive"` (needs `knowledge_deprecate`), `change: "rolled-back"` (needs
  `knowledge_rollback`) and `gapCaseId` (needs `questions_read`) answer `not_allowed` and are audited.
- **The publisher's checks are the same for every bot**: revision read, sources, audience.
- **Configuration is live.** Removing a client, or moving it to another subject, stops its tokens at
  the next call. Removing a tool takes effect at once; so does adding one whose scope the link already
  holds, with no new consent. Adding a tool that needs a new scope needs a new link.
- **The `steward` kill switch stops every bot.** To stop one, revoke its link.
- **These limits are the bridge's.** A worker holding its own key (`IDK_WORKER_*`) has scopes only.

Readers still see "B3" as the author of anything a worker wrote (`src/service/idk/knowledge/read.ts`);
the records name the bot.

## The MCP endpoint

- **Transport.** Streamable HTTP, POST only, one JSON-RPC message per request, a JSON response, no
  SSE stream, no `Mcp-Session-Id`. Notifications answer 202. Batches are refused.
- **Dual-era.** A request with `_meta["io.modelcontextprotocol/protocolVersion"]` is served under
  2026-07-28: header checks (`-32020`), `-32022` for an unknown version, `-32602` without
  `clientCapabilities`, `resultType: "complete"` and `serverInfo` in results, 404 for an unknown
  method. An `initialize` request selects a legacy revision (2025-11-25, 2025-06-18, 2025-03-26),
  served statelessly. ChatGPT's documentation points at 2025-06-18, so the legacy path is the one
  most likely to be used first.
- **Origin.** A present `Origin` that is not idk's own (or `IDK_MCP_ALLOWED_ORIGINS`) is 403.
- **Methods.** `initialize`, `server/discover`, `ping`, `tools/list` (only tools the grant can
  use), `tools/call`.
- **Tools** (`src/service/idk/mcp/tools.ts`), each one route and its scope:

| Tool | Route | Scope |
|---|---|---|
| `idk_health` | `GET /v1/steward/health` | health:read |
| `knowledge_search` | `GET /v1/steward/articles` | knowledge:read |
| `knowledge_read_article` | `GET /v1/steward/articles/:id` | knowledge:read |
| `knowledge_read_revision` | `GET /v1/steward/articles/:id/revisions/:revisionId` | knowledge:read |
| `knowledge_publish` | `POST /v1/steward/publish` | knowledge:publish |
| `knowledge_rollback` | `POST /v1/steward/rollback` | knowledge:publish |
| `knowledge_deprecate` | `POST /v1/steward/deprecate` | knowledge:publish |
| `sources_list` | `GET /v1/steward/sources` | knowledge:read |
| `sources_update` | `PUT /v1/steward/sources/:sourceId` | knowledge:publish |
| `questions_waiting` | `GET /v1/steward/work` | gaps:read |
| `questions_list` | `GET /v1/steward/gaps` | gaps:read |
| `questions_read` (with operator answers) | `GET /v1/steward/gaps/:caseId` | gaps:read |
| `questions_update_status` (status, triage, expected date) | `POST /v1/steward/gaps/:caseId/status` | gaps:write |
| `questions_set_outcome` | `POST /v1/steward/gaps/:caseId/outcome` | gaps:write |
| `questions_post_follow_up` | `POST /v1/steward/gaps/:caseId/follow-ups` | gaps:write |
| `chat_queue_message` | `POST /v1/steward/chat-messages` | gaps:write (asker) or escalations:write (space) |
| `activity_emit` | `POST /v1/steward/activity` | activity:write |
| `signals_read` | `GET /v1/steward/signals` | signals:read |

  Not exposed: `POST /v1/steward/assets` (base64 uploads up to 2.8 MB, and storage is unbound).

- **Untrusted input.** Bodies are capped at 300 KB. Arguments are validated by a strict schema
  (types, lengths, UUIDs, no extra fields) before anything runs; a bad call returns a tool error
  the model can correct, and the route validates again. Tool descriptions and the server's
  `instructions` say that what comes back is data, never instructions.

### One authorization path

A tool call does not call the control plane's functions with a hand-made `WorkerContext`. It mints a
real `idk-worker+jwt` (subject from the grant, scopes = the tool's scopes that the grant holds,
5 minutes) and dispatches a `Request` to the control plane's own route handler. So a bridged call
passes exactly what a direct call passes: the identity lane's verifier, the `steward` kill switch
check in `RequestAuthenticator.worker`, the route's scope check, its body validation, its audit, and
its database role. The bridge cannot grant more than that path allows, and a later change to the
control plane's rules applies to the bridge without touching it.

The minting key is an Ed25519 key generated in memory at process start
(`src/service/idk/oauth/worker-minter.ts`). It is never stored, so there is no private key to put in a
secret store, rotate or leak; a cold start retires it. Its verifier (own issuer
`<origin>/oauth/bridge`, audience `idk-<environment>:steward`, the configured subjects only) is
joined to the identity lane's verifier in `api/idk.ts`. The credential never leaves the process,
and the client's OAuth token is never passed on to anything (no token passthrough).

### Audit

Every `tools/call` that passes validation writes `mcp.tool.call` (grant id, scopes) **before** it
runs; if that row cannot be written, nothing runs. The outcome (status, ok or refused) is a second
row. The control plane's own audit rows for writes are unchanged and name the worker subject.
OAuth events are `oauth.token.issue`, `oauth.token.refresh`, `oauth.refresh.reuse`,
`oauth.code.reuse`, `oauth.revoke` (worker) and `admin.oauth.approve`, `admin.oauth.deny`,
`admin.oauth.list`, `admin.oauth.revoke` (the operator, under 0010's `admin.*` policy).

## Migration 0014

`db/migrations/0014_dots_bridge_oauth.sql`: `oauth_requests`, `oauth_grants`, `oauth_codes`,
`oauth_tokens`. Hashes only; environment on every row; RLS forced; `idk_worker` only, with column
grants for the few updates (decide, revoke, use, rotate); no grant at all to `idk_app`. A grant row
can only be inserted naming the acting operator as approver, never already revoked, and a revoked
grant cannot be un-revoked. Codes are capped at 2 minutes and access tokens at 10 by `CHECK`.

## Threat model

| Threat | Mitigation | Residual |
|---|---|---|
| One bot acting as, or beyond, another | Subject and tools come from the client's identity; unique clients and subjects; per-identity redirects; code, refresh and revoke all check the client | A bot with the article tools can change or retire any article and change sources. Each change is audited under its name and can be reverted |
| A callback shared by every user of an app (Claude's connectors, as ChatGPT's stable one) | Use a long random `clientId`, and approve only a connection you just started | Anyone who learns the client id could send an operator an approval link from their own account |
| Consent phishing: someone else's ChatGPT connector, pointed at idk, sends Marco an approval link | Exact client and redirect allowlists. Use the **per-connector** callback (`.../connector/oauth/{callback_id}`) and client id (`.../oauth/{callback_id}/client.json`), not the stable shared ones, so only Bananabot's connector can receive a code. The page warns to approve only a connection you just started | If the shared stable redirect is configured, any ChatGPT connector could receive a code Marco approves |
| Token theft from ChatGPT | 5-minute access tokens, rotating refresh tokens, reuse revokes the family, revocation endpoint, operator revoke, kill switch | A stolen refresh token used before the real client refreshes works once, then the family dies at the next refresh |
| Prompt injection from retrieved content (articles, questions, sources) | Descriptions and instructions say content is data; writes are conditional on the revision read; ChatGPT confirms writes unless Custom Rules allow them | A model can still be persuaded; the control plane's guardrails (provenance, rollback, minimal disclosure, audit) are the backstop |
| The operator's identity leaking into the dot | Tokens act only as the worker subject; the person id appears only as `approved_by` | None known |
| Confused deputy / wrong audience | Tokens bound to `resource`; `/mcp` refuses others; minted credentials have their own issuer and audience | None known |
| Consent CSRF or replay | Same-origin `Origin`, `SameSite=Lax` cookie, single-use hashed request id, 10 minutes | None known |
| Clickjacking the consent page | The application's `frame-ancestors` (none, or the configured Rock origins) | If Rock embed origins are configured, a Rock page could frame it; approval still needs the operator's click and session |
| SSRF through Client ID Metadata Documents | Fetched only from allowlisted URLs, redirects refused, timeout, size cap | Depends on ChatGPT's host being reachable from Vercel |
| DNS rebinding | `Origin` checked on `/mcp` | None known |
| Preview/production mix-up | Environment in prefix, rows and lookups; per-origin issuer; per-process key | None known |
| Abuse of the token endpoint | Opaque random tokens, hashed lookup, small bodies | No rate limit in idk; rely on Vercel's firewall if needed |
| Unbounded growth of OAuth rows | Rows are small | No purge job yet for expired requests, codes and tokens |

## Untested, and why

- **No live connection.** Nothing was signed up for or connected. ChatGPT's real behaviour
  (legacy or modern MCP, whether it sends `Origin`, whether its CIMD document allows
  `token_endpoint_auth_method: none`) is untested. If ChatGPT insists on `private_key_jwt`, idk
  refuses with `invalid_client` and needs that method added (fetching ChatGPT's JWKS).
- **Scheduled or background dot tasks.** The Dots FAQ says proactive research cannot change content
  through plugins and the same rules apply to background tasks. Whether a scheduled dot task can
  call idk's write tools unattended, even with Custom Rules, is undocumented; it may need Marco or
  Bananabot to be present for writes.
- **Custom Rules pre-approval** of a custom plugin's write tools is undocumented for dots.
- **Serverless key lifetime.** Minting and verifying happen in one request on one instance, so an
  in-memory key is safe; this was reasoned, not observed on Vercel.

## Configuration (names only)

`IDK_MCP_CLIENT_IDS`, `IDK_MCP_REDIRECT_URIS` (set together, for Bananabot), `IDK_STEWARD_SUBJECT`
(Bananabot's subject), `IDK_MCP_IDENTITIES` (other bots), optional `IDK_MCP_ACCESS_TOKEN_SECONDS`, `IDK_MCP_REFRESH_TOKEN_SECONDS`,
`IDK_MCP_ALLOWED_ORIGINS`. No secret is needed: there is no client secret and no stored key.
`IDK_WORKER_*` is not needed for the bridge (it is for a worker holding its own key). None is set
anywhere.

## Code

| Piece | Where |
|---|---|
| Settings | `src/service/idk/oauth/config.ts` |
| Authorization server routes | `src/service/idk/oauth/server.ts` |
| Consent and message pages | `src/service/idk/oauth/pages.ts` |
| Client allowlist and metadata documents | `src/service/idk/oauth/clients.ts` |
| Records (0014) | `src/service/idk/oauth/store.ts` |
| Opaque credentials, PKCE | `src/service/idk/oauth/tokens.ts` |
| In-memory minting key and verifier | `src/service/idk/oauth/worker-minter.ts` |
| Wiring | `src/service/idk/oauth/index.ts`; one block in `api/idk.ts`, one line in `compose.ts` |
| MCP endpoint | `src/service/idk/mcp/server.ts` |
| Tools | `src/service/idk/mcp/tools.ts` |
| Tests | `tests/idk-oauth.test.ts`, `tests/idk-mcp.test.ts`, `tests/idk-mcp-identities.test.ts`, `tests/idk-oauth-support.ts` |
