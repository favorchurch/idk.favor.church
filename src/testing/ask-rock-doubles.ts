import { templateStructureFingerprint } from '../domain/template-structure.js';
import type {
  AskRockFiler,
  AskRockFilingReceipt,
  AskRockTemplate,
  AskRockTemplateCatalog,
  AskRockViewer,
} from '../service/ask-rock/dependencies.js';

/** A synthetic Tech template. No real list, person or project. */
export function syntheticIssueTemplate(overrides: Partial<AskRockTemplate> = {}): AskRockTemplate {
  const fields: AskRockTemplate['fields'] = [
    { key: 'summary', label: 'What is wrong, in one line', kind: 'text', required: true },
    { key: 'details', label: 'What happened', kind: 'longtext', required: true, hint: 'What did you expect, and what did you see?' },
    { key: 'link', label: 'Where it happens', kind: 'link', required: false },
    { key: 'head-approved', label: 'My department head knows about this', kind: 'attestation', required: false },
  ];
  return {
    id: 'synthetic-issue',
    label: 'Report an issue',
    whenToUse: 'Something that used to work is broken or wrong.',
    version: '1',
    titleFieldKey: 'summary',
    fields,
    currentSourceFingerprint: templateStructureFingerprint({
      fields,
      destinationKey: 'synthetic-tech-list',
      titleFormat: '{summary}',
      tagged: [],
    }),
    destination: null,
    ...overrides,
  };
}

export class StaticTemplateCatalog implements AskRockTemplateCatalog {
  constructor(public templates: readonly AskRockTemplate[]) {}
  list(): Promise<readonly AskRockTemplate[]> {
    return Promise.resolve(this.templates);
  }
}

/**
 * A request system that files into memory, keyed by idempotency key, as a
 * real adapter must. `failNext` makes the next filing throw after it has
 * been recorded, which is the "outcome unknown" case a browser sees when a
 * connection drops.
 */
export class InMemoryAskRockFiler implements AskRockFiler {
  readonly filed = new Map<string, { title: string; viewer: AskRockViewer; receipt: AskRockFilingReceipt }>();
  calls = 0;
  failNext: 'after-filing' | 'before-filing' | null = null;
  /** When set, the next filing waits for this before it files, like a slow request system. */
  holdNext: Promise<void> | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  status(): Promise<{ status: 'connected'; account: string }> {
    return Promise.resolve({ status: 'connected', account: 'Synthetic Basecamp' });
  }

  async file(input: Parameters<AskRockFiler['file']>[0]): Promise<AskRockFilingReceipt> {
    this.calls += 1;
    const hold = this.holdNext;
    this.holdNext = null;
    if (hold !== null) await hold;
    const failure = this.failNext;
    this.failNext = null;
    if (failure === 'before-filing') {
      return Promise.reject(new Error('synthetic connection reset'));
    }
    const existing = this.filed.get(input.idempotencyKey);
    const receipt = existing?.receipt ?? {
      url: `https://requests.example.test/synthetic/${String(this.filed.size + 1)}`,
      destination: 'Synthetic sandbox list',
      submittedAt: new Date(this.now()).toISOString(),
    };
    this.filed.set(input.idempotencyKey, { title: input.title, viewer: input.viewer, receipt });
    if (failure === 'after-filing') {
      return Promise.reject(new Error('synthetic connection reset'));
    }
    return Promise.resolve(receipt);
  }

  find(idempotencyKey: string): Promise<AskRockFilingReceipt | null> {
    return Promise.resolve(this.filed.get(idempotencyKey)?.receipt ?? null);
  }
}
