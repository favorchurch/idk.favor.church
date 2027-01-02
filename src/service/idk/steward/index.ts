import type { JobHandler } from '../jobs/runner.js';
import type { ActorScope, Database } from '../../../ports/idk/database.js';
import type { ObjectStore, UploadScanner } from '../../../ports/idk/object-store.js';
import type { KnowledgePublisher } from '../../../ports/idk/publisher.js';
import type { RequestAuthenticator } from '../../../ports/idk/request-context.js';
import type { ArticleRetirer, PersonAccessDirectory, StewardChatChannel } from '../../../ports/idk/steward-runtime.js';
import type { RouteDefinition } from '../../router.js';
import type { Sealer } from '../sealing.js';
import type { SavedAnswerGate } from '../ask/knowledge.js';
import { b3ActivityRoutes } from '../activity/feed.js';
import { adminGapRoutes } from '../gaps/admin.js';
import { FOLLOW_UP_KIND, followUpHandler } from '../gaps/follow-up.js';
import { GapIntake } from '../gaps/intake.js';
import { gapRoutes } from '../gaps/routes.js';
import { cronRoutes } from '../jobs/cron-route.js';
import { JobQueue } from '../jobs/queue.js';
import { JobRunner, type Batch } from '../jobs/runner.js';
import type { StewardConfig } from './config.js';
import { StewardControlPlane, switchedOff } from './control-plane.js';
import { StewardOutbox } from './outbox.js';
import { stewardRoutes } from './routes.js';

/**
 * Wires the steward lane: the person's gap routes, the operator's view of them, B3 activity,
 * Bananabot's control plane and the internal cron route. The composition root (api/) passes the
 * adapters; this file imports none.
 *
 * Bananabot runs in Dots and keeps its own queues and schedules there (founder decision #64). The
 * job queue here is only for idk's own deterministic work: follow-ups into a conversation, the
 * chat outbox, and job kinds other lanes register. Chat delivery is
 * passed only when it is enabled and configured; otherwise the outbox holds every message as
 * pending, with its reason.
 */
export interface StewardDependencies {
  readonly db: Database;
  readonly auth: RequestAuthenticator;
  /** Implemented by the knowledge lane. The only way Bananabot's text reaches readers. */
  readonly publisher: KnowledgePublisher & Partial<ArticleRetirer>;
  /** Implemented by the identity lane: a person's current audiences, for jobs that act as them. */
  readonly people: PersonAccessDirectory;
  readonly config: StewardConfig;
  readonly cronSecret: string | undefined;
  /** Scheduled jobs switched on, one setting each. Absent: none of them runs. */
  readonly cronJobs?: ReadonlySet<string>;
  readonly clock?: () => number;
  readonly chat?: StewardChatChannel;
  /** Asset storage for Bananabot's uploads. Absent: uploads answer `503 storage_unbound`. */
  readonly objects?: ObjectStore;
  readonly scanner?: UploadScanner;
  /** Job kinds other lanes queue for the steward runner. */
  readonly handlers?: Readonly<Record<string, JobHandler>>;
  /** Seals what a person sends and opens it for Bananabot and the operator. Required. */
  readonly sealer: Sealer;
  /** Whether a saved knowledge answer is still readable, so a withheld one is never sent with a question. */
  readonly savedAnswers?: SavedAnswerGate;
  /** Scheduled batches other lanes own (`attachments.purge`, `data.rewrap`), run by the same cron route. */
  readonly batches?: Readonly<Record<string, Batch>>;
}

export const SCHEDULED_KINDS = {
  followUps: FOLLOW_UP_KIND,
  outbox: 'steward.outbox',
} as const;

export function createSteward(deps: StewardDependencies) {
  const clock = deps.clock ?? Date.now;
  const queue = new JobQueue({ clock });
  const runnerScope: ActorScope = { role: 'worker', actorId: deps.config.runnerActor, audiences: [] };
  const intake = new GapIntake({
    db: deps.db, queue, clock, config: deps.config, sealer: deps.sealer,
    ...(deps.savedAnswers === undefined ? {} : { savedAnswers: deps.savedAnswers }),
  });
  const plane = new StewardControlPlane({
    db: deps.db, queue, publisher: deps.publisher, clock, config: deps.config, objects: deps.objects, scanner: deps.scanner,
    sealer: deps.sealer,
  });
  // The steward switch stops B3's queued work too: a follow-up it queued is not posted while engaged.
  const runner = new JobRunner({ db: deps.db, queue, scope: runnerScope, paused: (tx) => switchedOff(tx) })
    .register(FOLLOW_UP_KIND, followUpHandler({ db: deps.db, people: deps.people, clock, sealer: deps.sealer }));
  for (const [kind, handler] of Object.entries(deps.handlers ?? {})) runner.register(kind, handler);
  const outbox = new StewardOutbox({
    db: deps.db, clock, scope: runnerScope, deliveryEnabled: deps.config.deliveryEnabled,
    chat: deps.config.deliveryEnabled ? deps.chat : undefined,
  });
  const batches: Record<string, Batch> = {
    ...deps.batches,
    ...runner.batches(),
    [SCHEDULED_KINDS.outbox]: async () => ({ ...(await outbox.drain()) }),
  };
  const routes: RouteDefinition[] = [
    ...gapRoutes({ auth: deps.auth, intake, serviceOrigin: deps.config.serviceOrigin }),
    ...adminGapRoutes({
      db: deps.db, auth: deps.auth, serviceOrigin: deps.config.serviceOrigin, clock, config: deps.config, sealer: deps.sealer,
    }),
    ...b3ActivityRoutes({ db: deps.db, auth: deps.auth, clock }),
    ...stewardRoutes({
      auth: deps.auth, plane,
      ...(deps.config.workerToolLimits === undefined ? {} : { workerToolLimits: deps.config.workerToolLimits }),
    }),
    ...cronRoutes({ secret: deps.cronSecret, batches, ...(deps.cronJobs === undefined ? {} : { switchedOn: deps.cronJobs }) }),
  ];
  return { routes, queue, intake, plane, runner, outbox, batches };
}
