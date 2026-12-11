import { z } from 'zod';
import { compareCodeUnits, fingerprint, sha256Hex } from './fingerprint.js';

/**
 * Where a field's value came from.
 *
 * The model may suggest wording. It may not supply facts the requester did not
 * give, and it may never supply an attestation such as "my department head has
 * approved this".
 */
export const FIELD_PROVENANCE = ['requester-stated', 'model-suggested', 'derived-by-rule'] as const;

export const DraftFieldSchema = z
  .object({
    key: z.string().min(1),
    value: z.string(),
    provenance: z.enum(FIELD_PROVENANCE),
  })
  .strict();

export const DraftConfirmationSchema = z
  .object({
    byRockPersonId: z.string().min(1),
    /** Fingerprint of the exact content the requester reviewed. */
    contentFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    at: z.iso.datetime(),
  })
  .strict();

/**
 * A request being prepared with a staff member. Provider-neutral: it names a
 * template and its version, never a destination system's identifiers.
 */
export const RequestDraftSchema = z
  .object({
    schemaVersion: z.literal(1),
    draftId: z.string().min(1),
    template: z
      .object({
        id: z.string().min(1),
        version: z.string().min(1),
        /**
         * `templateStructureFingerprint` of the template this draft was built from (D6):
         * structure only, so a wording edit to the template does not stop a draft.
         */
        sourceFingerprint: z.string().min(1),
      })
      .strict(),
    requester: z.object({ rockPersonId: z.string().min(1) }).strict(),
    /** One value per key. Two fields with the same key would make a draft ambiguous. */
    fields: z
      .array(DraftFieldSchema)
      .refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length, {
        message: 'Field keys must be unique',
      }),
    /** Questions still open. A draft with unknowns is not complete. */
    unknowns: z.array(z.object({ key: z.string().min(1), question: z.string().min(1) }).strict()),
    /** Approvals the template requires. Recorded, never asserted by the system. */
    approvalsNeeded: z.array(
      z.object({ role: z.string().min(1), reason: z.string().min(1) }).strict(),
    ),
    attachments: z.array(
      z.object({ name: z.string().min(1), reference: z.string().min(1) }).strict(),
    ),
    confirmation: DraftConfirmationSchema.nullable(),
  })
  .strict();

export type RequestDraft = z.infer<typeof RequestDraftSchema>;

/**
 * Fingerprint of everything the requester is asked to confirm. The
 * confirmation itself is excluded, so confirming does not change the value.
 */
export function draftContentFingerprint(draft: RequestDraft): string {
  return fingerprint({
    schemaVersion: draft.schemaVersion,
    draftId: draft.draftId,
    template: draft.template,
    requester: draft.requester,
    fields: [...draft.fields]
      .sort((a, b) => compareCodeUnits(a.key, b.key))
      .map((field) => ({ key: field.key, value: field.value, provenance: field.provenance })),
    unknowns: draft.unknowns.map((unknown) => ({ key: unknown.key, question: unknown.question })),
    approvalsNeeded: draft.approvalsNeeded.map((approval) => ({
      role: approval.role,
      reason: approval.reason,
    })),
    attachments: draft.attachments.map((attachment) => ({
      name: attachment.name,
      reference: attachment.reference,
    })),
  });
}

export const SUBMISSION_BLOCKERS = [
  'draft-invalid',
  'acting-person-is-not-requester',
  'template-source-changed',
  'unknowns-outstanding',
  'required-field-missing',
  'attestation-not-stated-by-requester',
  'not-confirmed',
  'confirmed-by-someone-else',
  'confirmation-stale',
] as const;

export type SubmissionBlocker = (typeof SUBMISSION_BLOCKERS)[number];

export interface SubmissionContext {
  /** The authenticated staff member asking to submit. */
  readonly actingRockPersonId: string;
  /** `templateStructureFingerprint` of the template as it stands right now. */
  readonly currentTemplateSourceFingerprint: string;
  readonly requiredFieldKeys: readonly string[];
  /** Fields that are a personal attestation and must come from the requester. */
  readonly attestationFieldKeys: readonly string[];
}

export type SubmissionDecision =
  | { readonly allowed: true; readonly idempotencyKey: string; readonly contentFingerprint: string }
  | { readonly allowed: false; readonly blockers: readonly SubmissionBlocker[] };

/**
 * Decide whether a draft may be submitted. Pure, and the single place this
 * rule lives. A draft is submitted only when the requester themselves has
 * confirmed exactly the content that will be sent, the template has not
 * changed underneath it, and nothing required is missing or invented.
 */
export function evaluateSubmission(draft: RequestDraft, context: SubmissionContext): SubmissionDecision {
  // The type alone does not prove the shape. A draft that does not validate is never submitted.
  if (!RequestDraftSchema.safeParse(draft).success) {
    return { allowed: false, blockers: ['draft-invalid'] };
  }

  const blockers: SubmissionBlocker[] = [];
  const contentFingerprint = draftContentFingerprint(draft);

  if (context.actingRockPersonId !== draft.requester.rockPersonId) {
    blockers.push('acting-person-is-not-requester');
  }
  if (context.currentTemplateSourceFingerprint !== draft.template.sourceFingerprint) {
    blockers.push('template-source-changed');
  }
  if (draft.unknowns.length > 0) {
    blockers.push('unknowns-outstanding');
  }

  const fieldsByKey = new Map(draft.fields.map((field) => [field.key, field]));
  const missingRequired = context.requiredFieldKeys.some((key) => {
    const field = fieldsByKey.get(key);
    return field === undefined || field.value.trim() === '';
  });
  if (missingRequired) {
    blockers.push('required-field-missing');
  }
  const inventedAttestation = context.attestationFieldKeys.some((key) => {
    const field = fieldsByKey.get(key);
    return field !== undefined && field.provenance !== 'requester-stated';
  });
  if (inventedAttestation) {
    blockers.push('attestation-not-stated-by-requester');
  }

  if (draft.confirmation === null) {
    blockers.push('not-confirmed');
  } else {
    if (draft.confirmation.byRockPersonId !== draft.requester.rockPersonId) {
      blockers.push('confirmed-by-someone-else');
    }
    if (draft.confirmation.contentFingerprint !== contentFingerprint) {
      blockers.push('confirmation-stale');
    }
  }

  if (blockers.length > 0) {
    return { allowed: false, blockers };
  }
  return {
    allowed: true,
    contentFingerprint,
    idempotencyKey: sha256Hex(`${draft.draftId}:${contentFingerprint}`),
  };
}
