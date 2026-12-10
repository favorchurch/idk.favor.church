// Composes the idk application from the lanes (ADR 0019). Every adapter is passed in, so this
// module imports none; `api/index.ts` builds them from the environment. Anything not yet bound
// (object storage, secrets, a scanner, filing, delivery) is refused clearly, never faked.
import type { Worker } from '../../ports/idk/access.js';
import type { Database, Queryable } from '../../ports/idk/database.js';
import type { FieldCipher } from '../../ports/idk/encryption.js';
import type { FilingProvider, DelegatedAuthorizer, SecretStore } from '../../ports/idk/filing.js';
import type { ObjectStore, UploadScanner } from '../../ports/idk/object-store.js';
import type { ModelGateway } from '../../model-gateway/gateway.js';
import type { RouteDefinition } from '../router.js';
import { createAskRoutes } from './ask/routes.js';
import type { IdkAskTemplateCatalog } from './ask/dependencies.js';
import type { KnowledgeHit, KnowledgeRetriever, SavedAnswerGate } from './ask/knowledge.js';
import { createIdentity, type IdentityDependencies } from './identity/index.js';
import { purgeExpiredSessions, SESSIONS_PURGE } from './identity/session-purge.js';
import { namesDirectory } from './people.js';
import { personScope } from './knowledge/http.js';
import { PostgresKnowledgePublisher } from './knowledge/publisher.js';
import { search } from './knowledge/read.js';
import { createKnowledgeRoutes } from './knowledge/routes.js';
import { createSteward } from './steward/index.js';
import { createOwnAgentRoutes } from './own-agent/index.js';
import { createModelRoutes } from './model/routes.js';
import { ModelSettings } from './model/settings.js';
import { UsageService, type UsageOptions } from './model/usage.js';
import { createUsageRoutes } from './model/usage-routes.js';
import { purgeExpiredAttachments } from './attachments/index.js';
import { Sealer } from './sealing.js';
import { rewrapBatch } from './sealing-rewrap.js';
import type { StewardConfig } from './steward/config.js';
// Dots bridge (OAuth + MCP for Bananabot's dot): docs/architecture/idk-dots-bridge.md.
import { createDotsBridgeRoutes, type DotsBridge } from './oauth/index.js';

export const CONTRIBUTION_JOB = 'knowledge.contribution';

export interface IdkApplicationDependencies {
  readonly db: Database;
  /**
   * The environment's key for private content (`IDK_DATA_KEYS`). Required: without it idk is not
   * mounted, so nothing private is ever written in clear.
   */
  readonly cipher: FieldCipher;
  readonly identity: IdentityDependencies;
  readonly serviceOrigin: string;
  readonly gateway: ModelGateway;
  readonly model: string;
  readonly linkHosts: readonly string[];
  readonly templates: IdkAskTemplateCatalog;
  readonly steward: StewardConfig;
  readonly cronSecret: string | undefined;
  /** Bound once the storage decision is made (issue #56). Absent: uploads are refused. */
  readonly objects?: ObjectStore;
  readonly scanner?: UploadScanner;
  /** Bound once a secret store exists for delegated grants. Absent: Basecamp connection is off. */
  readonly secrets?: SecretStore;
  readonly connections?: { readonly authorizer: DelegatedAuthorizer; readonly redirectUri: string };
  /** Live filing is a separate gate. Absent: filing answers "not switched on". */
  readonly filing?: { readonly provider: FilingProvider; readonly reconcileWindowMs: number };
  readonly now?: () => number;
  /** Dots bridge. Absent: no OAuth server and no `/mcp`. Its verifier must already be in `identity.workerTokens`. */
  readonly dotsBridge?: DotsBridge;
  /**
   * The operator's model settings. The entrypoint builds it first when the gateway reads the stored
   * key through it. Absent: built here, answering `available` from `gateway.access`.
   */
  readonly modelSettings?: ModelSettings;
  readonly readAdminCost?: UsageOptions['readCost'];
}

export interface IdkApplication {
  readonly routes: RouteDefinition[];
  /** Headers every response carries (framing and origin policy). */
  readonly headers: Readonly<Record<string, string>>;
}

class Unbound extends Error {
  constructor(what: string) {
    super(`${what} is not configured in this deployment.`);
  }
}

/** Storage that refuses: attachments stay off until a private store is bound. */
export const UNBOUND_OBJECTS: ObjectStore = {
  put: () => Promise.reject(new Unbound('File storage')),
  get: () => Promise.resolve(null),
  remove: () => Promise.resolve(),
  absenceVerified: () => Promise.resolve(true),
};
export const REJECTING_SCANNER: UploadScanner = { scan: () => Promise.resolve('rejected') };
export const UNBOUND_SECRETS: SecretStore = {
  put: () => Promise.reject(new Unbound('The secret store')),
  get: () => Promise.resolve(null),
  remove: () => Promise.resolve(),
};

