import type { ExternalRequestRef } from '../domain/refs.js';
import type {
  RequestProvider,
  RequestProviderCapabilities,
  RequestSnapshot,
  SubmitRequestInput,
} from '../ports/request-provider.js';

/**
 * A request system that exists only in memory. It lets the core be exercised
 * end to end with no network and no credentials, and it is the reference for
 * what an adapter must guarantee: submitting the same idempotency key twice
 * creates one record.
 */
export class InMemoryRequestProvider implements RequestProvider {
  readonly provider = 'in-memory';
  readonly capabilities: RequestProviderCapabilities = {
    delegatedSubmission: true,
    structuredMentions: false,
    assignmentEvents: false,
    completionEvents: false,
    signedEvents: false,
    nativeAwaitingReply: false,
  };

  private readonly byIdempotencyKey = new Map<string, ExternalRequestRef>();
  private readonly snapshots = new Map<string, RequestSnapshot>();
  private nextId = 1;

  get recordCount(): number {
    return this.snapshots.size;
  }

  submit(input: SubmitRequestInput): Promise<ExternalRequestRef> {
    const existing = this.byIdempotencyKey.get(input.idempotencyKey);
    if (existing !== undefined) {
      return Promise.resolve(existing);
    }
    const recordId = String(this.nextId);
    this.nextId += 1;
    const ref: ExternalRequestRef = {
      provider: this.provider,
      account: 'synthetic-account',
      container: 'synthetic-container',
      recordId,
      url: `https://requests.example.test/records/${recordId}`,
    };
    const title = input.draft.fields.find((field) => field.key === 'title')?.value ?? 'Untitled';
    this.byIdempotencyKey.set(input.idempotencyKey, ref);
    this.snapshots.set(recordId, {
      ref,
      title,
      completed: false,
      qaEvidence: 'unknown',
      stateVersion: 'v1',
    });
    return Promise.resolve(ref);
  }

  read(ref: ExternalRequestRef): Promise<RequestSnapshot> {
    const snapshot = this.snapshots.get(ref.recordId);
    if (snapshot === undefined) {
      return Promise.reject(new Error('No such record'));
    }
    return Promise.resolve(snapshot);
  }
}
