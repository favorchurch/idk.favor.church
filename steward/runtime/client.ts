/**
 * A client for idk's control plane (`/v1/steward/*`), for whatever agent runtime Bananabot runs
 * in. Provider-neutral and dependency-free: it speaks HTTP with Bananabot's worker credential and
 * nothing else. It never calls a model, never reads a person session, and holds no memory.
 */
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export interface ControlPlaneOptions {
  /** idk's origin, for example `https://idk-preview.example.test`. */
  readonly baseUrl: string;
  /** Bananabot's worker credential, fetched fresh for each call from wherever it is kept. */
  readonly credential: () => Promise<string>;
  readonly fetch: Fetch;
}

export interface LeasedJob {
  readonly id: string;
  readonly kind: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly fence: number;
  readonly attempts: number;
  readonly leaseUntil: number;
}

export interface GapCase {
  readonly id: string;
  readonly status: string;
  readonly triage: string | null;
  readonly payload: {
    readonly from: string;
    readonly shared: 'summary' | 'conversation';
    readonly summary: string;
    readonly messages: readonly { readonly from: 'you' | 'idk'; readonly text: string }[];
    readonly files: readonly { readonly id: string; readonly name: string; readonly size: number; readonly kind: string }[];
  };
  readonly attachmentIds: readonly string[];
}

/** A refusal from the control plane. `code` is the `error` field; check it, never the words. */
export class ControlPlaneError extends Error {
  override readonly name = 'ControlPlaneError';
  constructor(readonly status: number, readonly code: string, readonly detail: readonly string[] = []) {
    super(`${status} ${code}`);
  }
  /** The job was leased again elsewhere: stop and write nothing more about it. */
  get staleLease(): boolean { return this.code === 'stale_lease'; }
  /** The kill switch is engaged: stop every write. */
  get switchedOff(): boolean { return this.code === 'switched_off'; }
  /** The question was taken back or closed: stop. */
  get caseClosed(): boolean { return this.code === 'case_closed' || (this.status === 404 && this.code === 'not_found'); }
}

export class ControlPlaneClient {
  constructor(private readonly options: ControlPlaneOptions) {}

  async #call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${await this.options.credential()}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await this.options.fetch(new URL(path, this.options.baseUrl).toString(), {
      method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const parsed = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const detail = Array.isArray(parsed['detail']) ? parsed['detail'].filter((d): d is string => typeof d === 'string') : [];
      throw new ControlPlaneError(response.status, typeof parsed['error'] === 'string' ? parsed['error'] : 'unknown', detail);
    }
    return parsed as T;
  }

  async lease(limit = 5): Promise<LeasedJob[]> {
    return (await this.#call<{ jobs: LeasedJob[] }>('GET', `/v1/steward/work?limit=${limit}`)).jobs;
  }
  complete(job: Pick<LeasedJob, 'id' | 'fence'>) {
    return this.#call<{ state: 'done' }>('POST', `/v1/steward/jobs/${job.id}/complete`, { fence: job.fence });
  }
  fail(job: Pick<LeasedJob, 'id' | 'fence'>, error: string, retryable = true) {
    return this.#call<{ state: 'retry' | 'dead' }>('POST', `/v1/steward/jobs/${job.id}/fail`, { fence: job.fence, error, retryable });
  }
  readGap(caseId: string) {
    return this.#call<GapCase>('GET', `/v1/steward/gaps/${caseId}`);
  }
  updateGap(caseId: string, update: { status: 'researching' | 'answered' | 'working' | 'closed';
    triage?: 'knowledge' | 'operational' | 'both' | 'neither'; outcome?: string; articleId?: string; workItemId?: string }) {
    return this.#call<{ id: string; status: string; followUp: boolean }>('POST', `/v1/steward/gaps/${caseId}/status`, update);
  }
  openWorkItem(caseId: string, item: { title: string; body: string }) {
    return this.#call<{ id: string; state: string }>('POST', `/v1/steward/gaps/${caseId}/work-items`, item);
  }
  notice(text: string, caseId?: string) {
    return this.#call<{ id: string; state: string }>('POST', '/v1/steward/notices', caseId === undefined ? { text } : { text, caseId });
  }
  article(articleId: string) {
    return this.#call<{ article: Record<string, unknown>; published: Record<string, unknown> | null }>('GET', `/v1/steward/articles/${articleId}`);
  }
  publish(input: { articleId: string; baseRevisionId: string | null; title: string; summary: string; blocks: unknown[];
    change: 'published' | 'updated' | 'corrected' | 'rolled-back'; note: string;
    sources: { sourceId: string; sourceVersion: string; evidenceId: string }[] }) {
    return this.#call<{ ok: true; revisionId: string; version: number }>('POST', '/v1/steward/publish', input);
  }
  rollback(input: { articleId: string; expectedRevisionId: string; reason: string }) {
    return this.#call<{ ok: true; revisionId: string; version: number }>('POST', '/v1/steward/rollback', input);
  }
  escalate(input: { articleId: string; reason: 'conflict' | 'restricted-source' | 'policy'; summary: string; why: string;
    evidence: { source: string; kind: string; says: string }[]; proposalRevisionId?: string }) {
    return this.#call<{ id: string; status: 'open' }>('POST', '/v1/steward/escalations', input);
  }
  signals() {
    return this.#call<Record<string, unknown[]>>('GET', '/v1/steward/signals');
  }
  activity(event: { eventId: string; kind: string; articleId: string; sequence: number; issuedAt: number; expiresAt: number;
    revisionId?: string }) {
    return this.#call<{ accepted: boolean; reason?: string }>('POST', '/v1/steward/activity', event);
  }
  health() {
    return this.#call<Record<string, unknown>>('GET', '/v1/steward/health');
  }
}
