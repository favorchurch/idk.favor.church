import type {
  FiledRecord,
  FilingLookup,
  FilingOutcome,
  FilingProvider,
  FilingRequest,
  FilingTarget,
} from '../../ports/idk/filing.js';

/**
 * One HTTP exchange. Injected, so nothing in this adapter can reach a network by itself and tests
 * pass a fake. A deployment supplies a `fetch`-based one with a timeout.
 */
export type HttpTransport = (request: {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}) => Promise<{ readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly body: string }>;

/**
 * Thrown by a transport that knows the request never left this process (for example a DNS
 * failure before connecting). Anything else it throws is read as "may have been sent".
 */
export class RequestNotSent extends Error {
  override readonly name = 'RequestNotSent';
}

export interface BasecampFilingOptions {
  readonly transport: HttpTransport;
  /** Basecamp requires one naming the app and a contact. From configuration, never hard-coded. */
  readonly userAgent: string;
  /** Default `https://3.basecampapi.com`. */
  readonly apiBase?: string;
  /** Pages of a list searched for a dedupe key before the search is called incomplete. Default 20. */
  readonly maxLookupPages?: number;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The line every filed record carries, so a search can find it again. */
export const dedupeMarker = (dedupeKey: string) => `idk reference ${dedupeKey}`;

interface TodoJson {
  readonly id?: unknown;
  readonly app_url?: unknown;
  readonly created_at?: unknown;
  readonly description?: unknown;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function recordOf(todo: TodoJson, dedupeKey: string): FiledRecord | null {
  if (typeof todo.id !== 'number' && typeof todo.id !== 'string') return null;
  if (typeof todo.app_url !== 'string' || typeof todo.created_at !== 'string') return null;
  if (typeof todo.description !== 'string' || !todo.description.includes(dedupeMarker(dedupeKey))) return null;
  return { reference: String(todo.id), url: todo.app_url, filedAt: todo.created_at };
}

function sameOrigin(url: string, base: string): boolean {
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

/** Basecamp's count of every record in a paged list, or null when it did not say. */
function totalCount(headers: Readonly<Record<string, string>>): number | null {
  const raw = Object.entries(headers).find(([name]) => name.toLowerCase() === 'x-total-count')?.[1];
  const total = raw === undefined ? Number.NaN : Number(raw);
  return Number.isInteger(total) && total >= 0 ? total : null;
}

function nextLink(headers: Readonly<Record<string, string>>): string | null {
  const link = Object.entries(headers).find(([name]) => name.toLowerCase() === 'link')?.[1];
  const match = link === undefined ? null : /<([^>]+)>\s*;\s*rel="next"/.exec(link);
  return match?.[1] ?? null;
}

/**
 * Files a confirmed request as a Basecamp to-do in the template's list, through the person's own
 * OAuth token. Endpoint shapes follow the Basecamp 4 API documentation (bc3-api); they have not
 * been exercised against a live account from this repository.
 *
 * | Step            | Call                                                          | Outcome on trouble |
 * |-----------------|---------------------------------------------------------------|--------------------|
 * | each file       | `POST /{account}/attachments.json?name=`                       | failed (nothing visible was created) |
 * | the to-do       | `POST /{account}/buckets/{c}/todolists/{l}/todos.json`         | 4xx: failed; 5xx, timeout: uncertain |
 * | read it back    | `GET /{account}/buckets/{c}/todos/{id}.json`                   | anything but a match: uncertain |
 * | reconcile       | `GET .../todolists/{l}/todos.json` (open and completed, paged) | incomplete: unknown |
 */
export class BasecampFilingProvider implements FilingProvider {
  readonly #base: string;

  constructor(private readonly options: BasecampFilingOptions) {
    this.#base = (options.apiBase ?? 'https://3.basecampapi.com').replace(/\/$/, '');
  }

  #headers(token: string, extra: Record<string, string> = {}): Record<string, string> {
    return { authorization: `Bearer ${token}`, 'user-agent': this.options.userAgent, accept: 'application/json', ...extra };
  }

  async file(request: FilingRequest): Promise<FilingOutcome> {
    const account = encodeURIComponent(request.target.account);
    // Files first. An uploaded file is invisible until a record embeds it, so a failure here files nothing.
    const sgids: string[] = [];
    for (const file of request.files) {
      let uploaded;
      try {
        uploaded = await this.options.transport({
          method: 'POST',
          url: `${this.#base}/${account}/attachments.json?name=${encodeURIComponent(file.name)}`,
          headers: this.#headers(request.accessToken, {
            'content-type': file.mediaType,
            'content-length': String(file.bytes.byteLength),
          }),
          body: file.bytes,
        });
      } catch {
        return { kind: 'failed', code: 'not_sent' };
      }
      if (uploaded.status === 401) return { kind: 'failed', code: 'unauthorized' };
      const sgid = (parseJson(uploaded.body) as { attachable_sgid?: unknown } | undefined)?.attachable_sgid;
      if (uploaded.status !== 201 || typeof sgid !== 'string') {
        return { kind: 'failed', code: uploaded.status === 429 ? 'rate_limited' : 'rejected' };
      }
      sgids.push(sgid);
    }

