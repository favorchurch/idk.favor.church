// The steward lane's tests: one in-process Postgres shared by every case file, reset between tests.
// Synthetic people, conversations and articles only. No network, no model.
import { afterAll, vi } from 'vitest';
import { sharedWorld } from './b3-steward-support.js';

// The database is created once with every migration applied; allow for a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

await import('./b3-steward-jobs.cases.js');
await import('./b3-steward-gaps.cases.js');
await import('./b3-steward-control-plane.cases.js');
await import('./b3-steward-activity.cases.js');
await import('./b3-steward-runtime.cases.js');
await import('./b3-steward-admin.cases.js');

afterAll(async () => { await (await sharedWorld()).db.close(); });
