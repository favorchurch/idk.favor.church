import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { identifierToString, parseJsonPreservingLargeIntegers } from '../src/adapters/lossless-json.js';
import { NotificationEventSchema } from '../src/domain/notification.js';
import { ExternalRequestRefSchema } from '../src/domain/refs.js';
import { evaluateSubmission, RequestDraftSchema } from '../src/domain/request-draft.js';
import { InMemoryRequestProvider } from '../src/testing/in-memory-request-provider.js';

function loadExample(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));
}

describe('a request provider adapter', () => {
  const draft = RequestDraftSchema.parse(loadExample('request-draft.form-request.synthetic.json'));

  it('creates one record however many times the same submission is sent', async () => {
    const provider = new InMemoryRequestProvider();
    const input = { idempotencyKey: 'key-1', draft, actingRockPersonId: draft.requester.rockPersonId };

    const first = await provider.submit(input);
    const second = await provider.submit(input);

    expect(second).toEqual(first);
    expect(provider.recordCount).toBe(1);
  });

  it('returns a reference the core can hold without understanding it', async () => {
    const provider = new InMemoryRequestProvider();
    const ref = await provider.submit({ idempotencyKey: 'key-2', draft, actingRockPersonId: 'rock-person-1001' });

    expect(ExternalRequestRefSchema.safeParse(ref).success).toBe(true);
    await expect(provider.read(ref)).resolves.toMatchObject({ title: 'Newcomers Lunch Signup', completed: false });
  });

  it('states its capabilities honestly', () => {
    expect(new InMemoryRequestProvider().capabilities).toEqual({
      delegatedSubmission: true,
      structuredMentions: false,
      assignmentEvents: false,
      completionEvents: false,
      signedEvents: false,
      nativeAwaitingReply: false,
    });
  });
});

describe('the synthetic examples', () => {
  it('include a draft that is complete, confirmed and submittable', () => {
    const draft = RequestDraftSchema.parse(loadExample('request-draft.form-request.synthetic.json'));
    const decision = evaluateSubmission(draft, {
      actingRockPersonId: draft.requester.rockPersonId,
      currentTemplateSourceFingerprint: draft.template.sourceFingerprint,
      requiredFieldKeys: ['title', 'requesting_team', 'needs_rsvp_or_checkin', 'content_document'],
      attestationFieldKeys: ['department_head_qa'],
    });
    expect(decision.allowed).toBe(true);
  });

  it('include a webhook payload from which only a pointer is taken', () => {
    const text = readFileSync(
      new URL('../examples/provider-event.todo-completed.synthetic.json', import.meta.url),
      'utf8',
    );
    // IDs here exceed 2^53, as they do in the provider's own documentation.
    const payload = parseJsonPreservingLargeIntegers(text) as {
      id: unknown;
      recording: { id: unknown; app_url: string; bucket: { id: unknown } };
    };
    // The payload is a hint. Everything else about the request comes from a fresh read.
    const event = NotificationEventSchema.parse({
      kind: 'request-completed',
      sourceEventId: identifierToString(payload.id),
      request: {
        provider: 'synthetic-provider',
        account: 'synthetic-account',
        container: identifierToString(payload.recording.bucket.id),
        recordId: identifierToString(payload.recording.id),
        url: payload.recording.app_url,
      },
      sourceRecordId: identifierToString(payload.recording.id),
      recipient: { providerPersonId: 'resolved-from-a-fresh-read' },
      stateVersion: 'resolved-from-a-fresh-read',
      policyVersion: 'policy-1',
    });
    expect(event.request.recordId).toBe('9900000000000101');
  });
});
