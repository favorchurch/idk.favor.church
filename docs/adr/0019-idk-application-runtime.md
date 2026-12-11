# ADR 0019: The idk application runtime

Status: **Accepted in part** (2026-12-10). The database placement is the founder's decision.
Object storage binding, the production Vercel project and DNS are **Proposed** until provisioned
and read back.

## Context

The Gold Stamp on [PR 52](https://github.com/favorchurch/idk.favor.church/pull/52) settles the
design. [ADR 0018](0018-idk-autonomy-personal-data-and-intake.md) settles autonomy, retention and
intake. Sol's [infrastructure assessment](../architecture/idk-infrastructure.md) recommended one
Postgres allocation. Readback on 2026-12-10 (Vercel team `favor-church`, names only):

- Supabase Pro through the Vercel marketplace, two projects: `shared-apps-favor-church` and
  `rsvp-favor-church`, Micro compute each, US$35/month before overages.
- Neon through the Vercel marketplace on the **Free** plan (1 GB per project). Too small for the
  year-one estimate of about 3.2 GiB, and it would be a second primary.
- Upstash Redis `request-intelligence-preview` (free, `ap-southeast-1`) holds PR 43's preview
  state under `ri:preview:`.
- Turso Starter is installed and unused by this repository.
- `favor.church` DNS is served by Cloudflare, not Vercel.
- No Vercel project serves idk yet. `idk-design-preview` is the design prototype only.

## Decision

1. **Database.** The founder chose an isolated `idk` schema inside the existing Supabase project
   `shared-apps-favor-church`, with dedicated roles, instead of a new project (no new recurring
   charge). Consequences we accept and must manage:
   - Roles: `idk_migrator` (owns the schema), `idk_app` (interactive runtime), `idk_worker`
     (Bananabot's control plane). None is `postgres`, `service_role` or a Supabase API role.
     `anon` and `authenticated` get nothing in `idk`. Every table has row-level security forced.
   - The 8 GB disk, compute, connection limit and daily backups are shared. Capacity alerts are
     measured on the whole project, and Marco is told before idk growth threatens retention or
     another app.
   - Restoring the project restores every app in it. idk recovery is a logical restore of the
     `idk` schema from `pg_dump`, never a whole-project point-in-time restore without the other
     apps' owners.
2. **Runtime.** One Node service on Vercel Functions in `sin1`, the existing `api/` entry and
   router. The web client is a static build served by the same project, so the API is
   same-origin. Postgres through Supabase's transaction pooler with the `pg` driver and no
   prepared statements. A per-request transaction sets `idk.actor_id` and `idk.actor_kind`
   locally so the database's policies see who is asking.
3. **Authoritative state is Postgres.** Conversations, messages, request drafts, filing attempts,
   the model spend ledger and its failure latch, knowledge, personal state, gap receipts,
   Bananabot's jobs and audit all live there. This closes PR 43's two live-use blockers: the
   ledger is durable, and the latch is one row every instance reads. Redis stays optional, for
   rate limiting and short-lived coordination only. PR 43's Upstash state store remains for its
   Ask Rock routes until they move to Postgres.
4. **Object storage** sits behind an `ObjectStore` port. Supabase Storage credentials are
   project-wide, so in a shared project they would reach other apps' files. The binding is chosen
   at provisioning: a private Supabase bucket only if a credential narrower than the project can
   be demonstrated, otherwise a private store owned by idk alone. Until then attachments and
   article assets run on the in-memory store in tests and nowhere else.
5. **Jobs** are a Postgres queue with leases and a fence (`FOR UPDATE SKIP LOCKED`), run by
   authenticated internal endpoints that Vercel Cron calls. A request lifetime is never a lease.
6. **Identity.** Rock Auth0 signs people in (code flow with PKCE, PR 43's same-site session).
   Rock Security groups map to idk capabilities through a versioned table. Every read decides
   against current grants. Unknown or revoked means deny.
7. **Model.** Claude Sonnet at medium effort through `src/model-gateway/` only, US$120 a month
   resetting on the 23rd, live only where `RI_MODEL_CALLS=enabled` in the authorized deployed
   environment. Local work, tests and CI use the mock.
   *Amended 2026-12-10 (founder ratified live models).* The credential is not an environment
   variable. An operator types the Anthropic key into idk's settings screen; it is sealed under the
   environment key in `idk.model_credential` (migration 0019), readable only by the runtime that
   answers a turn, and used per call through the same gateway, allowlist, effort, ledger and latch.
   Live answers are on only while an operator has turned them on (the `model-calls` switch) **and**
   the hosted Vercel Preview deployment says `RI_MODEL_CALLS=enabled`. Off uses the mock; a
   stopped spend latch refuses model answers. Production stays refused until a decision record
   adds it.
8. **Web client.** The approved prototype is promoted to `web/`: its components and styles move
   unchanged, its mock services are replaced by API clients. `prototype/` stays as the design
   authority until the client reaches parity, then retires.
9. **Bananabot** is a separate principal with its own credential and its own role. Deterministic
   work (validation, conditional publication, retention, outbox, freshness checks) runs in the
   job queue. Research and writing run in a provider-neutral agent runtime that only speaks to the
   authenticated control plane. Its instructions, source registry, procedures and memory summaries
   are versioned files in `steward/`.

## Not decided here

Production activation, preview activation and verification with a real model key, live Basecamp
filing, Google Chat delivery, new grants,
the production Vercel project and the DNS records for `idk.favor.church` and
`idk-preview.favor.church`.
