import { describe, expect, it } from 'vitest';
import { NOTIFICATION_KINDS, type NotificationKind } from '../src/domain/notification.js';
import {
  NotificationEngine,
  PlaceholderNoticeRenderer,
  tickPlusQaWhereApplicable,
  type NoticeOutcome,
  type NotificationEngineOptions,
  type NotificationRunResult,
  type RequestState,
} from '../src/domain/notifications/index.js';
import {
  InMemoryNoticeDelivery,
  InMemoryNotificationLedger,
  InMemoryNotificationPreferences,
  InMemoryRecipientDirectory,
  InMemoryRequestStateReader,
} from '../src/testing/in-memory-notification-ports.js';

// Synthetic sequences only. Every person, ID, title and URL here is invented.
const REQUESTER = 'person-1001';
const TECH = 'person-2001';
const DESIGNER = 'person-2002';
const BRIDGE = 'person-9000';
const STRANGER = 'person-6666';
const OPTED_IN_SINCE = '2026-03-01T00:00:00Z';
const TITLE = 'Synthetic signup form for a fictional picnic';

const REF = {
  provider: 'in-memory',
  account: 'synthetic-account',
  container: 'synthetic-container',
  recordId: '7001',
  url: 'https://requests.example.test/records/7001',
};

function request(overrides: Partial<RequestState> = {}): RequestState {
  return {
    ref: REF,
    title: TITLE,
    createdAt: '2026-03-10T09:00:00Z',
    createdBy: REQUESTER,
    requester: REQUESTER,
    completion: null,
    qaEvidence: 'unknown',
    assignments: [],
    requestText: { author: REQUESTER, mentions: [] },
    comments: [],
    ...overrides,
  };
}

const chat = (person: string) => `chat-${person}`;

function harness(options: Partial<NotificationEngineOptions> = {}) {
  const clock = { now: new Date('2026-03-10T12:00:00Z') };
  const reader = new InMemoryRequestStateReader();
  const directory = new InMemoryRecipientDirectory();
  const preferences = new InMemoryNotificationPreferences();
  const ledger = new InMemoryNotificationLedger();
  const delivery = new InMemoryNoticeDelivery();
  for (const person of [REQUESTER, TECH, DESIGNER]) {
    directory.verify(person, chat(person));
    preferences.optIn(person, NOTIFICATION_KINDS, OPTED_IN_SINCE);
  }
  const engine = new NotificationEngine(
    { reader, directory, preferences, ledger, delivery, renderer: new PlaceholderNoticeRenderer() },
    { systemPersonIds: [BRIDGE], policyVersion: 'opt-in-1', now: () => clock.now, ...options },
  );
  return {
    clock,
    reader,
    directory,
    preferences,
    ledger,
    delivery,
    engine,
    webhook: (eventId: string, eventKind = 'record_changed') =>
      engine.handle({ source: 'webhook', eventId, eventKind, request: REF }),
    sweep: () => engine.handle({ source: 'sweep', request: REF }),
  };
}

function notices(result: NotificationRunResult): readonly NoticeOutcome[] {
  if (result.status !== 'processed') {
    throw new Error(`expected a processed run, got ${result.status}`);
  }
  return result.notices;
}

const find = (result: NotificationRunResult, kind: NotificationKind, recipient: string) =>
  notices(result).filter((n) => n.kind === kind && n.recipient === recipient);

const sentKinds = (result: NotificationRunResult) =>
  notices(result)
    .filter((n) => n.status === 'sent')
    .map((n) => `${n.kind}:${n.recipient ?? ''}`);

