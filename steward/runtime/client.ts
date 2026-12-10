/**
 * A thin, typed client for idk's control plane (`/v1/steward/*`, version 1), for Bananabot in
 * Dots or for whatever bridge connects Dots to idk (see ../API.md, "Connecting from Dots").
 *
 * It is a client and nothing more: no loop, no scheduler, no queue, no model, no memory. Bananabot
 * decides what to do and when; this only speaks HTTP with a short-lived worker credential, which
 * it asks for on every call and never stores.
 */
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export interface ControlPlaneOptions {
  /** idk's origin, for example `https://idk-preview.example.test`. */
  readonly baseUrl: string;
  /** A current worker credential (an `idk-worker+jwt`, five minutes or less), fetched fresh per call. */
  readonly credential: () => Promise<string>;
  readonly fetch: Fetch;
}

export type GapStatus = 'received' | 'researching' | 'answered' | 'working' | 'closed' | 'withdrawn';
export type GapResolution = 'resolved' | 'insufficient-evidence' | 'closed';
export type GapTriage = 'knowledge' | 'operational' | 'both' | 'neither';
export type Audience = 'signed-in' | 'leaders' | 'staff' | 'admins';
export type Campus = 'MNL' | 'BNE' | 'SEL';
export type VariantState = 'active' | 'inactive' | 'proposed' | 'outdated';

export interface ViewScope {
  readonly pairs: readonly `${Campus}:${Audience}`[];
  readonly signedInAll: boolean;
  readonly bot: boolean;
}

export interface GapSummary {
  readonly id: string;
  readonly status: GapStatus;
  readonly resolution: GapResolution | null;
  readonly triage: GapTriage | null;
  /** False once the asker took it back, or it was closed and deleted. */
  readonly kept: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expectedBy: string | null;
  readonly answers: number;
}

export interface GapCase {
  readonly id: string;
  readonly status: GapStatus;
  readonly resolution: GapResolution | null;
  readonly triage: GapTriage | null;
  readonly viewScope: ViewScope | null;
  readonly payload: {
    readonly version: 1;
    readonly from: string;
    readonly shared: 'summary' | 'conversation';
    readonly summary: string;
    readonly messages: readonly { readonly from: 'you' | 'idk'; readonly text: string }[];
    readonly files: readonly { readonly id: string; readonly name: string; readonly size: number; readonly kind: string }[];
  };
  readonly attachmentIds: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expectedBy: string | null;
  readonly operatorAnswers: readonly { readonly id: string; readonly contributorId: string; readonly body: string;
    readonly links: readonly string[]; readonly createdAt: string }[];
}

export interface PublishInput {
  readonly articleId: string;
  readonly gapCaseId?: string;
  readonly create?: { readonly slug: string; readonly familyOf?: string; readonly nodeId?: string; readonly proposerId?: string };
  readonly settings?: {
    readonly campuses: readonly Campus[];
    readonly audiences: readonly Audience[];
    readonly kind: string;
    readonly state: VariantState;
    readonly authorship?: 'fully-ai' | 'partially-ai' | 'human' | null;
    readonly agentVersion?: { readonly repo: 'favorchurch/favor-skills'; readonly path: string; readonly commit: string } | null;
  };
  readonly baseRevisionId: string | null;
  readonly title: string;
  readonly summary: string;
  readonly blocks: readonly unknown[];
  readonly change: 'published' | 'updated' | 'corrected' | 'rolled-back';
  readonly note: string;
  readonly sources: readonly { readonly sourceId: string; readonly sourceVersion: string; readonly evidenceId: string }[];
}

export interface Published {
  readonly ok: true;
  readonly revisionId: string;
  readonly version: number;
}

export interface SourceEntry {
  readonly id: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly audienceKeys: readonly Audience[];
  readonly campusKeys: readonly string[];
  readonly coversCentral: boolean;
  readonly connectorKey: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly updatedBy?: string | null;
  readonly updatedAt?: string | null;
}

/** A refusal from the control plane. `code` is the `error` field; check it, never the words. */
export class ControlPlaneError extends Error {
  override readonly name = 'ControlPlaneError';
  constructor(readonly status: number, readonly code: string, readonly detail: readonly string[] = []) {
    super(`${status} ${code}`);
  }
  /** The kill switch is engaged (or the credential was refused): stop every write. */
  get switchedOff(): boolean { return this.code === 'switched_off'; }
  /** The version moved on since it was read: read again, decide afresh. */
  get stale(): boolean { return this.code === 'stale'; }
  /** The question was taken back, or closed and deleted: write nothing more about it. */
  get caseClosed(): boolean { return this.code === 'case_closed' || (this.status === 404 && this.code === 'not_found'); }
}

export class ControlPlaneClient {
  constructor(private readonly options: ControlPlaneOptions) {}

  async #call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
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

