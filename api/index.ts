// The Vercel entrypoint. It wires and delegates, and holds no logic of its own.
//
// It is the composition root: the one place allowed to import an adapter, so
// the rest of the code depends on ports only (see scripts/check-boundaries.mjs).
// Every request path is rewritten to this function by vercel.json, and the
// router decides what each path means.
import { createUpstashStateStoreFromEnv } from '../src/adapters/upstash/index.js';
import { startOrRefuse } from '../src/service/index.js';

const handler = startOrRefuse(
  process.env,
  {
    createStore: (environment) =>
      createUpstashStateStoreFromEnv(process.env, {
        transport: (url, init) => fetch(url, init),
        // Preview and production never share a key, even if they were ever pointed at one database.
        keyPrefix: `ri:${environment}:`,
      }),
  },
  (message) => {
    console.error(message);
  },
);

export default {
  fetch: handler,
};
