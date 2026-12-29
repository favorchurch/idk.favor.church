import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { GrantEnvironment, ReaderTokenOwner } from '../../../ports/idk/identity.js';
import { StateStoreUnavailableError, type StateStore } from '../../../ports/state-store.js';
import { pkceMatches } from '../oauth/tokens.js';

/**
 * The assistants people have connected to idk, for reading as themselves.
 *
 * A link says who connected which assistant, and nothing about what they may read: that is decided
 * again on every call, so losing access needs no change here. Tokens are random and opaque, only their
 * hashes are kept, and they mean nothing to the bots' endpoint, whose tokens mean nothing here.
 *
 * One record holds a whole link, so ending it ends every token at once.
 */
export const LINK_SECONDS = 90 * 24 * 60 * 60;
export const ACCESS_SECONDS = 60 * 60;
/** Long enough for someone who has to sign in, or register, first. */
export const REQUEST_SECONDS = 30 * 60;
const CODE_SECONDS = 60;
/** A spent code is remembered this long, so presenting it again can end the link it made. */
const SPENT_CODE_SECONDS = 10 * 60;
/** Two workers of one assistant refreshing at once present one token twice, moments apart. */
const REFRESH_RACE_MS = 10_000;
const MAX_LINKS = 10;
const ATTEMPTS = 4;

const Hash = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const PersonFields = { rockPersonId: z.string().regex(/^[1-9][0-9]{0,9}$/), displayName: z.string().min(1).max(120) };
const RequestRecord = z.object({
  clientId: z.string(), clientName: z.string(), redirectUri: z.string(), state: z.string().nullable(), challenge: z.string(),
}).strict();
const CodeRecord = RequestRecord.omit({ state: true }).extend({ ...PersonFields, link: z.string().nullable() }).strict();
const LinkRecord = z.object({
  ...PersonFields, clientId: z.string(), refresh: Hash,
  spent: z.object({ hash: Hash, at: z.number() }).strict().nullable(),
  access: z.array(z.object({ hash: Hash, until: z.number() }).strict()),
}).strict();
const PersonLinks = z.array(z.object({ id: z.string(), clientName: z.string(), at: z.number() }).strict());

export type LinkRequest = z.infer<typeof RequestRecord>;
type LinkRecord = z.infer<typeof LinkRecord>;
export interface LinkedPerson { readonly rockPersonId: string; readonly displayName: string }
export interface ConnectedAssistant { readonly id: string; readonly clientName: string; readonly at: number }
export interface LinkTokens { readonly accessToken: string; readonly refreshToken: string }

const hash = (value: string) => createHash('sha256').update(value).digest('base64url');
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(a), Buffer.from(b));
const TOKEN = /^idk_(preview|production)_reader_(at|rt)_([A-Za-z0-9_-]{22})_[A-Za-z0-9_-]{43}$/;

