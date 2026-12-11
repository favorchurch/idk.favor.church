import { z } from 'zod';
import type { InternalRockAccess } from '../../ports/sign-in.js';

/**
 * "Anyone who can see the internal version of Rock may use Ask Rock" (the
 * founder, 2026-12-02), decided the way Rock decides it.
 *
 * Rock grants View on a page by walking an authority chain: the page's own
 * rules in order, then its parent's, and finally the site's. The first rule
 * that matches the person decides; a page with no matching rule defers to the
 * next authority. For internal Rock that chain is Internal Homepage (Page 12),
 * then the Rock RMS site (Site 1). Read on rock-preview 2026-12-02: Page 12
 * allows 27 groups and has no deny, so anyone else falls through to Site 1,
 * which allows its own groups and then denies all users.
 *
 * This reads those rules from Rock rather than copying them, so a change made
 * in Rock (an internal Rock repository owns them) applies here too. Group membership is read
 * on every check. Fails closed: a chain that matches nothing denies, and an
 * unreadable Rock answer throws.
 */

/** Rock's `SpecialRole`: 0 none (a group rule), 1 all users, 2 all authenticated users, 3 all unauthenticated users. */
export interface RockViewRule {
  readonly allow: boolean;
  readonly specialRole: 0 | 1 | 2 | 3;
  readonly groupId: number | null;
  /** A rule for one person, through one of their aliases. Rock allows this alongside group rules. */
  readonly personAliasId: number | null;
}

/**
 * First matching rule wins, authority by authority. `memberOf` holds the
 * active security-role groups the person is an active member of; `aliases`
 * their person alias IDs. The person is always authenticated here: they are
 * signed in.
 */
export function evaluateViewChain(
  chain: readonly (readonly RockViewRule[])[],
  memberOf: ReadonlySet<number>,
  aliases: ReadonlySet<number> = new Set(),
): boolean {
  for (const rules of chain) {
    for (const rule of rules) {
      const matches =
        rule.specialRole === 1 ||
        rule.specialRole === 2 ||
        (rule.specialRole === 0 && rule.groupId !== null && memberOf.has(rule.groupId)) ||
        (rule.specialRole === 0 && rule.personAliasId !== null && aliases.has(rule.personAliasId));
      if (matches) return rule.allow;
    }
  }
  return false;
}

export type RockTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface RockInternalAccessOptions {
  /** `ROCK_API_URL`, for example `https://rock-preview.example.test/api`. */
  readonly apiUrl: string;
  /** `ROCK_API_KEY`. Held privately; sent only as Rock's `Authorization-Token` header. */
  readonly apiKey: string;
  readonly transport: RockTransport;
  /** The chain that means "internal Rock". Defaults to Internal Homepage then the Rock RMS site. */
  readonly homepageId?: number;
  readonly siteId?: number;
  /** How long the rules are reused before being read again. Membership is never cached. Defaults to 5 minutes. */
  readonly rulesTtlMs?: number;
  readonly now?: () => number;
}

const AuthRow = z.object({
  Order: z.number(),
  AllowOrDeny: z.string(),
  SpecialRole: z.number().int().min(0).max(3),
  GroupId: z.number().int().nullable().optional(),
  PersonAliasId: z.number().int().nullable().optional(),
});
const AliasRow = z.object({ Id: z.number().int() });
const EntityTypeRow = z.object({ Id: z.number().int(), Name: z.string() });
const GroupRow = z.object({ Id: z.number().int(), IsActive: z.boolean(), IsSecurityRole: z.boolean() });
const MemberRow = z.object({
  GroupId: z.number().int(),
  GroupMemberStatus: z.union([z.number(), z.string()]),
  IsArchived: z.boolean().optional(),
});

/** Ids per OData filter; Rock's validator refuses more than 100 nodes (four per id). */
const GROUP_ID_BATCH = 20;

/** Carries what failed, never the key. */
export class RockAccessError extends Error {
  override readonly name = 'RockAccessError';
}

