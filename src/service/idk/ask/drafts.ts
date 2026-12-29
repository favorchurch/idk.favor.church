import type { Artifact, ArtifactField } from '../../../contract/idk.js';
import { draftContentFingerprint, type RequestDraft } from '../../../domain/request-draft.js';
import type { Queryable } from '../../../ports/idk/database.js';
import { presentDraft } from '../../ask-rock/present-draft.js';
import type { AttachmentRow } from '../attachments/index.js';
import { ATTACHMENT_COLUMNS, attachmentExpired, selectAttachments } from '../attachments/index.js';
import { at, unlessWithheld, type Sealer } from '../sealing.js';
import type { IdkAskTemplate } from './dependencies.js';

/** A row of `idk.request_drafts`, as read. */
export interface DraftRow {
  readonly id: string;
  readonly owner_id: string;
  readonly conversation_id: string;
  readonly revision: number;
  readonly state: Artifact['state'];
  readonly template_id: string;
  readonly template_version: string;
  readonly template_source_fingerprint: string;
  readonly title: string;
  readonly fields: RequestDraft['fields'];
  readonly unknowns: RequestDraft['unknowns'];
  readonly destination: Record<string, unknown>;
  readonly attachment_ids: string[];
  readonly confirmed_revision: number | null;
  readonly confirmed_fingerprint: string | null;
  readonly turn_claim: string | null;
  readonly problem: { message: string; action: NonNullable<Artifact['problem']>['action'] } | null;
}

/** A draft as stored: its title, fields and open questions are sealed (migration 0013). */
type StoredDraft = Omit<DraftRow, 'title' | 'fields' | 'unknowns'> & {
  readonly title_enc: Uint8Array | null;
  readonly fields_enc: Uint8Array | null;
  readonly unknowns_enc: Uint8Array | null;
};

export const DRAFT_COLUMNS = `id, owner_id, conversation_id, revision, state, template_id, template_version,
  template_source_fingerprint, title_enc, fields_enc, unknowns_enc, destination, attachment_ids, confirmed_revision,
  confirmed_fingerprint, turn_claim, problem`;

/** The draft opened, or null when any of its sealed parts will not open: then there is no draft to show or file. */
export async function openDraft(sealer: Sealer, row: StoredDraft): Promise<DraftRow | null> {
  return unlessWithheld(async () => {
    const { title_enc: title, fields_enc: fields, unknowns_enc: unknowns, ...rest } = row;
    return {
      ...rest,
      title: await sealer.openText(title, at.draft('title', row.owner_id, row.id)),
      fields: await sealer.openJson<DraftRow['fields']>(fields, at.draft('fields', row.owner_id, row.id)),
      unknowns: await sealer.openJson<DraftRow['unknowns']>(unknowns, at.draft('unknowns', row.owner_id, row.id)),
    };
  });
}

/** Read drafts with `SELECT ${DRAFT_COLUMNS}`, opened; the first one that opens. */
export async function selectDraft(tx: Queryable, sealer: Sealer, sql: string, params: readonly unknown[]): Promise<DraftRow | null> {
  const rows = await tx.query<StoredDraft>(sql, params);
  const row = rows.rows[0];
  return row === undefined ? null : openDraft(sealer, row);
}

/** A draft's private parts, sealed for its row: `[title_enc, fields_enc, unknowns_enc]`. */
export async function sealDraft(
  sealer: Sealer, ownerId: string, id: string, content: Pick<DraftRow, 'title' | 'fields' | 'unknowns'>,
): Promise<[Buffer, Buffer, Buffer]> {
  return [
    await sealer.text(content.title, at.draft('title', ownerId, id)),
    await sealer.json(content.fields, at.draft('fields', ownerId, id)),
    await sealer.json(content.unknowns, at.draft('unknowns', ownerId, id)),
  ];
}

/** A filing attempt, as read. */
export interface AttemptRow {
  readonly id: string;
  readonly draft_id: string;
  readonly revision: number;
  readonly fingerprint: string;
  readonly idempotency_key: string;
  readonly state: 'pending' | 'filed' | 'failed' | 'uncertain';
  readonly acting_as: string;
  readonly started_at: Date;
  readonly settled_at: Date | null;
  readonly receipt_reference: string | null;
  readonly receipt_url: string | null;
  readonly failure_code: string | null;
  readonly reconcile_after: Date | null;
}

