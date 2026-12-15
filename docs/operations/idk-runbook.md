# idk runbook

How idk is deployed, switched off, rolled back, backed up and recovered. ADR 0019 is the
architecture; `AGENTS.md` deploy facts are the current truth and win over this file if they differ.
Every step names who may do it. Nothing here authorizes production activation, live model calls,
live filing or messaging: those are separate gates (see "Gates").

## Environments

| | Preview | Production |
|---|---|---|
| Address | `idk-preview.favor.church` (proposed; DNS at Cloudflare) | `idk.favor.church` (proposed) |
| Vercel | Protected (Vercel sign-in) until Rock sign-in is verified | Not created |
| Database | `idk` schema in `shared-apps-favor-church`, synthetic data only | Same project, separate schema `idk_prod` or a later decision; never shared rows with preview |
| Model | `RI_MODEL_CALLS=mock` | `mock` until the founder activates `live` |
| Filing | `IDK_FILING=disabled`, or the Basecamp sandbox project only | `disabled` until authorized |
| Steward delivery | `IDK_STEWARD_DELIVERY=disabled` | `disabled` until authorized |

Preview and production never share credentials, schemas, buckets, cron secrets or worker keys.

## Configuration (names only; values live in Vercel, never in git)

`RI_ENVIRONMENT`, `RI_MODEL_CALLS`, `IDK_DATABASE_APP_URL`, `IDK_DATABASE_WORKER_URL`,
`IDK_DATABASE_SYSTEM_URL`, `IDK_DATA_KEYS` (Secret, see "Keys for private content"),
`IDK_CRON_SECRET`, `IDK_WORKER_PUBLIC_KEY`, `IDK_FILING`,
`IDK_STEWARD_DELIVERY`, Auth0 client settings from PR 43 (see `.env.example`), and the object
store binding once chosen. Delegated Basecamp connection also requires `BASECAMP_CLIENT_ID`,
`BASECAMP_CLIENT_SECRET`, `BASECAMP_ACCOUNT_ID`, `BASECAMP_REDIRECT_URI`, and `BASECAMP_USER_AGENT`.
The redirect URI must be `<serviceOrigin>/v1/connections/basecamp/callback` and match the provider
registration. `IDK_DATABASE_MIGRATOR_URL` is never set on Vercel.

### Rock access map

Rock-security owns the mapping and publishes each environment's Defined Type and active values.
After that lane verifies its fixed Guid and the required least-privilege GET permissions, an approved
operator may set `IDK_ROCK_ACCESS_MAP_GUID` for that environment only. Missing or unreadable map:
no grantable capabilities, with a log message; signed-in and Ask Rock policies remain separate.
Apply migration 0020 only under the normal migration gate; it retains historical rows but revokes
runtime reads. The map reader and extra Rock permissions have not yet been verified live. Map cache
is up to five minutes plus an existing per-person decision cache of up to one minute.

### Existing contribution jobs

Before an authorized migration to access v2, stop accepting new contributions and drain any
`knowledge.contribution` jobs with the old runtime. Confirm no queued or running jobs of that
kind and no legacy `checking` contributions remain before switching runtimes. Back up first and
follow the normal migration gate; this is not authorization to run it. The v2 runtime has no
handler for that job. Legacy `checking` rows have no captured `view_scope`, so v2 refuses to
publish them rather than invent permissions. If any remain after migration, keep activation
paused: have Bananabot return each through the steward suggestion route so the proposer can
resubmit, and arrange an approved, audited retirement of the obsolete jobs. Do not fabricate
scope or silently discard proposals.

## Keys for private content

Conversations, messages, request drafts, questions sent to B3, operator answers, file names and
file bytes are sealed in the application before they reach the database or the object store
(privacy audit option B, migration 0013). The key that makes them readable lives only in Vercel,
as `IDK_DATA_KEYS`, one value per environment. **Without it idk does not mount.**

