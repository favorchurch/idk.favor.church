# idk privacy and storage audit

Status: **Recommendation** (2026-12-10); option B **implemented** in code (section 6); the
founder's two protection modes and the traced read **implemented** (section 6a, migration 0018). Answers [#56](https://github.com/favorchurch/idk.favor.church/issues/56)
and feeds [#60](https://github.com/favorchurch/idk.favor.church/issues/60),
[#61](https://github.com/favorchurch/idk.favor.church/issues/61),
[#66](https://github.com/favorchurch/idk.favor.church/issues/66) and
[#67](https://github.com/favorchurch/idk.favor.church/issues/67). Production storage is Marco's
decision; nothing here provisions, buys or changes anything.

Labels used below: **verified** means read back from Favor's accounts on 2026-12-10 (names and
numbers only, no secret values); **documented** means a provider's public documentation says so,
not checked against Favor's account; **unknown** means neither, and is never read as fine.

## 1. Recommendation in short

1. **Encrypt private content in the application (option B), whatever the placement.** Message
   bodies and details, conversation titles, request-draft titles and fields, questions sent to
   Bananabot, attachment names and attachment bytes are sealed with AES-256-GCM under a fresh data
   key per value, wrapped by a per-environment key held in Vercel as a Secret, never in Supabase.
   **Implemented** (section 6, "Implementation status"): migration 0013 and the service seal every
   one of these before it reaches the database or the object store; idk refuses to mount without
   the key.
2. **Preview:** the `idk` schema in `shared-apps-favor-church`, as the founder accepted, with option
   B switched on from the first deployment, and attachments in a private Supabase Storage bucket
   only through a credential proved narrower than the project (section 9.1); otherwise no
   attachments in preview. US$0 additional.
3. **Production (Marco decides):** within existing subscriptions, the safest practical choice is a
   separate `idk_prod` schema and separate roles in the same shared project, with option B and its
   own production key. It is not isolated from the shared project's administrators, its disk,
   its backups or its connection pool, only made unreadable to them. A dedicated Supabase project
   would isolate it properly but adds about US$10 a month, which is not authorized.
4. **The 8 GB shared disk cannot hold indefinite history.** Year one is about 3.5 to 4.2 GiB for
   idk alone once encrypted, the other five apps' usage is unknown, and growing past 8 GB either
   bills silently (disk autoscaling) or, with a spend cap, stops writes for every app. Marco needs
   a capacity decision before production, not after.
5. **Fix first, outside idk:** five Vercel projects hold the shared project's `postgres` password,
   service-role key and JWT secret; three of them as readable (not Secret) values; one under the
   `VITE_` prefix Vite can ship to browsers. Until those are checked and narrowed, anyone who
   compromises any of those apps can read idk's plaintext under option A.

## 2. What was read back (evidence, names and numbers only)

Read with the Vercel CLI 62.4.0 logged in as `rico-favor`, the Vercel MCP and the Upstash MCP, all
read-only. No `env pull`, no decrypted value, no write.

### Vercel team `favor-church`

| Item | Readback | Label |
|---|---|---|
| Plan | Pro, 1 licence (US$20/month) | verified |
| Members | 1 Owner (`rico-favor`, the Tech team's shared account), 4 Pro Viewers, 1 pending Pro Viewer invitation | verified |
| Projects | 39. No idk project exists yet; `idk-design-preview` is the prototype | verified |
| Billing cycle | Nov 18 to Dec 18 2026. Monthly credit US$20 of US$20 **used (100%)**; infrastructure accrued US$34.06; estimated total US$54.06 | verified (`vercel usage`) |
| This repository's share | `request-intelligence-preview` US$0.20, `idk-design-preview` US$0.03 this cycle | verified |
| Blob effective rates seen on the invoice | storage about US$0.023/GB-month, advanced ops US$5/M, simple ops US$0.40/M, transfer about US$0.053/GB; each marked `included: false` | verified |
| Log drains | none | verified |
| Vercel KMS | 0 issuers. KMS is in beta and only **signs** (JWTs and messages); it has no encrypt, decrypt or key-wrap operation, so it cannot hold idk's key-encryption key | verified (CLI) + documented ([KMS CLI](https://vercel.com/docs/cli/kms), [sign message](https://vercel.com/docs/rest-api/kms/sign-a-message)) |

Because the monthly credit is already spent, **any new Vercel usage is new on-demand spend**,
however small.

### Storage and integrations on the team

| Resource | Product, plan | Region | Connected to | Label |
|---|---|---|---|---|
| `shared-apps-favor-church` | Supabase, Pro plan | `sin1` | vote-favor-church, lab-favor-church, found.favor.church, autozoom, next-favor-church | verified |
| `rsvp-favor-church` | Supabase, Pro plan | `sin1` | rsvp-favor-church | verified |
| Supabase billing (installation) | Pro US$25 + Micro compute US$10 × 2 − compute credit US$10 = **US$35/month** before overages | | | verified (marketplace plan) |
| `favor-zoom-calendar-automation` | Neon, Free (1 GB per project, 100 CU-hours per project) | `sin1` | autozoom (production) | verified |
| `database-amethyst-ocean` | Turso, Starter US$0 (100 databases, 5 GB total, 500 M reads, 10 M writes a month) | not recorded in its metadata | none; usage 0 at last report (Sep 2026) | verified |
| `upstash-kv-mcp-favor-church` | Upstash Redis, Free (500,000 commands, 250 MB) | `sin1` | fluro-mcp, vote-favor-church, rock-mcp, merch-v2 | verified |
| `request-intelligence-preview` | Upstash Redis, free, created outside the marketplace (PR 43) | `ap-southeast-1` | this repository's preview | verified (Upstash) |
| `redis-rock` | Redis | | uninstalled | verified |
| `favor-staff-hr-prod-attachments`, `…-staging-preview-attachments`, `…-staging-attachments` | Vercel Blob, **private** | `sin1` | staff.favor.church | verified |
| `favor-connect-portal-avatars` | Vercel Blob, public | `iad1` | none | verified |
| `rock-mcp-org` | Global Config | | rock-mcp | verified |
| Upstash Blob buckets | none | | | verified |

Private Vercel Blob in `sin1` is therefore proven available on this team; it is not free.

### The shared Supabase project's credentials (names only)

Every one of the five connected projects holds the full set the integration issues:
`POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`, `POSTGRES_PRISMA_URL`, `POSTGRES_USER`,
`POSTGRES_PASSWORD`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWT_SECRET`, plus
public keys (prefixed per project). `POSTGRES_USER` is 8 characters, consistent with the
`postgres` role (inferred, not read).

- `autozoom` and `next-favor-church` mark these values Sensitive. `vote-favor-church`,
  `lab-favor-church` and `found.favor.church` connect **including Development**, and Vercel says
  integration connections that include Development cannot be Sensitive
  ([docs](https://vercel.com/docs/environment-variables/sensitive-environment-variables)), so their
  values stay readable to members with access. **verified** (names, flags) + **documented**.
- `vote-favor-church` uses the prefix `VITE_SUPABASE`, so its service-role key, `postgres`
  password and JWT secret are named `VITE_…`. Vite exposes `VITE_`-prefixed variables to browser
  code that references them. Whether the vote app's bundle actually contains them was **not
  checked** (another app's data); it is the most urgent question in this audit.
- The integration advertises single sign-on from Vercel into the Supabase dashboard
  (`sso: true`). Which Vercel roles can use it is **unknown**; the Owner can.

### Not readable from this session

Disk used and free on `shared-apps-favor-church`, its Postgres version, backup configuration,
whether the Data API exposes any non-`public` schema, whether `idk` objects or `idk_*` roles exist,
who is in the Vercel-managed Supabase organisation, whether the spend cap is on, and Storage usage.
The Supabase CLI here is logged in to unrelated organisations only, and the marketplace record
carries no usage. All **unknown**; section 9.1 makes reading them the first provisioning step.

## 3. Who could read a person's private conversation or file

"Read" means obtain plaintext. Option A is the schema as designed; B adds application encryption
(section 6); C is a separate store, compared in section 5.

| Party | A: shared schema as is | B: shared schema + app encryption | Notes |
|---|---|---|---|
| Holder of the shared project's `postgres` password (five apps' environments, their deployments and anyone who compromises one) | **Yes**, all rows. `postgres` has `bypassrls` ([docs](https://supabase.com/docs/guides/database/postgres/row-level-security)) | No: ciphertext, plus metadata (owner ids, times, sizes, counts, reading-history article ids) | Can still delete or alter rows. Moving a value to another owner or row makes it unopenable (tested) |
| Holder of another app's `service_role` or secret key | Only if `idk` is exposed through the Data API; it must not be. Storage: **yes** for any Supabase Storage bucket (secret keys skip storage policies, [docs](https://supabase.com/docs/guides/storage/security/access-control); S3 keys "bypass RLS" across all buckets, [docs](https://supabase.com/docs/guides/storage/s3/authentication)) | No | Same delete and tamper ability as above |
| Holder of the JWT secret | Can mint any role for exposed schemas and Storage; same as the row above | No | |
| Supabase organisation owners and dashboard users (including via Vercel SSO) | **Yes**: SQL editor and backup download | No | Membership unknown |
| Supabase staff and support | Possible in principle; Supabase documents AES-256 at rest, TLS, SOC 2 Type 2 ([security](https://supabase.com/security)), but no statement on staff access was found | No | documented / not found |
| Backup holders: Supabase daily backups (7 days, downloadable) and idk's own dumps | **Yes**, for the retention window ([backups](https://supabase.com/docs/guides/platform/backups)) | No, without the environment key | Dumps should also be encrypted as files (section 9.2) |
| Log pipelines: Supabase Postgres logs (7 days on Pro, [logs](https://supabase.com/docs/guides/telemetry/logs)), Vercel runtime logs | Possible: an error detail can echo a value | Ciphertext only, if the app never logs plaintext | No Vercel drains exist (verified) |
| Vercel Pro Viewers | No: read-only, no logs, no settings ([roles](https://vercel.com/docs/rbac/access-roles)) | No | 4 people today |
| Vercel Owner or Member of the idk project (today only `rico-favor`) | **Yes**: environment values and deploys | **Yes**: can deploy code that uses the key. B does not and cannot protect against whoever runs the application | Mitigate by who holds that login, Secret-type variables, and the "Separate Production Secret Values" policy |
| Model provider | Receives what a turn sends, by design (ADR 0008) | Same | Out of scope here |

The single largest exposure under every option is the shared Owner login. Whoever holds
`rico-favor`'s credentials, including any automation using them (this audit ran as it), can read
every integration credential and deploy any code. That is a governance decision for Marco, not
something storage can fix.

## 4. Evidence table (public documentation)

| Claim | Source | Label |
|---|---|---|
| Pro: daily backups kept 7 days; PITR add-on about US$100/month for 7 days; restore is whole-project; backups do not include Storage objects; daily backups are downloadable | [Supabase backups](https://supabase.com/docs/guides/platform/backups) | documented |
| `postgres` and `service_role` have `bypassrls` | [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) | documented |
| Storage secret key skips every policy; S3 access keys cover all buckets and bypass RLS; S3 session token with a user JWT is limited by RLS | [access control](https://supabase.com/docs/guides/storage/security/access-control), [S3 auth](https://supabase.com/docs/guides/storage/s3/authentication) | documented |
| AES-256 at rest, TLS in transit, SOC 2 Type 2 | [supabase.com/security](https://supabase.com/security) | documented |
| Micro: 1 GB RAM, 60 direct connections, 200 pooler clients, recommended max database 10 GB; disk 8 GB then US$0.125/GB | [compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk) | documented |
| Disk grows 50% at 90% full, at most every 4 hours; read-only at 95% once the modification quota is spent | [database size](https://supabase.com/docs/guides/platform/database-size) | documented |
| Spend cap covers disk size, storage size and egress; capped usage is blocked until next cycle | [cost control](https://supabase.com/docs/guides/platform/cost-control) | documented; state on Favor's org unknown |
| Supabase Pro: 8 GB database, 250 GB bandwidth, 100 GB file storage | marketplace plan readback | verified |
| Blob on Pro is usage-based against the monthly credit, then on demand; deletes are free; TTL expiry exists and TTL deletes are free | [Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing) | documented |
| Private Blob: every read authenticated; OIDC by default, short-lived; store region fixed at creation; AES-256 at rest; 11 nines durability on S3 | [private storage](https://vercel.com/docs/vercel-blob/private-storage), [security](https://vercel.com/docs/vercel-blob/security), [Blob](https://vercel.com/docs/vercel-blob) | documented |
| Blob CDN caches private blobs too (default up to 1 month); delete propagates within 60 s | [Blob caching](https://vercel.com/docs/vercel-blob#caching) | documented |
| Secret env values are write-only after saving; integration connections including Development cannot be Secret | [env types](https://vercel.com/docs/environment-variables/sensitive-environment-variables) | documented |
| Neon Free: 1 GB per project, 20 GB across projects, 6-hour restore window, writes fail at the limit | [Neon plans](https://neon.com/docs/introduction/plans) | documented |
| Turso free: 5 GB, 1-day point-in-time restore; BYOK encryption not on free | [Turso pricing](https://turso.tech/pricing) | documented |
| Upstash Redis free: 250 MB, 500K commands; no encryption at rest (Prod Pack, US$200/month per database) | [Upstash Redis pricing](https://upstash.com/pricing/redis.md) | documented |
| Upstash Blob: 1 GB free per bucket, then US$0.02/GB; global, no region choice | [Upstash Blob pricing](https://upstash.com/pricing/blob.md) | documented |

## 5. Options compared

| | A: shared schema | B: shared schema + app encryption | C1: Neon Free | C2: Turso Starter | C3: Upstash Redis / Blob | C4: Vercel Blob private (files only) | C5: dedicated Supabase project |
|---|---|---|---|---|---|---|---|
| Isolation from other apps' credentials | Schema and roles only; `postgres` and Storage keys reach it | Same reach, but only ciphertext | Own project and credentials | Own database and token | Own database | Own store; OIDC per project | Own project and credentials |
| Admin visibility of content | Full | Metadata only | Neon admins: full (without B) | Full (without B) | Full; no encryption at rest on free | Vercel Owner/Member; ciphertext with B | Its admins only |
| Search | Owner title `LIKE` in SQL | Decrypt the owner's titles in the app and filter (section 6) | as A | No Postgres; rewrite | n/a | n/a | as A or B |
| Backups / restore | Daily ×7, whole-project only; logical dump for idk | Same; dumps hold ciphertext | 6-hour window | 1-day PITR | none documented | none; 11 nines durability | Its own daily ×7 |
| Deletion | Row gone; copies in backups ≤ 7 days and dumps | Same window, ciphertext only; files crypto-shredded | 6 h history | 1 day | | Delete free; cache ≤ 60 s; TTL | as A |
| Region to `sin1` | `sin1` | `sin1` | `sin1` | `bom1`/`hnd1` nearest offered | `ap-southeast-1` / global | `sin1` | any |
| Capacity vs plan (3.2 GiB yr 1; 9 GiB files) | 8 GB disk shared with 5 apps | Same, plus 10–30% ciphertext overhead | **Fails**: 1 GB | 5 GB total, year two fails | **Fails**: 250 MB | Fits | 8 GB of its own |
| Additional cost | US$0 (until disk grows) | US$0 | US$0 but unusable | US$0 but needs a data-layer rewrite | over 1 GB, paid | ~US$1–2.5/month (credit exhausted) | ~US$10/month compute |
| Operational complexity | Low | Moderate: key custody, rotation, no SQL over content | High (second primary) | Very high (SQLite, no roles/RLS) | n/a | Low | Moderate (second project) |

C1 to C3 cannot hold the planning volume at US$0 and are dropped. C4 is the cleanest private
store for files but is new spend. C5 is the cleanest database but is new spend.

Vercel Blob estimate for idk's attachment model (500 people × 6 files × 2 MiB, 30 days, three
downloads each), at the rates seen on Favor's own invoice: storage ~9 GiB ≈ US$0.21; ~3,000 uploads
≈ US$0.02; ~18 GiB blob transfer ≈ US$0.95; Fast Origin Transfer on cache misses up to ≈ US$1.10;
Fast Data Transfer to browsers within the Pro allowance. **About US$1.2 to 2.3 a month**, not
measured, `sin1` regional prices not confirmed.

## 6. Option B: application-level envelope encryption

### What the proof does (`src/adapters/crypto/aes-gcm-envelope.ts`)

- AES-256-GCM, Node `crypto`, a fresh 32-byte data key and nonce for every value.
- The data key is wrapped by the environment's key-encryption key (KEK), named by a key id.
- Both layers authenticate the environment, table, column, owner id and record id; the wrap also
  authenticates the key id. Length-prefixed, so bindings cannot collide.
- Output is a small **header** (version, environment, key id, wrapped key: about 80 bytes) and a
  **body** (nonce, tag, ciphertext: 29 bytes overhead). Rotation rewrites headers only.
- Refusals are typed: `unauthentic` (tampered or wrong binding), `unknown-key`,
  `wrong-environment`, `malformed`. Nothing partial is ever returned.
- Keys load from `IDK_DATA_KEYS`, one JSON value per environment
  (`{ "activeKeyId": "...", "keys": { "<id>": "<base64 of 32 bytes>" } }`); error messages never
  contain key material.
- Tests (`tests/idk-encryption.test.ts`, 9 cases): round trip without plaintext in stored bytes;
  fresh randomness; tamper refusal on header and body; refusal when moved to another owner, record,
  column or table; header/body swap refusal; wrong-environment refusal even with a reused key id,
  and refusal of a relabelled header even if key bytes were wrongly reused; rotation with old-key
  retirement and `unknown-key` for unrotated headers; body unreadable once its header is gone;
  keyring parsing.

### Implementation status (2026-12-10, encryption lane)

Wired, in every environment, from the first deployment. Verified by tests over the real migrations
on PGlite and, for the migrations alone, on a local PostgreSQL 17.12 (`db/check-local.sh`). Not
verified against Supabase: nothing is provisioned.

**What is sealed** (one envelope per value; `key_id` on every row names the oldest key it needs):

| Table | Sealed column (replaces) | Bound to (owner / record) |
|---|---|---|
| `conversations` | `title_enc` (`title`) | owner / conversation |
| `messages` | `body_enc` (`body`), `detail_enc` (`detail`, all of it) | owner / conversation + message |
| `attachments` | `name_enc` (`name`); `bytes_header` (the file's wrapped key; the object store holds only the body) | owner / file |
| `request_drafts` | `title_enc`, `fields_enc`, `unknowns_enc` | owner / draft |
| `gap_receipts` | `question_enc` (`question`), `shared_files_enc` (`shared_files`, the file names) | asker / receipt |
| `gap_cases` | `payload_enc` (`payload`) | asker (the receipt's owner) / case |
| `gap_answers` | `body_enc` (`body`, Marco's answer) | operator / case + answer |

Every binding also names the table and column, so a value copied to another column, row, owner,
parent or environment does not open. A value that does not open is **withheld**: the row is left
out of lists and reads as not found, never shown in part and never a crash.

**Left in clear, on purpose:** `gap_receipts.shared_description` (built from counts only),
`request_drafts.problem` and `destination` (idk's own wording and the template's target),
`attachments.media_type`, `size_bytes`, `kind`, `sha256` (now the digest of the stored ciphertext,
not of the file), all timestamps, statuses and ids, and the metadata tables in the table above
(reading history, stars, helpfulness). `delegated_grants.secret_ref` and
`delegated_grant_starts.verifier_ref` are references into the secret store, not secrets, and
`delegated_grants.display_name` is the connected account's name; none is sealed.

**Migration 0013** is the expand step: it adds the sealed columns and `key_id`, makes the
plaintext columns nullable, drops the title index (a sealed title cannot be indexed), rewrites the
`gap_cases` emptiness checks to cover both forms, grants `idk_app` the two new `gap_cases` columns
it writes, and adds `idk.sealing_policy` with a `sealed_only` trigger on each table that refuses
any non-null plaintext while sealing is required (a CHECK cannot read a policy row, so it is a
trigger; it refuses the superuser too). It turns sealing on, and refuses to run if any plaintext
private row exists (there is none: nothing is deployed). The **contract** step, a later migration,
drops the plaintext columns, the triggers and `idk.refuse_plaintext()`.

**Service:** `src/service/idk/sealing.ts` (the `Sealer`, the bindings) is threaded through Ask
(conversations, messages, drafts, attachments), questions to Bananabot (receipts, cases,
follow-ups), the operator's view and Bananabot's control plane. Bananabot never holds the key:
idk opens a kept payload for the one tool call that reads it. Streaming replies are held in memory
and the whole reply is sealed again at every flush. Owner title search opens the owner's own most
recent 2,000 titles in the application and matches there, titles only. The saved-answer gate is
unchanged (it reads ids and provenance only). `api/idk.ts` builds the cipher from
`IDK_DATA_KEYS`; missing or invalid, idk is not mounted and the log says which, without key
material.

**Deletion and shredding:** deleting a conversation deletes its messages and drafts (their
ciphertext with them), nulls its title, and removes its files. Removing a file, or the 30-day
purge, first nulls `attachments.bytes_header` in its own transaction, then deletes the object:
from that moment any copy of the object, in the store, a cache or a backup, is unreadable, even if
deleting the object itself fails and is retried. A purged row must have no key (CHECK).

**Rotation:** new values use the active key; reads accept every configured key. The `data.rewrap`
batch (`src/service/idk/sealing-rewrap.ts`, run by the internal cron route as `system`) rewraps
the headers of rows whose `key_id` is not active, a row at a time and whole, without decrypting
content or rewriting any body or stored object. Rows that fail (a missing key, a tampered value)
are counted and left as they were.

**Tests** (`tests/idk-sealed-storage.test.ts`, `tests/idk-database.test.ts`,
`tests/idk-application.test.ts`, `tests/idk-encryption.test.ts`): after sending a message with a
file, a draft and an edit, a streamed knowledge answer, a question to Bananabot and Marco's answer,
the superuser's dump of every `idk` table contains none of the private words and every plaintext
column is NULL, while the owner, the operator and Bananabot read everything back through the
service; mid-stream the stored reply is ciphertext that opens to exactly what arrived; a title,
message, payload or file moved to another owner, record or case is withheld (lists stay 200);
plaintext is refused in every private column from every role; rotation reads under both keys,
rewraps without changing any body or object, and then works with the new key alone; a tampered row
fails the rewrap alone; the 30-day purge shreds the key even while the store is down; missing or
invalid `IDK_DATA_KEYS` refuses to mount and never echoes a key.

**Performance** (measured locally, Node 22, Apple silicon): sealing a 4 KB reply takes about 32 µs
and opening it about 15 µs; a title search that opens 2,000 titles takes about 17 ms; sealing a
10 MB file about 6 ms. Each sealed value is about 99 bytes larger than its plaintext. A streamed
reply rewrites the whole sealed body at each flush, so a reply of n pieces writes O(n²) bytes in
total (about 170 KB of writes for a 4,000-character reply in 48-character pieces); coalescing
flushes is a possible later change if the database shows it.

**Remaining gaps:**

- **Not sealed:** Bananabot's own words in `idk.jobs.payload` (a follow-up's text, before it is
  written into the conversation, sealed there) and `idk.steward_outbox.payload` (a Google Chat
  message B3 chose to send, which idk refuses if it carries what a person shared). Both are
  Bananabot's, not the asker's; sealing them needs a decision on whose binding they take.
- **The `system` login** that runs `attachments.purge` and `data.rewrap` (`IDK_DATABASE_SYSTEM_URL`)
  is not provisioned; every `idk` table forces RLS, so it needs a role decision in #61. Until it
  exists those batches answer `batch_failed`, and expiry is still enforced at every read.
- **Key escrow** (who holds the offline copy) is Marco's decision, section 10.
- Metadata stays visible to administrators, as section 6 says: who, when, how many, sizes, and
  reading history's article ids.

### Where the keys live

- One KEK per environment, 32 random bytes, stored in the idk Vercel project as a **Secret**
  variable scoped to that environment only (preview value on Preview, production value on
  Production). Turn on "Separate Production Secret Values". Never in Supabase, never in git.
- An offline escrow copy of each KEK, held by Marco (for example in the organisation's password
  manager), because **losing the KEK loses every encrypted value permanently**, including in
  backups. This is the new risk B introduces to indefinite retention.
- Vercel KMS cannot hold it (signing only). A future provider-neutral KMS would sit behind the same
  port; the interface is already asynchronous for that.

### Integration plan

| Table.column | Today | Under B |
|---|---|---|
| `conversations.title` | `text` | `title_header bytea`, `title_body bytea`; `title` emptied |
| `messages.body`, `messages.detail` | `text`, `jsonb` | sealed `bytea` pairs. `detail` keeps only non-private flags (status codes) in clear if queries need them |
| `request_drafts.title`, `request_drafts.fields` | `text`, `jsonb` | sealed |
| `gap_receipts.question`, `gap_receipts.shared_description`, `gap_cases.payload` | `text`, `jsonb` | sealed; Bananabot's worker holds the same environment KEK only if it must read the payload |
| `attachments.name` | `text` | sealed |
| attachment bytes and derivatives | object store | object holds the body; `attachments.key_header` holds the header |
| `reading_history`, `stars`, `helpfulness` | article ids | clear (metadata). Revisit if Marco wants reading history hidden from administrators too |
| knowledge, revisions, FTS | not private | unchanged |

Migration approach (expand, backfill, contract): add nullable sealed columns; deploy code that
writes both and reads sealed-first; a job backfills existing rows in batches and verifies by
decrypt; a later migration drops the clear columns. Preview has synthetic data only, so it can
start with sealed columns directly. Rotation is a job that rewraps headers whose key id is not
active, then the old KEK is removed after the last backup holding old headers has expired.

Effects on the application:

- **Title search** is `lower(title) LIKE '%q%'` for one owner (`src/service/idk/ask/routes.ts`); the
  btree index cannot serve a leading wildcard anyway. Under B the service loads the owner's live
  conversations' sealed titles, decrypts and filters in memory. At the planning rate (~120
  conversations a year per person) this is small. No blind index: it would leak equality.
- **Streaming replies** currently append with `body = body || $4`. Ciphertext cannot be appended:
  keep the reply in memory and re-seal the whole body at each checkpoint and at the end.
- **Knowledge FTS** is unaffected.
- **Restore** needs the KEKs that were active for every header in the dump; keep retired KEKs in
  escrow until the oldest backup holding them has expired.
- **Size:** about 110 bytes per sealed field and no TOAST compression of ciphertext; budget +10 to
  30% on conversation storage.

What B does not do: hide metadata (who, when, how much), stop deletion or alteration by database
administrators (GCM detects alteration; it cannot prevent loss), or protect against whoever deploys
the application.

## 6a. Two protection modes, and the traced read (founder decision 2026-12-10)

The founder's direction, in order: first "no one should be able to read any encrypted data", then,
told what is technically true, "We are keeping the server key, but tracing any admin reading it for
now. We are creating an internal policy that we are not able to read any message unless necessary.
Device keys are not required, but RECOMMENDED. IF there are device keys, this means that Favor has
zero access. If they lose it, they default to server key." Anthropic retention is disclosed as 30
days (no zero data retention). Both modes are per conversation, chosen when it starts, and fixed.

### Standard (the default)

Option B as section 6 describes, unchanged at rest. What is new is that **every** way anyone at
Favor opens a person's conversation, other than the person's own requests and their own model
turns, goes through one route: `POST /v1/admin/conversations/:ownerId/:id/read`
(`src/service/idk/privacy/traced-read.ts`).

- `operate` only; everyone else signed in gets `404`. A written reason of 10 to 500 characters,
  shown to the person word for word. 20 a day per operator. `no-store`.
- In one transaction as the operator (`idk_worker` with the operator's person id as actor, as the
  operator's view of questions already does): append `idk.privacy_access_log`; a trigger writes the
  `idk.audit_log` row (`privacy.admin-read`, target `owner/conversation`, reason, actor) in the same
  statement. Migration 0018's row policies give that role a conversation's, its messages' and its
  files' rows only in a transaction that has written that trace (`idk.traced()` compares
  `pg_current_xact_id_if_assigned()`), so the order is enforced by the database, not just the code.
  This changes 0005's rule that the worker role has no grant at all on personal tables: it now has
  `SELECT` on the columns the traced read uses of `conversations`, `messages` and `attachments`,
  and only row policies keep it from their rows. Bananabot's own subject is not a person, so it
  sees none and cannot write the trace (tested).
- The transaction commits, and only then does the service decrypt, in memory. Tested by watching
  every decryption: the audit row already exists at each one.
- The person sees every entry under "your privacy" (`GET /v1/me/privacy`): "Favor accessed “title”
  on Dec 10: reason", or "tried to open … locked to your devices, so nothing could be read".
- The procedure and the internal-policy hook are in the runbook ("Reading a person's conversation").

**Honest limit.** Whoever holds `IDK_DATA_KEYS` **and** has direct database access can decrypt
standard content without the trace. The trace binds the application, not a person holding both
secrets. Section 3's table still holds for them; the mitigations are who holds the key and the
database credentials, the monthly review of `privacy.admin-read`, and device protection.

### Device (opt-in, recommended)

Sealed in the browser (`web/src/services/device.ts`). Key: the passkey's WebAuthn PRF output for a
fixed salt, through HKDF-SHA-256 into a non-extractable AES-256-GCM `CryptoKey` held in the tab's
memory. The same passkey, synced by iCloud Keychain or Google Password Manager, gives the same key
on the person's other devices. Each value is bound (additional data) to owner, conversation and
record. The service stores only the browser's ciphertext (`messages.client_sealed`,
`conversations.title_client`) and a passkey's credential id and public key (`idk.device_keys`);
registration and assertion are checked with `node:crypto` and a small CBOR reader (ES256, EdDSA;
attestation not relied on). It has no key and no code path that could open device content.

- **A turn:** the browser sends the conversation so far (opened by it) with the new message, over
  TLS. The service hands it to the model in memory and writes nothing readable: the person's
  message and the reply rows hold no text, the reply streams to the browser, which seals both and
  `PUT`s them back by message id. Stop and retry work by reply id; a retry carries the question and
  history again. Saved-answer provenance (article and revision ids) stays in clear, so a reply
  whose article can no longer be read is withheld, and no ciphertext is handed back for it.
- **The database refuses** a server-sealed body, detail or title in a device conversation, a file
  in one, and any change of mode, for every role including the superuser (constraints and
  triggers in 0018).
- **Leaving device protection is the person's choice, said at the moment:** a request is started
  only when the person takes idk's offer (`POST /v1/conversations/:id/request`); it is then kept
  with standard protection, because it has to be read to be filed. A question to B3 sends what the
  person's browser shows them, and the sheet says it leaves the lock. idk's own notices in a device
  conversation ("Sent to B3.", "B3 came back") are markers with a receipt id, no words.
- **Title search** for device conversations happens in the browser; the service leaves them out of
  `?q=`.
- **Losing the passkey:** its conversations are unreadable forever, shown as "locked on another
  device, or lost" with delete only. Turning the passkey off (disabled, never deleted) makes new
  conversations standard. No recovery, no escrow; the person is told so before turning it on.
- **Not covered:** files (refused in device conversations); metadata (who, when, how many, statuses,
  which device key); and anything in the browser itself: a compromised device, extension or page
  script running as idk while the key is unlocked can read what the person can. Whoever deploys the
  web client could ship code that exfiltrates the key or plaintext; device protection protects
  against database and key holders, not against the code idk serves. Browsers and authenticators
  without PRF cannot turn it on (they are told, and stay standard).

### Both modes

To answer, the message (and the conversation so far) goes to Anthropic's Claude, which may keep API
inputs and outputs up to 30 days, up to 2 years if flagged by trust and safety, longer if the law
requires it (Anthropic's privacy page, updated 2026-07-01, as the founder relayed; not re-read
here). The notice says so wherever it appears (`web/src/data/privacy.ts`).

Tests: `tests/idk-privacy.test.ts` (superuser dump after a device turn has none of the words, the
model got the context, stop and retry by id, every role refused a server-sealed value, no opening
path, locked keys, per-conversation mode, offer, B3, withheld answers, passkey ceremonies, the
traced read's order, its 404s, its trace-in-the-same-transaction rule and its limit),
`web/tests/device.test.ts` (PRF key derivation with a fake authenticator, synced-device and
wrong-passkey cases, binding and tamper refusal, locked and opened conversations, context limits),
and the privacy journeys in `web/e2e/journeys.mjs` with Chrome's virtual authenticator (`hasPrf`).

## 7. Recommendation

### Preview

- Database: `idk` schema in `shared-apps-favor-church` (accepted), roles per ADR 0019, B on.
  Synthetic data only.
- Attachments: a private Supabase Storage bucket `idk-preview`, encrypted bodies, reached only with
  an S3 **session token** for a dedicated Supabase Auth user whose `storage.objects` policy allows
  that bucket only, and only after section 9.1 proves no existing policy lets `authenticated` reach
  other buckets or lets other apps' users reach this one. If that proof fails, keep attachments off
  in preview. Never give idk the service-role, secret or S3 access keys. US$0.
- Alternative needing approval: Vercel Blob private store `idk-preview-attachments` in `sin1`,
  connected to the idk project only, OIDC, `ttlDays` 30. About US$1 to 2 a month at full planning
  volume, much less in preview.

### Production (for Marco's decision)

| Choice | Additional cost | Who can read content | Main risk |
|---|---|---|---|
| **P1 (recommended within budget):** `idk_prod` schema in the shared project, separate roles and KEK, B on; files in a private `idk-prod` bucket via session token, encrypted | US$0 until disk grows | Vercel Owner/Member of idk only | Shared 8 GB disk, pool and whole-project restore with five apps |
| P2: dedicated Supabase project for idk production, B on | ≈ US$10/month compute (Micro), plus disk past 8 GB | Same, and no other app's credentials reach it | Spending approval |
| P1 + Vercel Blob for files | ≈ US$1–2.5/month | Same as P1 | Spending approval |

Prerequisites before any real person's data, whichever is chosen: the vote app's `VITE_` exposure
checked and closed by its owner; the three readable credential sets rotated and reconnected as
Secret; the `idk` schema confirmed not exposed through the Data API; KEK escrow in place; the
capacity decision below.

## 8. What threatens indefinite retention

| Threat | Effect | Mitigation and notice |
|---|---|---|
| Shared 8 GB disk | idk alone reaches ~3.5–4.2 GiB in year one and ~6.5–7.5 GiB by the end of year two; other apps' share unknown | Measure all five apps now. Alert at 60% of 8 GB. Tell Marco before 80% |
| Disk autoscaling | Past 90% the disk grows 50% and bills US$0.125/GB-month: unauthorized spend | Decide in advance: allow growth (new spend) or archive |
| Spend cap on | Growth blocked; at 95% the whole project, all six apps, goes read-only | Find out whether the cap is on (unknown) |
| Micro compute (1 GB RAM, 200 pooler clients, 10 GB recommended max) | Latency and connection pressure as history grows | Measure in the synthetic pilot |
| KEK loss | Every encrypted value unrecoverable | Escrow; rotation never deletes a key still needed by a backup |
| Whole-project restore by another app's owner | idk rolled back, possibly resurrecting deleted content | Runbook rule: never restore the project for idk; other app owners must tell Marco first |
| Free-tier fallbacks (Neon, Turso, Upstash) | Too small; writes fail at the limit | Not used for history |

Attachments: 9 GiB steady state against 100 GB of shared Supabase Storage is comfortable if the
other apps' use is modest (unknown). Attachment limits never shorten the 30 days silently.

## 9. Sections for the coordinated issues

### 9.1 #61 provisioning checklist: isolation proofs to run (preview, synthetic data)

Read back first (owner of `shared-apps-favor-church`), and record in
`docs/preflight/evidence-matrix.md`:

1. Disk used and free, database size per schema, Postgres version, pooler mode, spend-cap state,
   backup schedule and retention, PITR off or on, Storage bytes used, egress this cycle.
2. `SELECT nspname FROM pg_namespace` and `SELECT rolname FROM pg_roles`: no `idk*` schema or role
   collides.
3. Data API exposed schemas (`pgrst.db_schemas` / dashboard API settings): `idk` and `idk_prod`
   must not be listed.
4. Every policy on `storage.objects` and `storage.buckets`
   (`SELECT * FROM pg_policies WHERE schemaname = 'storage'`): record any policy granting
   `authenticated` or `anon` without a bucket condition. Any such policy blocks the session-token
   design until fixed by its app's owner.
5. Supabase organisation members and their roles; who can use Vercel SSO into the dashboard.

Then prove, with synthetic rows only:

6. As `idk_app` and `idk_worker`: `SELECT` on another app's table fails; `SET ROLE postgres`,
   `SET ROLE service_role` and `SET ROLE authenticated` fail; `pg_read_all_data` not granted;
   `CREATE` on `public` refused.
7. As `idk_app` without `idk.actor_id` set: zero rows from every private table; with actor A,
   none of actor B's rows; `UPDATE … SET owner_id` refused by policy.
8. As `anon` and `authenticated` (through the Data API with the publishable key): `idk` invisible.
9. Storage session token for the idk storage user: can put/get/delete in `idk-preview` only;
   listing or reading another bucket fails; another app's signed-in user cannot read `idk-preview`.
10. Encryption on: a synthetic message read directly as `postgres` (operator login) shows only
    ciphertext; the application refuses a row whose `owner_id` was changed by hand.
11. A production-key ciphertext copied into preview is refused (`wrong-environment`).
12. Preview and production: different roles, passwords, KEKs, buckets and cron secrets; prove by
    attempting each preview credential against the production schema and bucket.

Missing access to report, not work around: the owner login for `shared-apps-favor-church`'s
dashboard (this session has none), and the vote app owner for the `VITE_` check.

### 9.2 #66 backup and restore plan, consistent with this recommendation

- **Supabase daily backups** (7 days, whole project, physical) are disaster recovery for all apps
  together and are never used to recover idk alone. They contain idk rows (ciphertext under B) and
  attachment headers; they do not contain Storage objects.
- **idk logical dump**, nightly, `pg_dump --schema=idk --format=custom` from the system login, then
  the file itself encrypted with a separate backup key (same envelope scheme, binding
  `backups/<environment>/<date>`), stored in a private bucket `idk-backups-<environment>`. Keep 7
  nightly dumps (the 14-day candidate from the runbook is fine for preview; for production 7 keeps
  Storage use near 7 × dump size, about 25 GiB in year one, inside the 100 GB). This is a retention
  window for **backups**, not for anyone's history.
- **Restore** into a scratch schema on a disposable database, then copy back selected tables. RPO
  ≤ 24 h, RTO unknown until the drill measures it on synthetic data; record both.
- **User deletions persist across restore.** Keep an append-only `deletion_ledger` (record ids and
  times, no content). Restores never overwrite the live ledger: after restoring into scratch, apply
  every ledger entry newer than the dump, then copy back. A whole-project restore by Supabase rolls
  the ledger back too; deletions in that window must be re-applied from the application's own
  audit log, which is why such a restore needs Marco.
- **30-day attachments, derivatives and backups.** Purge deletes the original and every
  `attachment_objects` derivative, verifies absence, and nulls `attachments.key_header`. Bytes never
  enter dumps or Supabase backups; headers do, so an expired file's ciphertext is unreadable from
  day 30 and its header disappears from backups by day 30 + 7 (Supabase) and from dumps by day
  30 + dump retention. Any extracted text kept for a turn is sealed and expires with the file.
- **Deletion window to state to people:** a deleted conversation or cleared history is gone from
  the application at once and from encrypted backups within 7 days (Supabase) or the dump retention,
  whichever is longer.

### 9.3 #67 Sol's commit 2fc644b

`git cat-file` fails in this clone, GitHub returns "No commit found for SHA: 2fc644b", and
`/Users/marco/idk.favor.church-foundations` does not exist on this machine. The fresh readback in
section 2 supersedes it and adds what the earlier inventory could not have had: Blob stores, the
five-project credential spread, the exhausted Vercel credit and the KMS capability. Recommend
closing #67 as superseded unless Sol's inventory recorded something section 2 does not.

## 10. Questions only Marco can answer

1. **Production storage:** P1 (shared project, `idk_prod`, option B, US$0) or P2 (dedicated
   Supabase project, about US$10 a month)?
2. **Spending:** may idk use any metered storage at all (Vercel Blob, about US$1 to 2.5 a month), or
   must files stay in Supabase Storage behind the session-token proof?
3. **Capacity:** when the shared disk approaches its limit, may it grow (US$0.125/GB-month), or
   should idk move to its own project at that point?
4. **Key custody:** who holds the offline escrow of each environment's key?
5. **Shared Owner login:** who, and which automations, may hold `rico-favor`'s Vercel credentials,
   given that they can read every credential and deploy any code?
6. **Other apps' credentials** (not idk's to change): ask the owners of vote, lab and found to check
   the `VITE_` exposure, rotate, and reconnect as Secret without Development.

### Follow-up check of the vote app's public bundle (2026-12-10, integration owner)

Fetched the public production page `https://vote.favor.church/`, its entry script and the one
script it references (two files), decoded every JWT found and printed only their `role` claims and
whether any secret-key or database-password pattern appeared. Nothing was stored. Result: two
`anon` tokens (public by design), **no `service_role` token, no `sb_secret_` key, no Postgres
URL with a password.** So there is no evidence that the shared project's admin credentials are
served to browsers today. The remaining risk is hygiene, not a live leak: five projects hold the
shared project's admin credentials, three of them in a scope that cannot be a write-only Secret,
and any build that starts referencing a `VITE_` name would publish it. Only the entry path was
checked, not every route or past deployment.
