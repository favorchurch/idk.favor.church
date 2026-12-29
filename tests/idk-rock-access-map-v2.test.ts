import { describe, expect, it } from 'vitest';
import { createRockAccessMapV2 } from '../src/adapters/rock/access-map-v2.js';

const TYPE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PRINCIPAL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GROUP = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('Rock access map v2', () => {
  it('validates row kinds and campus, retains group scope, caches and fails closed', async () => {
    let now = 0; let down = false; let reads = 0;
    const logs: string[] = [];
    const rows: Record<string, unknown[]> = {
      DefinedTypes: [{ Id: 7 }], EntityTypes: [{ Id: 8 }],
      Attributes: [{ Id: 1, Key: 'PrincipalKind' }, { Id: 2, Key: 'PrincipalGuid' }, { Id: 3, Key: 'Campus' }, { Id: 4, Key: 'GroupGuid' }],
      DefinedValues: [
        { Id: 11, Value: 'tier-leaders', IsActive: true }, { Id: 12, Value: 'edit', IsActive: true },
        { Id: 13, Value: 'bots', IsActive: true }, { Id: 14, Value: 'operate', IsActive: true },
        { Id: 15, Value: 'view', IsActive: true }, { Id: 16, Value: 'ask-testers', IsActive: false },
        { Id: 17, Value: 'legacy', IsActive: true }, { Id: 18, Value: 'tier-staff', IsActive: true },
      ],
      AttributeValues: [11, 12, 13, 14, 15, 17, 18].flatMap((id) => [
        { EntityId: id, AttributeId: 1, Value: id === 11 ? 'GroupRole' : 'SecurityRole' },
        { EntityId: id, AttributeId: 2, Value: PRINCIPAL },
        ...(id === 15 ? [] : [{ EntityId: id, AttributeId: 3, Value: id === 14 ? 'MNL' : id === 18 ? '' : 'GLB' }]),
        ...(id === 11 || id === 12 ? [{ EntityId: id, AttributeId: 4, Value: GROUP }] : []),
      ]),
    };
    const reader = createRockAccessMapV2({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', definedTypeGuid: TYPE,
      environment: 'preview', now: () => now, log: (message) => logs.push(message), transport: async (url) => {
        reads++; return down ? new Response('', { status: 503 }) : new Response(JSON.stringify(rows[new URL(url).pathname.split('/').at(-1) ?? ''] ?? []));
      } });
    expect(await reader.forEnvironment('production')).toEqual([]);
    expect(await reader.forEnvironment('preview')).toEqual([
      { grant: 'tier-leaders', principalKind: 'GroupRole', principalGuid: PRINCIPAL, groupGuid: GROUP, campus: 'GLB' },
      { grant: 'bots', principalKind: 'SecurityRole', principalGuid: PRINCIPAL, campus: 'GLB' },
    ]);
    expect(logs).toContain('Rock access map: dropped 5 invalid row(s).');
    const count = reads; now = 299_999; await reader.forEnvironment('preview'); expect(reads).toBe(count);
    now = 300_000; down = true; expect(await reader.forEnvironment('preview')).toEqual([]);
    expect(logs).toContain('Rock access map unavailable; grantable capabilities denied. Rock DefinedTypes answered HTTP 503.');
  });

  it('keeps every filter inside the OData node limit for a map of 100 rows', async () => {
    const ids = Array.from({ length: 100 }, (_, i) => i + 1);
    const rows: Record<string, unknown[]> = {
      DefinedTypes: [{ Id: 7 }], EntityTypes: [{ Id: 8 }],
      Attributes: [{ Id: 1, Key: 'PrincipalKind' }, { Id: 2, Key: 'PrincipalGuid' }, { Id: 3, Key: 'Campus' }, { Id: 4, Key: 'GroupGuid' }],
      DefinedValues: ids.map((Id) => ({ Id, Value: 'view', IsActive: true })),
    };
    const logs: string[] = [];
    const reader = createRockAccessMapV2({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', definedTypeGuid: TYPE,
      environment: 'preview', log: (message) => logs.push(message), transport: (url) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.split('/').at(-1) ?? '';
        if (path === 'DefinedValues') {
          const skip = Number(searchParams.get('$skip') ?? '0');
          return Promise.resolve(Response.json((rows[path] ?? []).slice(skip, skip + Number(searchParams.get('$top') ?? '0'))));
        }
        if (path !== 'AttributeValues') return Promise.resolve(Response.json(rows[path] ?? []));
        // Rock refuses more than 100 nodes: on rock-preview 16 conditions answered 200 and 19 answered 400.
        const filter = searchParams.get('$filter') ?? '';
        if ((filter.match(/ eq /g) ?? []).length > 16) return Promise.resolve(new Response('', { status: 400 }));
        return Promise.resolve(Response.json([...filter.matchAll(/EntityId eq (\d+)/g)].flatMap((match) => [
          { EntityId: Number(match[1]), AttributeId: 1, Value: 'SecurityRole' },
          { EntityId: Number(match[1]), AttributeId: 2, Value: PRINCIPAL },
          { EntityId: Number(match[1]), AttributeId: 3, Value: 'MNL' },
        ])));
      } });
    expect(await reader.forEnvironment('preview')).toHaveLength(100);
    expect(logs).toEqual([]);
  });

  it('reads a map of more than 100 rows a page at a time, active rows only', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => i + 1);
    const logs: string[] = [];
    const reader = createRockAccessMapV2({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', definedTypeGuid: TYPE,
      environment: 'preview', log: (message) => logs.push(message), transport: (url) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.split('/').at(-1) ?? '';
        const fixed: Record<string, unknown[]> = {
          DefinedTypes: [{ Id: 7 }], EntityTypes: [{ Id: 8 }],
          Attributes: [{ Id: 1, Key: 'PrincipalKind' }, { Id: 2, Key: 'PrincipalGuid' }, { Id: 3, Key: 'Campus' }, { Id: 4, Key: 'GroupGuid' }],
        };
        if (path === 'DefinedValues') {
          expect(searchParams.get('$filter')).toContain('IsActive eq true');
          const skip = Number(searchParams.get('$skip') ?? '0');
          const top = Number(searchParams.get('$top') ?? '0');
          return Promise.resolve(Response.json(ids.slice(skip, skip + top).map((Id) => ({ Id, Value: 'view', IsActive: true }))));
        }
        if (path !== 'AttributeValues') return Promise.resolve(Response.json(fixed[path] ?? []));
        const filter = searchParams.get('$filter') ?? '';
        return Promise.resolve(Response.json([...filter.matchAll(/EntityId eq (\d+)/g)].flatMap((match) => [
          { EntityId: Number(match[1]), AttributeId: 1, Value: 'SecurityRole' },
          { EntityId: Number(match[1]), AttributeId: 2, Value: PRINCIPAL },
          { EntityId: Number(match[1]), AttributeId: 3, Value: 'MNL' },
        ])));
      } });
    expect(await reader.forEnvironment('preview')).toHaveLength(250);
    expect(logs).toEqual([]);
  });

  it('reads the map in one request, as before paging, if Rock refuses the paged query', async () => {
    const logs: string[] = [];
    const asked: string[] = [];
    const reader = createRockAccessMapV2({ apiUrl: 'https://rock.example.test/api', apiKey: 'synthetic', definedTypeGuid: TYPE,
      environment: 'preview', log: (message) => logs.push(message), transport: (url) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.split('/').at(-1) ?? '';
        const fixed: Record<string, unknown[]> = {
          DefinedTypes: [{ Id: 7 }], EntityTypes: [{ Id: 8 }],
          Attributes: [{ Id: 1, Key: 'PrincipalKind' }, { Id: 2, Key: 'PrincipalGuid' }, { Id: 3, Key: 'Campus' }, { Id: 4, Key: 'GroupGuid' }],
        };
        if (path === 'DefinedValues') {
          asked.push(searchParams.toString());
          // A Rock that does not take $orderby or $skip here.
          if (searchParams.has('$skip') || searchParams.has('$orderby')) return Promise.resolve(new Response('', { status: 400 }));
          return Promise.resolve(Response.json([
            { Id: 1, Value: 'view', IsActive: true }, { Id: 2, Value: 'view', IsActive: false },
          ]));
        }
        if (path !== 'AttributeValues') return Promise.resolve(Response.json(fixed[path] ?? []));
        const filter = searchParams.get('$filter') ?? '';
        return Promise.resolve(Response.json([...filter.matchAll(/EntityId eq (\d+)/g)].flatMap((match) => [
          { EntityId: Number(match[1]), AttributeId: 1, Value: 'SecurityRole' },
          { EntityId: Number(match[1]), AttributeId: 2, Value: PRINCIPAL },
          { EntityId: Number(match[1]), AttributeId: 3, Value: 'MNL' },
        ])));
      } });
    // The inactive row is still left out, as before.
    expect(await reader.forEnvironment('preview')).toHaveLength(1);
    expect(asked).toHaveLength(2);
    expect(logs).toEqual(['Rock access map: the paged read was refused; read it in one request instead.']);
  });
});
