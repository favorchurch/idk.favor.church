import type { Principal } from '../../ports/idk/access.js';

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export interface Article {
  readonly id: string;
  readonly slug: string;
  readonly audience: string;
  readonly campus: string | null; // null means central scope, not universal access
  readonly category: string;
  readonly section: string;
  readonly topics: readonly string[];
  readonly state: 'active' | 'deprecated' | 'superseded';
  readonly replacementId: string | null;
  readonly publication: { readonly revisionId: string | null; readonly generation: number };
}

export interface SourceReference {
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly evidenceId: string; // Opaque; not a URL, prompt or attached file.
}

export interface RevisionKey {
  readonly articleId: string;
  readonly id: string;
}

export interface Revision extends RevisionKey {
  readonly title: string;
  readonly schemaVersion: number;
  readonly blocks: readonly { readonly id: string; readonly kind: string; readonly data: Json }[];
  readonly createdAt: number;
  readonly author: Principal;
  readonly contributors: readonly Principal[];
  readonly sources: readonly SourceReference[];
}

export interface Endorsement {
  readonly revision: RevisionKey;
  readonly personId: string;
  readonly at: number;
}

export interface ValidationRecord {
  readonly revision: RevisionKey;
  readonly policyVersion: string;
  readonly verdict: 'eligible' | 'blocked' | 'exception';
  readonly checkedAt: number;
  readonly reviewDueAt: number;
}
