// The steward lane's tests: one in-process Postgres shared by every case file, reset between tests.
// Synthetic people, conversations and articles only. No network, no model.
import { afterAll, vi } from 'vitest';
import { sharedWorld } from './idk-steward-support.js';

// The database is created once with every migration applied; allow for a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

await import('./idk-steward-jobs.cases.js');
await import('./idk-steward-gaps.cases.js');
await import('./idk-steward-control-plane.cases.js');
await import('./idk-steward-activity.cases.js');
await import('./idk-steward-runtime.cases.js');
await import('./idk-steward-admin.cases.js');

afterAll(async () => { await (await sharedWorld()).db.close(); });