describe('the notification engine, end to end on synthetic sequences', () => {
  it('tells a requester, once, that the request they filed was received', async () => {
    const h = harness();
    h.reader.put(request());

    const result = await h.webhook('event-1', 'record_created');

    expect(sentKinds(result)).toEqual([`request-received:${REQUESTER}`]);
    const messages = h.delivery.messagesTo(chat(REQUESTER));
    expect(messages).toHaveLength(1);
    expect(messages[0]?.notice.text).toBe(
      `[placeholder wording, automated notice] request received: ${TITLE} ${REF.url}`,
    );
    expect(h.ledger.receipts.filter((r) => r.outcome === 'sent')).toHaveLength(1);
  });

  it('drops a duplicate event without reading the request again', async () => {
    const h = harness();
    h.reader.put(request());

    await h.webhook('event-1');
    const again = await h.webhook('event-1');

    expect(again.status).toBe('duplicate-event');
    expect(h.reader.readCount).toBe(1);
    expect(h.delivery.calls).toHaveLength(1);
  });

  it('sends one notice when a webhook and a reconciliation sweep find the same change', async () => {
    const h = harness();
    h.reader.put(request({ completion: { completedAt: '2026-03-10T11:00:00Z', completedBy: TECH } }));

    const fromWebhook = await h.webhook('event-2', 'record_completed');
    const fromSweep = await h.sweep();

    expect(sentKinds(fromWebhook)).toContain(`request-completed:${REQUESTER}`);
    expect(find(fromSweep, 'request-completed', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'duplicate' }]);
    expect(h.delivery.messagesTo(chat(REQUESTER))).toHaveLength(2); // received + completed, once each
    expect(h.delivery.calls).toHaveLength(2);
  });

  it('is the same whichever arrives first, the sweep or the webhook', async () => {
    const h = harness();
    h.reader.put(request({ completion: { completedAt: '2026-03-10T11:00:00Z', completedBy: TECH } }));

    await h.sweep();
    const late = await h.webhook('event-3', 'record_completed');

    expect(sentKinds(late)).toEqual([]);
    expect(h.delivery.calls).toHaveLength(2);
  });

  it('ignores a stale completion event that arrives after the request was reopened', async () => {
    const h = harness();
    h.reader.put(request()); // ticked at 10:00 and reopened at 10:05, before the delayed event is handled

    const stale = await h.webhook('event-completed-at-10', 'record_completed');

    expect(find(stale, 'request-completed', REQUESTER)).toEqual([]);
    expect(h.delivery.messagesTo(chat(REQUESTER)).map((m) => m.notice.text)).not.toContainEqual(
      expect.stringContaining('request completed'),
    );
  });

  it('does not ask for a reply the requester has already given, when the mention event arrives late', async () => {
    const h = harness();
    h.reader.put(
      request({
        comments: [
          { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] },
          { recordId: 'c2', author: REQUESTER, writtenAt: '2026-03-10T10:20:00Z', mentions: [] },
        ],
      }),
    );

    const late = await h.webhook('event-comment-c1', 'comment_created');

    expect(find(late, 'awaiting-reply', REQUESTER)).toMatchObject([
      { status: 'skipped', reason: 'awaiting-reply-ended' },
    ]);
    expect(find(late, 'mentioned', REQUESTER)).toEqual([]);
  });

  it('notifies again when a request is reopened and completed again', async () => {
    const h = harness();
    h.reader.put(request({ completion: { completedAt: '2026-03-10T10:00:00Z', completedBy: TECH } }));
    const first = await h.webhook('event-complete-1', 'record_completed');

    h.reader.put(request());
    const reopened = await h.webhook('event-reopen', 'record_uncompleted');

    h.reader.put(request({ completion: { completedAt: '2026-03-10T11:30:00Z', completedBy: TECH } }));
    const second = await h.webhook('event-complete-2', 'record_completed');

    expect(sentKinds(first)).toContain(`request-completed:${REQUESTER}`);
    expect(sentKinds(reopened)).toEqual([]);
    expect(sentKinds(second)).toEqual([`request-completed:${REQUESTER}`]);
    const completedIds = [first, second].map(
      (r) => find(r, 'request-completed', REQUESTER).find((n) => n.status === 'sent')?.messageId,
    );
    expect(new Set(completedIds).size).toBe(2);
  });

  it('tells a person about each of two comments that mention them', async () => {
    const h = harness();
    h.reader.put(
      request({
        comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [DESIGNER] }],
      }),
    );
    await h.webhook('event-c1', 'comment_created');
    h.reader.put(
      request({
        comments: [
          { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [DESIGNER] },
          { recordId: 'c2', author: TECH, writtenAt: '2026-03-10T11:00:00Z', mentions: [DESIGNER] },
        ],
      }),
    );
    await h.webhook('event-c2', 'comment_created');

    expect(h.delivery.messagesTo(chat(DESIGNER))).toHaveLength(2);
  });

  it('does not tell anyone twice when a comment that mentions them is edited', async () => {
    const h = harness();
    const comment = { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [DESIGNER] };
    h.reader.put(request({ comments: [comment] }));
    await h.webhook('event-created', 'comment_created');

    // The edit changes only the text, which the engine never sees.
    h.reader.put(request({ comments: [{ ...comment, mentions: [DESIGNER, DESIGNER] }] }));
    const edited = await h.webhook('event-edited', 'comment_content_changed');

    expect(find(edited, 'mentioned', DESIGNER)).toMatchObject([{ status: 'skipped', reason: 'duplicate' }]);
    expect(h.delivery.messagesTo(chat(DESIGNER))).toHaveLength(1);
  });

  it('gives a mention of the requester on their own open request one awaiting-reply notice and no mention notice', async () => {
    const h = harness();
    h.reader.put(
      request({
        comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] }],
      }),
    );

    const result = await h.webhook('event-question', 'comment_created');

    expect(find(result, 'awaiting-reply', REQUESTER)).toMatchObject([{ status: 'sent' }]);
    expect(find(result, 'mentioned', REQUESTER)).toEqual([]);
    const texts = h.delivery.messagesTo(chat(REQUESTER)).map((m) => m.notice.text);
    expect(texts.filter((t) => t.includes('awaiting your reply'))).toHaveLength(1);
    expect(texts.filter((t) => t.includes('you were mentioned'))).toHaveLength(0);
  });

  it('treats a mention of the requester after completion as an ordinary mention', async () => {
    const h = harness();
    h.reader.put(
      request({
        completion: { completedAt: '2026-03-10T10:00:00Z', completedBy: TECH },
        comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T11:00:00Z', mentions: [REQUESTER] }],
      }),
    );

    const result = await h.webhook('event-after-done', 'comment_created');

    expect(find(result, 'mentioned', REQUESTER)).toMatchObject([{ status: 'sent' }]);
    expect(find(result, 'awaiting-reply', REQUESTER)).toEqual([]);
  });

  it('does not tell the requester twice about one comment when a reopen turns its mention into awaiting reply', async () => {
    const h = harness();
    const comment = { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:30:00Z', mentions: [REQUESTER] };
    h.reader.put(
      request({ completion: { completedAt: '2026-03-10T10:00:00Z', completedBy: TECH }, comments: [comment] }),
    );
    const whileCompleted = await h.sweep();

    h.reader.put(request({ comments: [comment] })); // reopened; the requester has not commented since
    const afterReopen = await h.sweep();

    expect(find(whileCompleted, 'mentioned', REQUESTER)).toMatchObject([{ status: 'sent' }]);
    expect(find(afterReopen, 'awaiting-reply', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'duplicate' }]);
    const aboutTheComment = h.delivery
      .messagesTo(chat(REQUESTER))
      .filter((m) => m.notice.text.includes('mentioned') || m.notice.text.includes('awaiting your reply'));
    expect(aboutTheComment).toHaveLength(1);
  });

  it('does not tell the requester twice about one comment when its awaiting reply is later read as a mention', async () => {
    const h = harness();
    const comment = { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:30:00Z', mentions: [REQUESTER] };
    h.reader.put(request({ comments: [comment] }));
    const asked = await h.sweep();

    // The provider can no longer vouch for who the requester is, so the same
    // comment now reads as an ordinary mention of that person.
    h.reader.put(request({ requester: null, comments: [comment] }));
    const reread = await h.sweep();

    expect(find(asked, 'awaiting-reply', REQUESTER)).toMatchObject([{ status: 'sent' }]);
    expect(find(reread, 'mentioned', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'duplicate' }]);
    const aboutTheComment = h.delivery
      .messagesTo(chat(REQUESTER))
      .filter((m) => m.notice.text.includes('mentioned') || m.notice.text.includes('awaiting your reply'));
    expect(aboutTheComment).toHaveLength(1);
  });

  it('sends no second copy when a crash before the receipt is followed by the mention changing kind', async () => {
    const h = harness();
    const comment = { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:30:00Z', mentions: [REQUESTER] };
    h.reader.put(
      request({ completion: { completedAt: '2026-03-10T10:00:00Z', completedBy: TECH }, comments: [comment] }),
    );
    h.preferences.optOut(REQUESTER, 'request-received');
    h.preferences.optOut(REQUESTER, 'request-completed');
    h.ledger.failSentReceipts = 1;
    await h.sweep(); // "mentioned" reaches the destination, but its receipt is lost

    h.reader.put(request({ comments: [comment] }));
    const retried = await h.sweep();

    expect(find(retried, 'awaiting-reply', REQUESTER)).toMatchObject([
      { status: 'sent', alreadyAtDestination: true },
    ]);
    expect(h.delivery.messagesTo(chat(REQUESTER))).toHaveLength(1);
  });

  it('reports a notice already delivered as a duplicate even if the person has since opted out', async () => {
    const h = harness();
    h.reader.put(request());
    await h.sweep();
    h.preferences.optOut(REQUESTER, 'request-received');

    const again = await h.sweep();

    expect(find(again, 'request-received', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'duplicate' }]);
  });

  it('does not notify a requester who mentions themselves', async () => {
    const h = harness();
    h.reader.put(
      request({
        comments: [{ recordId: 'c1', author: REQUESTER, writtenAt: '2026-03-10T10:00:00Z', mentions: [REQUESTER] }],
      }),
    );

    const result = await h.webhook('event-self', 'comment_created');

    expect(find(result, 'mentioned', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'self-action' }]);
    expect(find(result, 'awaiting-reply', REQUESTER)).toEqual([]);
  });

  it('suppresses changes made by this system, and by the person who would be told', async () => {
    const h = harness();
    h.reader.put(
      request({
        completion: { completedAt: '2026-03-10T11:00:00Z', completedBy: REQUESTER },
        assignments: [
          { person: TECH, assignedAt: '2026-03-10T09:30:00Z', assignedBy: TECH },
          { person: DESIGNER, assignedAt: '2026-03-10T09:31:00Z', assignedBy: BRIDGE },
        ],
      }),
    );

    const result = await h.sweep();

    expect(find(result, 'request-completed', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'self-action' }]);
    expect(find(result, 'assigned', TECH)).toMatchObject([{ status: 'skipped', reason: 'self-action' }]);
    expect(find(result, 'assigned', DESIGNER)).toMatchObject([{ status: 'skipped', reason: 'self-action' }]);
  });

  it('notifies an assignee, and again only when they are assigned anew', async () => {
    const h = harness();
    const assigned = (at: string) => request({ assignments: [{ person: DESIGNER, assignedAt: at, assignedBy: TECH }] });
    h.reader.put(assigned('2026-03-10T09:30:00Z'));
    await h.sweep();
    await h.sweep();
    h.reader.put(assigned('2026-03-10T11:00:00Z'));
    await h.sweep();

    expect(h.delivery.messagesTo(chat(DESIGNER))).toHaveLength(2);
  });

  it('retries after a crash between sending and recording, with the same message ID and no second copy', async () => {
    const h = harness();
    h.reader.put(request());
    h.ledger.failSentReceipts = 1;

    const crashed = await h.webhook('event-1');
    const retried = await h.webhook('event-1'); // not marked processed, so the redelivery is processed

    expect(find(crashed, 'request-received', REQUESTER)).toMatchObject([
      { status: 'unknown', reason: 'receipt-not-recorded' },
    ]);
    expect(crashed.status === 'processed' && crashed.complete).toBe(false);
    expect(find(retried, 'request-received', REQUESTER)).toMatchObject([
      { status: 'sent', alreadyAtDestination: true },
    ]);
    expect(h.delivery.calls).toHaveLength(2);
    expect(h.delivery.calls[1]?.messageId).toBe(h.delivery.calls[0]?.messageId);
    expect(h.delivery.messages.size).toBe(1);
    expect(h.ledger.receipts.filter((r) => r.outcome === 'sent')).toHaveLength(1);
  });

  it('does not notify anyone who has not opted in to that kind', async () => {
    const h = harness();
    h.preferences.optOut(DESIGNER, 'mentioned');
    h.reader.put(
      request({
        comments: [
          { recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [DESIGNER, 'person-3003'] },
        ],
      }),
    );
    h.directory.verify('person-3003', chat('person-3003')); // mapped, but never chose anything

    const result = await h.sweep();

    expect(find(result, 'mentioned', DESIGNER)).toMatchObject([{ status: 'skipped', reason: 'not-opted-in' }]);
    expect(find(result, 'mentioned', 'person-3003')).toMatchObject([{ status: 'skipped', reason: 'not-opted-in' }]);
    expect(h.delivery.messagesTo(chat(DESIGNER))).toEqual([]);
  });

  it('does not tell someone about what happened before they opted in', async () => {
    const h = harness();
    h.preferences.optIn(DESIGNER, ['mentioned'], '2026-03-10T10:30:00Z');
    h.reader.put(
      request({
        comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [DESIGNER] }],
      }),
    );

    const result = await h.sweep();

    expect(find(result, 'mentioned', DESIGNER)).toMatchObject([{ status: 'skipped', reason: 'before-opt-in' }]);
  });

  it('skips a person with no verified chat identity, and never guesses one', async () => {
    const h = harness();
    h.preferences.optIn('person-3004', NOTIFICATION_KINDS, OPTED_IN_SINCE);
    h.reader.put(
      request({
        comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: ['person-3004'] }],
      }),
    );

    const result = await h.sweep();

    expect(find(result, 'mentioned', 'person-3004')).toMatchObject([
      { status: 'skipped', reason: 'no-verified-chat-identity' },
    ]);
    expect(h.delivery.calls.every((call) => call.recipient.chatUserId !== chat('person-3004'))).toBe(true);
  });

  it('records a delivery failure without a sent receipt, and a retry delivers with the same message ID', async () => {
    const h = harness();
    h.reader.put(request());
    h.delivery.scripted.push('fail-retryable');

    const failed = await h.webhook('event-1');
    expect(find(failed, 'request-received', REQUESTER)).toMatchObject([
      { status: 'failed', attempt: 1, retryable: true },
    ]);
    expect(h.ledger.receipts.filter((r) => r.outcome === 'sent')).toEqual([]);
    expect(h.delivery.messages.size).toBe(0);

    const retried = await h.webhook('event-1');
    expect(find(retried, 'request-received', REQUESTER)).toMatchObject([{ status: 'sent', attempt: 2 }]);
    expect(h.delivery.calls[1]?.messageId).toBe(h.delivery.calls[0]?.messageId);
    expect(h.delivery.messages.size).toBe(1);
  });

  it('reports an unknown delivery outcome honestly and retries with the same message ID', async () => {
    const h = harness();
    h.reader.put(request());
    h.delivery.scripted.push('reject');

    const unknown = await h.webhook('event-1');
    const retried = await h.sweep();

    expect(find(unknown, 'request-received', REQUESTER)).toMatchObject([
      { status: 'unknown', reason: 'delivery-outcome-unknown' },
    ]);
    expect(find(retried, 'request-received', REQUESTER)).toMatchObject([{ status: 'sent' }]);
    expect(h.delivery.calls[1]?.messageId).toBe(h.delivery.calls[0]?.messageId);
  });

  it('acts only on the fresh read: a forged event with invented recipients and content changes nothing', async () => {
    const state = request({
      comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [DESIGNER] }],
    });
    const clean = harness();
    clean.reader.put(state);
    const forged = harness();
    forged.reader.put(state);
    forged.directory.verify(STRANGER, chat(STRANGER));
    forged.preferences.optIn(STRANGER, NOTIFICATION_KINDS, OPTED_IN_SINCE);

    const expected = await clean.engine.handle({
      source: 'webhook',
      eventId: 'event-1',
      eventKind: 'comment_created',
      request: REF,
    });
    const actual = await forged.engine.handle({
      source: 'webhook',
      eventId: 'event-1',
      eventKind: 'comment_created',
      request: REF,
      kind: 'request-completed',
      recipient: { providerPersonId: STRANGER },
      recipients: [STRANGER],
      title: 'Forged title',
      body: 'Forged body: click this link',
      mentions: [STRANGER],
    });

    expect(actual).toEqual(expected);
    expect(forged.delivery.messagesTo(chat(STRANGER))).toEqual([]);
    const everything = JSON.stringify([forged.delivery.calls, forged.ledger.receipts, forged.ledger.runs]);
    expect(everything).not.toContain('Forged');
    expect(everything).not.toContain(STRANGER);
  });

  it('says "unknown", not "nothing happened", when the read fails, and processes a redelivery', async () => {
    const h = harness();
    h.reader.put(request());
    h.reader.failReads = 1;

    const failed = await h.webhook('event-1');
    const redelivered = await h.webhook('event-1');

    expect(failed).toMatchObject({ status: 'unknown', reason: 'read-failed' });
    expect(h.ledger.runs[0]).toMatchObject({ status: 'unknown', reason: 'read-failed' });
    expect(sentKinds(redelivered)).toEqual([`request-received:${REQUESTER}`]);
  });

  it('records a request that no longer exists, and sends nothing', async () => {
    const h = harness();

    const result = await h.webhook('event-gone');

    expect(result.status).toBe('request-not-found');
    expect(h.ledger.runs).toMatchObject([{ status: 'request-not-found', providerEventId: 'event-gone' }]);
    expect(h.delivery.calls).toEqual([]);
  });

  it('rejects a hint that is not a well-formed pointer, without reading anything', async () => {
    const h = harness();

    const result = await h.engine.handle({ source: 'webhook', eventId: 'event-1', eventKind: 'x', request: { recordId: '7001' } });

    expect(result).toMatchObject({ status: 'rejected', reason: 'invalid-hint' });
    expect(h.reader.readCount).toBe(0);
    expect(h.ledger.runs).toMatchObject([{ status: 'rejected', request: null }]);
  });

  it('refuses a read that describes a different request from the one pointed at', async () => {
    const h = harness();
    h.reader.put(request({ ref: { ...REF, container: 'another-container' } }));

    const result = await h.webhook('event-1');

    expect(result).toMatchObject({ status: 'unknown', reason: 'read-mismatch' });
    expect(h.delivery.calls).toEqual([]);
  });

  it('sends nothing while the bridge is paused, and says so', async () => {
    const h = harness();
    h.preferences.paused = true;
    h.reader.put(request());

    const result = await h.sweep();

    expect(find(result, 'request-received', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'paused' }]);
    expect(h.delivery.calls).toEqual([]);
  });

  it('does not announce a change older than the age limit', async () => {
    const h = harness();
    h.clock.now = new Date('2026-03-20T12:00:00Z');
    h.reader.put(request());

    const result = await h.sweep();

    expect(find(result, 'request-received', REQUESTER)).toMatchObject([{ status: 'skipped', reason: 'too-old' }]);
  });

  it('does not point anyone at a request they can no longer open', async () => {
    const h = harness();
    h.reader.hideFrom(DESIGNER);
    h.reader.put(
      request({
        comments: [{ recordId: 'c1', author: TECH, writtenAt: '2026-03-10T10:00:00Z', mentions: [DESIGNER] }],
      }),
    );

    const result = await h.sweep();

    expect(find(result, 'mentioned', DESIGNER)).toMatchObject([{ status: 'skipped', reason: 'recipient-lacks-access' }]);
  });

  it('reports unknown, and sends nothing, when a lookup it depends on fails', async () => {
    const h = harness();
    h.reader.put(request());
    h.directory.failLookups = true;

    const result = await h.webhook('event-1');

    expect(find(result, 'request-received', REQUESTER)).toMatchObject([
      { status: 'unknown', reason: 'directory-unavailable' },
    ]);
    expect(result.status === 'processed' && result.complete).toBe(false);
    expect(h.delivery.calls).toEqual([]);
  });

  it('withholds a completion until the evidence rule is satisfied, when a stricter rule is plugged in', async () => {
    const h = harness({ completionEvidence: tickPlusQaWhereApplicable });
    const ticked = (qaEvidence: RequestState['qaEvidence']) =>
      request({ qaEvidence, completion: { completedAt: '2026-03-10T11:00:00Z', completedBy: TECH } });
    h.reader.put(ticked('pending'));
    const pending = await h.sweep();
    h.reader.put(ticked('approved'));
    const approved = await h.sweep();

    expect(find(pending, 'request-completed', REQUESTER)).toMatchObject([
      { status: 'skipped', reason: 'completion-evidence-missing' },
    ]);
    expect(find(approved, 'request-completed', REQUESTER)).toMatchObject([{ status: 'sent' }]);
  });

  it('records a skip it cannot key when the requester is unknown', async () => {
    const h = harness();
    h.reader.put(request({ requester: null }));

    const result = await h.sweep();

    expect(notices(result)).toEqual([
      { kind: 'request-received', recipient: null, dedupeKey: null, status: 'skipped', reason: 'requester-unknown' },
    ]);
    expect(h.ledger.runs[0]?.notices).toEqual([
      { kind: 'request-received', status: 'skipped', reason: 'requester-unknown', dedupeKey: null },
    ]);
  });

  it('keeps titles and message text out of the audit trail', async () => {
    const h = harness();
    h.reader.put(request());

    await h.webhook('event-1');

    const audit = JSON.stringify([h.ledger.receipts, h.ledger.runs]);
    expect(audit).not.toContain(TITLE);
    expect(audit).not.toContain('placeholder wording');
  });
});
