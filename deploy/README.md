# Deployment foundations

**Nothing is provisioned.** This directory holds what a deployment will need,
prepared to Favor's existing conventions, so that provisioning is a matter of
decisions and credentials rather than design.

| Here | What it is | Can it change an external system? |
|---|---|---|
| `rock/ask-rock-page/` | The contract for the Ask Rock page shell in Rock: fixed identities, placement, and the block's content | No. It contains no provisioner |
| `../.env.example` | Every environment variable, names only, with where each name comes from | No |
| [`../docs/architecture/deployment-topology.md`](../docs/architecture/deployment-topology.md) | What runs where, the environments and the promotion gates | No |
| [`idk/preflight/founder-actions.md` (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md) | Who provisions which credential and how it is verified | No |

## What has to happen before a first deployment

In order. Each is a ticket on the [issue map (private)](https://github.com/favorchurch/b3-private/blob/main/idk/planning/issue-map.md).

1. Decide the host, the state store and the environments.
2. Decide how staff sign in and which repository holds the page shell.
3. Provision the deployed preview environment and its secret store.
4. Create the Auth0 application for preview and add its host to the Rock host
   table in `rock-auth0`.
5. Request a least-privilege Rock key for the service from `rock-security`.
6. Write the service's entrypoints for the chosen host. The shell exists:
   `api/index.ts` and `vercel.json` serve the health path and nothing else,
   and refuse to start unless the deployment says what it is. The core in
   `src/` is host-neutral. It has not run on Vercel yet.
7. Deploy to preview with every integration mocked, and verify the health path
   and the sign-in.
8. Add real integrations one at a time, each against a sandbox.

## Conventions inherited

**From rock-pages**, for anything that touches Rock:

- Idempotent provisioners keyed by Guid. A second run reports zero changes.
- `preview` by default. Production needs `--yes-prod` and separate
  authorization.
- Pages sit under a security-anchor root and inherit access. Never author an
  access row.
- Save the current state before overwriting block content.
- Clear the Rock cache after a block write, through the "System: Clear Cache
  (API)" workflow resolved by its Guid, and treat anything but `Completed` as
  a failure. A new route also needs a route re-save.
- Confirm and state the environment before any write.
- Tests never reach a live Rock.

**From rock-steward**, for anything that runs:

- Deploy reviewed, merged commits only. Never pull into a running tree.
- Least-privilege credentials, held in an approved secret store.
- An unreachable safety check is unknown, never a pass.
- Preparing configuration is not the same as being deployed. Say which.

## Non-production testing plan

| Stage | Environment | Integrations | Evidence |
|---|---|---|---|
| 0. Now | Local | None | `pnpm run check` |
| 1 | Deployed preview | All mocked | Health path, sign-in to a Rock Preview person |
| 2 | Deployed preview | Basecamp sandbox project, read only | A sandbox event is received and re-read |
| 3 | Deployed preview | Google Chat, one synthetic recipient (the founder) | One private message per synthetic change, none duplicated |
| 4 | Deployed preview | Basecamp delegated write to the sandbox | One to-do per confirmed draft, created as the tester |
| 5 | Deployed preview | Live model, within an approved limit | The evaluation set, with usage reported |
| 6 | Pilot | Named staff cohort | Measures agreed beforehand |

No stage touches the real request pipeline, real staff recipients or production
Rock until the founder authorizes that stage by name.
