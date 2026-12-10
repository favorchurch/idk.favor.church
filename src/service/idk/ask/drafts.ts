import type { Artifact, ArtifactField } from '../../../contract/idk.js';
import { draftContentFingerprint, type RequestDraft } from '../../../domain/request-draft.js';
import type { Queryable } from '../../../ports/idk/database.js';
import { presentDraft } from '../../ask-rock/present-draft.js';
import type { AttachmentRow } from '../attachments/index.js';
import { ATTACHMENT_COLUMNS, attachmentExpired } from '../attachments/index.js';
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

export const DRAFT_COLUMNS = `id, owner_id, conversation_id, revision, state, template_id, template_version,
  template_source_fingerprint, title, fields, unknowns, destination, attachment_ids, confirmed_revision,
  confirmed_fingerprint, turn_claim, problem`;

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
export async function currentDraft(tx: Queryable, ownerId: string, conversationId: string, lock = false): Promise<DraftRow | null> {
  const rows = await tx.query<DraftRow>(
    `SELECT ${DRAFT_COLUMNS} FROM idk.request_drafts WHERE owner_id = $1 AND conversation_id = $2
     ORDER BY (state = 'submitted'), updated_at DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [ownerId, conversationId]);
  return rows.rows[0] ?? null;
}

export async function draftAttachments(tx: Queryable, draft: DraftRow): Promise<AttachmentRow[]> {
  if (draft.attachment_ids.length === 0) return [];
  const rows = await tx.query<AttachmentRow>(
    `SELECT ${ATTACHMENT_COLUMNS} FROM idk.attachments WHERE id = ANY($1::uuid[]) ORDER BY created_at, id`, [draft.attachment_ids]);
  return rows.rows;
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
  if (row.problem !== null && state !== 'submitted') {
    problem = row.problem;
    if (row.problem.action !== 'none' || row.state === 'action_required') state = 'action_required';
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
