import { z } from 'zod';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { artifactFor, ownedConversation, scopeOf } from './conversations.js';
import type { AskDependencies } from './dependencies.js';
import { draftAttachments, mergeSuggestions, preparedState, sealDraft, type DraftRow } from './drafts.js';
import { titleOf } from './turns.js';

/**
 * Device protection (migration 0018), the parts that are not a turn: the browser handing back
 * what it sealed, and the person choosing to start a request from a device-protected conversation.
 *
 * The service never opens what the browser sealed and has no key that could. It checks only the
 * envelope's outline (version byte, room for a nonce and a tag) so that a stray plaintext is not
 * stored as if it were ciphertext.
 */

/** Version 1: one version byte, a 12-byte nonce, then AES-256-GCM ciphertext and its 16-byte tag. */
export const CLIENT_ENVELOPE_VERSION = 1;
const ENVELOPE_MIN = 1 + 12 + 16;
const MESSAGE_MAX = 262_144;
const TITLE_MAX = 4096;

const Base64 = z.string().min(40).max(Math.ceil((MESSAGE_MAX * 4) / 3) + 4).regex(/^[A-Za-z0-9+/]+={0,2}$/);

export const SealedBodySchema = z.object({
  title: Base64.optional(),
  messages: z.array(z.object({ id: z.uuid(), sealed: Base64 }).strict()).max(8).default([]),
}).strict();
export type SealedBody = z.infer<typeof SealedBodySchema>;

/** The browser's envelope as bytes, or null when it is not even shaped like one. */
export function clientEnvelope(text: string, max: number): Buffer | null {
  const bytes = Buffer.from(text, 'base64');
  if (bytes.length < ENVELOPE_MIN || bytes.length > max || bytes[0] !== CLIENT_ENVELOPE_VERSION) return null;
  return bytes;
}

export type SealedOutcome =
  | { readonly kind: 'stored'; readonly messages: number; readonly title: boolean }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_device' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'not_sealable'; readonly ids: readonly string[] };

/**
 * `PUT /v1/conversations/:id/sealed`: what the browser sealed for a device-protected conversation.
 * A message is taken only once its turn is over (a reply still streaming is not), and never for one
 * of idk's fixed notices. Replacing an earlier copy is allowed: a retried reply is sealed again.
 */
export async function storeSealed(deps: AskDependencies, person: PersonContext, conversationId: string, body: SealedBody, now: number): Promise<SealedOutcome> {
  const title = body.title === undefined ? undefined : clientEnvelope(body.title, TITLE_MAX);
  const messages = body.messages.map((m) => ({ id: m.id, bytes: clientEnvelope(m.sealed, MESSAGE_MAX) }));
  if (title === null || messages.some((m) => m.bytes === null)) return { kind: 'invalid' };
  const owner = person.principal.id;
  return deps.db.transaction(scopeOf(person), async (tx) => {
    // Locked so a delete of the conversation waits for this or wins; for writing, since the title
    // update below changes the conversation's own row.
    const conversation = await ownedConversation(tx, deps.sealer, owner, conversationId, 'write');
    if (conversation === null) return { kind: 'not_found' as const };
    if (conversation.protection !== 'device') return { kind: 'not_device' as const };
    const refused: string[] = [];
    for (const message of messages) {
      const stored = await tx.query(
        `UPDATE idk.messages SET client_sealed = $4
         WHERE owner_id = $1 AND conversation_id = $2 AND id = $3 AND status <> 'streaming' AND marker IS NULL`,
        [owner, conversationId, message.id, message.bytes]);
      if (stored.rowCount === 0) refused.push(message.id);
    }
    if (refused.length > 0) throw new NotSealable(refused);
    if (title !== undefined) {
      await tx.query(`UPDATE idk.conversations SET title_client = $3, updated_at = greatest(updated_at, $4::timestamptz)
        WHERE owner_id = $1 AND id = $2 AND deleted_at IS NULL`, [owner, conversationId, title, new Date(now).toISOString()]);
    }
    return { kind: 'stored' as const, messages: messages.length, title: title !== undefined };
  }).catch((error: unknown) => {
    if (error instanceof NotSealable) return { kind: 'not_sealable' as const, ids: error.ids };
    throw error;
  });
}

/** Rolls the whole hand-back back when one message may not be taken. */
class NotSealable extends Error {
  constructor(readonly ids: readonly string[]) {
    super('A message could not take a sealed copy.');
  }
}

