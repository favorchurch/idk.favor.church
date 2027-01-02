import {
  audiencesFrom,
  rockPersonIdOf,
  describeRole,
  orderedCapabilities,
  personIdFor,
  STEWARD_KILL_SWITCH,
  botSwitch,
} from '../../../domain/idk/authorization.js';
import type { PersonAccessDirectory } from '../../../ports/idk/steward-runtime.js';
import type {
  CapabilityGrants,
  GrantEnvironment,
  ReaderTokenOwner,
  RockGroupMemberships,
  RockPersonStanding,
} from '../../../ports/idk/identity.js';
import type { PeopleNames } from '../../../ports/idk/people.js';
import { IdentityUnavailableError, type PersonContext, type RequestAuthenticator, type WorkerContext } from '../../../ports/idk/request-context.js';
import type { InternalRockAccess, SignInProvider } from '../../../ports/sign-in.js';
import { StateStoreUnavailableError, type StateStore } from '../../../ports/state-store.js';
import { jsonResponse, type RouteDefinition, type RouteHandler } from '../../router.js';
import { createDecisions, type AccessMapDecisionSource, type Decisions, type ResolvedDecision } from './decisions.js';
import { createPersonSessions, type SessionRecord } from './sessions.js';
import { createWebPolicy, withHeaders, type WebPolicy } from './web-policy.js';
import { bearerToken, type WorkerTokenVerifier } from './worker-credentials.js';

export { IDK_SESSION_COOKIE, IDK_SIGN_IN_COOKIE } from './sessions.js';
export { MAX_DECISION_TTL_MS } from './decisions.js';
export { safeReturnPath, withHeaders } from './web-policy.js';
export type { WebPolicy } from './web-policy.js';
export {
  bearerToken,
  createWorkerTokenVerifier,
  MAX_WORKER_TOKEN_SECONDS,
  WORKER_TOKEN_TYPE,
  type VerifiedWorker,
  type WorkerCredentialOptions,
  type WorkerTokenVerifier,
} from './worker-credentials.js';

export interface IdentityDependencies {
  /** Which grant rows, which Rock and which sessions apply. Must match the sign-in's Rock source. */
  readonly environment: GrantEnvironment;
  /** idk's own origin. `http://localhost` is accepted in preview only. */
  readonly serviceOrigin: string;
  /** Rock origins allowed to frame idk (`frame-ancestors`). Empty or absent: not framable. */
  readonly embedOrigins?: readonly string[];
  /** Auth0's code flow, built for this environment (`createIdkSignIn` in the Auth0 adapter). */
  readonly signIn: SignInProvider;
  /**
   * Where sessions and pending sign-ins live, already namespaced to this environment: idk's own
   * Postgres store in a deployment (migration 0017), never Ask Rock's Redis.
   */
  readonly sessions: StateStore;
  /** Where a signed-in person's name is recorded for bylines (`idk.people`). Absent: not recorded. */
  readonly names?: PeopleNames;
  /** Keep people signed in for about a year, not for the sign-in proof. Auth0 sign-in only. */
  readonly staySignedIn?: boolean;
  readonly grants: CapabilityGrants;
  readonly memberships: RockGroupMemberships;
  /**
   * Whether the person is an active, living Rock person now. Absent: nobody is, so nobody gets
   * anything (fail closed). The composition root always provides it.
   */
  readonly personStanding?: RockPersonStanding;
  /**
   * Ask Rock's rule for `ask` and `request` (Internal Homepage, then the Rock RMS site; PR 43's
   * `createRockInternalAccess`). Absent: nobody may ask or request.
   */
  readonly internalAccess?: InternalRockAccess;
  /** Live composition supplies this even when Rock has not published any grants. */
  readonly accessMap?: AccessMapDecisionSource;
  /** Account membership is checked apart from cached Rock grants, so disconnect takes effect immediately. */
  readonly basecampAvailable?: boolean;
  readonly basecampFiling?: boolean;
  readonly favorSkillsUrl?: string;
  /** Who connected the assistant a token was given to. Absent: idk cannot be read from an assistant. */
  readonly tokenOwner?: ReaderTokenOwner;
  readonly basecampMember?: (personId: string) => Promise<boolean>;
  readonly workerTokens: WorkerTokenVerifier;
  readonly now?: () => number;
  readonly random?: (bytes: number) => Buffer;
  /** At most 60 seconds (the default). */
  readonly decisionTtlMs?: number;
  readonly log?: (message: string) => void;
}

