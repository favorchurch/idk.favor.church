import { z } from 'zod';
import type { NoticeDelivery, NoticeDeliveryResult } from '../../ports/notice-delivery.js';
import type { NoticeRenderer } from '../../ports/notice-renderer.js';
import type { NotificationLedger } from '../../ports/notification-ledger.js';
import type { NotificationPreferences } from '../../ports/notification-preferences.js';
import type { RecipientDirectory, VerifiedChatRecipient } from '../../ports/recipient-directory.js';
import type { RequestStateRead, RequestStateReader } from '../../ports/request-state-reader.js';
import { fingerprint } from '../fingerprint.js';
import {
  chatMessageId,
  deliveryDedupeKey,
  DeliveryReceiptSchema,
  NotificationEventSchema,
  type DeliveryReceipt,
  type DeliverySkipReason,
} from '../notification.js';
import { ExternalRequestRefSchema, type ExternalRequestRef } from '../refs.js';
import { deriveCandidates, type CandidateNotice } from './derive.js';
import type {
  NoticeOutcome,
  NoticeUnknownReason,
  NotificationRunRecord,
  NotificationRunResult,
  RunOutcome,
} from './outcomes.js';
import { RequestStateSchema, type RequestState } from './request-state.js';
import {
  DEFAULT_MAX_NOTICE_AGE_MS,
  isSelfInflicted,
  isTooOld,
  optInDecision,
  tickIsEnough,
  type CompletionEvidenceRule,
} from './rules.js';

const ProviderTokenSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_.:-]+$/);

/**
 * What the engine accepts from an inbound event or a sweep: a pointer, and for
 * an event its ID and kind. Any other field is discarded here, so a payload
 * can never contribute a recipient, a title or any text (ADR 0004).
 *
 * The adapter resolves a pointer to a comment into its parent request before
 * calling, by reading it, and refuses requests outside the configured
 * container.
 */
export const NotificationHintSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('webhook'),
    eventId: ProviderTokenSchema,
    eventKind: ProviderTokenSchema,
    request: ExternalRequestRefSchema,
  }),
  z.object({
    source: z.literal('sweep'),
    request: ExternalRequestRefSchema,
  }),
]);

export type NotificationHint = z.infer<typeof NotificationHintSchema>;

export interface NotificationEnginePorts {
  readonly reader: RequestStateReader;
  readonly directory: RecipientDirectory;
  readonly preferences: NotificationPreferences;
  readonly ledger: NotificationLedger;
  readonly delivery: NoticeDelivery;
  readonly renderer: NoticeRenderer;
}

export interface NotificationEngineOptions {
  /** The provider person IDs this system itself acts as. Their changes never notify anyone. */
  readonly systemPersonIds: readonly string[];
  /** The version of the notification policy in force, carried on every notice event. */
  readonly policyVersion: string;
  readonly now?: () => Date;
  readonly maxNoticeAgeMs?: number;
  readonly completionEvidence?: CompletionEvidenceRule;
}

interface RunContext {
  readonly at: string;
  auditRecorded: boolean;
}

type PauseState = boolean | 'unavailable';

const sameRecord = (a: ExternalRequestRef, b: ExternalRequestRef): boolean =>
  a.provider === b.provider && a.account === b.account && a.container === b.container && a.recordId === b.recordId;

/**
 * The provider-neutral notification bridge: from a hint, to a fresh read, to
 * at most one private notice per person per change.
 *
 * The same entry point serves an inbound event and a reconciliation sweep.
 * Both derive the same candidates from the same state, so the meaning-level
 * key makes them agree on one notice. Every notice ends as sent, skipped with
 * a reason, failed, or unknown; the engine never reports "nothing happened"
 * when it could not find out.
 */
export class NotificationEngine {
  private readonly systemPersonIds: ReadonlySet<string>;
  private readonly now: () => Date;
  private readonly maxNoticeAgeMs: number;
  private readonly completionEvidence: CompletionEvidenceRule;

  constructor(
    private readonly ports: NotificationEnginePorts,
    private readonly options: NotificationEngineOptions,
  ) {
    this.systemPersonIds = new Set(options.systemPersonIds);
    this.now = options.now ?? (() => new Date());
    this.maxNoticeAgeMs = options.maxNoticeAgeMs ?? DEFAULT_MAX_NOTICE_AGE_MS;
    this.completionEvidence = options.completionEvidence ?? tickIsEnough;
  }

