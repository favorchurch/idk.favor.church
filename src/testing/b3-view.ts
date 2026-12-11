import { CAMPUSES, type CampusTier, type KnowledgeAccess, type Tier } from '../domain/b3/access-v2.js';

/** Tests that used ranked grants now give their synthetic actor explicit campus and tier pairs. */
export function syntheticView(tiers: readonly Tier[], canEdit = false): KnowledgeAccess {
  const pairs = CAMPUSES.flatMap((campus) => tiers.map((tier): CampusTier => `${campus}:${tier}`));
  return { pairs, signedInAll: false, bot: false, editCampuses: canEdit ? CAMPUSES : [] };
}
