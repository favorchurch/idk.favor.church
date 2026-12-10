import { z } from 'zod';
import { RockAccessError, type RockTransport } from './internal-access.js';

export interface RockReaderOptions {
  /** For example `https://rock-preview.example.test/api`. Must be https. */
  readonly apiUrl: string;
  /** Sent only as Rock's `Authorization-Token` header, and never in an error. */
  readonly apiKey: string;
  readonly transport: RockTransport;
  readonly timeoutMs?: number;
}

export type RockGet = <T>(path: string, params: Record<string, string>, schema: z.ZodType<T>) => Promise<T[]>;

/**
 * One OData collection GET against Rock's v1 REST API, read-only. Fails closed: unreachable, a
 * non-2xx answer or a body that is not a list of the expected rows throws a `RockAccessError` that
 * names the path and status only.
 */
export function createRockGet(options: RockReaderOptions): RockGet {
  if (options.apiKey.trim() === '') throw new RockAccessError('The Rock API key is empty.');
  const base = new URL(options.apiUrl.endsWith('/') ? options.apiUrl : `${options.apiUrl}/`);
  if (base.protocol !== 'https:') throw new RockAccessError('The Rock API URL must use https.');
  return async function get<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>): Promise<T[]> {
    const url = new URL(path, base);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await options.transport(url.toString(), {
        method: 'GET',
        redirect: 'error',
        headers: { 'Authorization-Token': options.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      });
    } catch {
      throw new RockAccessError(`Rock ${path} could not be reached.`);
    }
    if (!response.ok) throw new RockAccessError(`Rock ${path} answered HTTP ${String(response.status)}.`);
    const parsed = z.array(schema).safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new RockAccessError(`Rock ${path} returned something unexpected.`);
    return parsed.data;
  };
}

export const ROCK_PERSON_ID = /^[1-9][0-9]{0,9}$/;

/**
 * Rock's OData validator refuses a query of more than 100 nodes (HTTP 400, "The node count limit of
 * '100' has been exceeded"); each `Id eq N or` costs four, so one filter carries about 24 ids at
 * most (measured on rock-preview, 2026-12-10). Id filters are sent in batches of this size.
 */
export const ODATA_ID_BATCH = 20;

/** `ids` in batches of at most `ODATA_ID_BATCH`, in order. */
export function idBatches(ids: readonly number[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < ids.length; i += ODATA_ID_BATCH) out.push(ids.slice(i, i + ODATA_ID_BATCH));
  return out;
}
