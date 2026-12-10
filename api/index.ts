// The Vercel entrypoint. It wires and delegates, and holds no logic of its own.
//
// It is the composition root: the one place allowed to import an adapter, so
// the rest of the code depends on ports only (see scripts/check-boundaries.mjs).
// Every request path is rewritten to this function by vercel.json, and the
// router decides what each path means.
import { chooseRedisBackend, createRedisProtocolClientFromEnv } from '../src/adapters/redis/index.js';
import { createUpstashStateStoreFromEnv, UpstashStateStore } from '../src/adapters/upstash/index.js';
import { resolveRedisKeyPrefix } from '../src/config/key-prefix.js';
import type { StateStore } from '../src/ports/state-store.js';
import { startOrRefuse } from '../src/service/index.js';
import { createAskRockFromEnv } from './ask-rock.js';
import { createIdkFromEnv } from './idk.js';

let sessionStore: StateStore | undefined;

const handler = startOrRefuse(
  process.env,
  {
    // idk mounts only when provisioned; otherwise this deployment stays health-only. Its sessions
    // live in its own database. Ask Rock (PR 43) mounts beside it when configured, with the Redis
    // store below; paths and cookies do not collide.
    createApplication: (environment, modelMode) => {
      const log = (message: string) => console.error(message);
      const idk = createIdkFromEnv(process.env, environment, modelMode, log);
      const askRock = createAskRockFromEnv(process.env, environment, modelMode, sessionStore, log);
      if (idk === undefined && askRock === undefined) return undefined;
      return {
        routes: [...(idk?.routes ?? []), ...(askRock?.routes ?? [])],
        headers: idk?.headers ?? {},
      };
    },
    createStore: (environment) => {
      // REDIS_KEY_PREFIX, Favor's namespace on the shared Redis, or `ri:preview:` / `ri:prod:`.
      // Either way preview and production never share a key.
      const keyPrefix = resolveRedisKeyPrefix(process.env, environment);
      // Upstash over REST, or a Redis over its own protocol; setting both is refused.
      if (chooseRedisBackend(process.env) === 'redis-protocol') {
        const client = createRedisProtocolClientFromEnv(process.env);
        sessionStore = client === undefined ? undefined : new UpstashStateStore({ client, keyPrefix });
        return sessionStore;
      }
      sessionStore = createUpstashStateStoreFromEnv(process.env, {
        transport: (url, init) => fetch(url, init),
        keyPrefix,
      });
      return sessionStore;
    },
  },
  (message) => {
    console.error(message);
  },
);

export default {
  fetch: handler,
};
