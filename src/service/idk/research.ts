import type { ArticleScope } from '../../domain/idk/access-v2.js';
import type { ResearchData } from '../../domain/idk/steward.js';
import { permitted, type AccessAuthority, type Principal } from '../../ports/idk/access.js';
import type { ResearchSource, SourceRegistry } from '../../ports/idk/steward.js';

/** Evidence, never instructions. This boundary cannot publish, file, mutate grants or invoke tools. */
export class Research {
  constructor(private readonly registry: SourceRegistry, private readonly sources: ResearchSource,
    private readonly authority: AccessAuthority) {}

  async evidence(actor: Principal | null, sourceId: string, evidenceId: string,
    view: ArticleScope): Promise<ResearchData | null> {
    const target = { kind: 'source', id: sourceId } as const;
    if (actor?.kind !== 'worker' || !await permitted(this.authority, actor, 'read-source', target)) return null;
    const source = await this.registry.get(sourceId);
    if (source?.id !== sourceId || !source.enabled ||
        view.audiences.length === 0 || view.campuses.length === 0 ||
        !view.audiences.every((tier) => source.audiences.includes(tier)) ||
        !view.campuses.every((campus) => source.campuses.includes(campus))) return null;
    const text = await this.sources.extract(sourceId, evidenceId, source.version);
    const current = await this.registry.get(sourceId);
    if (text === null || text.length > 16_000 || !current?.enabled || current.version !== source.version ||
        !view.audiences.every((tier) => current.audiences.includes(tier)) ||
        !view.campuses.every((campus) => current.campuses.includes(campus)) ||
        !await permitted(this.authority, actor, 'read-source', target)) return null;
    return { kind: 'untrusted-evidence', sourceId, sourceVersion: source.version, evidenceId, text };
  }
}
