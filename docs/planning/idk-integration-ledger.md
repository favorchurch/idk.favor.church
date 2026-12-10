# idk integration ledger

The record of how the engineering campaign assembled idk from its sources. One row per source;
updated as lanes land. Branch `engineering/idk-integration`, worktree `../idk-integration`.

## Base

| Item | Value | Verified |
|---|---|---|
| Gold-stamped `main` | `3ab4ac11ce6a04fc1a8df13fb65e536ee5967211` | `git rev-parse origin/main` on 2026-12-10 |
| Design 3 | [PR 52](https://github.com/favorchurch/idk.favor.church/pull/52), merged at `6a78a68` | `gh pr list` |
| Gold Stamp | Granted by Marco, 2026-12-10. Design approval only; no independent final ship verdict | Road-to-gold handover, closeout update |

## Sources

| Source | Commits taken | How | Preserved | Superseded or dropped |
|---|---|---|---|---|
| [PR 43](https://github.com/favorchurch/idk.favor.church/pull/43) Request Intelligence backend, head `b6cd6d0` | All 31 (`20d0cbd..b6cd6d0`) | Merge commit `02a8052`. One conflict, `AGENTS.md` deploy facts: kept main's prototype and deploy lines, kept PR 43's env and state-store lines (env names re-read from Vercel 2026-12-10 and match) | Ask Rock wire contract, routes, Auth0 code flow and session, scope check, structural drift, Upstash/Redis conditional writes, usage ledger, ADRs 0016 and 0017 | Nothing dropped. Its Redis ledger and instance-local latch are replaced for idk by Postgres (ADR 0019) |
| [PR 51](https://github.com/favorchurch/idk.favor.church/pull/51) Sol's foundations, head `3c1c258` | The two engineering commits above the Design 2 pin `b1c491b`: `e2ff750`, `3c1c258` | Cherry-picked as `7846326`, `6ebd575`. Additive conflicts in the ADR index and evidence matrix kept both sides | Ports and domain for access, knowledge, personal, attachments, gaps, steward and activity; migrations 0001 to 0003; ADR 0018; infrastructure assessment; saved-reply provenance recheck | The 11 inherited Design 2 commits are not taken. PR 51 must not be merged as-is |
| [PR 49](https://github.com/favorchurch/idk.favor.church/pull/49) rename references, head `5b835b3` | `5b835b3` | Cherry-picked as `45072ce`. Its three status-banner hunks in `DESIGN.md`, `PRODUCT.md` and `b3-integration.md` were obsolete and the gold text was kept | Repository name in `package.json`, `.github/`, ADR links, issue map, migration-readiness | Its pass-1 status banners |
| [PR 50](https://github.com/favorchurch/idk.favor.church/pull/50) Design 2 | None | Superseded by PR 52 | Nothing | All of it, including bookmarks |
| Sol's local inventory commit `2fc644b` | Not available | `git cat-file` fails in this clone; it was never pushed | — | Replaced by a fresh readback, below |

## Conflicts and reconciliations

| Where | Old | Now | Why |
|---|---|---|---|
| `idk.bookmarks` (0001) | A bookmark per section | Dropped in 0004 | The gold design has stars only |
| `idk.gap_submissions`, `idk.gap_previews` (0002) | One record, five statuses | `gap_receipts` (the asker's) and `gap_cases` (Bananabot's), six statuses | The design's statuses, and "deleted from B3's side" must empty one without the other |
| Request state | Upstash keys with conditional writes (PR 43) | `idk.request_drafts`, `idk.filing_attempts` in Postgres for idk | Durable, one live filing per draft, `uncertain` blocks refiling |
| Spend ledger and latch | Upstash ledger, instance-local latch (PR 43) | `idk.spend_periods`, `idk.spend_entries`, `idk.kill_switches` | Closes PR 43's two live-use blockers |
| Gold Stamp status lines | "waiting for the gold stamp" | Granted, design only | `908a4c0` |

## Infrastructure readback (2026-12-10, names only)

See [ADR 0019](../adr/0019-idk-application-runtime.md), Context. Supabase Pro via Vercel with
`shared-apps-favor-church` and `rsvp-favor-church`; Neon Free; Upstash free `ap-southeast-1`;
Turso Starter unused; `favor.church` on Cloudflare DNS; no idk app project. The Supabase connector
available to this session sees only an unrelated organization, so Favor's Supabase projects were
read through Vercel's marketplace record, not opened.

## Remaining blockers

Filed 2026-12-10. Decisions are the founder's or an owner's; tasks need an owner's hands.

| Ticket | Blocks |
|---|---|
| [#55](https://github.com/favorchurch/idk.favor.church/issues/55) Decision: Rock Security groups per capability | Anyone using idk |
| [#56](https://github.com/favorchurch/idk.favor.church/issues/56) Decision: private object storage | Attachments and article assets anywhere but tests |
| [#57](https://github.com/favorchurch/idk.favor.church/issues/57) Decision: sensitive subjects, section owners, escalation waits | Settling Bananabot's exceptions (proposed list used until then) |
| [#58](https://github.com/favorchurch/idk.favor.church/issues/58) Decision: sent questions: retention, deletion, outside notice, volume | Closed-question retention |
| [#59](https://github.com/favorchurch/idk.favor.church/issues/59) Decision: Bananabot's work items, Chat notices, budget | Bananabot's delivery and any paid Bananabot call |
| [#60](https://github.com/favorchurch/idk.favor.church/issues/60) Decision: production data, Vercel project, DNS | Production; the preview host name |
| [#61](https://github.com/favorchurch/idk.favor.church/issues/61) Task: provision the idk schema and roles (preview) | The connected preview |
| [#62](https://github.com/favorchurch/idk.favor.church/issues/62) Task: Auth0 application and host mapping | Real sign-in |
| [#63](https://github.com/favorchurch/idk.favor.church/issues/63) Task: least-privilege Rock key | Real authorization decisions |
| [#64](https://github.com/favorchurch/idk.favor.church/issues/64) Task: Bananabot's worker key and accounts | Bananabot's control plane outside tests |
| [#65](https://github.com/favorchurch/idk.favor.church/issues/65) Task: real-device, screen-reader, in-Rock checks | Production readiness |
| [#66](https://github.com/favorchurch/idk.favor.church/issues/66) Task: schema backup and restore drill | Production readiness |
| [#67](https://github.com/favorchurch/idk.favor.church/issues/67) Task: Sol's unpushed inventory commit | Nothing (housekeeping) |

Existing tickets that still apply: #9 (Claude credential in the deployed preview), #21 (Ask Rock's Auth0 mapping), #4 (least-privilege service key research).

## Review evidence

Recorded per pull request as lanes land.