/** Ask's knowledge seams, backed by the knowledge lane's permission-filtered reads. */
export function knowledgeForAsk(db: Database): {
  retriever: KnowledgeRetriever;
  savedAnswers: SavedAnswerGate;
} {
  return {
    retriever: {
      async retrieve({ person, question, limit }) {
        return db.transaction(personScope(person), async (tx) => {
          const reader = { actorId: person.principal.id, audiences: person.audiences };
          const hits = await search(tx, reader, question, {}, limit);
          if (hits.length === 0) return [];
          const ids = hits.map((h) => h.article.id);
          const published = await tx.query<{ id: string; revision_id: string }>(
            `SELECT id::text AS id, published_revision_id::text AS revision_id FROM idk.articles
             WHERE id::text = ANY ($1::text[]) AND state = 'active' AND published_revision_id IS NOT NULL`, [ids]);
          const revisionOf = new Map(published.rows.map((r) => [r.id, r.revision_id]));
          const out: KnowledgeHit[] = [];
          for (const hit of hits) {
            const revisionId = revisionOf.get(hit.article.id);
            if (revisionId === undefined) continue;
            out.push({
              articleId: hit.article.id,
              revisionId,
              slug: hit.article.slug,
              title: hit.article.title,
              passage: `${hit.article.summary}\n${hit.snippet.replaceAll('**', '')}`.trim(),
            });
          }
          return out;
        });
      },
    },
    savedAnswers: {
      async readable({ person, dependencies, tx }) {
        if (dependencies.length === 0) return false;
        // Row policies drop articles outside the person's audiences; each dependency must still be
        // the published text of an active article they may read now. Runs in the caller's
        // transaction when there is one (same person and audiences), so a read holds one connection.
        const check = async (q: Queryable) => {
          const rows = await q.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM unnest($1::text[], $2::text[]) AS d(article_id, revision_id)
             JOIN idk.articles a ON a.id::text = d.article_id
             WHERE a.state = 'active' AND a.published_revision_id::text = d.revision_id`,
            [dependencies.map((d) => d.articleId), dependencies.map((d) => d.revisionId)]);
          return rows.rows[0]?.n === dependencies.length;
        };
        return tx === undefined ? db.transaction(personScope(person), check) : check(tx);
      },
    },
  };
}

export function createIdkApplication(deps: IdkApplicationDependencies): IdkApplication {
  const now = deps.now ?? Date.now;
  // A signed-in person's name goes to idk's own names directory, for bylines (migration 0017).
  const identity = createIdentity({ ...deps.identity, names: deps.identity.names ?? namesDirectory(deps.db, now) });
  const auth = identity.authenticator;
  const publisher = new PostgresKnowledgePublisher({ db: deps.db, now, linkHosts: deps.linkHosts });
  const { retriever, savedAnswers } = knowledgeForAsk(deps.db);
  const stewardWorker: Worker = { kind: 'worker', id: deps.steward.stewardSubject };
  const objects = deps.objects;
  const sealer = new Sealer(deps.cipher);
  const modelSettings = deps.modelSettings ?? new ModelSettings({
    db: deps.db, sealer, environment: deps.identity.environment, available: deps.gateway.access.mode === 'live', now,
  });

  const steward = createSteward({
    db: deps.db,
    auth,
    publisher,
    people: identity.people,
    config: deps.steward,
    cronSecret: deps.cronSecret,
    clock: now,
    sealer,
    batches: {
      // The 30-day purge: shreds each file's key first, then deletes the object (ADR 0018).
      'attachments.purge': async () => ({ ...(await purgeExpiredAttachments(deps.db, objects ?? UNBOUND_OBJECTS, now())) }),
      // Rotation: moves sealed rows onto the active key without decrypting content.
      'data.rewrap': async () => ({ ...(await rewrapBatch(deps.db, deps.cipher)) }),
      // Expired person sessions and pending sign-ins (migration 0017). Expired rows are refused on read anyway.
      [SESSIONS_PURGE]: async () => ({ ...(await purgeExpiredSessions(deps.db, now())) }),
    },
    // Bananabot's asset uploads: refused until both a private store and a scanner are bound.
    ...(deps.objects !== undefined && deps.scanner !== undefined ? { objects: deps.objects, scanner: deps.scanner } : {}),
    handlers: {
      // A person's correction runs through the same publisher validation as everything else.
      [CONTRIBUTION_JOB]: async (lease) => {
        const id = lease.payload['contributionId'];
        if (typeof id !== 'string') throw new Error('A contribution job needs its contribution id.');
        await publisher.publishContribution(stewardWorker, id);
      },
    },
  });

  const routes: RouteDefinition[] = [
    ...identity.routes,
    ...createKnowledgeRoutes({
      db: deps.db, auth, now, linkHosts: deps.linkHosts,
      ...(objects === undefined ? {} : { objects: { read: (key: string) => objects.get(key) } }),
    }),
    ...createAskRoutes({
      db: deps.db,
      authenticate: auth,
      serviceOrigin: deps.serviceOrigin,
      gateway: deps.gateway,
      model: deps.model,
      templates: deps.templates,
      objects: deps.objects ?? UNBOUND_OBJECTS,
      scanner: deps.scanner ?? REJECTING_SCANNER,
      sealer,
      secrets: deps.secrets ?? UNBOUND_SECRETS,
      filing: deps.filing === undefined ? { mode: 'disabled' } : { mode: 'enabled', ...deps.filing },
      ...(deps.connections === undefined || deps.secrets === undefined ? {} : { connections: deps.connections }),
      knowledge: retriever,
      savedAnswers,
      now,
    }),
    ...steward.routes,
    // The operator's model settings: the stored key and live answers on or off.
    ...createModelRoutes({ authenticate: auth, serviceOrigin: deps.serviceOrigin, settings: modelSettings }),
    ...createUsageRoutes(auth, deps.serviceOrigin, new UsageService({
      db: deps.db, sealer, environment: deps.identity.environment, now,
      ...(deps.readAdminCost === undefined ? {} : { readCost: deps.readAdminCost }),
    })),
    // Bring your own AI: the original Request Intelligence workflow, for a person's own agent.
    ...createOwnAgentRoutes({ authenticate: auth, templates: deps.templates }),
    // Dots bridge: an MCP tool call runs through `steward.routes` as the worker, with a minted credential.
    ...(deps.dotsBridge === undefined ? [] : createDotsBridgeRoutes({ bridge: deps.dotsBridge, db: deps.db, auth, stewardRoutes: steward.routes, now })),
  ];
  return { routes, headers: identity.policy.headers };
}
