import { describe, expect, it } from 'vitest';
import { createRockAccessMap } from '../src/adapters/rock/access-map.js';

const TYPE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PRINCIPAL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const READER = { role: 'app', id: 'person:preview:9001' } as const;

describe('Rock access map', () => {
  it('skips inactive or invalid values, caches for at most five minutes, and fails closed on outage', async () => {
    let time = 0; let down = false; let reads = 0;
    const logs: string[] = [];
    const answers: Record<string, unknown[]> = {
      DefinedTypes: [{ Id: 7 }], EntityTypes: [{ Id: 8 }],
      Attributes: [{ Id: 9, Key: 'PrincipalKind' }, { Id: 10, Key: 'PrincipalGuid' }, { Id: 17, Key: 'Campus' }],
      DefinedValues: [{ Id: 11, Value: 'read-leaders', IsActive: true }, { Id: 12, Value: 'operate', IsActive: false }, { Id: 13, Value: 'ask', IsActive: true }, { Id: 14, Value: 'operate', IsActive: true }, { Id: 15, Value: 'endorse', IsActive: true }, { Id: 16, Value: 'contribute', IsActive: true }, { Id: 18, Value: 'contribute', IsActive: true }, { Id: 19, Value: 'read-staff', IsActive: true }, { Id: 20, Value: 'endorse', IsActive: true }],
      AttributeValues: [
        { AttributeId: 9, EntityId: 11, Value: 'GroupRole' }, { AttributeId: 10, EntityId: 11, Value: PRINCIPAL },
        { AttributeId: 9, EntityId: 13, Value: 'SecurityRole' }, { AttributeId: 10, EntityId: 13, Value: PRINCIPAL },
        { AttributeId: 9, EntityId: 14, Value: 'SecurityRole' }, { AttributeId: 10, EntityId: 14, Value: PRINCIPAL },
        { AttributeId: 9, EntityId: 15, Value: 'BadKind' }, { AttributeId: 10, EntityId: 15, Value: PRINCIPAL },
        { AttributeId: 9, EntityId: 16, Value: 'GroupRole' }, { AttributeId: 10, EntityId: 16, Value: 'bad-guid' },
        ...[11, 13, 14, 15, 16].map((EntityId) => ({ AttributeId: 17, EntityId, Value: '' })),
        ...[18, 19, 20].flatMap((EntityId) => [
          { AttributeId: 9, EntityId, Value: 'SecurityRole' }, { AttributeId: 10, EntityId, Value: PRINCIPAL },
          { AttributeId: 17, EntityId, Value: EntityId === 20 ? 'QCY' : 'MNL' },
        ]),
      ],
    };
    const grants = createRockAccessMap({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', definedTypeGuid: TYPE, environment: 'preview',
      now: () => time, log: (message) => logs.push(message), killSwitchEngaged: async () => false,
      transport: async (url) => { reads++; return down ? new Response('', { status: 503 }) : new Response(JSON.stringify(answers[new URL(url).pathname.split('/').at(-1) ?? ''] ?? [])); },
    });
    const get = () => grants.forEnvironment('preview', READER);
    expect(await grants.forEnvironment('production', READER)).toEqual([]);
    expect(await get()).toEqual([{ capability: 'read-leaders', principalKind: 'GroupRole', principalGuid: PRINCIPAL, campus: 'GLB' }, { capability: 'operate', principalKind: 'SecurityRole', principalGuid: PRINCIPAL, campus: 'GLB' }, { capability: 'contribute', principalKind: 'SecurityRole', principalGuid: PRINCIPAL, campus: 'MNL' }]);
    expect(logs).toContain('Rock access map: dropped 5 invalid row(s).');
    const calls = reads; time = 299_999; await get(); expect(reads).toBe(calls);
    time = 300_000; down = true; expect(await get()).toEqual([]);
    expect(logs).toContain('Rock access map unavailable; grantable capabilities denied.');
    down = false; expect(await get()).toHaveLength(3);
  });
});
