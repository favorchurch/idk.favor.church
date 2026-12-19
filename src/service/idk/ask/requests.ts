import { createHash } from 'node:crypto';
import { z } from 'zod';
import { evaluateSubmission } from '../../../domain/request-draft.js';
import { formatRequestTitle } from '../../../domain/template-catalog.js';
import type { FilingFile, FilingTarget } from '../../../ports/idk/filing.js';
import type { PersonContext } from '../../../ports/idk/request-context.js';
import { attachmentUsable, dropFromOpenDrafts, readAttachmentBytes, type AttachmentRow } from '../attachments/index.js';
import { artifactFor, grantName, ownedConversation, scopeOf } from './conversations.js';
import type { AskDependencies, IdkAskTemplate } from './dependencies.js';
import {
  ATTEMPT_COLUMNS,
  currentDraft,
  draftAttachments,
  draftFingerprint,
  preparedState,
  sealDraft,
  toRequestDraft,
  type ArtifactView,
  type AttemptRow,
  type DraftRow,
} from './drafts.js';

/** A filing left `pending` this long was abandoned by a request that died; it is reconciled like an uncertain one. */
export const STUCK_PENDING_MS = 15 * 60 * 1000;

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const EditBodySchema = z.object({
  revision: z.number().int().positive(),
  fields: z.record(z.string().min(1).max(80), z.string().max(6000)),
}).strict();
export const ConfirmBodySchema = z.object({ revision: z.number().int().positive(), fingerprint }).strict();
export const SubmitBodySchema = z.object({
  revision: z.number().int().positive(),
  fingerprint,
  idempotencyKey: z.string().trim().min(16).max(120),
}).strict();

export type RequestOutcome =
  | { readonly status: number; readonly body: Record<string, unknown> };

const ok = (body: Record<string, unknown>): RequestOutcome => ({ status: 200, body });
const problem = (status: number, error: string, extra: Record<string, unknown> = {}): RequestOutcome =>
  ({ status, body: { error, ...extra } });

/** The client's idempotency key, scoped to its person, as stored. Two people cannot collide on one. */
const storedKey = (owner: string, key: string) => createHash('sha256').update(`${owner}\n${key}`, 'utf8').digest('hex');

/**
 * Requests: edit, confirm, submit, and reconcile. Built on PR 43's rules: the one submit rule
 * (`evaluateSubmission`), field provenance, structural template drift, and a confirmation bound to
 * exactly one revision and its content fingerprint.
 *
 * The uncertain-filing rule: a filing whose outcome is not known (a timeout or a server error after
 * sending, or a create that could not be read back) blocks every further filing of that draft. The
 * status route searches the request system by the stable dedupe key. A record found is filed. A
 * search that finds nothing is NOT proof the earlier send will not still land, so the draft stays
 * blocked until BOTH the reconciliation window has passed AND a complete search is negative. Until
 * then the person is shown "check Basecamp" (action `check_status`).
 */
export class RequestService {
  constructor(private readonly deps: AskDependencies, private readonly now: () => number, private readonly newId: () => string) {}