Format (never paste a real value anywhere but Vercel and the escrow):

```json
{ "activeKeyId": "preview-2026a", "keys": { "preview-2026a": "<base64 of 32 random bytes>" } }
```

**Generate** (Marco, or a Vercel Owner he names; on a trusted machine, never in a shared shell
history): `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Key
ids are lowercase letters, digits and hyphens, and name the environment and when:
`preview-2026a`, `production-2027a`. Preview and production never share a key or a key id.

**Store:** in the idk Vercel project as a **Secret** (write-only) variable scoped to one
environment; turn on "Separate Production Secret Values". Never in Supabase, git, an issue, a pull
request or chat.

**Escrow:** the same JSON goes, the moment it is generated, to the offline escrow Marco chooses (for
example the organisation's password manager, owner-only). Record in the escrow the date and which
key ids are in it.

**Losing it is permanent.** Every sealed value in that environment, including every backup and
dump, becomes unreadable for good. There is no recovery path, by design: that is what keeps
Supabase's administrators out. Rotating does not help a lost key; only the escrow does.

**Rotate** (yearly, or at once if a key may have leaked):

1. Generate a new key. Add it to `IDK_DATA_KEYS` with the old one still listed, and make the new
   one `activeKeyId`. Update the escrow first, then Vercel. Redeploy.
2. New writes now use the new key; everything still reads under either.
3. Run `POST /internal/jobs/run?kind=data.rewrap` (cron secret) until every count in
   `result.remaining` is 0. It rewraps each value's small header; it never decrypts content and
   never rewrites a stored file. `failed` above 0 means a value whose key is not listed, or one that
   was tampered with: find it (`SELECT ... WHERE key_id = '<old id>'`) before going on.
4. Keep the old key listed, and in escrow, until the oldest backup or dump that holds headers
   wrapped by it has expired (Supabase 7 days, idk dumps 14 days). Then remove it from Vercel and
   redeploy. Keep it in escrow until then too.

If a key leaked, also treat it as an incident (below): whoever has it and a copy of the database
can read what it wrapped until rotation and the backup window are both done.

**Restore** needs the keys that were active for every header in the dump. A dump restored without
them restores ciphertext that nobody can read. Keep retired keys in escrow at least as long as the
dumps they could open.

**Sealing is required** (`idk.sealing_policy.required = true`, set by 0013). The database refuses
plaintext in any private column, from any role. Turning it off is an incident, done only by the
migrator with a reason in the row.

## Reading a person's conversation (the traced read)

Founder decision 2026-12-10: Favor keeps the server key for standard conversations, and the
internal policy is that **nobody at Favor reads a person's conversation unless it is necessary**.
When it is, it is done one way only, and the person sees it.

1. **Is it necessary?** A safeguarding concern, a legal obligation, or the person asking for help
   with that conversation. Curiosity, debugging and "checking how idk answered" are not reasons:
   use synthetic data. If unsure, ask Marco first. The internal policy document that defines
   "necessary" is Marco's to write; until it exists, Marco's say-so in writing is the bar.
2. **Who:** a person with `operate`, signed in as themselves. Never a shared login, never a script
   with someone else's session.
3. **Write the reason first, for the person.** 10 to 500 characters. It is shown to them word for
   word ("Favor accessed “…” on Dec 10: <reason>"). Say why, never what is in the conversation, and
   no other person's name.
4. `POST /v1/admin/conversations/<owner person id>/<conversation id>/read` with
   `{ "reason": "…" }` from the operator's own signed-in session. The service writes the person's
   access log and the `privacy.admin-read` audit row (actor, target, reason) in the same transaction,
   before the database will give the operator path any ciphertext, and decrypts only after that
   commits. The answer is not cached; do not save it, paste it or forward it. Read only what the
   reason needs.
5. A device-protected conversation answers `409 device_protected`: idk holds nothing it can open,
   and the attempt is still in the person's log. There is no way around this, by design.
6. Limit: 20 traced reads per operator per 24 hours (`429`). Needing more is an incident: stop and
   tell Marco.
7. **Review:** `SELECT occurred_at, actor_id, target_id, detail->>'reason' FROM idk.audit_log WHERE
   action = 'privacy.admin-read' ORDER BY occurred_at DESC;` Marco reviews this monthly.

**Honest limit.** The trace binds the application. Someone who holds `IDK_DATA_KEYS` **and** has
direct database access (the shared project's `postgres` login, a dump) can decrypt standard content
without going through it, and nothing would appear in the person's log. That is why the key is a
write-only Vercel Secret with an escrow only Marco holds, why database credentials are kept to the
fewest people, and why device protection exists. Doing so outside the traced read is a breach of
the internal policy and an incident.

## Device protection (operations)

Device-protected conversations are sealed in the browser with a key from the person's passkey
(WebAuthn PRF). The service stores ciphertext it cannot open, the passkey's credential id and public
key, and nothing else. Consequences for operators:

- **No recovery.** A person who loses every device holding their passkey loses those conversations.
  There is no escrow, no reset and no support path; do not promise one. They can turn the passkey
  off under "your privacy" (it is disabled, never deleted), delete the locked conversations, and
  carry on with standard protection.
- **Backups and dumps** hold only ciphertext for these conversations; restoring them changes nothing.
- **Key rotation** (`data.rewrap`) does not touch them; they carry no environment key.
- A request started from a device-protected conversation, and a question sent from one to B3, are
  standard-protected by the person's choice (the screen tells them at that moment).

## Deploy

1. `pnpm install --frozen-lockfile && pnpm run check` and the `web/` check, locally. Paste output
   in the pull request. Actions is disabled, so there is no CI.
2. Migrations first, forward only: `IDK_DATABASE_MIGRATOR_URL=... pnpm run db:migrate --dry-run`,
   read the list, then run it. A migration must be compatible with the code already deployed
   (expand, deploy, then contract in a later migration).
3. Vercel blocks deployments whose commit author is not on the team. A team member starts the
   deployment of the exact commit (`vercel deploy` from the repo root, never `--prod` for preview).
4. Verify: `GET /health` returns `status`, `environment`, `modelMode` only; `GET /v1/me` signed out
   is `401 signed_out` with no other data; one synthetic sign-in reaches `/v1/me`.

## Model key and live answers

Marco's screen: **Model** in the sidebar (operators only), or `/knowledge/model`. Everything below
is done there. Nobody else, and no agent, ever sees the key.

**One-time, per deployment** (a Tech person with Vercel access, once, to let the screen go live;
until then it saves the key but cannot turn live answers on, and says so):

| Variable | Value |
|---|---|
| `RI_MODEL_CALLS` | `enabled` (was `mock`) |
| `RI_MODEL_ALLOWLIST` | `claude-sonnet-5-5` |
| `RI_MODEL_EFFORT` | `medium` |
| `RI_MODEL_MONTHLY_LIMIT_USD` | `120` |
| `RI_MODEL_BILLING_RESET_DAY` | `23` |

Live startup requires Vercel's Preview runtime signals (`VERCEL`, `VERCEL_ENV`, `VERCEL_REGION`)
and `RI_ENVIRONMENT=deployed-preview`. Local development, CI, Vercel CLI dev and production cannot
use the stored key for live calls. The startup log names invalid settings, not their values.
Leave `RI_CLAUDE_CREDENTIAL`, Anthropic credential/federation variables, and
`ANTHROPIC_CUSTOM_HEADERS` unset. The stored key is the only credential source.
`RI_USAGE_LEDGER_ARMED` is not needed: the switch arms the Postgres ledger.

- **Set the key.** Paste Anthropic's API key into "the key" and press save. The field empties; the
  key is never shown again, to anyone. It is sealed with `IDK_DATA_KEYS` before it is stored.
- **Turn live answers on.** Check spend and the workspace limit in Anthropic's console, then press
  the switch and confirm. New paid calls reserve against the US$120 budget. The page shows settled
  and reserved spend and the reset date (the 23rd, UTC). The vendor limit is authoritative: the
  settled cost can exceed a reservation.
- **Turn them off.** Press the switch. New answers use the mock on every instance. A paid call
  already admitted can finish. The key stays stored.
- **Rotate.** Paste the new key and save. It is used from the next call on every instance (nothing
  is cached). Then revoke the old key in Anthropic's console.
- **Clear.** "clear the key" forgets it and turns live answers off with it.
- **idk stopped itself.** If a call's spend could not be recorded, idk engages the `model-calls`
  switch and refuses model answers, mock or live. The page shows "Stopped" and since when. Check
  spend in Anthropic's console, then turn live answers on again to release it.
- **A wrong or revoked key** is not caught on save (idk never calls Anthropic to test it). An Ask
  turn fails without showing the vendor's error text. Check your key in Anthropic's console and
  save a replacement.
- **Rotating `IDK_DATA_KEYS`:** `data.rewrap` moves the stored model key like every other sealed value.
  If an old environment key is retired before that, the stored key will not open and turns that
  need it will fail. Re-enter the model key using the currently active environment key.
- **Who did what:** `idk.audit_log`, `action LIKE 'model.%'`. It records who and when, never the key.
- **Emergency off without the screen:** the SQL under "Kill switches". An engaged `model-calls` row
  refuses every turn (stronger than the screen's off, which falls back to the mock).

## Organisation usage key

Only an operator can save or clear the separate Anthropic Admin API key on Model. It is sealed under
`IDK_DATA_KEYS`, kept separately from the Messages key, never returned, and key changes are audited.
The staff meter uses only a percentage and reset; it never displays the limit or amount to non-operators.
The admin API reports cost before credits and can lag by 4–24 hours; it cannot prove remaining credit.
A provider billing stop is cleared on Model only after an operator checks the provider. A spend-failure
latch is different: it stays stopped until an operator investigates and re-arms live answers.

**Credential privilege warning:** Anthropic's documentation says Claude Console Admin API keys have no
selectable scopes and can manage the organisation; they are not read-only. This implementation makes
read requests only, but cannot constrain the key itself. Enterprise scoped analytics keys are a different
credential format and are not accepted by this screen. Do not describe the Console key as read-only;
assess and approve its privilege before creating one. Reference: [Admin API keys and tokens](https://platform.claude.com/docs/en/manage-claude/admin-api-keys).

If approved, a Console organisation administrator creates an expiring key under Console **Admin keys**
settings, and the authorized operator enters it directly in idk's Model screen; never paste it into a
chat, issue, terminal, log or repository. Rotate by creating a replacement, saving it in Model, checking
a later usage update, then revoking the old key in the Console. Clear with **clear admin key** and
revoke it at the provider. Clearing it does not change the Messages key or live-answer switch. With no
admin key, the meter falls back to idk's ledger. If the provider is unavailable the last valid reading
stays visible with its update time; no usage fetch blocks a model answer. A legacy daily-cost fallback
cannot represent non-midnight UTC reset boundaries and is refused rather than shown as exact.

## Kill switches

Rows in `idk.kill_switches`, read by every instance on every decision. Engage with the migrator or
an operator login:

```sql
INSERT INTO idk.kill_switches (name, engaged, reason, set_by, set_at)
VALUES ('model-calls', true, 'why', 'who', now())
ON CONFLICT (name) DO UPDATE SET engaged = excluded.engaged, reason = excluded.reason,
  set_by = excluded.set_by, set_at = excluded.set_at;
