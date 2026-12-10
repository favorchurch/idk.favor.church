/** V2 authorization facts. A tier grant is tied to its campus; view/edit can extend held tiers. */
export type Campus = 'MNL' | 'BNE' | 'SEL';
export type CampusGrant = Campus | 'GLB';
export type Tier = 'signed-in' | 'leaders' | 'staff' | 'admins';
export type AccessMapGrantKind = 'tier-leaders' | 'tier-staff' | 'tier-admins' | 'view' | 'edit' | 'bots' | 'ask-testers' | 'operate';
export interface AccessMapGrant {
  readonly grant: AccessMapGrantKind;
  readonly principalKind: 'SecurityRole' | 'GroupRole';
  readonly principalGuid: string;
  readonly groupGuid?: string;
  readonly campus: CampusGrant;
  /** Rock role label for the audience editor, never an authority input. */
  readonly label?: string;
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
export const TIERS: readonly Tier[] = ['signed-in', 'leaders', 'staff', 'admins'];
export type CampusTier = `${Campus}:${Tier}`;

/** Authorization only, without Rock identifiers; safe to pass to RLS or snapshot on a submission. */
export interface ViewScope {
  readonly pairs: readonly CampusTier[];
  readonly signedInAll: boolean;
  readonly bot: boolean;
}

export interface KnowledgeAccess extends ViewScope {
  readonly editCampuses: readonly Campus[];
}

export const EMPTY_VIEW: ViewScope = { pairs: [], signedInAll: false, bot: false };

const allPairs: ReadonlySet<string> = new Set(CAMPUSES.flatMap((campus) => TIERS.map((tier) => `${campus}:${tier}`)));

export function parseView(value: unknown): ViewScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const { pairs, signedInAll, bot } = value as Partial<ViewScope>;
  if (!Array.isArray(pairs) || pairs.length > allPairs.size || new Set(pairs).size !== pairs.length ||
    pairs.some((pair) => !allPairs.has(pair)) || typeof signedInAll !== 'boolean' || typeof bot !== 'boolean') return null;
  return { pairs, signedInAll, bot };
}

export function accessScope(access: AccessV2): KnowledgeAccess {
  return {
    pairs: CAMPUSES.flatMap((campus) => [...tiersAt(access, campus)].map((tier): CampusTier => `${campus}:${tier}`)),
    signedInAll: access.active && access.familyCampus === null,
    bot: access.active && access.grants.some((g) => g.grant === 'bots' && g.campus === 'GLB'),
    editCampuses: access.active ? CAMPUSES.filter((c) => access.grants.some((g) => g.grant === 'edit' && covers(g.campus, c))) : [],
  };
}

export function principalKey(grant: Pick<AccessMapGrant, 'principalKind' | 'principalGuid' | 'groupGuid'>): string {
  return `${grant.principalKind}:${grant.principalGuid}${grant.groupGuid === undefined ? '' : `:${grant.groupGuid}`}`;
}

export function views(view: ViewScope, article: ArticleScope): boolean {
  if (article.campuses.length === 0 || article.audiences.length === 0) return false;
  return view.bot || (view.signedInAll && article.audiences.includes('signed-in') && article.campuses.length === CAMPUSES.length)
    || article.campuses.some((c) => article.audiences.some((t) => view.pairs.includes(`${c}:${t}`)));
}

/** Publishing for a person may use only their own campus/tier combinations, not just any overlap. */
export function withinView(view: ViewScope, target: ArticleScope): boolean {
  if (!views(view, target)) return false;
  if (view.bot) return true;
  return target.campuses.every((c) => target.audiences.every((t) => view.pairs.includes(`${c}:${t}`)
    || (t === 'signed-in' && view.signedInAll && target.campuses.length === CAMPUSES.length)));
}

/** A move must cover every campus on either side and cannot add an unheld campus/tier pair. */
export function edits(access: KnowledgeAccess, before: ArticleScope, after: ArticleScope = before): boolean {
  if (access.bot) return true;
  if (!views(access, before) || !views(access, after)) return false;
  if ([...before.campuses, ...after.campuses].some((c) => !access.editCampuses.includes(c))) return false;
  return after.campuses.every((c) => after.audiences.every((t) =>
    (before.campuses.includes(c) && before.audiences.includes(t)) || access.pairs.includes(`${c}:${t}`)));
}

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
    if (grant.grant === 'operate' && grant.campus === 'GLB') {
      result.add('admins');
      result.add('staff');
    }
    if (!extended && !covers(grant.campus, campus)) continue;
    if (grant.grant === 'tier-leaders') result.add('leaders');
    if (grant.grant === 'tier-staff' || grant.grant === 'tier-admins') result.add('staff');
    if (grant.grant === 'tier-admins') result.add('admins');
  }
  // All active people hold signed-in as a tier, even if their family campus differs.
  if (extended) result.add('signed-in');
  return result;
}

export function mayView(access: AccessV2, article: ArticleScope): boolean {
  return views(accessScope(access), article);
}

export function mayEdit(access: AccessV2, before: ArticleScope, after: ArticleScope = before): boolean {
  return edits(accessScope(access), before, after);
}