export const ATTEMPT_COLUMNS = `id, draft_id, revision, fingerprint, idempotency_key, state, acting_as, started_at,
  settled_at, receipt_reference, receipt_url, failure_code, reconcile_after`;

/** The draft the person is working on in this conversation (anything not yet filed), or else the one filed last. */
export async function currentDraft(
  tx: Queryable, sealer: Sealer, ownerId: string, conversationId: string, lock = false,
): Promise<DraftRow | null> {
  return selectDraft(tx, sealer,
    `SELECT ${DRAFT_COLUMNS} FROM idk.request_drafts WHERE owner_id = $1 AND conversation_id = $2
     ORDER BY (state = 'submitted'), updated_at DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [ownerId, conversationId]);
}

/** The draft's files whose names open. One withheld is left off, which changes the fingerprint: it cannot be filed unseen. */
export async function draftAttachments(tx: Queryable, sealer: Sealer, draft: DraftRow): Promise<AttachmentRow[]> {
  if (draft.attachment_ids.length === 0) return [];
  return selectAttachments(tx, sealer,
    `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE id = ANY($1::uuid[]) ORDER BY created_at, id`, [draft.attachment_ids]);
}

export async function latestAttempt(tx: Queryable, draftId: string): Promise<AttemptRow | null> {
  const rows = await tx.query<AttemptRow>(
    `SELECT ${ATTEMPT_COLUMNS} FROM idk.filing_attempts WHERE draft_id = $1 ORDER BY started_at DESC LIMIT 1`, [draftId]);
  return rows.rows[0] ?? null;
}

/** PR 43's provider-neutral draft, rebuilt from the row. What a confirmation's fingerprint is taken over. */
export function toRequestDraft(row: DraftRow, attachments: readonly AttachmentRow[]): RequestDraft {
  return {
    schemaVersion: 1,
    draftId: row.id,
    template: { id: row.template_id, version: row.template_version, sourceFingerprint: row.template_source_fingerprint },
    requester: { rockPersonId: row.owner_id },
    fields: row.fields,
    unknowns: row.unknowns,
    approvalsNeeded: [],
    attachments: attachments.map((file) => ({ name: file.name === '' ? file.id : file.name, reference: file.id })),
    confirmation: null,
  };
}

export function draftFingerprint(row: DraftRow, attachments: readonly AttachmentRow[]): string {
  return draftContentFingerprint(toRequestDraft(row, attachments));
}

/** The state a draft has before anything is sent, from PR 43's one submit rule. */
export function preparedState(row: DraftRow, template: IdkAskTemplate, attachments: readonly AttachmentRow[]): Artifact['state'] {
  return presentDraft(toRequestDraft(row, attachments), template, {
    actingRockPersonId: row.owner_id,
    actingDisplayName: 'requester',
    destination: template.destination,
    revision: row.revision,
  }).state;
}

/** The contract's field kinds are fewer than the registry's. A date is text; an attestation is text the page cannot edit. */
function fieldKind(kind: string): ArtifactField['kind'] {
  return kind === 'longtext' || kind === 'link' || kind === 'choice' ? kind : 'text';
}

/** The contract's artifact plus the content fingerprint a confirmation is bound to (requested addition to `Artifact`). */
export type ArtifactView = Artifact & { readonly fingerprint: string };

/** A filing left `pending` this long was abandoned by a request that died; it is reconciled like an uncertain one. */
export const STUCK_PENDING_MS = 15 * 60 * 1000;

export function projectArtifact(input: {
  readonly row: DraftRow;
  readonly template: IdkAskTemplate | null;
  readonly attachments: readonly AttachmentRow[];
  readonly actingAs: string | null;
  readonly attempt: AttemptRow | null;
  readonly now: number;
}): ArtifactView {
  const { row, template, attachments, attempt } = input;
  const fingerprint = draftFingerprint(row, attachments);
  const files = attachments.map((file) => ({
    id: file.id, name: file.name, size: Number(file.size_bytes), kind: file.kind,
    ...(attachmentExpired(file, input.now) || file.state === 'purged' ? { expired: true } : {}),
  }));
  const destination = template?.destination ?? null;
  const base = {
    draftId: row.id,
    revision: row.revision,
    destination: {
      provider: 'basecamp' as const,
      project: destination?.project ?? '',
      list: destination?.list ?? '',
      verified: destination?.verified === true && template?.filingTarget != null,
    },
    actingAs: { displayName: input.actingAs ?? 'Not connected' },
    attachments: files,
    fingerprint,
  };
  if (template === null) {
    return {
      ...base,
      state: row.state === 'submitted' ? 'submitted' : 'action_required',
      template: { id: row.template_id, label: row.template_id },
      title: row.title,
      fields: [],
      problem: row.state === 'submitted' ? null : { message: 'This request type is no longer offered. File it by hand, or start again.', action: 'none' },
      receipt: receiptOf(attempt),
    };
  }
  const view = presentDraft(toRequestDraft(row, attachments), template, {
    actingRockPersonId: row.owner_id,
    actingDisplayName: input.actingAs ?? 'Not connected',
    destination: template.destination,
    revision: row.revision,
  });
  const fields: ArtifactField[] = view.fields.map((field) => ({
    key: field.key,
    label: field.label,
    kind: fieldKind(field.kind),
    value: field.value,
    required: field.required,
    editable: field.editable,
    provenance: field.provenance,
    ...(field.hint === undefined ? {} : { hint: field.hint }),
    ...(field.choices === undefined ? {} : { choices: field.choices }),
  }));
  let state: Artifact['state'] = view.state;
  let problem: Artifact['problem'] = view.problem === null ? null : { message: view.problem.message, action: view.problem.action };
  if (row.state === 'submitting' || row.state === 'submitted') state = row.state;
  // A filing still pending long after it started was left by a request that died, maybe after it
  // sent. Shown as filing forever it would offer nothing, so it asks for the status check that
  // settles it, as an uncertain filing does.
  if (state === 'submitting' && input.attempt?.state === 'pending' && input.now - new Date(input.attempt.started_at).getTime() > STUCK_PENDING_MS) {
    state = 'action_required';
    problem = { message: 'idk could not tell whether Basecamp got this. Check its status before doing anything else.', action: 'check_status' };
  }
  if (row.problem !== null && state !== 'submitted') {
    problem = row.problem;
    // Only a filing that may have landed, or a missing connection, holds the request back. After a refused
    // filing (or a file that passed its 30 days) the request is shown as it now stands, so it can be filed again.
    if (row.problem.action === 'check_status' || row.problem.action === 'reconnect') state = 'action_required';
  }
  if (state === 'submitted') problem = null;
  return {
    ...base,
    state,
    template: { id: template.id, label: template.label },
    title: view.title,
    fields,
    problem,
    receipt: state === 'submitted' ? receiptOf(attempt) : null,
  };
}

function receiptOf(attempt: AttemptRow | null): Artifact['receipt'] {
  if (attempt?.state !== 'filed' || attempt.receipt_reference === null) return null;
  const at = attempt.settled_at ?? attempt.started_at;
  return { reference: attempt.receipt_url ?? attempt.receipt_reference, filedAt: (at instanceof Date ? at : new Date(at)).toISOString() };
}

/**
 * Model suggestions merged into a draft, by PR 43's rules: only the template's own keys, never an
 * attestation, and never over a value the requester stated themselves.
 */
export function mergeSuggestions(
  existing: RequestDraft['fields'], template: IdkAskTemplate, suggested: Readonly<Record<string, string>>,
): RequestDraft['fields'] {
  const byKey = new Map(existing.map((field) => [field.key, field]));
  for (const field of template.fields) {
    const value = suggested[field.key]?.trim();
    if (value === undefined || value === '' || field.kind === 'attestation') continue;
    if (byKey.get(field.key)?.provenance === 'requester-stated') continue;
    byKey.set(field.key, { key: field.key, value: value.slice(0, 6000), provenance: 'model-suggested' });
  }
  return template.fields.flatMap((field) => {
    const held = byKey.get(field.key);
    return held === undefined ? [] : [held];
  });
}