```

| Name | Stops |
|---|---|
| `model-calls` | Ask model calls. Also tripped automatically when the spend ledger cannot record. Absent means live answers are off; armed plus a stored key and an eligible deployment means on; engaged means stopped. The Model screen arms and disarms it for an operator. Bananabot does not use this credential or ledger |
| `filing` | Every Basecamp filing; drafts stay editable, nothing is sent |
| `knowledge-publish` | Every publication and rollback, by anyone |
| `steward` | Bananabot's control plane: no leases, no writes |
| `steward-delivery` | Outbox delivery to Google Chat and Basecamp |
| `gap-intake` | New questions to Bananabot (receipts and withdrawals still work) |

Release by setting `engaged = false` with a reason. Every change is visible in the row.

## Roll back

- **Code:** promote the previous Vercel deployment (Vercel dashboard, Deployments, Promote or
  Instant Rollback). Migrations are forward-compatible, so old code runs on the new schema.
- **A bad publication:** Bananabot or an operator publishes a rollback (a new version carrying the
  earlier text with a reason). History is never erased.
- **A bad migration:** write the fixing migration. Never edit an applied one. If data was damaged,
  restore the affected tables from the logical dump (below) into a scratch schema and copy back.

## Back up and restore

The Supabase project's daily backups cover every app in `shared-apps-favor-church`; restoring
them would roll back the other apps too. **Never** restore the project to recover idk.

- Nightly logical dump of the `idk` schema: `pg_dump --schema=idk --format=custom` from the system
  login, stored in idk's own private bucket for 14 days. Attachment bytes are not in it; they
  expire in 30 days and are not restored.
- Restore drill (before production, then quarterly): restore the latest dump into a scratch schema
  on a disposable database, run `tests/` against it, record the time taken (RTO) and the dump age
  (RPO) in the evidence matrix in the private repository (`favorchurch/b3-private`, `idk/preflight/evidence-matrix.md`). Unmeasured is reported as unknown.
- Deletion: a person's deleted conversation, cleared history or expired file stays in dumps for up
  to 14 days and in Supabase's own backups for their retention, as ciphertext. This is a documented
  limitation. An expired or removed file's key is destroyed at once, so its bytes are unreadable
  everywhere from that moment.
- A dump is only as readable as the keys kept for it: see "Keys for private content".

## Retention jobs

Cron calls `POST /internal/jobs/run?kind=attachments.purge` every 10 minutes. It first destroys each
due file's key (`attachments.bytes_header`), then deletes the object and records the verified
cleanup; a store outage leaves the object for the next run but the key is already gone. Expiry is
enforced at every read regardless of the job. Both this and `data.rewrap` run as the system login
(`IDK_DATABASE_SYSTEM_URL`), which is not provisioned yet (#61); until then they answer
`batch_failed`. Purge lag over 1 hour pages the operator; over 24 hours is a
retention incident. Conversations and reading history are kept until the person removes them.

## Capacity and cost

Measure weekly, alert per Sol's thresholds (`docs/architecture/idk-infrastructure.md`): database
size of the whole shared project (8 GB plan disk), idk schema size, connections, attachment bytes,
Ask spend against US$120 a month resetting on the 23rd, Bananabot spend separately. Tell Marco
before any limit threatens retention or another app.

## Incidents

1. Engage the narrowest kill switch that stops harm.
2. Record what was seen, when, and by whom in the incident note under `idk/handovers/` in the private repository `favorchurch/b3-private`.
3. Prompt injection or an unauthorized action by Bananabot: engage `steward`, roll back affected
   publications, revoke the worker key, read `idk.audit_log` and `idk.publication_audit` for the
   window.
4. Suspected data exposure: engage the relevant switch, preserve logs, tell Marco the same day.

## Gates (each needs the founder's recorded authorization)

Production project and DNS; `RI_MODEL_CALLS=enabled` in any environment (the Model screen cannot turn live answers on without it); live Basecamp filing as
real people; Google Chat delivery; Bananabot's credentials and its production worker; new Rock
grants; any new recurring charge.
