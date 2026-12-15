# Ask Rock page shell

> **Superseded in part (2026-12-01).** The page now lives in
> `favorchurch/rock-pages` at `pages/internal/requests/ask_rock/`, with its own
> provisioner, and it is no longer a mount point that loads an interface from
> this service's origin: the interface is the block itself, reviewed inline,
> and it talks to this service over the proposed
> [wire contract](../../../docs/architecture/ask-rock-wire-contract.md)
> ([ADR 0015](../../../docs/adr/0015-ask-rock-wire-contract.md)). The fixed
> identities in `data/guids.json` and the "must never contain" list below
> still hold, and rock-pages enforces that list before every apply. The rest
> of this file is kept as the record of the first sketch.

The contract for the one Rock page this application needs. **Not deployed.
Nothing here can write to Rock:** there is deliberately no provisioner in this
directory.

## Why it is only a contract

Two things are undecided, and both are tickets on the
[issue map (private)](https://github.com/favorchurch/b3-private/blob/main/idk/planning/issue-map.md):

- **Which repository owns the page.** `rock-pages` owns Rock pages, blocks and
  Lava. The recommendation is that the provisioner lives there and consumes
  this contract.
- **Where the service is hosted**, which fixes the origin the shell loads from.

## The contract

`data/guids.json` fixes the identities so that preview and production get the
same page, block and route, and so that applying it twice changes nothing.

| Item | Value | Why |
|---|---|---|
| Parent page | The staff-tier root, by Guid | Staff-only access is inherited. No access row is authored |
| Route | `ask-rock` | Stable, human-readable |
| Layout | Full width | The chat interface needs the room |
| Block | One HTML content block | The thinnest thing Rock offers |
| Block content | `blocks/ask-rock-shell.lava` | A mount point and nothing else |

## What the shell may contain

- A container for the chat interface, loaded from the service's origin.
- A visible label naming which environment it is talking to, so a
  misconfigured page is obvious at a glance.
- A plain message when the service cannot be reached.

## What the shell must never contain

- A secret, a key or a token of any kind. Everything in a block is delivered
  to the browser and is readable by Rock administrators.
- A call to a model.
- A staff check that anything relies on. The service checks staff standing
  itself, on the server, every time.
- Person data rendered into the page for the service to read. The service
  learns who is signed in from the sign-in, never from the page.
- Business logic.

## Applying it, when authorized

Follow `rock-pages` exactly:

1. Announce the environment. Preview first.
2. Resolve the parent by Guid; stop if it is missing.
3. Create or reconcile the page, block and route by Guid.
4. Save the previous block content before overwriting it.
5. Assert that the page inherits its access from the staff-tier root.
6. Clear the cache through the cache-clear workflow resolved by Guid, and
   re-save the new route.
7. Run it again and expect zero changes.
8. Production only with `--yes-prod` and the founder's explicit authorization
   for that run.

Rollback is restoring the saved block content and clearing the cache. The page
can be hidden by removing the route; never delete it.