  async handle(input: unknown): Promise<NotificationRunResult> {
    const run: RunContext = { at: this.now().toISOString(), auditRecorded: true };

    const parsed = NotificationHintSchema.safeParse(input);
    if (!parsed.success) {
      return this.finish(run, null, { status: 'rejected', reason: 'invalid-hint' });
    }
    const hint = parsed.data;

    // 1. Ingress: drop a provider event that was already processed to completion.
    const ingressKey =
      hint.source === 'webhook'
        ? fingerprint(['ingress', hint.request.provider, hint.request.account, hint.eventId])
        : null;
    if (ingressKey !== null) {
      try {
        if (await this.ports.ledger.hasProcessedEvent(ingressKey)) {
          return this.finish(run, hint, { status: 'duplicate-event' });
        }
      } catch {
        return this.finish(run, hint, { status: 'unknown', reason: 'ledger-unavailable' });
      }
    }

    // 2. The fresh read. Everything after this comes from it.
    let read: RequestStateRead;
    try {
      read = await this.ports.reader.readRequestState(hint.request);
    } catch {
      return this.finish(run, hint, { status: 'unknown', reason: 'read-failed' });
    }
    if (read.status === 'not-found') {
      await this.markProcessed(run, ingressKey);
      return this.finish(run, hint, { status: 'request-not-found' });
    }
    const stateParse = RequestStateSchema.safeParse(read.state);
    if (!stateParse.success) {
      return this.finish(run, hint, { status: 'unknown', reason: 'read-invalid' });
    }
    const state = stateParse.data;
    if (!sameRecord(state.ref, hint.request)) {
      return this.finish(run, hint, { status: 'unknown', reason: 'read-mismatch' });
    }

    // 3. Derive, then take each candidate through the pipeline.
    const derivation = deriveCandidates(state, this.completionEvidence);
    const paused = await this.readPauseSwitch();
    const sourceEventId = hint.source === 'webhook' ? hint.eventId : 'sweep';

    const notices: NoticeOutcome[] = derivation.requesterUnknown.map((kind) => ({
      kind,
      recipient: null,
      dedupeKey: null,
      status: 'skipped',
      reason: 'requester-unknown',
    }));
    const seenKeys = new Set<string>();
    for (const candidate of derivation.candidates) {
      const dedupeKey = deliveryDedupeKey(
        NotificationEventSchema.parse({
          kind: candidate.kind,
          sourceEventId,
          request: state.ref,
          sourceRecordId: candidate.sourceRecordId,
          recipient: { providerPersonId: candidate.recipient },
          stateVersion: candidate.stateVersion,
          policyVersion: this.options.policyVersion,
        }),
      );
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);
      notices.push(await this.process(run, state, candidate, dedupeKey, paused));
    }

