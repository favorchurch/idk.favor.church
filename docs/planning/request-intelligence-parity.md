# Request Intelligence parity in idk

Date: 2026-12-10. Lane: `engineering/idk-lane-parity`, from integration head `f7b8417`.

**Why this exists.** The founder, 2026-12-10 (issue #59, and #55 on access): "Preserve the original
Request Intelligence. The Gold Stamp approves the design; it does not authorize dropping existing
functionality." Two operational paths stay: **native idk Ask** (Claude Sonnet, medium effort,
US$120 a month resetting on the 23rd) and **bring your own AI** (the person's own ChatGPT or Claude,
their own Basecamp connector, the original workflow). The template pipeline, delegated Basecamp
authorization, explicit confirmation, user-attributed filing and verified receipts are preserved.
Bananabot is separate from request execution; nothing here routes a request through it.

**What was read.** The whole history from `d5ba2dc` through PR 43's tip `b6cd6d0` (merged into the
integration line at `02a8052`): ADRs 0001 to 0017, `docs/architecture/`, `docs/context/`,
`docs/handovers/2026-12-0*`, `examples/`, `src/`, `tests/`. Issues #19, #37, #38, #55, #59.
`favorchurch/rock-pages` branch `feat/ask-rock-page`, `pages/internal/requests/ask_rock/` (README,
`tests/core_checks.js`, `harness/fixtures/general-issue.synthetic.json`), read through `gh`.

**Finding on the history.** Nothing PR 43 built was deleted (`git diff --diff-filter=D b6cd6d0 HEAD`
is empty). What was missing is what PR 43 itself never built: no template definitions ever existed
in any commit (the registry was "proposed" in ADR 0006 and only the field-level types were coded),
and its Ask Rock routes were never mounted. The rock-pages fixture's General issue fields match the
SOP audit and the catalog here.

Status words: **Preserved** (present and used, unchanged in behaviour), **Ported** (missing, built
in this lane), **Missing** (not present; listed with what it needs), **Superseded** (replaced on a
founder decision, cited).

## Parity table

