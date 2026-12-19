import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { basecampMembership } from '../src/service/idk/ask/connections.js';
import { EncryptedDelegatedSecrets } from '../src/service/idk/ask/delegated-secrets.js';
import { testSealer } from './idk-sealing-support.js';

let db: PgliteDatabase;
beforeAll(async () => { db = await PgliteDatabase.create(); }, 30_000);
afterAll(() => db.close());

it('requires a live delegated grant for the configured account, with immediate disconnect', async () => {
  const owner = 'person:preview:4321';
  const other = 'person:preview:1234';
  let clock = Date.now();
  const secrets = new EncryptedDelegatedSecrets(db, testSealer(), () => clock);
  const member = vi.fn(() => Promise.resolve(true));
  const membership = basecampMembership(db, secrets, {
    accountRef: '123',
    redirectUri: 'https://idk.example.test/v1/connections/basecamp/callback',
    authorizer: { authorizationUrl: () => '', exchange: () => Promise.reject(new Error('unused')), member },
  }, () => clock);
  const reference = await secrets.put(JSON.stringify({ accessToken: 'synthetic-token', expiresAt: null }), owner, clock + 120_000);
  expect(await secrets.get(reference, other)).toBeNull();
  await db.admin(`INSERT INTO idk.delegated_grants (owner_id, provider, account_ref, display_name, secret_ref, granted_at)
    VALUES ($1,'basecamp','456','Synthetic account',$2,now())`, [owner, reference]);
  expect(await membership(owner)).toBe(false);
  expect(member).not.toHaveBeenCalled();
  await db.admin("UPDATE idk.delegated_grants SET account_ref = '123' WHERE owner_id = $1", [owner]);
  expect(await membership(owner)).toBe(true);
  expect(await membership(owner)).toBe(true);
  expect(member).toHaveBeenCalledTimes(1);
  await db.admin('UPDATE idk.delegated_grants SET revoked_at = now() WHERE owner_id = $1', [owner]);
  expect(await membership(owner)).toBe(false);
  expect(await membership(other)).toBe(false);
  await db.admin('UPDATE idk.delegated_grants SET revoked_at = NULL WHERE owner_id = $1', [owner]);
  clock += 120_000;
  expect(await membership(owner)).toBe(false);
});

it('remembers a failed check for a short while, so an outage is not asked again on every request', async () => {
  const owner = 'person:preview:5555';
  let clock = Date.now();
  const secrets = new EncryptedDelegatedSecrets(db, testSealer(), () => clock);
  let down = true;
  const member = vi.fn(() => (down ? Promise.reject(new Error('synthetic outage')) : Promise.resolve(true)));
  const membership = basecampMembership(db, secrets, {
    accountRef: '123',
    redirectUri: 'https://idk.example.test/v1/connections/basecamp/callback',
    authorizer: { authorizationUrl: () => '', exchange: () => Promise.reject(new Error('unused')), member },
  }, () => clock);
  const reference = await secrets.put(JSON.stringify({ accessToken: 'synthetic-token', expiresAt: null }), owner, clock + 3_600_000);
  await db.admin(`INSERT INTO idk.delegated_grants (owner_id, provider, account_ref, display_name, secret_ref, granted_at)
    VALUES ($1,'basecamp','123','Synthetic account',$2,now())`, [owner, reference]);
  expect(await membership(owner)).toBe(false);
  expect(await membership(owner)).toBe(false);
  expect(member).toHaveBeenCalledTimes(1);
  down = false;
  clock += 10_000;
  expect(await membership(owner)).toBe(true);
  expect(member).toHaveBeenCalledTimes(2);
});
