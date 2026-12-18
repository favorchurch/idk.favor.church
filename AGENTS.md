# AGENTS.md

Guidance for any agent or person working in this repository. `CLAUDE.md` points here.

<!-- public-boundary:start -->
## PUBLIC REPOSITORY BOUNDARY (mandatory)

**Everything here is public the moment it is pushed or posted, and cannot be taken back.** That covers
branches, commits, commit messages, pull requests, comments, reviews, CI logs and artifacts.

All editorial work must originate in the designated private ledger. No article drafts, HTML article
prototypes, internal documentation, sensitive issues, screenshots or unpublished content may enter
this public repository. Explicit publication approval is required before transferring the approved
release material.

**What belongs here**

- Website code, its tests and its build configuration
- Demonstration data that is made up and says so
- Release material a code owner approved, recorded in `.github/public-approvals.json`

**Everything else goes to the private ledger.** That includes article ideas, drafts and reviews;
handoffs, planning and evidence; screenshots; descriptions of Favor's systems, accounts, hosts,
permissions or procedures; and anything about a real person. If you are not sure, it is private.
If you do not know where the private ledger is, ask the owner privately. Do not ask here.

**Before every write** (push, pull request, comment, issue, artifact or preview):

1. Check the destination: `sh scripts/check-destination.sh <owner/repo> <public|private>`. It stops
   you when the repository is not what you expected. Never assume from the name.
2. Run `pnpm run check:public`. A failure means the content is in the wrong place. Move it. Do not
   rename it, split it, encode it or widen the allowlist to get it through. A pass is not approval
   either: the check cannot tell an article from a string in a code file. You must.
3. Write pull request text as if a stranger will read it. Say what changed in the code. Do not link
   to, name or quote private work.

**To publish something**

1. Finish it and have it reviewed in the private ledger.
2. Get a code owner's explicit approval of the exact final content and its audience.
3. Open a pull request with only that content and its entry in `.github/public-approvals.json`
   (`path`, `sha256`, `approvedBy`, `approvedOn`). Any later edit needs a new approval.

Images, fonts and vendored files need the same approval. Their exact hashes are pinned in
`.github/pinned-files.json` (`node scripts/check-public.mjs --pin`).

Material for staff only is never published here, even when approved. It stays behind sign-in.

**If something private gets in,** stop and tell the owner privately. Do not open an issue or pull
request about it, and do not try to fix it with another commit: the old one stays readable.

**If the push hook says your clone shares no history with `main`,** clone again. Do not force it.
<!-- public-boundary:end -->

## Working here

- Branch, then open a pull request into `main`. Squash merge only. Nobody pushes to `main`.
- Enable the local hook once: `git config core.hooksPath .githooks`.
- Use a separate worktree for concurrent work, and never reset or clean someone else's.
- Say what you verified, what you only read and what you assumed.

## Hard limits

- **No application model calls** from a local run, an agent session, a script or CI. Use the mock provider.
- **No production writes,** and no message to a real person, from this repository.
- **No secrets** anywhere in git or in pull request text. Variable names only.
- **No real data** in fixtures. Synthetic only, with `.synthetic.` in the file name.
- **Applied migrations never change.** `scripts/db-migrate.mjs` stores a checksum of each one.

## Where things go

| Change | Goes in |
|---|---|
| A rule every provider must respect | `src/domain/` |
| An interface the core depends on | `src/ports/` |
| Anything specific to one outside system | `src/adapters/<system>/` |
| Anything that touches a model | `src/model-gateway/` only |
| The web client | `web/` |
| Test doubles | `src/testing/` |
| Synthetic examples | `examples/` |

Some code comments name design records that are not in this repository. They are internal.

## Validation

Node 22.12 or later, and pnpm at the version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run check        # public content, types, lint, boundaries, tests, build
gitleaks dir . --config .gitleaks.toml --redact
```

## Design work

Load the vendored `impeccable` skill (`.claude/skills/impeccable/`) before changing anything visual,
and do not edit its files. `DESIGN.md` is the design authority.
