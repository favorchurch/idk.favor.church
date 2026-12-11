// Local development only. Lets Node run the service's TypeScript straight from src/: the source
// imports `./x.js`, which exists only as `./x.ts` until a build. Never part of a deployment.
import { register } from 'node:module';

register('./resolve-ts.mjs', import.meta.url);
