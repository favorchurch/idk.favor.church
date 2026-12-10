import { z } from 'zod';
import type { GrantEnvironment } from '../../ports/idk/identity.js';

export type AccessMapGrantKind = 'tier-leaders' | 'tier-staff' | 'view' | 'edit' | 'bots' | 'ask-testers' | 'operate';
export interface AccessMapGrant {
  readonly grant: AccessMapGrantKind;
  readonly principalKind: 'SecurityRole' | 'GroupRole';
  readonly principalGuid: string;
  readonly groupGuid?: string;
  readonly campus: 'MNL' | 'BNE' | 'SEL' | 'GLB';
}
const GRANTS: readonly string[] = ['tier-leaders', 'tier-staff', 'view', 'edit', 'bots', 'ask-testers', 'operate'];
import { createRockGet, idBatches, type RockReaderOptions } from './rest.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Entity = z.object({ Id: z.number().int().positive() });
const Value = z.object({ Id: z.number().int().positive(), Value: z.unknown(), IsActive: z.boolean() });
const Attribute = z.object({ Id: z.number().int().positive(), Key: z.string() });
const AttributeValue = z.object({ AttributeId: z.number().int().positive(), EntityId: z.number().int().positive(), Value: z.unknown() });
const MAX_AGE = 300_000;

/** Reads the Rock-owned map; unreadable configuration grants nothing and is never cached. */
export function createRockAccessMapV2(options: RockReaderOptions & {
  readonly definedTypeGuid: string;
  readonly environment: GrantEnvironment;
  readonly log: (message: string) => void;
  readonly now?: () => number;
}): { forEnvironment(environment: GrantEnvironment): Promise<readonly AccessMapGrant[]> } {
  const get = createRockGet(options);
  const now = options.now ?? Date.now;
  let cache: { at: number; rows: readonly AccessMapGrant[] } | undefined;
  async function load(): Promise<readonly AccessMapGrant[]> {
    if (!GUID.test(options.definedTypeGuid)) throw new Error('access map Guid missing or invalid');
    const types = await get('DefinedTypes', { $filter: `Guid eq guid'${options.definedTypeGuid}'`, $select: 'Id', $top: '2' }, Entity);
    if (types.length !== 1 || !types[0]) throw new Error('access map type unreadable');
    const typeId = types[0].Id;
    const entities = await get('EntityTypes', { $filter: "Name eq 'Rock.Model.DefinedValue'", $select: 'Id', $top: '2' }, Entity);
    if (entities.length !== 1 || !entities[0]) throw new Error('defined value entity type unreadable');
    const attrs = await get('Attributes', {
      $filter: `EntityTypeId eq ${entities[0].Id} and EntityTypeQualifierColumn eq 'DefinedTypeId' and EntityTypeQualifierValue eq '${typeId}' and (Key eq 'PrincipalKind' or Key eq 'PrincipalGuid' or Key eq 'GroupGuid' or Key eq 'Campus')`,
      $select: 'Id,Key', $top: '5',
    }, Attribute);
    const kinds = attrs.filter((a) => a.Key === 'PrincipalKind');
    const guids = attrs.filter((a) => a.Key === 'PrincipalGuid');
    const campuses = attrs.filter((a) => a.Key === 'Campus');
    const groups = attrs.filter((a) => a.Key === 'GroupGuid');
    if (kinds.length !== 1 || guids.length !== 1 || campuses.length !== 1 || groups.length !== 1 || !kinds[0] || !guids[0] || !campuses[0] || !groups[0] ||
        new Set([kinds[0].Id, guids[0].Id, campuses[0].Id, groups[0].Id]).size !== 4) throw new Error('access map attributes unreadable');
    const kindId = kinds[0].Id;
    const guidId = guids[0].Id;
    const campusId = campuses[0].Id;
    const groupId = groups[0].Id;
    const values = await get('DefinedValues', { $filter: `DefinedTypeId eq ${typeId}`, $select: 'Id,Value,IsActive', $top: '101' }, Value);
    if (values.length >= 101) throw new Error('access map exceeds limit');
    const active = values.filter((v) => v.IsActive);
    const attributes = (await Promise.all(idBatches(active.map((v) => v.Id)).map(async (ids) => {
      const entityFilter = ids.map((id) => `EntityId eq ${id}`).join(' or ');
      const rows = await get('AttributeValues', {
        $filter: `(AttributeId eq ${kindId} or AttributeId eq ${guidId} or AttributeId eq ${campusId} or AttributeId eq ${groupId}) and (${entityFilter})`,
        $select: 'AttributeId,EntityId,Value', $top: '81',
      }, AttributeValue);
      if (rows.length >= 81) throw new Error('access map attributes exceed limit');
      return rows;
    }))).flat();
    const rows: AccessMapGrant[] = [];
    let dropped = 0;
    for (const value of active) {
      const kind = attributes.filter((a) => a.EntityId === value.Id && a.AttributeId === kindId);
      const guid = attributes.filter((a) => a.EntityId === value.Id && a.AttributeId === guidId);
      const campus = attributes.filter((a) => a.EntityId === value.Id && a.AttributeId === campusId);
      const group = attributes.filter((a) => a.EntityId === value.Id && a.AttributeId === groupId);
      const rawCampus = campus[0]?.Value;
      const rawGroup = group[0]?.Value;
      if (typeof value.Value !== 'string' || !GRANTS.includes(value.Value) || kind.length !== 1 || guid.length !== 1 || campus.length !== 1 || group.length > 1 ||
          (kind[0]?.Value !== 'SecurityRole' && kind[0]?.Value !== 'GroupRole') ||
          typeof guid[0]?.Value !== 'string' || !GUID.test(guid[0].Value) ||
          (rawCampus !== 'GLB' && rawCampus !== 'MNL' && rawCampus !== 'BNE' && rawCampus !== 'SEL') ||
          (['bots', 'ask-testers', 'operate'].includes(value.Value) && rawCampus !== 'GLB') ||
          (rawGroup !== undefined && rawGroup !== '' && (typeof rawGroup !== 'string' || !GUID.test(rawGroup) || kind[0].Value !== 'GroupRole'))) { dropped++; continue; }
      rows.push({ grant: value.Value as AccessMapGrantKind, principalKind: kind[0].Value, principalGuid: guid[0].Value.toLowerCase(), campus: rawCampus,
        ...(typeof rawGroup === 'string' && rawGroup !== '' ? { groupGuid: rawGroup.toLowerCase() } : {}) });
    }
    if (dropped > 0) options.log(`Rock access map: dropped ${dropped} invalid row(s).`);
    return rows;
  }
  return {
    async forEnvironment(environment) {
      if (environment !== options.environment) {
        options.log('Rock access map environment mismatch; grantable capabilities denied.');
        return [];
      }
      const at = now();
      if (cache && at >= cache.at && at - cache.at < MAX_AGE) return cache.rows;
      cache = undefined;
      try {
        const rows = await load();
        cache = { at: now(), rows };
        return rows;
      } catch {
        options.log('Rock access map unavailable; grantable capabilities denied.');
        return [];
      }
    },
  };
}