export interface Identity {
  readonly authenticator: RequestAuthenticator;
  /** `/auth/sign-in`, `/auth/callback`, `/auth/sign-out` and `GET /v1/me`. */
  readonly routes: RouteDefinition[];
  /** Origin and framing rules, for wrapping every other idk route the same way. */
  readonly policy: WebPolicy;
  /** Drop a person's cached decision now (by Rock person id). */
  forget(rockPersonId: string): void;
  /** End the current person session on this browser, returning its Set-Cookie headers. */
  signOutPerson(request: Request): Promise<Response>;
  /**
   * What a person may read now, by idk person id, for jobs that act for them later (Bananabot's
   * follow-ups). Same current-grant decision as a request; null when unknown, revoked or unavailable.
   */
  readonly people: PersonAccessDirectory;
  /**
   * The person who connected the assistant making this request, to read as and nothing more: the
   * same current-grant decision as a session, without a cookie, and without anything that writes.
   */
  tokenReader(request: Request): Promise<{ readonly caller: PersonContext } | { readonly refuse: 401 | 403 | 503 }>;
}

type Resolution =
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'no-access'; readonly session: SessionRecord }
  | { readonly kind: 'person'; readonly context: PersonContext };

/**
 * Wires the identity lane: person sessions, current-grant decisions, Bananabot's credential and
 * the browser policy. Everything that touches a provider is injected, so this module imports no
 * adapter (the integration owner builds them in `api/index.ts`).
 */
