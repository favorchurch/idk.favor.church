import { describe, expect, it } from 'vitest';
import { accessScope, mayEdit, mayView, principalKey, tiersAt, withinView, type AccessMapGrant, type AccessV2 } from '../src/domain/idk/access-v2.js';

const grant = (kind: AccessMapGrant['grant'], campus: AccessMapGrant['campus']): AccessMapGrant =>
  ({ grant: kind, campus, principalKind: 'SecurityRole', principalGuid: 'synthetic' });
const person = (grants: AccessMapGrant[] = []): AccessV2 => ({ active: true, familyCampus: 'SEL', grants });

describe('v2 article access', () => {
  it('matches exact tiers and campus, and extends held tiers only through explicit campus grants', () => {
    const access = person([grant('tier-staff', 'SEL'), grant('edit', 'MNL')]);
    expect([...tiersAt(access, 'MNL')]).toEqual(['staff', 'signed-in']);
    expect(mayView(access, { campuses: ['MNL'], audiences: ['staff'] })).toBe(true);
    expect(mayView(access, { campuses: ['BNE'], audiences: ['staff'] })).toBe(false);
    expect(mayView(access, { campuses: ['MNL'], audiences: ['leaders'] })).toBe(false);
    expect(mayView(access, { campuses: ['SEL'], audiences: ['signed-in'] })).toBe(true);
  });
  it('permits a person without a family campus only all-campus signed-in content absent other grants', () => {
    const access: AccessV2 = { active: true, familyCampus: null, grants: [] };
    expect(mayView(access, { campuses: ['MNL', 'BNE', 'SEL'], audiences: ['signed-in'] })).toBe(true);
    expect(mayView(access, { campuses: ['MNL'], audiences: ['signed-in'] })).toBe(false);
    expect(mayView({ ...access, active: false }, { campuses: ['MNL', 'BNE', 'SEL'], audiences: ['signed-in'] })).toBe(false);
  });
  it('keeps scoped membership keys distinct and snapshots only resolved access', () => {
    const plain = { ...grant('tier-leaders', 'MNL'), principalKind: 'GroupRole' } as const;
    expect(principalKey(plain)).not.toEqual(principalKey({ ...plain, groupGuid: 'a-group' }));
    const held = accessScope(person([grant('tier-staff', 'SEL'), grant('edit', 'MNL')]));
    expect(held.editCampuses).toEqual(['MNL']);
    expect(withinView(held, { campuses: ['SEL', 'MNL'], audiences: ['staff'] })).toBe(true);
    expect(withinView(held, { campuses: ['SEL', 'MNL', 'BNE'], audiences: ['staff'] })).toBe(false);
    expect(withinView(held, { campuses: ['SEL'], audiences: ['signed-in', 'leaders'] })).toBe(false);
    const noCampus = accessScope({ active: true, familyCampus: null, grants: [] });
    expect(withinView(noCampus, { campuses: ['MNL', 'BNE', 'SEL'], audiences: ['signed-in'] })).toBe(true);
    expect(withinView(noCampus, { campuses: ['MNL'], audiences: ['signed-in'] })).toBe(false);
  });
  it('grants admins and staff at the mapped campus and for global operators', () => {
    const admin = person([grant('tier-admins', 'MNL')]);
    expect(mayView(admin, { campuses: ['MNL'], audiences: ['admins'] })).toBe(true);
    expect(mayView(admin, { campuses: ['MNL'], audiences: ['staff'] })).toBe(true);
    expect(mayView(admin, { campuses: ['SEL'], audiences: ['admins'] })).toBe(false);
    expect(mayView(admin, { campuses: ['MNL'], audiences: ['leaders'] })).toBe(false);
    const operator = person([grant('operate', 'GLB'), grant('tier-admins', 'GLB')]);
    expect(mayView(operator, { campuses: ['SEL'], audiences: ['admins'] })).toBe(true);
    expect(mayView(operator, { campuses: ['BNE'], audiences: ['staff'] })).toBe(true);
    expect(mayEdit(operator, { campuses: ['BNE'], audiences: ['admins'] })).toBe(false);
    const mappedOperator = person([...operator.grants, grant('edit', 'GLB')]);
    expect(mayEdit(mappedOperator, { campuses: ['BNE'], audiences: ['admins'] })).toBe(true);
    expect(mayView(person([grant('tier-staff', 'SEL')]), { campuses: ['SEL'], audiences: ['admins'] })).toBe(false);
  });

  it('restricts edits and moves to edit campuses and held tiers, with bots highest', () => {
    const access = person([grant('tier-staff', 'SEL'), grant('edit', 'MNL')]);
    const before = { campuses: ['MNL'] as const, audiences: ['staff'] as const };
    expect(mayEdit(access, before)).toBe(true);
    expect(mayEdit(access, before, { campuses: ['MNL', 'BNE'], audiences: ['staff'] })).toBe(false);
    expect(mayEdit(access, before, { campuses: ['MNL'], audiences: ['leaders'] })).toBe(false);
    expect(mayEdit(person([grant('bots', 'GLB')]), before, { campuses: ['BNE'], audiences: ['leaders'] })).toBe(true);
  });
});
