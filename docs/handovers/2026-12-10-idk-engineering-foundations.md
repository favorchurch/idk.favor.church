# Opus handoff: idk engineering foundations

**Design 2 baseline:** `b1c491ba10e5601ab16e69d70ca7ba821e60f93d`,
verified against GitHub [Design 2](https://github.com/favorchurch/idk.favor.church/pull/50).
**Branch:** `engineering/idk-foundations`. Local worktree:
`/Users/marco/idk.favor.church-foundations`. Check the draft PR for the
pinned HEAD and latest review. The narrow engineering diff is
`git diff b1c491ba10e5601ab16e69d70ca7ba821e60f93d..engineering/idk-foundations`.
PRs must target `main`, so that PR shows inherited Design 2 commits until
reconciled. **Do not squash or merge it as-is.** After the gold stamp and
Fable's disposition of Design 2, create an integration worktree at the
authorized design/base and cherry-pick the engineering-only commit(s)
above the pin. Re-request review on the reconciled head and base.

## Evidence and review boundaries

- [Umbrella planning](https://github.com/favorchurch/idk.favor.church/issues/44),
  [Design 1](https://github.com/favorchurch/idk.favor.church/pull/46) (merged)
  and [Design 2 handoff](2026-12-10-idk-personal-redesign-handover.md)
  explain the prototype history. Founder decisions for this build are in
  [ADR 0018](../adr/0018-idk-autonomy-personal-data-and-intake.md). No
  prototype, `DESIGN.md`, `PRODUCT.md`, B3 assets or runtime routes edited.
- Favor Review restoration is independently verified: [published
  review](https://github.com/favorchurch/idk.favor.church/pull/50#pullrequestreview-6273112160)
  `fr-efdd3031` reviewed Design 2 at the exact pin on base
  `8d9fa5354cb6b4e29603e2088d679e67431a6139`. It requested changes for a
  stale mock turn overwriting a locked request, asynchronous stale mock
  publication, and missing fragment navigation behavior. These are not
  silently waived or repaired on the engineering branch. Carry them to the
  Fable/Opus reconciliation. The new publication contract has a generation
  fence and the request pipeline is unmodified; that does not fix the mock.
- The [Favor Review skill](https://github.com/favorchurch/favor-skills/tree/main/favor-review)
  and [usage](https://github.com/favorchurch/favor-review/blob/main/docs/USAGE.md)
  require the default `/review` and matching HEAD/base. The draft PR records
  status and findings. No substitute review, merge authorization or CI.
  [Review fr-f8d2a7f1](https://github.com/favorchurch/idk.favor.church/pull/51#pullrequestreview-6273590446)
  identified that the inherited prototype exposes saved answers after source
  revocation and omits the filing dialog description. The engineering layer
  now rechecks saved reply provenance and searches titles only. The prototype
  still needs both fixes, including screen-reader validation of the exact
  confirmation destination, identity and files.
- No live model, Basecamp, Google Chat or Rock call. Canonical `rock-favor`
  routing and repo docs read; no live keys needed. Claude API reference skill
  was not available in this harness; no model gateway changes or provider
  experiments. Account inventory for Supabase/Neon/Vercel was not established.
  See [infrastructure evidence and thresholds](../architecture/idk-infrastructure.md).

## What exists

| Implemented offline | Scaffolded (no live wiring) | Deferred |
|---|---|---|
| Separate principal types/actions, fail-closed authority helper, owner-gated conversation reads and title-only search, saved reply provenance gates, default-off preference | Session and worker credential ports, personal library/write schema | Real Auth0 integration, current Rock grants, per-request authorization, revocation SLO, privacy and deletion workflow, embed |
| Published revision read and Ask retrieval, exact-key filtered search boundary, draft insert and generation/freshness-gated publish/recover with mock audit | Postgres tables, FTS index, taxonomy, provenance, endorsements and revision history, eligibility receipt contract | Real FTS/audience join, immutable DB role policies, validation/update pipeline, source disclosures, UI block vocabulary, slug aliases |
| Owned attachment reservations and mock download checks, absolute expiry and verified purge orchestration | Private object, quarantine/scanner and manifest interfaces | Streaming transport, malware scanner, provider deletion/backups evidence, model access to files (off) |
| Gap selection/screened preview, owner opt-in and deduplicated receipts | Outcome contract, job schema, disabled Chat/Basecamp adapters | Real screening, status and link readbacks, approved delivery destinations, consent withdrawal and retention |
| Evidence is untrusted data with source policy checks; sanitized B3 activity emission/projection against mock ports | Durable work/lease/validation/audit/outbox schema and service contracts; scoped repo/release and operating model | Live connector/scheduler, duplicate/contradiction checks, health and spend instrumentation, activity job binding and UI, autonomous runtime/credentials |
| Existing Request Intelligence and local regression tests untouched | Reuse plan for open backend PR #43 | Runtime composition, actual Basecamp delegated filing, real notifications/Launchpad OAuth and live model approval |

The schema is proposed and was applied only to disposable synthetic local
Postgres; no runtime roles or production data. Migrations and the check
script are under [db/](../../db/). Contract tests use mocks. Read the
[evidence matrix](../preflight/evidence-matrix.md) and PR output for checks.

## PR #43 reconciliation (do not replace it)

Inspected [Ask Rock backend](https://github.com/favorchurch/idk.favor.church/pull/43)
at `b6cd6d04fdf6bb7755961bf80f153617c1469c35`: open and reporting conflicts
against its base at discovery. Its wire contract,
`src/service/ask-rock/`, session and identity adapters, Upstash conditional
write/usage ledger and [handoff](https://github.com/favorchurch/idk.favor.church/blob/b6cd6d04fdf6bb7755961bf80f153617c1469c35/docs/handovers/2026-12-03-ask-rock-upstash-preview.md)
remain the reuse target. Not merged or tested here.

1. Preserve Claude Sonnet behind the model gateway, structural template
   drift validation, field provenance and explicit confirmation attested
   by the same requester with verified destination and exact content
   fingerprint. Keep the current Ask Artifacts/SSE contract; extend
   narrowly for questions, persistent history, abort/stop, retries and
   attachment status after design integration. No receipts synthesized by the UI.
2. Reuse first-party Auth0 code/PKCE/session work. The existing internal Rock
   View admission is an Ask-specific policy, not general knowledge grants.
   [rock-auth0 #143](https://github.com/favorchurch/rock-auth0/pull/143) is
   now merged (the Ask preview host source mapping only); idk client/callbacks
   and validity still need readback, and
   [rock-pages #1233](https://github.com/favorchurch/rock-pages/pull/1233)
   remains open. No live target verified.
3. Reuse the request provider port, template registry/validation, OAuth
   delegation design and fencing intent before any filing adapter.
   Carry cross-instance atomic fencing to the selected durable store for
   draft, turn and replay state. Preserve idempotent confirmed fingerprint
   and authoritative Basecamp record verification. After a timeout, a
   negative lookup is **not** proof the earlier write won't arrive; block
   reopening/refiling until authoritative final reconciliation or enforce
   stable dedupe across edits at the destination. No filer is implemented
   by PR #43. A separate authorized steward work item never uses a user grant.
4. Keep the spend guard and ledger semantics. The reviewed ledger-failure
   latch is instance-local and remains a live-use blocker, along with
   verified credentials, plans and budgets. Do not use ephemeral Redis as a
   durable spending fence. Preserve notification event derivation,
   preferences and delivery dedupe; wiring live routing is not authorized.

## Integration sequence and suggested responsibilities (no assignments)

1. **Opus + Fable after gold:** reconcile the bases; map screens to contracts.
   The sidebar uses per-owner search and messages; Knowledge resolves star,
   bookmark/resume and contribution IDs under current visibility; provenance
   displays separate written/checked/stamped claims. Gap intake renders the
   redacted preview receipt flow. The composer gets attachment state/deadlines,
   not keys. Request artifact stays locked while filing; show only verified
   success. Keep Astra's exact B3 payload, reduced-motion host and isolated
   lifecycle. Fold stable block IDs into the final rendering vocabulary.
2. **Identity/security + database owner:** verify environment-bound session,
   approved Rock grants, no bypass roles, join/rank order, atomic publication
   source and generation checks, distinct actor credentials, pooler/backup
   plan and revocation/outage drills. Integrate schema and preview-safe store.
3. **Storage/application lane:** synthetic private bucket and scanner
   adapters, deletion manifest reconciliation, expiration/download races and
   restore drills. Implement personal writes and library projection; scope
   candidate records, consent audit, redaction and follow-up permissions.
4. **Request and deployment lane:** land reconciled PR #43 logic behind
   default-off gates, without deploying live usage. Verify OAuth, uncertain
   filing receipts, replay and spend coordination before requesting activation.
5. **Steward operations lane:** coordinate onboarding separately with Marco;
   build registered source adapters, independent validator, worker runner, job
   fencing, budget, B3 activity and exceptional/failure drills. Set genuine
   rollback and per-capability kill switches; measure costs, validate scope,
   then request preview authorization.
6. **Reviewer and rollout owners:** Favor Review on integrated head/base,
   synthetic identity personas and end-to-end preview verification, accessibility
   at final design sizes, incident and budget rehearsal. Production, real-user
   data, messaging and live filing require separate authorization.

No additional vendors, roles, infrastructure or credentials were provisioned.
