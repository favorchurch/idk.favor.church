---
name: idk-dev-setup
description: Set up and check a machine for idk.favor.church dev work, so sign-in and CLI logins never block a session. Use at the start of a dev session, on a new machine, after a long break, or whenever a command fails with an expired login (Auth0 CLI session_expired, vercel not signed in, gh auth), the preview sign-in fails, or someone asks "are we good to go", "set up dev", or "why can't I log in".
---

# idk dev setup

One command tells you whether this machine is ready for idk work, and what to run if it isn't.

```sh
.claude/skills/idk-dev-setup/doctor.sh            # tooling, repo, GitHub, Vercel, preview, Auth0 CLI, Rock config
.claude/skills/idk-dev-setup/doctor.sh --rock     # plus one read-only whoami on rock-preview
.claude/skills/idk-dev-setup/doctor.sh --full     # plus pnpm run check
```

It is read-only. It never logs in, writes, deploys or prints a secret: only names and states. It exits 0 when it
reports `READY`, and 1 with `BLOCKED` lines (each with its fix) otherwise.

## Procedure

1. Run `doctor.sh` (add `--rock` when the session will touch Rock; that call is announced as rock-preview).
2. Fix every `BLOCKED` line with the command it prints. A login needs a person. In Claude Code, ask the user to
   run it with the `!` prefix (for example `! auth0 login --domain favorchurch.au.auth0.com`), or open it in a
   herdr pane next to the session so the user can finish it in the browser. Never type a password or paste a
   secret for them.
3. Run `doctor.sh` again until it says `READY`. Then start the work.

## What each check means

| Area | Ready when | Usual fix |
|---|---|---|
| Tooling | Node 22.12 or later, the pnpm version pinned in `package.json`, gitleaks | `corepack enable`, `brew install gitleaks` |
| Repository | `core.hooksPath=.githooks`, dependencies installed | `git config core.hooksPath .githooks`, `pnpm install --frozen-lockfile` |
| GitHub | `gh` signed in (marco-favor) and the repository reachable | `gh auth login` |
| Vercel | CLI signed in to an account on the favor-church team; `~/idk-deploy-main` linked to `idk-favor-church` | `vercel login`, `vercel link --project idk-favor-church --scope favor-church` |
| Preview | `/health` answers `ok`; one complete sign-in group on Preview (all four `AUTH0_*`, or the three `IDK_VERCEL_*`); `IDK_ROCK_ACCESS_MAP_GUID` | `favorchurch/b3-private idk/handovers/2026-12-11-idk-preview-activation-runbook.md (private)` |
| Auth0 CLI | It can read the Rock Post-Login Action on `favorchurch.au.auth0.com` | `auth0 login --domain favorchurch.au.auth0.com` (as a user) |
| Auth0 preview path | That Action has a `ROCK_PREVIEW_API_TOKEN` secret, when the preview signs in with Auth0 | Deploy rock-auth0 #150 and add the preview key on all three Rock Actions |
| Rock | `~/.config/rock-favor/.env` is chmod 600 and holds the preview URL and key | the `rock-favor` plugin's environment setup |

## Sign-in on idk-preview, in one paragraph

The preview signs in through Auth0 when all four `AUTH0_*` variables are set (the shared app "Favor Church Apps",
audience `https://idk.favor.church/api`, domain `auth.favor.church`). Auth0 hands idk the person's Rock id from the
Rock Post-Login Action. That Action must call Rock Preview with a **preview** key, because Rock Preview rejects the
production key: without `ROCK_PREVIEW_API_TOKEN`, every preview sign-in fails with `missing-rock-person` (the
Vercel runtime log says `Sign-in refused: missing-rock-person.`). Sign in with Vercel (`IDK_VERCEL_*`) is the
fallback for operators; it only runs when Auth0 is not configured.

## Why the Auth0 CLI keeps expiring

The CLI is logged in as a person, and that session lasts about a day. The lasting fix (a machine-to-machine app
with only the Management API scopes dev work needs) is tracked in
[favorchurch/rock-auth0#151](https://github.com/favorchurch/rock-auth0/issues/151). Until it is decided, log in at
the start of each session. favor-imac-2 has the CLI installed but has never been logged in, so it is no
substitute.

## Rules that still apply

- Never print, paste or commit a secret. Pipe a value straight into `vercel env add` or `auth0` from its file.
- No new Auth0 tenant; reuse the shared app. Preview only on Vercel: `--target preview`, never `--prod`.
- Before the first Rock call, state the four Rock Preview checks in `AGENTS.md`, and announce the environment on
  every call.