    const description = [
      ...request.fields.map((field) => `<div><strong>${escapeHtml(field.label)}</strong><br>${escapeHtml(field.value)}</div>`),
      ...sgids.map((sgid) => `<bc-attachment sgid="${escapeHtml(sgid)}"></bc-attachment>`),
      `<div>${escapeHtml(dedupeMarker(request.dedupeKey))}</div>`,
    ].join('');
    const listUrl = this.#listUrl(request.target);
    let created;
    try {
      created = await this.options.transport({
        method: 'POST',
        url: listUrl,
        headers: this.#headers(request.accessToken, { 'content-type': 'application/json; charset=utf-8' }),
        body: JSON.stringify({ content: request.title, description }),
      });
    } catch (error) {
      return error instanceof RequestNotSent ? { kind: 'failed', code: 'not_sent' } : { kind: 'uncertain', code: 'no_answer' };
    }
    if (created.status === 401) return { kind: 'failed', code: 'unauthorized' };
    if (created.status === 429) return { kind: 'failed', code: 'rate_limited' };
    if (created.status >= 400 && created.status < 500) return { kind: 'failed', code: 'rejected' };
    if (created.status !== 201) return { kind: 'uncertain', code: `status_${String(created.status)}` };
    const id = (parseJson(created.body) as TodoJson | undefined)?.id;
    if (typeof id !== 'number' && typeof id !== 'string') return { kind: 'uncertain', code: 'unreadable_create' };

    // Filed only on the record read back from Basecamp, never on the create's answer alone.
    const readBack = await this.#readTodo(request.target, String(id), request.accessToken, request.dedupeKey);
    return readBack === null ? { kind: 'uncertain', code: 'read_back_failed' } : { kind: 'filed', ...readBack };
  }

  async find(input: { dedupeKey: string; target: FilingTarget; accessToken: string }): Promise<FilingLookup> {
    const maxPages = this.options.maxLookupPages ?? 20;
    // Active, completed, archived and trashed: someone in Basecamp may have archived or trashed the
    // to-do since it was filed, and a search that missed it would let it be filed a second time.
    for (const query of ['', '?completed=true', '?status=archived', '?status=trashed']) {
      let url: string | null = `${this.#listUrl(input.target)}${query}`;
      let pages = 0;
      let seen = 0;
      while (url !== null) {
        if (pages >= maxPages) return { kind: 'unknown' };
        pages += 1;
        let page;
        try {
          page = await this.options.transport({ method: 'GET', url, headers: this.#headers(input.accessToken) });
        } catch {
          return { kind: 'unknown' };
        }
        const todos = page.status === 200 ? parseJson(page.body) : undefined;
        if (!Array.isArray(todos)) return { kind: 'unknown' };
        seen += todos.length;
        for (const todo of todos as TodoJson[]) {
          if (recordOf(todo, input.dedupeKey) === null) continue;
          // Found in a list: read it back by id, as filing does.
          const record = await this.#readTodo(input.target, String(todo.id), input.accessToken, input.dedupeKey);
          return record === null ? { kind: 'unknown' } : { kind: 'found', ...record };
        }
        url = nextLink(page.headers);
        // No next page, though Basecamp counted more than were read (a link dropped on the way):
        // the search is not complete, so it cannot say absent.
        const total = totalCount(page.headers);
        if (url === null && total !== null && seen < total) return { kind: 'unknown' };
        // The person's token goes with every page, so a next page is followed only on Basecamp itself.
        if (url !== null && !sameOrigin(url, this.#base)) return { kind: 'unknown' };
      }
    }
    return { kind: 'absent' };
  }

  #listUrl(target: FilingTarget): string {
    return `${this.#base}/${encodeURIComponent(target.account)}/buckets/${encodeURIComponent(target.container)}` +
      `/todolists/${encodeURIComponent(target.list)}/todos.json`;
  }

  async #readTodo(target: FilingTarget, id: string, token: string, dedupeKey: string): Promise<FiledRecord | null> {
    try {
      const response = await this.options.transport({
        method: 'GET',
        url: `${this.#base}/${encodeURIComponent(target.account)}/buckets/${encodeURIComponent(target.container)}/todos/${encodeURIComponent(id)}.json`,
        headers: this.#headers(token),
      });
      if (response.status !== 200) return null;
      const todo = parseJson(response.body) as TodoJson | undefined;
      return todo === undefined ? null : recordOf(todo, dedupeKey);
    } catch {
      return null;
    }
  }
}