    const complete = notices.every((notice) => notice.status === 'sent' || notice.status === 'skipped');
    if (complete) {
      await this.markProcessed(run, ingressKey);
    }
    return this.finish(run, hint, { status: 'processed', complete, notices });
  }

  private async process(
    run: RunContext,
    state: RequestState,
    candidate: CandidateNotice,
    dedupeKey: string,
    paused: PauseState,
  ): Promise<NoticeOutcome> {
    const identity = { kind: candidate.kind, recipient: candidate.recipient, dedupeKey };
    const skip = async (reason: DeliverySkipReason): Promise<NoticeOutcome> => {
      await this.recordReceipt(run, { outcome: 'skipped', dedupeKey, reason, at: run.at });
      return { ...identity, status: 'skipped', reason };
    };
    const unknown = (reason: NoticeUnknownReason): NoticeOutcome => ({ ...identity, status: 'unknown', reason });

    // Meaning-level dedupe first: once a notice was delivered, that is the
    // fact to report on every later read, whatever has changed since (an
    // opt-out, a pause, a mention now read as another kind).
    let receipts: readonly DeliveryReceipt[];
    try {
      receipts = await this.ports.ledger.receiptsFor(dedupeKey);
    } catch {
      return unknown('ledger-unavailable');
    }
    if (receipts.some((receipt) => receipt.outcome === 'sent')) {
      return skip('duplicate');
    }

    if (candidate.withheld !== undefined) {
      return skip(candidate.withheld);
    }

    // Suppress what this system, or the recipient, did themselves.
    if (paused === 'unavailable') {
      return unknown('pause-switch-unavailable');
    }
    if (paused) {
      return skip('paused');
    }
    if (isSelfInflicted(candidate, this.systemPersonIds)) {
      return skip('self-action');
    }

    // Resolve: a verified mapping, or nobody.
    let recipient: VerifiedChatRecipient | null;
    try {
      recipient = await this.ports.directory.verifiedRecipientFor(candidate.recipient);
    } catch {
      return unknown('directory-unavailable');
    }
    if (recipient === null) {
      return skip('no-verified-chat-identity');
    }

    // Policy: opt-in, and nothing from before the opt-in or too long ago.
    let optedInSince: string | null;
    try {
      optedInSince = await this.ports.preferences.optedInSince(candidate.recipient, candidate.kind);
    } catch {
      return unknown('preferences-unavailable');
    }
    const decision = optInDecision(optedInSince, candidate.occurredAt);
    if (decision !== 'eligible') {
      return skip(decision);
    }
    if (isTooOld(candidate.occurredAt, this.now(), this.maxNoticeAgeMs)) {
      return skip('too-old');
    }

    // Never point someone at a request they cannot open.
    let canSee: boolean;
    try {
      canSee = await this.ports.reader.canSee(state.ref, candidate.recipient);
    } catch {
      return unknown('access-check-unavailable');
    }
    if (!canSee) {
      return skip('recipient-lacks-access');
    }

    // Deliver with the derived message ID, then record.
    const notice = this.ports.renderer.render({
      kind: candidate.kind,
      requestTitle: state.title,
      requestUrl: state.ref.url,
    });
    const messageId = chatMessageId(dedupeKey);
    const attempt = receipts.filter((receipt) => receipt.outcome === 'failed').length + 1;

    let result: NoticeDeliveryResult;
    try {
      result = await this.ports.delivery.deliver({ messageId, recipient, notice });
    } catch {
      await this.recordReceipt(run, { outcome: 'failed', dedupeKey, attempt, retryable: true, at: run.at });
      return unknown('delivery-outcome-unknown');
    }
    if (result.status === 'failed') {
      await this.recordReceipt(run, {
        outcome: 'failed',
        dedupeKey,
        attempt,
        retryable: result.retryable,
        at: run.at,
      });
      return { ...identity, status: 'failed', messageId, attempt, retryable: result.retryable };
    }
    try {
      await this.ports.ledger.recordReceipt(
        DeliveryReceiptSchema.parse({ outcome: 'sent', dedupeKey, attempt, at: run.at }),
      );
    } catch {
      run.auditRecorded = false;
      return unknown('receipt-not-recorded');
    }
    return {
      ...identity,
      status: 'sent',
      messageId,
      attempt,
      alreadyAtDestination: result.status === 'already-delivered',
    };
  }

  private async readPauseSwitch(): Promise<PauseState> {
    try {
      return await this.ports.preferences.bridgePaused();
    } catch {
      return 'unavailable';
    }
  }

  private async recordReceipt(run: RunContext, receipt: DeliveryReceipt): Promise<void> {
    try {
      await this.ports.ledger.recordReceipt(DeliveryReceiptSchema.parse(receipt));
    } catch {
      run.auditRecorded = false;
    }
  }

  private async markProcessed(run: RunContext, ingressKey: string | null): Promise<void> {
    if (ingressKey === null) {
      return;
    }
    try {
      await this.ports.ledger.markEventProcessed(ingressKey, run.at);
    } catch {
      // A later repeat of this event is then processed again, which the
      // meaning-level key makes harmless.
      run.auditRecorded = false;
    }
  }

  private async finish(
    run: RunContext,
    hint: NotificationHint | null,
    outcome: RunOutcome,
  ): Promise<NotificationRunResult> {
    const record: NotificationRunRecord = {
      at: run.at,
      source: hint?.source ?? 'unknown',
      providerEventId: hint?.source === 'webhook' ? hint.eventId : null,
      providerEventKind: hint?.source === 'webhook' ? hint.eventKind : null,
      request:
        hint === null
          ? null
          : {
              provider: hint.request.provider,
              account: hint.request.account,
              container: hint.request.container,
              recordId: hint.request.recordId,
            },
      status: outcome.status,
      reason: outcome.status === 'rejected' || outcome.status === 'unknown' ? outcome.reason : null,
      notices:
        outcome.status === 'processed'
          ? outcome.notices.map((notice) => ({
              kind: notice.kind,
              status: notice.status,
              reason: notice.status === 'skipped' || notice.status === 'unknown' ? notice.reason : null,
              dedupeKey: notice.dedupeKey,
            }))
          : [],
    };
    try {
      await this.ports.ledger.recordRun(record);
    } catch {
      run.auditRecorded = false;
    }
    return { ...outcome, auditRecorded: run.auditRecorded };
  }
}