function parsed<T>(schema: z.ZodType<T>, raw: string | null): T | null {
  if (raw === null) return null;
  try {
    const result = schema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export class ReaderLinks implements ReaderTokenOwner {
  constructor(private readonly store: StateStore, private readonly environment: GrantEnvironment, private readonly now: () => number) {}

  #key(kind: 'request' | 'code' | 'link' | 'person', id: string): string {
    return `idk:reader:${this.environment}:${kind}:${hash(id)}`;
  }

  /** The link a token names, when it has the shape of one of ours for this environment. Not a check of it. */
  #linkOf(token: string, kind: 'at' | 'rt'): string | null {
    const match = TOKEN.exec(token);
    return match !== null && match[1] === this.environment && match[2] === kind ? match[3] ?? null : null;
  }

  #mint(link: string): LinkTokens {
    const token = (kind: string) => `idk_${this.environment}_reader_${kind}_${link}_${randomBytes(32).toString('base64url')}`;
    return { accessToken: token('at'), refreshToken: token('rt') };
  }

  #live(link: LinkRecord, tokens: LinkTokens): LinkRecord['access'] {
    const now = this.now();
    return [...link.access.filter((one) => one.until > now).slice(-3), { hash: hash(tokens.accessToken), until: now + ACCESS_SECONDS * 1000 }];
  }

  async begin(request: LinkRequest): Promise<string> {
    const id = randomBytes(32).toString('base64url');
    await this.store.set(this.#key('request', id), JSON.stringify(request), { ttlSeconds: REQUEST_SECONDS });
    return id;
  }

  async request(id: string): Promise<LinkRequest | null> {
    return parsed(RequestRecord, await this.store.get(this.#key('request', id)));
  }

  /** The person's answer, taken once. Null when the request is unknown, expired or already answered. */
  async decide(id: string, person: LinkedPerson | null): Promise<(LinkRequest & { readonly code: string | null }) | null> {
    const key = this.#key('request', id);
    const raw = await this.store.get(key);
    const request = parsed(RequestRecord, raw);
    if (request === null) return null;
    const code = person === null ? null : randomBytes(32).toString('base64url');
    const { clientId, clientName, redirectUri, challenge } = request;
    const taken = await this.store.applyIfUnchanged({
      expect: [{ key, value: raw }],
      write: [{ key, value: null }, ...(person === null || code === null ? [] : [{
        key: this.#key('code', code), ttlSeconds: CODE_SECONDS,
        value: JSON.stringify({ clientId, clientName, redirectUri, challenge, rockPersonId: person.rockPersonId, displayName: person.displayName, link: null }),
      }])],
    });
    return taken ? { ...request, code } : null;
  }

  async exchange(input: { readonly clientId: string; readonly code: string; readonly redirectUri: string; readonly verifier: string }): Promise<LinkTokens | null> {
    const codeKey = this.#key('code', input.code);
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const raw = await this.store.get(codeKey);
      const code = parsed(CodeRecord, raw);
      if (code === null || code.clientId !== input.clientId || code.redirectUri !== input.redirectUri || !pkceMatches(input.verifier, code.challenge)) return null;
      if (code.link !== null) {
        // Two parties hold the code and its verifier: neither keeps the link.
        await this.disconnect(code.rockPersonId, code.link);
        return null;
      }
      const id = randomBytes(16).toString('base64url');
      const tokens = this.#mint(id);
      const link: LinkRecord = {
        rockPersonId: code.rockPersonId, displayName: code.displayName, clientId: code.clientId, refresh: hash(tokens.refreshToken), spent: null, access: [],
      };
      const personKey = this.#key('person', code.rockPersonId);
      const listed = await this.store.get(personKey);
      const all = [...parsed(PersonLinks, listed) ?? [], { id, clientName: code.clientName, at: this.now() }];
      const kept = all.slice(-MAX_LINKS);
      const made = await this.store.applyIfUnchanged({
        expect: [{ key: codeKey, value: raw }, { key: personKey, value: listed }],
        write: [
          { key: codeKey, value: JSON.stringify({ ...code, link: id }), ttlSeconds: SPENT_CODE_SECONDS },
          { key: this.#key('link', id), value: JSON.stringify({ ...link, access: this.#live(link, tokens) }), ttlSeconds: LINK_SECONDS },
          { key: personKey, value: JSON.stringify(kept), ttlSeconds: LINK_SECONDS },
          ...all.slice(0, -MAX_LINKS).map((old) => ({ key: this.#key('link', old.id), value: null })),
        ],
      });
      if (made) return tokens;
    }
    throw new StateStoreUnavailableError('The link could not be saved.');
  }

  /** Each refresh token works once. One presented again later means two parties hold it, so the link ends. */
  async refresh(clientId: string, token: string): Promise<LinkTokens | null> {
    const id = this.#linkOf(token, 'rt');
    if (id === null) return null;
    const key = this.#key('link', id);
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const raw = await this.store.get(key);
      const link = parsed(LinkRecord, raw);
      if (link === null || link.clientId !== clientId) return null;
      const presented = hash(token);
      if (!same(link.refresh, presented)) {
        const racing = link.spent !== null && same(link.spent.hash, presented) && this.now() - link.spent.at < REFRESH_RACE_MS;
        if (!racing) await this.disconnect(link.rockPersonId, id);
        return null;
      }
      const personKey = this.#key('person', link.rockPersonId);
      const listed = await this.store.get(personKey);
      const tokens = this.#mint(id);
      const next: LinkRecord = { ...link, refresh: hash(tokens.refreshToken), spent: { hash: presented, at: this.now() }, access: this.#live(link, tokens) };
      const renewed = await this.store.applyIfUnchanged({
        expect: [{ key, value: raw }, { key: personKey, value: listed }],
        // The list lives as long as the longest link on it.
        write: [{ key, value: JSON.stringify(next), ttlSeconds: LINK_SECONDS }, ...(listed === null ? [] : [{ key: personKey, value: listed, ttlSeconds: LINK_SECONDS }])],
      });
      if (renewed) return tokens;
    }
    throw new StateStoreUnavailableError('The link could not be renewed.');
  }

  async ownerOf(token: string): Promise<LinkedPerson | null> {
    const id = this.#linkOf(token, 'at');
    if (id === null) return null;
    const link = parsed(LinkRecord, await this.store.get(this.#key('link', id)));
    const presented = hash(token);
    const now = this.now();
    if (link === null || !link.access.some((one) => one.until > now && same(one.hash, presented))) return null;
    return { rockPersonId: link.rockPersonId, displayName: link.displayName };
  }

  /** Ends the link a token belongs to. A token that is not the client's own, or not live, changes nothing. */
  async revoke(clientId: string, token: string): Promise<void> {
    const id = this.#linkOf(token, 'rt') ?? this.#linkOf(token, 'at');
    if (id === null) return;
    const link = parsed(LinkRecord, await this.store.get(this.#key('link', id)));
    const presented = hash(token);
    if (link === null || link.clientId !== clientId) return;
    if (same(link.refresh, presented) || link.access.some((one) => same(one.hash, presented))) await this.disconnect(link.rockPersonId, id);
  }

  async connected(rockPersonId: string): Promise<readonly ConnectedAssistant[]> {
    return parsed(PersonLinks, await this.store.get(this.#key('person', rockPersonId))) ?? [];
  }

  /** Ends one of this person's links. Someone else's is never touched: only what is on their own list, or their own record. */
  async disconnect(rockPersonId: string, id: string): Promise<void> {
    const key = this.#key('link', id);
    const personKey = this.#key('person', rockPersonId);
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const [raw, listed] = [await this.store.get(key), await this.store.get(personKey)];
      const link = parsed(LinkRecord, raw);
      if (link !== null && link.rockPersonId !== rockPersonId) return;
      const rest = (parsed(PersonLinks, listed) ?? []).filter((one) => one.id !== id);
      const ended = await this.store.applyIfUnchanged({
        expect: [{ key, value: raw }, { key: personKey, value: listed }],
        write: [{ key, value: null }, rest.length === 0 ? { key: personKey, value: null } : { key: personKey, value: JSON.stringify(rest), ttlSeconds: LINK_SECONDS }],
      });
      if (ended) return;
    }
    throw new StateStoreUnavailableError('The link could not be ended.');
  }
}