  async #templates(): Promise<readonly IdkAskTemplate[]> {
    return this.deps.templates.list();
  }

  async edit(person: PersonContext, conversationId: string, body: z.infer<typeof EditBodySchema>): Promise<RequestOutcome> {
    const owner = person.principal.id;
    const templates = await this.#templates();
    return this.deps.db.transaction(scopeOf(person), async (tx) => {
      if ((await ownedConversation(tx, this.deps.sealer, owner, conversationId, 'share')) === null) return problem(404, 'not_found');
      const draft = await currentDraft(tx, this.deps.sealer, owner, conversationId, true);
      if (draft === null) return problem(404, 'not_found');
      if (draft.state === 'submitting' || draft.state === 'submitted' || (await this.#liveAttempt(tx, draft.id)) !== null) {
        return problem(409, 'locked', { artifact: await artifactFor(tx, this.deps, owner, conversationId, this.now()) });
      }
      if (draft.revision !== body.revision) {
        return problem(409, 'stale', { artifact: await artifactFor(tx, this.deps, owner, conversationId, this.now()) });
      }
      const template = templates.find((entry) => entry.id === draft.template_id);
      if (template === undefined) return problem(422, 'template_gone');
      const editable = new Map(template.fields.filter((field) => field.kind !== 'attestation').map((field) => [field.key, field]));
      const keys = Object.keys(body.fields);
      if (keys.length === 0 || keys.some((key) => !editable.has(key))) {
        return problem(422, 'invalid_fields', { detail: ['Only the request’s own fields can be edited here. A confirmation only you can give is stated in the conversation.'] });
      }
      const byKey = new Map(draft.fields.map((field) => [field.key, field]));
      for (const key of keys) byKey.set(key, { key, value: (body.fields[key] ?? '').trim(), provenance: 'requester-stated' });
      const fields = template.fields.flatMap((field) => {
        const held = byKey.get(field.key);
        return held === undefined || held.value === '' ? [] : [held];
      });
      const next: DraftRow = { ...draft, fields, unknowns: draft.unknowns.filter((unknown) => !keys.includes(unknown.key)), problem: null };
      const attachments = await draftAttachments(tx, this.deps.sealer, next);
      const title = fields.find((field) => field.key === template.titleFieldKey)?.value.slice(0, 240) ?? '';
      const [titleEnc, fieldsEnc, unknownsEnc] = await sealDraft(this.deps.sealer, owner, draft.id, { title, fields, unknowns: next.unknowns });
      // Any edit bumps the revision and voids a confirmation.
      await tx.query(
        `UPDATE idk.request_drafts SET fields_enc = $2, unknowns_enc = $3, revision = revision + 1, state = $4, title_enc = $5,
           confirmed_revision = NULL, confirmed_fingerprint = NULL, confirmed_at = NULL, problem = NULL, updated_at = $6
         WHERE id = $1`,
        [draft.id, fieldsEnc, unknownsEnc, preparedState(next, template, attachments), titleEnc, new Date(this.now()).toISOString()]);
      return ok({ artifact: await artifactFor(tx, this.deps, owner, conversationId, this.now()) });
    });
  }

  /**
   * The person reviewed exactly this revision and this content. Returns what will be filed, where,
   * as whom, and with which files, for the accessible filing confirmation.
   */
  async confirm(person: PersonContext, conversationId: string, body: z.infer<typeof ConfirmBodySchema>): Promise<RequestOutcome> {
    const owner = person.principal.id;
    const templates = await this.#templates();
    return this.deps.db.transaction(scopeOf(person), async (tx) => {
      if ((await ownedConversation(tx, this.deps.sealer, owner, conversationId, 'share')) === null) return problem(404, 'not_found');
      let draft = await currentDraft(tx, this.deps.sealer, owner, conversationId, true);
      if (draft === null) return problem(404, 'not_found');
      const current = async () => artifactFor(tx, this.deps, owner, conversationId, this.now());
      if (draft.state === 'submitting' || draft.state === 'submitted' || (await this.#liveAttempt(tx, draft.id)) !== null) {
        return problem(409, 'locked', { artifact: await current() });
      }
      // A file past its 30 days comes off the draft now, which changes it: the confirmation is refused.
      const expired = (await draftAttachments(tx, this.deps.sealer, draft)).filter((file) => !attachmentUsable(file, this.now())).map((file) => file.id);
      if (expired.length > 0) {
        await dropFromOpenDrafts(tx, expired, 'expired');
        return problem(409, 'stale', { artifact: await current() });
      }
      const template = templates.find((entry) => entry.id === draft?.template_id);
      if (template === undefined) return problem(422, 'template_gone');
      const attachments = await draftAttachments(tx, this.deps.sealer, draft);
      if (draft.revision !== body.revision || draftFingerprint(draft, attachments) !== body.fingerprint) {
        return problem(409, 'stale', { artifact: await current() });
      }
      if (preparedState(draft, template, attachments) !== 'ready_for_review' || template.filingTarget === null) {
        return problem(422, 'not_ready', { artifact: await current() });
      }
      const actingAs = await grantName(tx, owner);
      if (actingAs === null) {
        return problem(409, 'not_connected', { action: 'reconnect', detail: ['Connect your Basecamp account so the request is filed as you.'] });
      }
      await tx.query(
        `UPDATE idk.request_drafts SET confirmed_revision = revision, confirmed_fingerprint = $2, confirmed_at = $3,
           turn_claim = NULL, problem = NULL, updated_at = $3 WHERE id = $1`,
        [draft.id, body.fingerprint, new Date(this.now()).toISOString()]);
      draft = { ...draft, confirmed_revision: draft.revision, confirmed_fingerprint: body.fingerprint };
      return ok({
        destination: { provider: 'basecamp', project: template.destination?.project ?? '', list: template.destination?.list ?? '' },
        actingAs: { displayName: actingAs },
        files: attachments.map((file) => ({ id: file.id, name: file.name, size: Number(file.size_bytes), kind: file.kind })),
        artifact: await current(),
      });
    });
  }

  async submit(person: PersonContext, conversationId: string, body: z.infer<typeof SubmitBodySchema>): Promise<RequestOutcome> {
    const filing = this.deps.filing;
    if (filing.mode !== 'enabled') {
      return problem(503, 'filing_disabled', { detail: ['Filing to Basecamp is not switched on here. Your request is kept; you can file it by hand.'] });
    }
    const owner = person.principal.id;
    const key = storedKey(owner, body.idempotencyKey);
    const templates = await this.#templates();
    const at = new Date(this.now()).toISOString();

    type Prepared = { kind: 'answer'; outcome: RequestOutcome } | {
      kind: 'send'; attempt: AttemptRow; draft: DraftRow; template: IdkAskTemplate; attachments: AttachmentRow[]; secretRef: string;
    };
    const prepared: Prepared = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      const answer = (outcome: RequestOutcome) => ({ kind: 'answer' as const, outcome });
      if ((await ownedConversation(tx, this.deps.sealer, owner, conversationId, 'share')) === null) return answer(problem(404, 'not_found'));
      const draft = await currentDraft(tx, this.deps.sealer, owner, conversationId, true);
      if (draft === null) return answer(problem(404, 'not_found'));
      const current = async () => artifactFor(tx, this.deps, owner, conversationId, this.now());

      // The same idempotency key is the same submission: answered with its state, never filed again.
      const same = await tx.query<AttemptRow>(`SELECT ${ATTEMPT_COLUMNS} FROM idk.filing_attempts WHERE idempotency_key = $1`, [key]);
      if (same.rows[0] !== undefined) {
        // A key belongs to the one request it was first sent for. The same key on another request
        // is a client mistake: answering with the first request's state would say this one was
        // filed when it never was.
        if (same.rows[0].draft_id !== draft.id) return answer(problem(409, 'idempotency_key_reused', { artifact: await current() }));
        return answer(ok({ filing: same.rows[0].state, artifact: await current() }));
      }
      const live = await this.#liveAttempt(tx, draft.id);
      if (live !== null) {
        return answer(problem(409, live.state === 'filed' ? 'already_filed' : 'filing_unresolved', {
          action: live.state === 'filed' ? 'none' : 'check_status', artifact: await current(),
        }));
      }
      if (draft.state === 'submitted' || draft.state === 'submitting') return answer(problem(409, 'locked', { artifact: await current() }));

      // Expiry is checked here, on the server, at the moment of filing, whatever the browser believes.
      // An expired file is not sent: it comes off the draft, the draft says so, and the confirmation is void.
      const files = await draftAttachments(tx, this.deps.sealer, draft);
      const expired = files.filter((file) => !attachmentUsable(file, this.now())).map((file) => file.id);
      if (expired.length > 0) {
        await dropFromOpenDrafts(tx, expired, 'expired');
        return answer(problem(409, 'attachment_expired', { artifact: await current() }));
      }
      const template = templates.find((entry) => entry.id === draft.template_id);
      if (template?.filingTarget == null) return answer(problem(422, 'not_ready', { artifact: await current() }));
      const contentFingerprint = draftFingerprint(draft, files);
      if (draft.confirmed_revision === null || draft.confirmed_revision !== draft.revision || draft.revision !== body.revision ||
          draft.confirmed_fingerprint !== contentFingerprint || body.fingerprint !== contentFingerprint) {
        return answer(problem(409, 'not_confirmed', { artifact: await current() }));
      }
      // PR 43's one rule, with the confirmation as recorded.
      const decision = evaluateSubmission(
        { ...toRequestDraft(draft, files), confirmation: { byRockPersonId: owner, contentFingerprint, at } },
        {
          actingRockPersonId: owner,
          currentTemplateSourceFingerprint: template.currentSourceFingerprint,
          requiredFieldKeys: template.fields.filter((field) => field.required).map((field) => field.key),
          attestationFieldKeys: template.fields.filter((field) => field.kind === 'attestation').map((field) => field.key),
        });
      if (!decision.allowed) return answer(problem(422, 'refused', { detail: [...decision.blockers], artifact: await current() }));
      const grant = await tx.query<{ display_name: string; secret_ref: string; reconnected: boolean }>(
        `SELECT display_name, secret_ref,
           coalesce(granted_at > (SELECT confirmed_at FROM idk.request_drafts WHERE id = $2), true) AS reconnected
         FROM idk.delegated_grants WHERE owner_id = $1 AND provider = 'basecamp' AND revoked_at IS NULL`, [owner, draft.id]);
      const held = grant.rows[0];
      if (held === undefined) return answer(problem(409, 'not_connected', { action: 'reconnect' }));
      // The confirmation showed who the request is filed as. Basecamp connected again since then may
      // be someone else, so the person confirms again.
      if (held.reconnected) return answer(problem(409, 'not_confirmed', { artifact: await current() }));

      // One row per confirmed fingerprint. A definitive failure before is reused, so the destination's
      // dedupe key stays the same across every attempt at this content.
      const prior = await tx.query<AttemptRow>(
        `SELECT ${ATTEMPT_COLUMNS} FROM idk.filing_attempts WHERE draft_id = $1 AND fingerprint = $2 FOR UPDATE`, [draft.id, contentFingerprint]);
      let attempt: AttemptRow;
      if (prior.rows[0] !== undefined) {
        const reopened = await tx.query<AttemptRow>(
          `UPDATE idk.filing_attempts SET state = 'pending', idempotency_key = $2, started_at = $3, settled_at = NULL,
             failure_code = NULL, reconcile_after = NULL, acting_as = $4, revision = $5, destination = $6
           WHERE id = $1 AND state = 'failed' RETURNING ${ATTEMPT_COLUMNS}`,
          [prior.rows[0].id, key, at, held.display_name, draft.revision, JSON.stringify(template.filingTarget)]);
        if (reopened.rows[0] === undefined) return answer(problem(409, 'filing_unresolved', { action: 'check_status', artifact: await current() }));
        attempt = reopened.rows[0];
      } else {
        const inserted = await tx.query<AttemptRow>(
          `INSERT INTO idk.filing_attempts (id, draft_id, owner_id, revision, fingerprint, idempotency_key, state, destination, acting_as, started_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9) RETURNING ${ATTEMPT_COLUMNS}`,
          [this.newId(), draft.id, owner, draft.revision, contentFingerprint, key, JSON.stringify(template.filingTarget), held.display_name, at]);
        attempt = inserted.rows[0] as AttemptRow;
      }
      await tx.query(`UPDATE idk.request_drafts SET state = 'submitting', turn_claim = NULL, problem = NULL, updated_at = $2 WHERE id = $1`,
        [draft.id, at]);
      return { kind: 'send' as const, attempt, draft, template, attachments: files, secretRef: held.secret_ref };
    });
    if (prepared.kind === 'answer') return prepared.outcome;

    const { attempt, draft, template, attachments } = prepared;
    const target = template.filingTarget;
    const token = await this.#accessToken(prepared.secretRef, person.principal.id);
    // Read and re-checked at the moment of sending. A file that expired in between stops the filing, unsent.
    const files: FilingFile[] = [];
    let unsendable: string | null = token === null ? 'unauthorized' : null;
    try {
      for (const file of attachments) {
        if (unsendable !== null) break;
        const bytes = attachmentUsable(file, this.now()) ? await readAttachmentBytes(this.deps.sealer, this.deps.objects, file) : null;
        if (bytes === null || !attachmentUsable(file, this.now())) unsendable = 'attachment_expired';
        else files.push({ name: file.name, mediaType: file.media_type, bytes });
      }
    } catch {
      // The file store did not answer. Nothing has gone to Basecamp yet, so this attempt is a plain
      // failure that can be filed again now, not a filing left pending and then held as uncertain.
      unsendable = 'not_sent';
    }
    if (unsendable !== null || target === null || token === null) {
      await this.#settle(person, attempt, draft, { kind: 'failed', code: unsendable ?? 'not_sent' });
      if (unsendable === 'attachment_expired') {
        const expired = attachments.filter((file) => !attachmentUsable(file, this.now())).map((file) => file.id);
        await this.deps.db.transaction(scopeOf(person), (tx) => dropFromOpenDrafts(tx, expired, 'expired'));
      }
      return this.#answer(person, conversationId, unsendable === 'attachment_expired' ? 409 : 200, unsendable ?? 'failed');
    }
    const view = toRequestDraft(draft, attachments);
    const labels = new Map(template.fields.map((field) => [field.key, field.label]));
    const outcome = await filing.provider.file({
      dedupeKey: dedupeKeyOf(draft.id, attempt.fingerprint),
      target,
      title: formatRequestTitle(template.titleFormat, view.fields.find((field) => field.key === template.titleFieldKey)?.value ?? '') || template.label,
      fields: view.fields.map((field) => ({ label: labels.get(field.key) ?? field.key, value: field.value })),
      files,
      accessToken: token,
    });
    await this.#settle(person, attempt, draft, outcome);
    return this.#answer(person, conversationId, 200, outcome.kind);
  }

  /** Reconcile an uncertain (or abandoned) filing against the request system, and say where it stands. */
  async status(person: PersonContext, conversationId: string): Promise<RequestOutcome> {
    const owner = person.principal.id;
    const found = await this.deps.db.transaction(scopeOf(person), async (tx) => {
      if ((await ownedConversation(tx, this.deps.sealer, owner, conversationId)) === null) return null;
      const draft = await currentDraft(tx, this.deps.sealer, owner, conversationId);
      if (draft === null) return null;
      const attempt = await tx.query<AttemptRow & { destination: FilingTarget | null }>(
        `SELECT ${ATTEMPT_COLUMNS}, destination FROM idk.filing_attempts WHERE draft_id = $1 ORDER BY started_at DESC LIMIT 1`, [draft.id]);
      const grant = await tx.query<{ secret_ref: string }>(
        `SELECT secret_ref FROM idk.delegated_grants WHERE owner_id = $1 AND provider = 'basecamp' AND revoked_at IS NULL`, [owner]);
      return { draft, attempt: attempt.rows[0] ?? null, secretRef: grant.rows[0]?.secret_ref ?? null };
    });
    if (found === null) return problem(404, 'not_found');
    const { draft } = found;
    let attempt = found.attempt;
    if (attempt?.state === 'pending' && this.now() - new Date(attempt.started_at).getTime() > STUCK_PENDING_MS) {
      // Abandoned by a request that died after it may have sent: treated as uncertain from now on.
      await this.#settle(person, attempt, draft, { kind: 'uncertain', code: 'abandoned' });
      attempt = { ...attempt, state: 'uncertain', reconcile_after: new Date(this.now() + this.#window()) };
    }
    if (attempt?.state === 'uncertain' && this.deps.filing.mode === 'enabled') {
      const token = found.secretRef === null ? null : await this.#accessToken(found.secretRef, person.principal.id);
      // Searched where it was sent: the template's target may have changed since.
      const target = found.attempt?.destination ?? null;
      const lookup = token === null || target === null
        ? { kind: 'unknown' as const }
        : await this.deps.filing.provider.find({ dedupeKey: dedupeKeyOf(draft.id, attempt.fingerprint), target, accessToken: token });
      if (lookup.kind === 'found') {
        await this.#settle(person, attempt, draft, { kind: 'filed', reference: lookup.reference, url: lookup.url, filedAt: lookup.filedAt });
      } else if (lookup.kind === 'absent') {
        const windowOpen = attempt.reconcile_after === null || this.now() < new Date(attempt.reconcile_after).getTime();
        // A negative lookup alone is not proof. Only after the window, AND with a complete negative search, may it be filed again.
        if (!windowOpen) await this.#settle(person, attempt, draft, { kind: 'failed', code: 'not_found_after_window' });
      }
    }
    return this.#answer(person, conversationId, 200, null);
  }

  async #answer(person: PersonContext, conversationId: string, status: number, outcome: string | null): Promise<RequestOutcome> {
    const owner = person.principal.id;
    return this.deps.db.transaction(scopeOf(person), async (tx) => {
      const artifact: ArtifactView | null = await artifactFor(tx, this.deps, owner, conversationId, this.now());
      const draft = await currentDraft(tx, this.deps.sealer, owner, conversationId);
      const attempt = draft === null ? null : await tx.query<{ state: string }>(
        `SELECT state FROM idk.filing_attempts WHERE draft_id = $1 ORDER BY started_at DESC LIMIT 1`, [draft.id]);
      return {
        status,
        body: { ...(outcome === null || status === 200 ? {} : { error: outcome }), filing: attempt?.rows[0]?.state ?? null, artifact },
      };
    });
  }

  async #settle(
    person: PersonContext, attempt: AttemptRow, draft: DraftRow,
    outcome: { kind: 'filed'; reference: string; url: string; filedAt: string } | { kind: 'failed'; code: string } | { kind: 'uncertain'; code: string },
  ): Promise<void> {
    const at = new Date(this.now()).toISOString();
    // Only the attempt as it was read: the same key, in the same state. A retry reopens a failed
    // attempt with a new key, and another request may have settled it meanwhile. Neither is
    // overwritten. A receipt is kept whether the attempt was still pending or already uncertain.
    const from = outcome.kind === 'filed' ? ['pending', 'uncertain'] : [attempt.state];
    await this.deps.db.transaction(scopeOf(person), async (tx) => {
      const unchanged = (key: number, states: number) => `id = $1 AND idempotency_key = $${String(key)} AND state = ANY($${String(states)}::text[])`;
      if (outcome.kind === 'filed') {
        const settled = await tx.query(
          `UPDATE idk.filing_attempts SET state = 'filed', settled_at = $2, receipt_reference = $3, receipt_url = $4, failure_code = NULL
           WHERE ${unchanged(5, 6)}`,
          [attempt.id, outcome.filedAt, outcome.reference, outcome.url, attempt.idempotency_key, from]);
        if (settled.rowCount === 0) return;
        await tx.query(`UPDATE idk.request_drafts SET state = 'submitted', problem = NULL, updated_at = $2 WHERE id = $1`, [draft.id, at]);
      } else if (outcome.kind === 'failed') {
        const settled = await tx.query(
          `UPDATE idk.filing_attempts SET state = 'failed', settled_at = $2, failure_code = $3
           WHERE ${unchanged(4, 5)}`,
          [attempt.id, at, outcome.code, attempt.idempotency_key, from]);
        if (settled.rowCount === 0) return;
        const reconnect = outcome.code === 'unauthorized';
        await tx.query(`UPDATE idk.request_drafts SET state = 'action_required', problem = $2, updated_at = $3 WHERE id = $1`, [
          draft.id,
          JSON.stringify(reconnect
            ? { message: 'Basecamp did not accept your connection. Connect it again, then file.', action: 'reconnect' }
            : outcome.code === 'attachment_expired'
              ? { message: 'A file on this request passed its 30 days, so nothing was sent. Review the request again.', action: 'none' }
              : { message: 'Basecamp did not file this. Nothing was created. You can try again.', action: 'retry' }),
          at]);
      } else {
        const settled = await tx.query(
          `UPDATE idk.filing_attempts SET state = 'uncertain', failure_code = $2,
             reconcile_after = coalesce(reconcile_after, $3) WHERE ${unchanged(4, 5)}`,
          [attempt.id, outcome.code, new Date(this.now() + this.#window()).toISOString(), attempt.idempotency_key, from]);
        if (settled.rowCount === 0) return;
        await tx.query(`UPDATE idk.request_drafts SET state = 'action_required', problem = $2, updated_at = $3 WHERE id = $1`, [
          draft.id,
          JSON.stringify({ message: "We couldn't confirm that Basecamp received this. Check Basecamp before filing again.", action: 'check_status' }),
          at]);
      }
    });
  }

  #window(): number {
    return this.deps.filing.mode === 'enabled' ? this.deps.filing.reconcileWindowMs : 0;
  }

  async #liveAttempt(tx: Parameters<Parameters<AskDependencies['db']['transaction']>[1]>[0], draftId: string): Promise<AttemptRow | null> {
    const rows = await tx.query<AttemptRow>(
      `SELECT ${ATTEMPT_COLUMNS} FROM idk.filing_attempts WHERE draft_id = $1 AND state IN ('pending', 'uncertain', 'filed')`, [draftId]);
    return rows.rows[0] ?? null;
  }

  async #accessToken(secretRef: string, ownerId: string): Promise<string | null> {
    try {
      const raw = await this.deps.secrets.get(secretRef, ownerId);
      const token = raw === null ? null : (JSON.parse(raw) as { accessToken?: unknown }).accessToken;
      return typeof token === 'string' && token !== '' ? token : null;
    } catch {
      return null;
    }
  }
}

/** The stable key written into the filed record: the same for every attempt at the same confirmed content (PR 43). */
export function dedupeKeyOf(draftId: string, contentFingerprint: string): string {
  return createHash('sha256').update(`${draftId}:${contentFingerprint}`, 'utf8').digest('hex');
}
