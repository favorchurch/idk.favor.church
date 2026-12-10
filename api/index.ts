// The Vercel entrypoint. It wires and delegates, and holds no logic of its own.
//
// It is the composition root: the one place allowed to import an adapter, so
// the rest of the code depends on ports only (see scripts/check-boundaries.mjs).
// Every request path is rewritten to this function by vercel.json, and the
// router decides what each path means.
import { chooseRedisBackend, createRedisProtocolClientFromEnv } from '../src/adapters/redis/index.js';
import { createUpstashStateStoreFromEnv, UpstashStateStore } from '../src/adapters/upstash/index.js';
import { resolveRedisKeyPrefix } from '../src/config/key-prefix.js';
import { startOrRefuse } from '../src/service/index.js';

const handler = startOrRefuse(
  process.env,
  {
    createStore: (environment) => {
      // REDIS_KEY_PREFIX, Favor's namespace on the shared Redis, or `ri:preview:` / `ri:prod:`.
      // Either way preview and production never share a key.
      const keyPrefix = resolveRedisKeyPrefix(process.env, environment);
      // Upstash over REST, or a Redis over its own protocol; setting both is refused.
      if (chooseRedisBackend(process.env) === 'redis-protocol') {
        const client = createRedisProtocolClientFromEnv(process.env);
        return client === undefined ? undefined : new UpstashStateStore({ client, keyPrefix });
      }
      return createUpstashStateStoreFromEnv(process.env, {
        transport: (url, init) => fetch(url, init),
        keyPrefix,
      });
    },
  },
  (message) => {
    console.error(message);
  },
);

export default {
  fetch: handler,
};
