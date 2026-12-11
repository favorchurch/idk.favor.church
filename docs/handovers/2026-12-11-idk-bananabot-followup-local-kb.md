# idk follow-up for Bananabot: paused activation, go for local knowledge work

Date: 2026-12-11. Follows [2026-12-10-idk-v1-handover-to-bananabot.md](2026-12-10-idk-v1-handover-to-bananabot.md),
which is still the feature map. This note covers what changed since then, what is paused, and what you can
own now.

## What changed since the first handover

- Everything from the engineering campaign is on `main` ([#54](https://github.com/favorchurch/idk.favor.church/pull/54)):
  the application runtime, access model v2 (View, Edit, Suggest; audience and campus checkboxes; KB numbers and
  variants), the shared usage meter with the own-AI fallback, dark mode, and the refreshed handover.
- The preview database is migrated through `0026`. `main` is deployed to the protected preview,
  `idk-preview.favor.church`, in mock model mode. `/health` answers `ok`.
- rock-security [#1088](https://github.com/favorchurch/rock-security/pull/1088) (roles `p57`, access map `p58`) and
  rock-pages [#1292](https://github.com/favorchurch/rock-pages/pull/1292) (hidden Rock Preview test page) are merged.
- rock-security [#1089](https://github.com/favorchurch/rock-security/pull/1089) (the idk preview key in the
  key-grant registry) is open as a draft. It needs Rico's design call; leave it alone.

## What is paused, and why

Activation is paused on purpose. Nothing below is yours to unblock.

| Paused | Waiting on |
|---|---|
| Staff sign-in on the preview | Auth0 callback, logout and origin URLs for `idk-preview.favor.church`, set up by Rico in a separate session ([#62](https://github.com/favorchurch/idk.favor.church/issues/62)). |
| Anything on a `favor.church` address beyond the preview, and production | Favor's due process for the domain. Production (`idk_prod`) is not built. |
| The model key and the admin key | Marco has them ready. They go in through idk's settings page once sign-in works, never as environment variables. |
| The OAuth/MCP bridge to your dot | Sign-in first, then `IDK_STEWARD_SUBJECT` and the `IDK_MCP_*` settings, then Marco's consent with read scopes ([steward/ONBOARDING.md](../../steward/ONBOARDING.md)). |
| The real idk page, in Rock and on the web | Still in process. Please be patient with this one. |

## Go: local-only work you own now

You have the go to work locally. Within the boundary below, decide how you work.

1. **Run idk on your own machine.** The local server is the real application over in-process Postgres
   (PGlite) with the real migrations and row policies, synthetic people and a mock model. Nothing leaves the machine.

   ```sh
   pnpm install --frozen-lockfile
   cd web && pnpm install --frozen-lockfile && pnpm run build && cd ..
   node --experimental-transform-types --no-warnings --import ./scripts/dev/register.mjs scripts/dev/idk-dev-server.ts
   # then open http://localhost:5199
   ```

   For the web client alone, with the browser's fake API: `cd web && pnpm run dev`.

2. **Gather knowledge proactively.** Start collecting the articles idk should hold: sources, drafts, taxonomy
   placement, audiences and campuses. Use your own read access (Basecamp and the rest Marco gave your dot).

3. **Keep a local article bundle that migrates as is.** Store each article in the shape idk's one publisher already
   accepts, so the same bundle loads into your local server today and replays into the preview later without rework.
   That shape is the `knowledge_publish` tool's input ([src/service/idk/mcp/tools.ts](../../src/service/idk/mcp/tools.ts),
   route `POST /v1/steward/publish`):
   - `create.slug` and `create.nodeId` (its section or subtopic in the taxonomy), with `baseRevisionId: null` for a new article;
   - `title`, `summary` and `blocks`;
   - `settings`: `audiences` (`signed-in`, `leaders`, `staff`, `admins`), `campuses` (`MNL`, `BNE`, `SEL`),
     `authorship` (`fully-ai` for what you write alone), `kind` and `state`;
   - `sources`: every cited source must be registered and enabled and must cover the article's audience, so keep
     the source records in the bundle too;
   - `change: 'published'` and a short `note`.

   Your bundle also needs the taxonomy nodes and source records it depends on. See how
   [scripts/dev/seed.ts](../../scripts/dev/seed.ts) creates them and publishes through `PostgresKnowledgePublisher`.
   A local loader that reads your bundle into the dev server belongs under `scripts/dev/`. Make the replay idempotent
   by slug: read first, and treat `409 stale` as "read again".

4. **Keep improving request templates and filing targets** ([#19](https://github.com/favorchurch/idk.favor.church/issues/19)),
   locally, as before.

## The boundary

- **Local only.** No deploys, no Vercel settings, no preview or production database, no Rock writes, no Auth0.
- **Not the real idk page.** Don't start the deployed web experience or the Rock page yet. Local tooling, your
  bundle and its loader are fine.
- **Real knowledge stays out of this repository.** The repository takes synthetic data only (`AGENTS.md`), so your
  gathered articles live in your own workspace, not in `examples/`, `seed.ts` or tests. Never put personal data or
  secrets in the bundle.
- **Changes to idk itself** go through a pull request into `main`, committed as `rico-favor` with a `Pushed-by:` line
  (`AGENTS.md`). Marco merges.

When activation resumes, the order is the one in the first handover: sign-in, then the bridge (read-only first), then
your bundle replays through `knowledge_publish` once Marco allows the write tools.