export const OfferBodySchema = z.object({
  templateId: z.string().min(1).max(120),
  /** The template's name as the offer showed it. Not used: the template is looked up by id. */
  label: z.string().max(200).optional(),
  fields: z.record(z.string().max(80), z.string().max(8000)).default({}),
  unknowns: z.array(z.object({ key: z.string().trim().min(1).max(80), question: z.string().trim().min(1).max(600) }).strict()).max(20).default([]),
}).strict();
export type OfferBody = z.infer<typeof OfferBodySchema>;

export type OfferOutcome =
  | { readonly kind: 'started'; readonly artifact: unknown }
  | { readonly kind: 'not_found' | 'not_device' | 'draft_exists' | 'unknown_template' };

/**
 * `POST /v1/conversations/:id/request`: the person chose to start a request from a device-protected
 * conversation. The request is kept with standard protection from here on (it has to be read to be
 * filed); the conversation itself stays device-protected. The fields are what idk proposed in the
 * turn, sent back by the browser, limited to the template's own fields.
 */
export async function acceptOffer(
  deps: AskDependencies, person: PersonContext, conversationId: string, body: OfferBody, now: number, newId: () => string,
): Promise<OfferOutcome> {
  const owner = person.principal.id;
  const templates = await deps.templates.list();
  const template = templates.find((entry) => entry.id === body.templateId) ?? null;
  return deps.db.transaction(scopeOf(person), async (tx) => {
    const conversation = await ownedConversation(tx, deps.sealer, owner, conversationId, 'share');
    if (conversation === null) return { kind: 'not_found' as const };
    if (conversation.protection !== 'device') return { kind: 'not_device' as const };
    // Two offers accepted at once would both find no open draft, and the second would fail on the
    // one-open-draft index. One at a time, so the second is told a draft exists.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('idk.offer:' || $1 || ':' || $2, 0))`, [owner, conversationId]);
    const open = await tx.query(`SELECT 1 FROM idk.request_drafts WHERE owner_id = $1 AND conversation_id = $2 AND state <> 'submitted'`,
      [owner, conversationId]);
    if (open.rows.length > 0) return { kind: 'draft_exists' as const };
    if (template === null) return { kind: 'unknown_template' as const };
    const keys = new Set(template.fields.map((field) => field.key));
    const unknowns = body.unknowns.filter((unknown) => keys.has(unknown.key));
    const id = newId();
    const writtenAt = new Date(now).toISOString();
    const row: DraftRow = {
      id, owner_id: owner, conversation_id: conversationId, revision: 1, state: 'drafting',
      template_id: template.id, template_version: template.version, template_source_fingerprint: template.currentSourceFingerprint,
      title: '', fields: mergeSuggestions([], template, body.fields), unknowns,
      destination: { ...(template.destination ?? {}) }, attachment_ids: [],
      confirmed_revision: null, confirmed_fingerprint: null, turn_claim: null, problem: null,
    };
    const state = preparedState(row, template, await draftAttachments(tx, deps.sealer, row));
    const [titleEnc, fieldsEnc, unknownsEnc] = await sealDraft(deps.sealer, owner, id, { title: titleOf(row, template), fields: row.fields, unknowns });
    await tx.query(
      `INSERT INTO idk.request_drafts (id, owner_id, conversation_id, revision, state, template_id, template_version,
         template_source_fingerprint, title_enc, fields_enc, unknowns_enc, key_id, destination, attachment_ids, created_at, updated_at)
       VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11, $12, '{}'::uuid[], $13, $13)`,
      [id, owner, conversationId, state, template.id, template.version, template.currentSourceFingerprint,
        titleEnc, fieldsEnc, unknownsEnc, deps.sealer.keyId, JSON.stringify(row.destination), writtenAt]);
    await tx.query(
      `INSERT INTO idk.audit_log (occurred_at, actor_kind, actor_id, action, target_kind, target_id, detail)
       VALUES ($1::timestamptz, 'person', $2, 'request.start-from-device', 'request_draft', $3, $4::jsonb)`,
      [writtenAt, owner, id, JSON.stringify({ conversation: conversationId, template: template.id })]);
    return { kind: 'started' as const, artifact: await artifactFor(tx, deps, owner, conversationId, now) };
  });
}
