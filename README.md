# idk.favor.church

The code for idk.favor.church, Favor Church's staff knowledge and requests site. It is not a product
for outside use, and no licence is granted.

**This repository is public.** It holds website code and made-up demonstration data only. Read the
public repository boundary in [AGENTS.md](AGENTS.md) before you push or post anything.

| Folder | What it holds |
|---|---|
| `web/` | The web client |
| `api/`, `src/` | The service |
| `db/` | Database migrations and their tests |
| `prototype/` | The design prototype, with mock data |
| `tests/`, `examples/` | Tests and synthetic examples |

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm --dir web install --frozen-lockfile --ignore-workspace
pnpm --dir web dev
```

Local work and tests need no credentials.