export function createIdentity(deps: IdentityDependencies): Identity {
  const now = deps.now ?? Date.now;
  const policy = createWebPolicy({
    environment: deps.environment,
    serviceOrigin: deps.serviceOrigin,
    ...(deps.embedOrigins === undefined ? {} : { embedOrigins: deps.embedOrigins }),
  });
  const decisions: Decisions = createDecisions({
    environment: deps.environment,
    grants: deps.grants,
    memberships: deps.memberships,
    ...(deps.personStanding === undefined ? {} : { personStanding: deps.personStanding }),
    ...(deps.internalAccess === undefined ? {} : { internalAccess: deps.internalAccess }),
    ...(deps.accessMap === undefined ? {} : { accessMap: deps.accessMap }),
    now,
    ...(deps.decisionTtlMs === undefined ? {} : { ttlMs: deps.decisionTtlMs }),
    ...(deps.log === undefined ? {} : { log: deps.log }),
  });
  const sessions = createPersonSessions({
    environment: deps.environment,
    store: deps.sessions,
    signIn: deps.signIn,
    policy,
    now,
    ...(deps.random === undefined ? {} : { random: deps.random }),
    ...(deps.names === undefined ? {} : { names: deps.names }),
    ...(deps.staySignedIn === undefined ? {} : { staySignedIn: deps.staySignedIn }),
  });

  async function resolve(request: Request): Promise<Resolution> {
    const session = await sessions.read(request);
    if (session === null) return { kind: 'signed-out' };
    const { rockPersonId, displayName } = session;
    const decision = await decisions.decide(rockPersonId);
    if (decision.kind === 'unavailable') return { kind: 'unavailable' };
    // Not an active Rock person now: no capability, no person context.
    if (decision.capabilities.size === 0) return { kind: 'no-access', session };
    const context = contextOf(rockPersonId, displayName, decision);
    const capabilities = new Set(decision.capabilities);
    if (deps.accessMap !== undefined && await deps.basecampMember?.(context.principal.id).catch(() => false) === true) {
      capabilities.add('ask');
      capabilities.add('request');
    }
    return { kind: 'person', context: { ...context, capabilities } };
  }

  function contextOf(rockPersonId: string, displayName: string, decision: ResolvedDecision): PersonContext {
    return {
      kind: 'person',
      principal: { kind: 'person', id: personIdFor(deps.environment, rockPersonId) },
      displayName,
      firstName: displayName.split(/\s+/)[0] ?? displayName,
      capabilities: decision.capabilities,
      capabilityScopes: decision.capabilityScopes,
      audiences: decision.audiences ?? audiencesFrom(decision.capabilities),
      ...(decision.knowledge === undefined ? {} : { knowledge: decision.knowledge }),
      ...(decision.viewRoles === undefined ? {} : { viewRoles: decision.viewRoles }),
    };
  }

  const tokenReader: Identity['tokenReader'] = async (request) => {
    const token = bearerToken(request);
    if (deps.tokenOwner === undefined || token === null) return { refuse: 401 };
    try {
      const owner = await deps.tokenOwner.ownerOf(token);
      if (owner === null) return { refuse: 401 };
      const decision = await decisions.decide(owner.rockPersonId);
      if (decision.kind === 'unavailable') return { refuse: 503 };
      const context = contextOf(owner.rockPersonId, owner.displayName, decision);
      const reading = new Set([...decision.capabilities].filter((capability) => capability.startsWith('read-')));
      if (reading.size === 0 || context.audiences.length === 0) return { refuse: 403 };
      const { kind, principal, displayName, firstName, audiences, knowledge } = context;
      return {
        caller: {
          kind, principal, displayName, firstName, audiences, capabilities: reading,
          ...(knowledge === undefined ? {} : { knowledge: { ...knowledge, bot: false, editCampuses: [] } }),
        },
      };
    } catch {
      return { refuse: 503 };
    }
  };

  const authenticator: RequestAuthenticator = {
    async person(request) {
      let resolution: Resolution;
      try {
        resolution = await resolve(request);
      } catch (error) {
        // A session store outage is not a sign-out. Anything else unexpected still reads as signed out.
        if (error instanceof StateStoreUnavailableError) throw new IdentityUnavailableError();
        return null;
      }
      if (resolution.kind === 'unavailable') throw new IdentityUnavailableError();
      return resolution.kind === 'person' ? resolution.context : null;
    },
    async worker(request): Promise<WorkerContext | null> {
      try {
        const token = bearerToken(request);
        if (token === null) return null;
        const verified = await deps.workerTokens.verify(token);
        if (verified === null) return null;
        const reader = { role: 'worker', id: verified.subject } as const;
        // The switch for every bot, then this bot's own. Engaged, or unreadable, both stop it.
        for (const name of [STEWARD_KILL_SWITCH, botSwitch(verified.subject)]) {
          if (await deps.grants.killSwitchEngaged(name, reader).catch(() => true)) return null;
        }
        return { kind: 'worker', principal: { kind: 'worker', id: verified.subject }, scopes: verified.scopes };
      } catch {
        return null;
      }
    },
  };

  /** Every identity response carries the framing policy; unsafe methods must be same-origin. */
  const guarded = (handler: RouteHandler): RouteHandler => async (request, params) => {
    const refused = policy.checkOrigin(request);
    const response = refused ?? await handler(request, params).catch(() => jsonResponse(503, { error: 'unavailable' }));
    return withHeaders(response, policy.headers);
  };

  const me: RouteHandler = async (request) => {
    const resolution = await resolve(request).catch((): Resolution => ({ kind: 'unavailable' }));
    switch (resolution.kind) {
      case 'signed-out':
        return jsonResponse(401, { error: 'signed_out' });
      case 'unavailable':
        return jsonResponse(503, { error: 'unavailable' });
      case 'no-access':
        return jsonResponse(403, { error: 'no_access' });
      case 'person': {
        const { context } = resolution;
        return jsonResponse(200, {
          person: {
            id: context.principal.id,
            name: context.displayName,
            first: context.firstName,
            role: context.audiences.includes('admins') ? 'Admin' : describeRole(context.capabilities),
          },
          capabilities: orderedCapabilities(context.capabilities),
          audiences: context.audiences,
          ...(deps.accessMap === undefined ? {} : { basecampAvailable: deps.basecampAvailable === true }),
          ...(deps.accessMap === undefined ? {} : { basecampFiling: deps.basecampFiling === true }),
          ...(deps.favorSkillsUrl === undefined ? {} : { favorSkillsUrl: deps.favorSkillsUrl }),
          ...(deps.tokenOwner === undefined ? {} : { connectAi: true }),
          ...(context.viewRoles === undefined ? {} : { viewRoles: context.viewRoles }),
        });
      }
    }
  };

  const signOut: RouteHandler = async (request) => {
    // Signing out still clears the cookie when the store cannot be read.
    const session = await sessions.read(request).catch(() => null);
    if (session !== null) decisions.forget(session.rockPersonId);
    return sessions.signOut(request);
  };

  const people: PersonAccessDirectory = {
    async audiencesOf(personId) {
      try {
        const rockPersonId = rockPersonIdOf(personId, deps.environment);
        if (rockPersonId === null) return null;
        const decision = await decisions.decide(rockPersonId);
        if (decision.kind !== 'decided' || decision.capabilities.size === 0) return null;
        return decision.audiences ?? audiencesFrom(decision.capabilities);
      } catch {
        return null;
      }
    },
    async knowledgeOf(personId) {
      const rockPersonId = rockPersonIdOf(personId, deps.environment);
      if (rockPersonId === null) return null;
      const decision = await decisions.decide(rockPersonId);
      return decision.kind === 'decided' ? decision.knowledge ?? null : null;
    },
  };

  return {
    people,
    tokenReader,
    authenticator,
    policy,
    forget: (rockPersonId) => decisions.forget(rockPersonId),
    signOutPerson: (request) => signOut(request, {}),
    routes: [
      { pattern: '/auth/sign-in', methods: { GET: guarded((request) => sessions.signIn(request)) } },
      { pattern: '/auth/callback', methods: { GET: guarded((request) => sessions.callback(request)) } },
      { pattern: '/auth/sign-out', methods: { POST: guarded(signOut) } },
      { pattern: '/v1/me', methods: { GET: guarded(me) } },
    ],
  };
}
