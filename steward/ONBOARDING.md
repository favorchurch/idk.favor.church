# Connecting Bananabot's dot to idk

> **Current status:** See the [v1 handover (private)](https://github.com/favorchurch/b3-private/blob/main/idk/handovers/2026-12-10-idk-v1-handover-to-bananabot.md) before using this historical checklist. Operator mapping, migrations, access and deployment facts below may be stale; the bridge remains optional.

For Marco (operator and workspace admin) and Bananabot (`bananabot@favor.church`). The bridge is
built and tested on synthetic data only; nobody has connected it yet. Engineering detail:
[docs/architecture/idk-dots-bridge.md](../docs/architecture/idk-dots-bridge.md). Tools:
[API.md](API.md).

**This plugin is optional.** Marco provisions Bananabot directly (2026-12-10): the dot already has
repository, Basecamp and Gmail access and its own playground, and it inherits this repository after
v1. Bananabot may change idk itself, including this bridge and the web client, through the
repository. Attach the plugin only if it is useful as a tool; nothing in idk requires Bananabot to
use it. The control plane it wraps (`/v1/steward/*`, [API.md](API.md)) is the stable interface
either way.

Do every step in **preview** first. Production is a separate gate.

## Before you start

1. **Workspace and plan.** Bananabot's ChatGPT account must be in a workspace whose plan has dots
   (Business Premium, Pro, or the Enterprise beta, per OpenAI's dots pages) **and** full MCP with
   write tools (Business or Enterprise/Edu). Write down which workspace and plan.
2. **An admin.** Only a workspace admin or owner can create a custom MCP plugin. That is Marco, or
   whoever administers the workspace.
3. **Operator access in idk.** Approving the link needs the `operate` capability. Today no Rock
   Security group is mapped to `operate` (migration 0011 leaves it unmapped), so **nobody can
   approve yet**. Name the group, add the preview grant row by a reviewed migration, and check
   `GET /v1/me` lists `operate` for Marco.
4. **idk preview is deployed** with its database (migrations through 0014), sign-in, and
   `IDK_STEWARD_SUBJECT` set to Bananabot's worker subject (for example `worker:bananabot`).

## 1. Create the dot

Sign in to ChatGPT as `bananabot@favor.church` and create the dot there, so the account that owns
and directs it is Bananabot's own, not Marco's.

## 2. Create the idk plugin (admin)

1. In the workspace: **Plugins**, **Add**, **Create MCP plugin**.
2. Server URL: `https://<idk preview origin>/mcp`. Authentication: **OAuth**. Leave client
   registration on ChatGPT's default (Client ID Metadata Document). Do not enter a client secret:
   idk has none.
3. The plugin's management page shows a **redirect URI** and ChatGPT's **client id**. Copy both.
   Prefer the per-connector ones:
   - redirect `https://chatgpt.com/connector/oauth/<callback_id>`
   - client id `https://chatgpt.com/oauth/<callback_id>/client.json`

   The stable shared ones (`https://chatgpt.com/connector_platform_oauth_redirect`,
   `https://chatgpt.com/oauth/client.json`) work too, but then any ChatGPT connector could receive a
   code you approve. Use them only if the per-connector ones are not offered.

## 3. Turn the bridge on in idk (engineering, preview only)

Set on the preview Vercel project, then redeploy:

- `IDK_MCP_CLIENT_IDS` = the client id from step 2
- `IDK_MCP_REDIRECT_URIS` = the redirect URI from step 2

Optional: `IDK_MCP_ACCESS_TOKEN_SECONDS` (default 300, at most 600),
`IDK_MCP_REFRESH_TOKEN_SECONDS` (default 30 days). No secret and no key to create.

Check: `GET https://<idk preview origin>/.well-known/oauth-authorization-server` lists
`"code_challenge_methods_supported": ["S256"]`, and `.../.well-known/oauth-protected-resource/mcp`
names `https://<idk preview origin>/mcp`.

## 4. Link the plugin (Bananabot's account, Marco approves)

1. Signed in to ChatGPT as Bananabot, connect the idk plugin. A browser window opens idk.
2. idk asks you to sign in. **Marco signs in to idk as himself** (the operator).
3. idk shows **Link <client name> to Bananabot?**: check that the client and
   "Sends you back to" match what you just set up, that it says **preview**, and untick any tool you
   do not want Bananabot to have. Keep **offline_access** ticked, or ChatGPT will lose the link when
   the first token expires.
4. **Approve.** You land back in ChatGPT, connected.
5. **Sign out of idk** in that browser afterwards, so the window Bananabot uses does not keep
   Marco's idk session.

Only an operator can approve; anyone else sees "This account cannot approve links". Approving a
new link replaces the previous one for the same client.

## 5. Allow the write tools (admin)

ChatGPT asks for confirmation before any tool without a read-only hint (publish, rollback,
deprecate, source changes, question outcomes, follow-ups, chat messages, activity). With nobody
there to confirm, those calls wait. If the workspace permits **Custom Rules**, allow idk's write
tools for Bananabot's dot. Custom Rules are off by default for Enterprise.

## 6. Connect read-only discovery sources (Bananabot's own accounts)

Connect, as Bananabot, only what it needs, read-oriented:

- **Basecamp:** Bananabot's own Basecamp person, project access only where it should read. Read by
  policy even if the account could write (#59: no B3 writes in Basecamp).
- **Google Workspace:** `bananabot@favor.church`, seeing only what is shared with it. Never private
  chats.
- **GitHub:** Bananabot's own account or a GitHub App, read-only until repository authority is
  granted (#64).

Record each in the access inventory ([API.md](API.md), "Access inventory"), never a credential.

## 7. Verify

Ask the dot to call **`idk_health`**. Expect the job queue, the outbox and the kill switches, with
`steward` not engaged. Then `knowledge_search` with no query. Both are read-only.

If it answers `switched_off`, the `steward` kill switch is engaged. If ChatGPT asks to reconnect,
the link was revoked or its refresh token expired: repeat step 4.

## Stopping it

- **Everything, now:** engage the `steward` kill switch. Tokens stop working at once; links come back
  when it is disengaged.
- **One link:** `GET /v1/admin/mcp/grants`, then `POST /v1/admin/mcp/grants/<id>/revoke` (operator).
- **Turn the bridge off:** unset `IDK_MCP_CLIENT_IDS`, `IDK_MCP_REDIRECT_URIS` and `IDK_MCP_IDENTITIES`,
  and redeploy.

## Another bot

A bot other than Bananabot never shares its link. It gets its own worker subject, client and tool list,
so its work is recorded as its own. The design and its limits:
[idk-dots-bridge.md](../docs/architecture/idk-dots-bridge.md), "More than one bot".

1. **Choose its tools** (the founder). The full set for article work is in the design page's
   example. For a narrower bot, leave tools out: without `knowledge_rollback` or `knowledge_deprecate` it
   cannot do either through `knowledge_publish`, but `knowledge_publish` always allows creating an
   article and changing its audience.
2. **Get its callback address** from the app it runs in, and make a client id. Where the app shares
   one callback between all its users, make the id long and random.
3. **Set `IDK_MCP_IDENTITIES`** on the preview project (engineering), then redeploy. It holds no secret.
   An invalid value turns the whole bridge off, Bananabot's link included, and the function log says why.
4. **Connect** from the bot's app: server `https://<idk preview origin>/mcp`, OAuth, that client id, no
   client secret. An operator signs in to idk, checks that the page names **this bot** and only its
   tools, keeps **offline_access** ticked, and approves.
5. **Verify** with `idk_health`, then `knowledge_search`.

## Not tested yet

- **Any app but ChatGPT, and no real app at all.** Whether Claude's connectors accept a client id with no
  secret, and ask for `offline_access`, is untested. Without it a link lasts one access token.

- A real connection from ChatGPT. Which MCP revision it speaks, and whether its client document
  allows public-client token exchange (`none`), which is all idk accepts.
- **Scheduled dot tasks.** OpenAI's Dots FAQ says proactive research cannot change content through
  plugins, and the same rules apply to tasks continuing in the background. Whether a scheduled task
  can publish through idk unattended is unknown; reads should work, writes may need someone present.
- Whether Custom Rules can pre-approve a custom plugin's write tools for a dot.