export function createRockInternalAccess(options: RockInternalAccessOptions): InternalRockAccess {
  if (options.apiKey.trim() === '') throw new RockAccessError('The Rock API key is empty.');
  const base = new URL(options.apiUrl.endsWith('/') ? options.apiUrl : `${options.apiUrl}/`);
  if (base.protocol !== 'https:') throw new RockAccessError('The Rock API URL must use https.');
  const homepageId = options.homepageId ?? 12;
  const siteId = options.siteId ?? 1;
  const ttl = options.rulesTtlMs ?? 5 * 60_000;
  const now = options.now ?? Date.now;
  let cached: { at: number; chain: RockViewRule[][]; usableGroups: Set<number> } | null = null;

  async function get<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>): Promise<T[]> {
    const url = new URL(path, base);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await options.transport(url.toString(), {
        method: 'GET',
        headers: { 'Authorization-Token': options.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new RockAccessError(`Rock ${path} could not be reached.`);
    }
    if (!response.ok) throw new RockAccessError(`Rock ${path} answered HTTP ${String(response.status)}.`);
    const parsed = z.array(schema).safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new RockAccessError(`Rock ${path} returned something unexpected.`);
    return parsed.data;
  }

  async function rules(): Promise<{ chain: RockViewRule[][]; usableGroups: Set<number> }> {
    if (cached !== null && now() - cached.at < ttl) return cached;
    const types = await get(
      'EntityTypes',
      { $filter: "Name eq 'Rock.Model.Page' or Name eq 'Rock.Model.Site'", $select: 'Id,Name' },
      EntityTypeRow,
    );
    const pageType = types.find((type) => type.Name === 'Rock.Model.Page')?.Id;
    const siteType = types.find((type) => type.Name === 'Rock.Model.Site')?.Id;
    if (pageType === undefined || siteType === undefined) throw new RockAccessError('Rock did not name its Page and Site types.');
    const viewRules = async (entityTypeId: number, entityId: number): Promise<RockViewRule[]> =>
      (
        await get(
          'Auths',
          {
            $filter: `EntityTypeId eq ${String(entityTypeId)} and EntityId eq ${String(entityId)} and Action eq 'View'`,
            $select: 'Order,AllowOrDeny,SpecialRole,GroupId,PersonAliasId',
            $orderby: 'Order',
          },
          AuthRow,
        )
      )
        .sort((a, b) => a.Order - b.Order)
        .map((row) => ({
          allow: row.AllowOrDeny === 'A',
          specialRole: row.SpecialRole as RockViewRule['specialRole'],
          groupId: row.GroupId ?? null,
          personAliasId: row.PersonAliasId ?? null,
        }));
    const chain = [await viewRules(pageType, homepageId), await viewRules(siteType, siteId)];
    const groupIds = [...new Set(chain.flat().flatMap((rule) => (rule.groupId === null ? [] : [rule.groupId])))];
    // In batches: Rock refuses an OData filter over 100 nodes (about 24 ids), and the internal-Rock
    // chain names more groups than that (31 on rock-preview, 2026-12-10).
    const batches: number[][] = [];
    for (let i = 0; i < groupIds.length; i += GROUP_ID_BATCH) batches.push(groupIds.slice(i, i + GROUP_ID_BATCH));
    const groups = (
      await Promise.all(
        batches.map((batch) =>
          get('Groups', { $filter: batch.map((id) => `Id eq ${String(id)}`).join(' or '), $select: 'Id,IsActive,IsSecurityRole' }, GroupRow),
        ),
      )
    ).flat();
    // Rock grants through a group only while it is an active security role.
    const usableGroups = new Set(groups.filter((group) => group.IsActive && group.IsSecurityRole).map((group) => group.Id));
    cached = { at: now(), chain, usableGroups };
    return cached;
  }

  return {
    async canSeeInternalRock(rockPersonId: string): Promise<boolean> {
      if (!/^[1-9][0-9]{0,9}$/.test(rockPersonId)) return false;
      const { chain, usableGroups } = await rules();
      const members = await get(
        'GroupMembers',
        { $filter: `PersonId eq ${rockPersonId}`, $select: 'GroupId,GroupMemberStatus,IsArchived' },
        MemberRow,
      );
      const memberOf = new Set(
        members
          .filter(
            (member) =>
              (member.GroupMemberStatus === 1 || member.GroupMemberStatus === 'Active') &&
              member.IsArchived !== true &&
              usableGroups.has(member.GroupId),
          )
          .map((member) => member.GroupId),
      );
      // A rule naming one person is matched through that person's aliases. Read only when such a
      // rule exists (none on rock-preview, 2026-12-02), so the usual check costs nothing extra.
      const aliases = chain.flat().some((rule) => rule.personAliasId !== null)
        ? new Set(
            (await get('PersonAlias', { $filter: `PersonId eq ${rockPersonId}`, $select: 'Id' }, AliasRow)).map((row) => row.Id),
          )
        : new Set<number>();
      return evaluateViewChain(chain, memberOf, aliases);
    },
  };
}

/**
 * Build the access check from `ROCK_API_URL` and `ROCK_API_KEY`, the names
 * `an internal repository` uses. Neither set: `undefined`, and Ask Rock stays
 * off. Only one set: an error naming the missing one.
 */
export function createRockInternalAccessFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  transport: RockTransport,
): InternalRockAccess | undefined {
  const apiUrl = env['ROCK_API_URL']?.trim() ?? '';
  const apiKey = env['ROCK_API_KEY']?.trim() ?? '';
  if (apiUrl === '' && apiKey === '') return undefined;
  if (apiUrl === '') throw new RockAccessError('ROCK_API_URL is not set, but ROCK_API_KEY is.');
  if (apiKey === '') throw new RockAccessError('ROCK_API_KEY is not set, but ROCK_API_URL is.');
  return createRockInternalAccess({ apiUrl, apiKey, transport });
}
