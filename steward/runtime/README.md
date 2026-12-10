# Runtime

- [client.ts](client.ts): a dependency-free client for `/v1/steward/*` with Bananabot's worker
  credential.
- [loop.ts](loop.ts): `runOnce(plane, agent)`, the lease, handle, settle loop with fences, the kill
  switch and stale leases handled. The agent is whatever a future runtime supplies.

Nothing here calls a model or runs on a schedule. Tested against the real control-plane routes on
an in-process database in `tests/idk-steward-runtime.cases.ts` (run by `tests/idk-steward.test.ts`).
