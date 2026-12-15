# Favor Request Intelligence

Makes Favor's existing request SOP easier to reach, without replacing it.

Basecamp stays the request record. Google Chat stays where staff talk. Rock RMS
stays the operational system. GitHub stays the engineering pipeline. This
repository is the intelligence and integration layer between them.

Private and staff-only.

## What it will do

In the founder's order of priority:

1. **Notify.** A private Google Chat message when your request is received,
   when you are mentioned or assigned in Basecamp, when a reply is awaited from
   you, and when your request is complete.
2. **Ask Rock.** A chat page in Rock, signed in as you and connected to your own
   Basecamp account, that turns what you need into a complete request in the
   right template and files it once you confirm.
3. **Help with the work.** For staff already allowed to send email or build
   forms, help preparing it inside the existing QA and approvals.

A staff member can ignore all of it and file a request in Basecamp by hand,
exactly as today.

## What exists today

**Foundations only.** A governed repository, the architecture and decisions,
and a small tested core that encodes the rules. There is no deployed service,
no page in Rock, no Basecamp integration, no Google Chat app and no model
credential. Nothing here can reach an external system.

| | |
|---|---|
| Why this exists | [docs/context/founder-intent.md](docs/context/founder-intent.md) |
| The shape | [ARCHITECTURE.md](ARCHITECTURE.md) |
| The vocabulary | [CONTEXT.md](CONTEXT.md) |
| The decisions | [docs/adr/](docs/adr/README.md) |
| What was verified | [idk/preflight/evidence-matrix.md (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/evidence-matrix.md) |
| What the founder needs to do | [idk/preflight/founder-actions.md (private)](https://github.com/favorchurch/b3-private/blob/main/idk/preflight/founder-actions.md) |
| The plan | [idk/planning/issue-map.md (private)](https://github.com/favorchurch/b3-private/blob/main/idk/planning/issue-map.md) |
| Rules for working here | [AGENTS.md](AGENTS.md), [SECURITY.md](SECURITY.md) |

## Run it locally

Everything local runs on mocks and synthetic fixtures. No credential is needed
and none should be configured.

Requirements: Node 22.12 or later, and pnpm at the version named in
`package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run check
```

`pnpm run check` runs, in order:

| Step | Command | What it proves |
|---|---|---|
| Typecheck | `pnpm run typecheck` | Strict TypeScript compiles |
| Lint | `pnpm run lint` | ESLint, strict rules |
| Boundaries | `pnpm run check:boundaries` | Only the model gateway names a model vendor; the core names no provider; fixtures are synthetic |
| Tests | `pnpm run test` | The rules in `ARCHITECTURE.md` hold |
| Build | `pnpm run build` | The core emits to `dist/` |

Also run before every commit:

```sh
gitleaks dir . --config .gitleaks.toml --redact
```

## What is in the core

```
src/
  config/           where this process is running, resolved fail-closed
  domain/           provider-neutral contracts and rules: drafts, notices, references
  ports/            interfaces the core depends on
  model-gateway/    the only path to a model, and the rule about where it may be called
  adapters/         everything specific to one external system
  service/          the request router and the deployed-startup gate
  testing/          in-memory stand-ins
api/                the host entrypoint (the one place that wires an adapter in)
tests/              the rules, as tests
examples/           synthetic fixtures
scripts/            the boundary check
deploy/             deployment foundations (nothing is provisioned)
docs/               intent, architecture, decisions, preflight, planning, handoffs
```

## Models and credits

Organizational Claude credits are used only by the deployed application. The
model gateway returns a mock on a local machine, in an agent session and in CI,
whatever variables are set. See
[docs/architecture/model-gateway.md](docs/architecture/model-gateway.md).

## Contributing

Branch, open a pull request against `main`, squash merge. Direct pushes to
`main` are blocked. Planning uses wayfinder maps and decision tickets. Staff
requests are not filed here; they belong in Basecamp. Details in
[AGENTS.md](AGENTS.md).
