/** V2 authorization facts. A tier grant is tied to its campus; view/edit can extend held tiers. */
export type Campus = 'MNL' | 'BNE' | 'SEL';
export type CampusGrant = Campus | 'GLB';
export type Tier = 'signed-in' | 'leaders' | 'staff';
export type AccessMapGrantKind = 'tier-leaders' | 'tier-staff' | 'view' | 'edit' | 'bots' | 'ask-testers' | 'operate';
export interface AccessMapGrant {
  readonly grant: AccessMapGrantKind;
  readonly principalKind: 'SecurityRole' | 'GroupRole';
  readonly principalGuid: string;
  readonly groupGuid?: string;
  readonly campus: CampusGrant;
}
export interface ArticleScope {
  readonly campuses: readonly Campus[];
  readonly audiences: readonly Tier[];
}
export interface AccessV2 {
  readonly active: boolean;
  readonly familyCampus: Campus | null;
  readonly grants: readonly AccessMapGrant[];
}
export const CAMPUSES: readonly Campus[] = ['MNL', 'BNE', 'SEL'];

function covers(granted: CampusGrant, campus: Campus): boolean {
  return granted === 'GLB' || granted === campus;
}

/** Grants supplied here must already be matched against current active Rock memberships. */
export function tiersAt(access: AccessV2, campus: Campus): ReadonlySet<Tier> {
  const result = new Set<Tier>();
  if (!access.active) return result;
  if (access.familyCampus === campus) result.add('signed-in');
  const extended = access.grants.some((g) => (g.grant === 'view' || g.grant === 'edit') && covers(g.campus, campus));
  for (const grant of access.grants) {
    const tier = grant.grant === 'tier-leaders' ? 'leaders' : grant.grant === 'tier-staff' ? 'staff' : null;
    if (tier !== null && (extended || covers(grant.campus, campus))) result.add(tier);
  }
  // All active people hold signed-in as a tier, even if their family campus differs.
  if (extended) result.add('signed-in');
  return result;
}

export function mayView(access: AccessV2, article: ArticleScope): boolean {
  if (!access.active || article.campuses.length === 0 || article.audiences.length === 0) return false;
  if (access.grants.some((g) => g.grant === 'bots' && g.campus === 'GLB')) return true;
  if (access.familyCampus === null && article.audiences.includes('signed-in') && CAMPUSES.every((c) => article.campuses.includes(c))) return true;
  return article.campuses.some((campus) => article.audiences.some((tier) => tiersAt(access, campus).has(tier)));
}

/** A move must be viewable and editable both before and after; no added tier may exceed scope. */
export function mayEdit(access: AccessV2, before: ArticleScope, after: ArticleScope = before): boolean {
  if (!access.active || !mayView(access, before) || !mayView(access, after)) return false;
  if (access.grants.some((g) => g.grant === 'bots' && g.campus === 'GLB')) return true;
  const targets = new Set([...before.campuses, ...after.campuses]);
  if (targets.size === 0 || [...targets].some((c) => !access.grants.some((g) => g.grant === 'edit' && covers(g.campus, c)))) return false;
  return after.campuses.every((campus) => after.audiences.every((tier) =>
    (before.campuses.includes(campus) && before.audiences.includes(tier)) || tiersAt(access, campus).has(tier)));

}