  // ------------------------------------------------------------------ questions people sent
  waiting() {
    return this.#call<{ version: 1; questions: { status: GapStatus; resolution: GapResolution | null; count: number;
      oldestUpdate: string }[]; questionsWithOperatorAnswers: number; articlesDueForReview: number }>('GET', '/v1/steward/work');
  }
  listGaps(filter: { status?: readonly GapStatus[]; resolution?: GapResolution; hasAnswers?: boolean; updatedAfter?: string;
    limit?: number } = {}) {
    const query = new URLSearchParams();
    if (filter.status !== undefined) query.set('status', filter.status.join(','));
    if (filter.resolution !== undefined) query.set('resolution', filter.resolution);
    if (filter.hasAnswers !== undefined) query.set('hasAnswers', String(filter.hasAnswers));
    if (filter.updatedAfter !== undefined) query.set('updatedAfter', filter.updatedAfter);
    if (filter.limit !== undefined) query.set('limit', String(filter.limit));
    return this.#call<{ cases: GapSummary[]; next: string | null }>('GET', `/v1/steward/gaps?${query.toString()}`);
  }
  readGap(caseId: string) {
    return this.#call<GapCase>('GET', `/v1/steward/gaps/${caseId}`);
  }
  progress(caseId: string, update: { status?: 'researching'; triage?: GapTriage; outcome?: string; expectedBy?: string | null }) {
    return this.#call<{ id: string; status: GapStatus; resolution: GapResolution | null; expectedBy: string | null }>(
      'POST', `/v1/steward/gaps/${caseId}/status`, update);
  }
  resolve(caseId: string, input: { resolution: GapResolution; triage?: GapTriage; outcome?: string; articleId?: string }) {
    return this.#call<{ id: string; status: GapStatus; resolution: GapResolution; kept: boolean }>(
      'POST', `/v1/steward/gaps/${caseId}/outcome`, input);
  }
  followUp(caseId: string, input: { key: string; text?: string; articleId?: string }) {
    return this.#call<{ id: string; queued: boolean }>('POST', `/v1/steward/gaps/${caseId}/follow-ups`, input);
  }
  chat(input: { key: string; text: string; recipient: { kind: 'asker'; caseId: string } | { kind: 'space'; space: string; caseId?: string } }) {
    return this.#call<{ id: string; state: string; created: boolean }>('POST', '/v1/steward/chat-messages', input);
  }

  // ------------------------------------------------------------------ knowledge
  searchArticles(input: { q?: string; state?: VariantState | 'all'; limit?: number; offset?: number } = {}) {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(input)) if (value !== undefined) query.set(name, String(value));
    return this.#call<{ articles: Record<string, unknown>[] }>('GET', `/v1/steward/articles?${query.toString()}`);
  }
  article(articleId: string) {
    return this.#call<{ article: Record<string, unknown>; published: Record<string, unknown> | null }>('GET', `/v1/steward/articles/${articleId}`);
  }
  revision(articleId: string, revisionId: string) {
    return this.#call<Record<string, unknown>>('GET', `/v1/steward/articles/${articleId}/revisions/${revisionId}`);
  }
  publish(input: PublishInput) {
    return this.#call<Published>('POST', '/v1/steward/publish', input);
  }
  rollback(input: { articleId: string; expectedRevisionId: string; reason: string }) {
    return this.#call<Published>('POST', '/v1/steward/rollback', input);
  }
  deprecate(input: { articleId: string; expectedRevisionId: string; replacementId?: string | null; reason: string }) {
    return this.#call<Published>('POST', '/v1/steward/deprecate', input);
  }
  uploadAsset(input: { id: string; kind: 'image' | 'file'; mediaType: string; audiences?: readonly Audience[]; bytesBase64: string;
    width?: number; height?: number }) {
    return this.#call<{ id: string; state: string; created: boolean }>('POST', '/v1/steward/assets', input);
  }

  ageArticles() {
    return this.#call<{ outdated: number }>('POST', '/v1/steward/age-articles', {});
  }
  confirmReview(articleId: string, revisionId: string) {
    return this.#call<{ articleId: string; revisionId: string; reviewedAt: string }>(
      'POST', `/v1/steward/articles/${articleId}/review`, { revisionId });
  }
  endorse(articleId: string, revisionId: string, withdraw = false) {
    return this.#call<{ articleId: string; revisionId: string; changed: boolean }>(
      'POST', `/v1/steward/articles/${articleId}/endorse`, { revisionId, withdraw });
  }
  suggestions() {
    return this.#call<{ suggestions: Record<string, unknown>[] }>('GET', '/v1/steward/suggestions');
  }
  decideSuggestion(id: string, input: { action: 'publish' } | { action: 'reject' | 'follow-up'; note: string }) {
    return this.#call<Published | { id: string; status: 'returned' }>('POST', `/v1/steward/suggestions/${id}`, input);
  }

  // ------------------------------------------------------------------ sources
  sources() {
    return this.#call<{ sources: SourceEntry[] }>('GET', '/v1/steward/sources');
  }
  putSource(entry: Omit<SourceEntry, 'updatedBy' | 'updatedAt'> & { expectedVersion: string | null }) {
    const { id, ...rest } = entry;
    return this.#call<{ id: string; version: string; created: boolean }>('PUT', `/v1/steward/sources/${id}`, rest);
  }

  // ------------------------------------------------------------------ signals, activity, health
  signals() {
    return this.#call<Record<string, unknown[]>>('GET', '/v1/steward/signals');
  }
  activity(event: { eventId: string; kind: string; articleId: string; sequence: number; issuedAt: number; expiresAt: number;
    revisionId?: string }) {
    return this.#call<{ accepted: boolean; reason?: string }>('POST', '/v1/steward/activity', event);
  }
  health() {
    return this.#call<{ version: 1; killSwitches: { name: string; engaged: boolean; reason: string; setAt: string }[] } &
      Record<string, unknown>>('GET', '/v1/steward/health');
  }
}