| # | Original capability | Original source | Where it lives now | Status | Evidence |
|---|---|---|---|---|---|
| 1 | Template registry: versioned entries recording their source | ADR 0006; `docs/architecture/template-registry.md` (no code) | `src/domain/template-catalog.ts` (`TemplateDefinitionSchema`), `src/service/idk/ask/template-catalog.ts` (`createTemplateCatalog`) | **Ported**, proposed per #19 | `tests/idk-request-parity.test.ts` "is structurally valid, one template per request kind" |
| 2 | The templates themselves (issue, feature, form, email, app) | Basecamp GUIDE list, read in `docs/context/basecamp-sop-audit.md` | `src/service/idk/ask/templates/definitions.ts` | **Ported**, proposed per #19. Feature template's list and its nine "why it matters" choices are not in the audit and are left open, not guessed | "names roles, never people or system IDs, and invents no destination" |
| 3 | Registry validates against its own schema | template-registry.md, "Tests the registry must have" | `templateDefinitionProblems`, `templateCatalogProblems`; `createTemplateCatalog` throws `TemplateCatalogError` | **Ported** | "refuses a definition whose parts disagree"; "refuses a catalog with two templates for one id or one request kind" |
| 4 | Routing names roles, never people | ADR 0006 point 4 | Role regex in the schema; tagged roles and approvals as data | **Ported** | same test as #2 |
| 5 | Title conventions (`EMAIL \| ...`, `APP — ...`) applied by code | SOP audit; template-registry.md | `formatRequestTitle` in the domain; `presentDraft` (`src/service/ask-rock/present-draft.ts`), filing title in `src/service/idk/ask/requests.ts:267` | **Ported** | "shows and files the title in the template format" |
| 6 | Lead times and cut-offs as data, tested at their boundaries in Manila time | template-registry.md | `LeadTimeRule`, `checkLeadTimes`, `parseManilaDate` in the domain; email and form rules in the definitions | **Ported** (evaluator and data). Shown to the own agent as words; not yet raised in native Ask's turn replies | "lead times, in Manila time" (4 tests) |
| 7 | External artifacts required, never skipped | ADR 0006 point 8 | Artifacts must name a required link field (validator) | **Ported** | "refuses a definition..." case "an optional artifact" |
| 8 | Structural drift fingerprint (D6): wording edits file, structure edits stop | `src/domain/template-structure.ts` | Same file `:34`; catalog fingerprints via `definitionFingerprint`; checked in `requests.ts:202` | **Preserved** | `tests/template-structure.test.ts`; "keeps its fingerprint through a wording edit..." |
| 9 | Live drift check against the Basecamp source (scheduled) | template-registry.md, "Detection" | Nothing | **Missing** (never built). Needs a read of the GUIDE to-dos and a reviewer for new versions (#19) | — |
| 10 | Typed draft and field provenance | `src/domain/request-draft.ts:11` | Same; idk merges model suggestions in `src/service/idk/ask/drafts.ts:197` | **Preserved** | `tests/request-draft.test.ts` |
| 11 | Attestations only from the requester | `request-draft.ts` | Same; `mergeSuggestions` never fills one | **Preserved** | "keeps the draft rules: an attestation is never model-filled"; `idk-ask-requests.cases.ts` "refuses edits to an attestation" |
| 12 | One submit rule (`evaluateSubmission`) | `request-draft.ts:130` | Called from `requests.ts:202` and `presentDraft` | **Preserved** | `tests/request-draft.test.ts`; `idk-ask-requests.cases.ts` |
| 13 | Explicit confirmation bound to the content fingerprint | ADR 0006 point 6 | `requests.ts:140` (revision plus fingerprint) | **Preserved** | "any edit bumps the revision and voids the confirmation" |
| 14 | Idempotent filing, never twice, reconciled when uncertain | ADR 0006 point 7; Ask Rock `filing` states | `requests.ts:216`, dedupe key `:265`, `status` `:277` | **Preserved** (stronger: Postgres attempts) | "files once for a duplicate submit with the same idempotency key"; "an uncertain filing blocks refiling" |
| 15 | Delegated Basecamp authorization (decision 7A, ADR 0003) | ADR 0003 | `src/service/idk/ask/connections.ts:25`; `/v1/connections/basecamp/*`; adapter `src/adapters/basecamp/oauth.ts:25` | **Preserved**; not composed in `api/idk.ts` (needs the secret store) | `idk-ask-requests.cases.ts` "the delegated connection" |
| 16 | Filing as the person, with their own grant | decision 7A | `src/adapters/basecamp/filing.ts:85` through `FilingProvider` | **Preserved**; behind `IDK_FILING=enabled`, not composed | "files once, with a read-back receipt, as the person" |
| 17 | Verified receipts (only from a record read back) | Ask Rock contract `receipt.verified` | `drafts.ts:187` | **Preserved** | same test as #16 |
| 18 | Tagging people from roles at filing (real mentions) | ADR 0006 point 4; `src/adapters/basecamp/mentions.ts` | Mentions parser only; `FilingRequest` has no mentions | **Missing**. Needs the role-to-person mapping and its owner (#19). Until then the own-agent prompt tells the person which roles to tag themselves | — |
| 19 | Approvals needed carried on the draft | `RequestDraft.approvalsNeeded` | Catalog carries them (`guidance.approvalsNeeded`); `drafts.ts:84` still sets `[]` | **Missing** in native Ask's artifact. Changing it changes every draft fingerprint, so it is left for the Ask lane to land with a test | — |
| 20 | Scope guardrails (layers 2 to 4) | `src/service/ask-rock/prompts.ts` | Reused by idk turns, `src/service/idk/ask/turns.ts:15`, `:359` | **Preserved**. Layer 6 (counts by scope kind) was never built | `tests/idk-ask.test.ts` "the turn engine" |
| 21 | Ask Rock wire-contract routes (ADR 0016) | `src/service/ask-rock/routes.ts:160` | Same; **mountable** through `api/ask-rock.ts` (`createAskRockFromEnv`) | **Preserved**; builder **Ported**; not mounted yet | `tests/ask-rock-routes.test.ts`; "api/ask-rock.ts: ... built fail-closed" (4 tests) |
| 22 | Sign-in on the service host (5A) | `src/service/session.ts:71` | Same, built by `api/ask-rock.ts` | **Preserved** | `tests/sign-in.test.ts` |
| 23 | Who may use Ask: anyone who can see internal Rock | `src/adapters/rock/internal-access.ts:92` (founder, 2026-12-02) | Ask Rock path: unchanged, through `api/ask-rock.ts`. Native idk: capability `request` from Rock Security group grants | Ask Rock **Preserved**. Native idk **Superseded** by ADR 0019 point 6; #55 requires the identity lane to verify the mapping matches the original intent (#62, #63) | `tests/rock-internal-access.test.ts` |
| 24 | Own-agent copy prompt for the Ask Rock page (rock-mcp only) | `src/service/ask-rock/own-agent-prompt.ts:18` | Unchanged; SHA-256 `a15171...fc24` still matches rock-pages `core_checks.js` | **Preserved** | `tests/ask-rock-contract.test.ts` "is the same text the Ask Rock page carries" |
| 25 | Bring your own AI with the person's own Basecamp connector | ADR 0014, Resolution column 2; founder 2026-12-10 | `src/service/idk/own-agent/` (prompt plus `GET /v1/own-agent`) | **Ported** | "bring your own AI: the copy prompt" (5 tests); "GET /v1/own-agent" (5 tests) |
| 26 | Request tools in rock-mcp for the own-agent path | ADR 0014 point 7 | Nothing (Ask Rock readiness still says `unavailable`, `routes.ts:284`) | **Missing**, in another repository (rock-mcp, the Tech lead's). The new prompt uses them if present, and works without them | — |
| 27 | Downloadable request page as the fallback | ADR 0014 Resolution; contract `downloadUrl` (`contract.ts:138`) | Contract field only | **Missing** (never built). The own-agent prompt's step 13 gives the request as text instead | — |
| 28 | Model gateway and credit boundary; mock everywhere but the authorized deployment | ADR 0008 | `src/model-gateway/` | **Preserved** | `tests/model-gateway.test.ts` |
| 29 | Native Ask: Sonnet, medium effort, US$120 a month, reset on the 23rd | ADR 0019 point 7; #59 | Env names `RI_MODEL_EFFORT` (`claude-client.ts:29`), `RI_MODEL_MONTHLY_LIMIT_USD` and `RI_MODEL_BILLING_RESET_DAY` (`spend-guard.ts:37`), price `spend-guard.ts:77`; the decided values in `src/service/idk/ask/native-settings.ts`; usage period default `routes.ts:302` | **Preserved**, now pinned. The gateway keeps no defaults on purpose | "native idk Ask: Sonnet, medium effort..." (3 tests) |
| 30 | Durable spend ledger and shared failure latch | `src/adapters/upstash/usage-ledger.ts:60` | `src/adapters/postgres/spend-ledger.ts:35`; latch `turns.ts:634` | **Superseded** by ADR 0019 point 3 (Postgres is authoritative) | `tests/idk-ask-spend.cases.ts` |
| 31 | Rate limits and the spend limit told to the person plainly | `0f6fd26`; Ask Rock `routes.ts:492` | `turns.ts:648` ("busy"), `:642` ("spend_limit") | **Preserved** | `tests/idk-ask.test.ts` |
| 32 | Operator usage view with rate-limit hits per day (`RI_USAGE_VIEWERS`) | `src/service/usage-route.ts` (`/v1/admin/model-usage`) | Original route mountable through `api/ask-rock.ts` given an Upstash ledger. idk's `/v1/usage` (`routes.ts:299`, `operate`) shows spend and the latch only | **Missing** in native idk: its gateway records no usage events, so failures and rate-limit hits are not counted | `tests/usage-route.test.ts` (original) |
| 33 | Notification engine: requester notices derived from request state | `src/domain/notifications/engine.ts:105`, `derive.ts:44` | Same, in the domain, unused | **Preserved** (engine) but **Missing** end to end: no event bridge (ADR 0004) and no requester Chat delivery (ADR 0005). Neither was ever built; delivery is a founder gate | `tests/notification-engine.test.ts`, `notification-derivation.test.ts` |
| 34 | Template catalog wired into the composition root | — | `api/idk.ts:88` passes an empty list | **Missing wiring** (another lane's file). The call is below | — |

**Counts:** Preserved 18 (rows 8, 10 to 17, 20 to 24, 28, 29, 31, and the engine in 33), Ported 9
(rows 1 to 7, 25, and the builder in 21), Missing 8 (rows 9, 18, 19, 26, 27, 32, 33 end to end, and
34), Superseded 2 (row 30, and row 23 for native idk). Some rows carry two statuses, so the counts
add to more than the 34 rows.

## Bring your own AI: what the prompt does

`GET /v1/own-agent` (signed in, `request` capability; `401 signed_out` otherwise, `403 forbidden`
without `request`) returns the prompt for the person's permitted templates, its SHA-256, the
version, the template list and a notice that the request goes to their own provider. The fixed
instructions (`OWN_AI_INSTRUCTIONS`, version `2026-12-10.1`) are pinned by SHA-256, and so is the
whole prompt for the proposed catalog, so a template change is reviewed with its prompt.

It tells the person's own agent, in order: check for a Basecamp connector signed in as them (stop if
none); use Rock MCP request tools if the app has them; pick one template and say why; ask only for
what is missing; never invent; never fill an "only you can confirm" field; ask for outside
artifacts; flag lead times; show the complete request as it will be filed; file only after an
explicit yes to that exact content; file once, as them, in the template's project and list, with the
template's title; never tag or assign anyone (it names the roles for the person to tag); search
before any retry; read the to-do back and give the link as the receipt, or say the outcome is
unknown; otherwise hand the request back as text.

On this path idk cannot enforce the confirmation or check what was filed. ADR 0014's Resolution
accepted that ("Through the person's own harness ... cannot enforce"), and the notice says it.

## Wiring for the integration owner

None of these files is in this lane.

1. **Template catalog** (`api/idk.ts:88`):
   ```ts
   import { createTemplateCatalog, filingTargetsFromEnv } from '../src/service/idk/ask/template-catalog.js';
   // ...
   templates: createTemplateCatalog({ filingTargets: filingTargetsFromEnv(env) }),
   ```
   Both throw `TemplateCatalogError` on a bad catalog or bad `IDK_REQUEST_FILING_TARGETS`; catch it,
   log it and leave idk unmounted (fail closed), as `workerTokens` does.
2. **Own-agent route** (`src/service/idk/compose.ts`, inside `createIdkApplication`'s routes):
   ```ts
   import { createOwnAgentRoutes } from './own-agent/index.js';
   ...createOwnAgentRoutes({ authenticate: auth, templates: deps.templates }),
   ```
3. **Ask Rock routes** (`api/index.ts`): build after the store, and add their routes to the
   application's:
   ```ts
   import { createAskRockFromEnv } from './ask-rock.js';
   const askRock = createAskRockFromEnv(process.env, environment, modelMode, sessionStore, log);
   // routes: [...(idk?.routes ?? []), ...(askRock?.routes ?? [])]
   ```
   `createApplication` returns one `{routes, headers}`, so this needs `createApplication` to return
   the idk application with Ask Rock's routes appended (or `start.ts` to accept a list). Ask Rock's
   routes answer CORS for `ASK_ROCK_PAGE_ORIGIN` only. No path collides: Ask Rock uses `/v1/auth/*`
   and `/v1/ask-rock/*`, idk uses `/auth/*`; cookies are `__Host-ri_*` and `__Host-idk_*`.
4. **Native Ask settings**: before mounting live, refuse if
   `nativeAskDepartures(env).length > 0` (`src/service/idk/ask/native-settings.ts`), and name the
   model from `NATIVE_ASK_SETTINGS.model` rather than `RI_MODEL_ALLOWLIST[0] || 'mock'`
   (`api/idk.ts:86`) once live is reviewed.

## For the web client (not built here)

- A **"Use your own AI"** entry on the request start, beside "Tell idk what you need", consistent with
  the design system's secondary action. It fetches `GET /v1/own-agent` and shows: one sentence, the
  notice (`notice`), **Copy prompt**, and the prompt itself behind a disclosure. Hide it for anyone
  without `request`, as the request block already does.
- The same entry from an article's request block and from a "this is not a question" reply.
- Show `version` small, so a person can say which prompt they used.
- The rock-pages Ask Rock page already has this panel for PR 43's prompt; that copy is unchanged.

## For Marco (owner decisions only)

- **#19**: ratify or correct the five proposed definitions; who reviews a template change; the
  feature template's destination list and its nine "why it matters" choices; the role-to-person
  mapping for tagging.
- **Filing targets**: the verified Basecamp IDs for each template, entered as
  `IDK_REQUEST_FILING_TARGETS` by whoever holds the Vercel project. Preview files only into the
  sandbox project the 2026-12-02 handover names.
- **Ask Rock on the new host**: register the `/v1/auth/callback` address on the Auth0 application
  that idk uses (rock-auth0), and set `ASK_ROCK_PAGE_ORIGIN` and `ASK_ROCK_SERVICE_ORIGIN`.

## Not verified

- Nothing was run against Basecamp, Rock, Auth0, Google Chat or a model. All tests are synthetic and
  offline; every transport in the new tests refuses to be called.
- The template wording was not re-read from Basecamp in this pass; it comes from the 2026-12-01
  audit. Two templates were edited that day.
- Whether ChatGPT and Claude connectors can each read back a created to-do (step 12) was not checked
  in either harness.
- The reset day is applied in UTC (`billingPeriodContaining`); whether the vendor's own budget resets
  at the same instant was not checked.
