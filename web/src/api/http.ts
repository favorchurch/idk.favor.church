// Every request the client makes goes through here: same-origin, with the session cookie, JSON in
// and JSON out. Errors come back as `{ error, detail? }` (docs/architecture/idk-api.md) and are
// thrown as ApiError, so a page can tell "signed out" from "not found" from "try again".
//
// The fetch function is replaceable so tests, and the development fake API, can answer without a
// network. Production never replaces it.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

let impl: FetchLike = (input, init) => globalThis.fetch(input, init);

/** Tests and the development fake API only. */
export function setFetch(next: FetchLike) {
  impl = next;
}

export const doFetch: FetchLike = (input, init) => impl(input, init);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string[] = [],
  ) {
    super(code);
  }
  get signedOut() {
    return this.status === 401;
  }
  get notFound() {
    return this.status === 404;
  }
}

type Listener = () => void;
const signedOutListeners = new Set<Listener>();

/**
 * Called on any 401. The app drops everything it holds about the person and shows the sign-in
 * screen, which names no article, title or count.
 */
export function onSignedOut(fn: Listener): () => void {
  signedOutListeners.add(fn);
  return () => signedOutListeners.delete(fn);
}

export async function errorFrom(res: Response): Promise<ApiError> {
  let code = res.status === 401 ? 'signed_out' : res.status === 404 ? 'not_found' : 'failed';
  let detail: string[] = [];
  try {
    const body = (await res.json()) as { error?: unknown; detail?: unknown };
    if (typeof body.error === 'string') code = body.error;
    if (Array.isArray(body.detail)) detail = body.detail.filter((d): d is string => typeof d === 'string');
  } catch {
    // Not JSON. The status says enough.
  }
  return new ApiError(res.status, code, detail);
}

export function noteSignedOut(error: unknown) {
  if (error instanceof ApiError && error.signedOut) signedOutListeners.forEach((l) => l());
}

export interface Options {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Raw bytes for an upload. */
  raw?: Blob;
  headers?: Record<string, string>;
}

export function init({ method = 'GET', body, signal, raw, headers }: Options): RequestInit {
  const h: Record<string, string> = { Accept: 'application/json', ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return {
    method,
    credentials: 'same-origin',
    headers: h,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    signal,
  };
}

/** A JSON request. 204 answers `undefined`. Any non-2xx throws an ApiError. */
export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  let res: Response;
  try {
    res = await doFetch(path, init(opts));
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError(0, 'network');
  }
  if (!res.ok) {
    const error = await errorFrom(res);
    noteSignedOut(error);
    throw error;
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A path segment, encoded. Ids are opaque and are never trusted to be URL-safe. */
export const seg = (value: string) => encodeURIComponent(value);
