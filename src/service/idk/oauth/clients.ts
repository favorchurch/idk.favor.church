import type { DotsBridgeConfig } from './config.js';
import { identityOfClient, isMetadataDocumentClient } from './config.js';

/**
 * Which OAuth clients may ask, and where codes may go.
 *
 * - The client id must be on the configured allowlist, exactly. No dynamic registration: the MCP
 *   specification (2026-07-28) deprecates it, and OpenAI documents Client ID Metadata Documents as
 *   ChatGPT's preferred registration, with DCR only "when configured".
 * - The redirect URI must be on that client's own identity's allowlist, exactly: one bot's client can
 *   never have a code sent to another bot's address.
 * - For a Client ID Metadata Document client, the document is fetched only from the allowlisted URL
 *   itself (never a URL a request names), must be small JSON whose `client_id` equals that URL, and
 *   must list the redirect URI too (draft-ietf-oauth-client-id-metadata-document, section 4).
 */
export type MetadataFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ClientCheck {
  readonly ok: true;
  readonly clientName: string;
}

const MAX_DOCUMENT_BYTES = 5_120;
const CACHE_MS = 10 * 60_000;
const TIMEOUT_MS = 5_000;

export interface ClientDirectory {
  /** Whether the client is allowed at all. */
  known(clientId: string): boolean;
  /** The client and redirect pair, checked. Null: show an error page, never redirect. */
  check(clientId: string, redirectUri: string): Promise<ClientCheck | null>;
}

export function createClientDirectory(config: DotsBridgeConfig, fetchMetadata: MetadataFetch | undefined,
  now: () => number): ClientDirectory {
  const cache = new Map<string, { at: number; name: string; redirects: ReadonlySet<string> }>();

  async function document(clientId: string): Promise<{ name: string; redirects: ReadonlySet<string> } | null> {
    const cached = cache.get(clientId);
    if (cached !== undefined && now() - cached.at < CACHE_MS) return cached;
    if (fetchMetadata === undefined) return null;
    try {
      const response = await fetchMetadata(clientId, {
        method: 'GET', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') ?? '')) return null;
      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > MAX_DOCUMENT_BYTES) return null;
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null) return null;
      const doc = parsed as Record<string, unknown>;
      const listed = Array.isArray(doc['redirect_uris']) ? doc['redirect_uris'].filter((u): u is string => typeof u === 'string') : [];
      if (doc['client_id'] !== clientId || listed.length === 0) return null;
      const rawName = typeof doc['client_name'] === 'string' ? doc['client_name'] : clientId;
      const entry = { at: now(), name: rawName.slice(0, 200) || clientId, redirects: new Set(listed) };
      cache.set(clientId, entry);
      return entry;
    } catch {
      return null;
    }
  }

  return {
    known: (clientId) => identityOfClient(config, clientId) !== undefined,
    async check(clientId, redirectUri) {
      if (identityOfClient(config, clientId)?.redirectUris.includes(redirectUri) !== true) return null;
      if (!isMetadataDocumentClient(clientId)) return { ok: true, clientName: clientId };
      const doc = await document(clientId);
      if (doc === null || !doc.redirects.has(redirectUri)) return null;
      return { ok: true, clientName: doc.name };
    },
  };
}
