# Runtime client

[client.ts](client.ts) is a dependency-free, typed client for `/v1/steward/*` (version 1, see
[../API.md](../API.md)). It is for whatever bridge connects Dots to idk, or for tests.

There is deliberately no loop, scheduler, queue or model here. Bananabot runs in Dots and decides
what to call and when (founder decision #64). The earlier provider-neutral loop skeleton was
removed.

Tested against the real control-plane routes on an in-process database in
`tests/idk-steward-runtime.cases.ts` (run by `tests/idk-steward.test.ts`).
