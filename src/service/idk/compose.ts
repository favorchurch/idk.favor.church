// Composes the idk application from the lanes (ADR 0019). Every adapter is passed in, so this
// module imports none; `api/index.ts` builds them from the environment. Anything not yet bound
// (object storage, secrets, a scanner, filing, delivery) is refused clearly, never faked.
import type { Database, Queryable } from '../../ports/idk/database.js';
import type { FieldCipher } from '../../ports/idk/encryption.js';
import type { FilingProvider, DelegatedAuthorizer, SecretStore } from '../../ports/idk/filing.js';
import type { ObjectStore, UploadScanner } from '../../ports/idk/object-store.js';
import type { StateStore } from '../../ports/state-store.js';
import type { ModelGateway } from '../../model-gateway/gateway.js';
import type { RouteDefinition } from '../router.js';
import { createAskRoutes } from './ask/routes.js';
import type { IdkAskTemplateCatalog } from './ask/dependencies.js';
import type { KnowledgeRetriever, SavedAnswerGate } from './ask/knowledge.js';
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
import { purgeDelegatedSecrets } from './ask/delegated-secrets.js';
import { basecampMembership } from './ask/connections.js';
import { Sealer } from './sealing.js';
import { rewrapBatch } from './sealing-rewrap.js';
import type { StewardConfig } from './steward/config.js';
// Dots bridge (OAuth + MCP for Bananabot's dot): docs/architecture/idk-dots-bridge.md.
import { createDotsBridgeRoutes, type DotsBridge } from './oauth/index.js';
import { ReaderLinks } from './chat/links.js';
import { createReaderRoutes, withConnectPage } from './chat/routes.js';

export interface IdkApplicationDependencies {
  readonly db: Database;
  /** Where the assistants people connect are kept (migration 0030). Absent: idk cannot be read from an assistant. */
  readonly readerLinks?: StateStore;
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
  /** Scheduled jobs switched on, one setting each (`scheduledJobsFromEnv`). Absent: none runs. */
  readonly cronJobs?: ReadonlySet<string>;
  /** Bound once the storage decision is made (issue #56). Absent: uploads are refused. */
  readonly objects?: ObjectStore;
  readonly scanner?: UploadScanner;
  /** Bound once a secret store exists for delegated grants. Absent: Basecamp connection is off. */
  readonly secrets?: SecretStore;
  readonly connections?: { readonly authorizer: DelegatedAuthorizer; readonly redirectUri: string; readonly accountRef?: string };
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
          // A question is a sentence, not search syntax: every word is not required. Every word
          // is tried first, so a question that matches whole keeps its best articles.
          const all = await search(tx, question, {}, limit, false);
          const hits = all.length > 0 ? all : await search(tx, question, {}, limit, false, 'most');
          return hits.map((hit) => ({
            articleId: hit.article.id,
            revisionId: hit.revisionId,
            slug: hit.article.slug,
            title: hit.article.title,
            outdated: hit.article.state === 'outdated',
            passage: `${hit.article.summary}\n${hit.snippet.replaceAll('**', '')}`.trim(),
          }));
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
             JOIN idk.revisions r ON r.article_id = a.id AND r.id = a.published_revision_id
             WHERE a.state IN ('active','outdated') AND a.published_revision_id::text = d.revision_id
               AND idk.can_view(a.campuses, a.audiences) AND idk.can_view(r.campuses, r.audiences)
               AND r.change <> 'contribution'`,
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
  const member = deps.connections === undefined || deps.secrets === undefined
    ? undefined : basecampMembership(deps.db, deps.secrets, deps.connections, now);
  const links = deps.readerLinks === undefined ? undefined : new ReaderLinks(deps.readerLinks, deps.identity.environment, now);
  const identity = createIdentity({
    ...deps.identity, ...(links === undefined ? {} : { tokenOwner: links }), ...(member === undefined ? {} : { basecampMember: member, basecampAvailable: true }),
    basecampFiling: deps.filing !== undefined,
    names: deps.identity.names ?? namesDirectory(deps.db, now),
  });
  const auth = identity.authenticator;
  const publisher = new PostgresKnowledgePublisher({ db: deps.db, now, linkHosts: deps.linkHosts });
  const { retriever, savedAnswers } = knowledgeForAsk(deps.db);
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
    ...(deps.cronJobs === undefined ? {} : { cronJobs: deps.cronJobs }),
    clock: now,
    sealer,
    savedAnswers,
    batches: {
      // The 30-day purge: shreds each file's key first, then deletes the object (ADR 0018).
      'attachments.purge': async () => ({ ...(await purgeExpiredAttachments(deps.db, objects ?? UNBOUND_OBJECTS, now())) }),
      // Rotation: moves sealed rows onto the active key without decrypting content.
      'data.rewrap': async () => ({ ...(await rewrapBatch(deps.db, deps.cipher)) }),
      // Expired person sessions and pending sign-ins (migration 0017). Expired rows are refused on read anyway.
      [SESSIONS_PURGE]: async () => {
        const sessions = await purgeExpiredSessions(deps.db, now());
        const grants = await purgeDelegatedSecrets(deps.db);
        return { ...sessions, delegatedSecretsPurged: grants.purged };
      },
    },
    // Bananabot's asset uploads: refused until both a private store and a scanner are bound.
    ...(deps.objects !== undefined && deps.scanner !== undefined ? { objects: deps.objects, scanner: deps.scanner } : {}),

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
      ...(deps.identity.log === undefined ? {} : { log: deps.identity.log }),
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
    ...(deps.dotsBridge === undefined ? [] : createDotsBridgeRoutes({
      bridge: deps.dotsBridge, db: deps.db, auth, stewardRoutes: steward.routes, now,
      signOutPerson: (request) => identity.signOutPerson(request),
    })),
  ];
  // Reading idk from an assistant, as the person who connected it.
  if (links === undefined) return { routes, headers: identity.policy.headers };
  return {
    routes: withConnectPage([...routes, ...createReaderRoutes({
      db: deps.db, serviceOrigin: deps.serviceOrigin, linkHosts: deps.linkHosts, reader: identity.tokenReader,
      links, auth, environment: deps.identity.environment,
      ...(deps.identity.log === undefined ? {} : { log: deps.identity.log }),
    })]),
    headers: identity.policy.headers,
  };
}
