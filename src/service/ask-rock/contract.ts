import { z } from 'zod';
import { FIELD_PROVENANCE } from '../../domain/request-draft.js';

/**
 * The wire contract between the Ask Rock page and this service. PROPOSED
 * (ADR 0016). Served by `routes.ts` when a deployment can say who is signed in.
 *
 * The page presents what the service decides. Nothing in a response is an
 * instruction to the page beyond "show this", and nothing the page sends is
 * trusted: the acting person comes from the sign-in, and every draft is
 * checked again by `evaluateSubmission` before anything is filed.
 */
export const ASK_ROCK_CONTRACT_VERSION = 1;

const line = (max: number) => z.string().trim().min(1).max(max);
const contentFingerprint = z.string().regex(/^[0-9a-f]{64}$/);

/** How a request system's link to the person stands. `unavailable` covers "not set up here". */
export const CONNECTOR_STATUSES = ['connected', 'not_connected', 'action_required', 'unavailable'] as const;

export const AskRockReadinessSchema = z
  .object({
    contractVersion: z.literal(ASK_ROCK_CONTRACT_VERSION),
    /** `RuntimeEnvironment` as the health path reports it. Shown as a label, never relied on. */
    environment: z.string().min(1),
    /** The person the service verified from the sign-in. Null when there is none: then nothing is available. */
    viewer: z.object({ displayName: line(120) }).strict().nullable(),
    conversation: z
      .object({ status: z.enum(['available', 'unavailable']), reason: z.string().max(240).optional() })
      .strict(),
    connectors: z
      .object({
        basecamp: z
          .object({
            status: z.enum(CONNECTOR_STATUSES),
            /** The linked account, as its owner would recognise it. Only when connected. */
            account: z.string().max(120).optional(),
            /** Where linking starts. On this service's own origin, always. */
            connectUrl: z.url().optional(),
            detail: z.string().max(240).optional(),
          })
          .strict(),
      })
      .strict(),
    /** Whether the own-agent path (ADR 0014) has tools to call today. */
    ownAgent: z.object({ status: z.enum(['available', 'unavailable']), detail: z.string().max(240).optional() }).strict(),
    /** Conversation history is the staff member's (ADR 0008). Until it is built this is false and the page lists nothing. */
    history: z.object({ supported: z.boolean() }).strict(),
  })
  .strict();

export type AskRockReadiness = z.infer<typeof AskRockReadinessSchema>;

export const ARTIFACT_STATES = [
  'drafting',
  'needs_information',
  'ready_for_review',
  'submitting',
  'submitted',
  'action_required',
] as const;

export const ARTIFACT_FIELD_KINDS = ['text', 'longtext', 'choice', 'date', 'link', 'attestation'] as const;

export const AskRockArtifactFieldSchema = z
  .object({
    key: line(80),
    /** The template's own wording for this field. */
    label: line(160),
    kind: z.enum(ARTIFACT_FIELD_KINDS),
    value: z.string().max(6000),
    required: z.boolean(),
    /** Whether the page may offer a direct edit. Never true for an attestation. */
    editable: z.boolean(),
    provenance: z.enum(FIELD_PROVENANCE).nullable(),
    choices: z.array(line(160)).max(24).optional(),
    /** How to ask for it in plain words, from the template's guidance. */
    hint: z.string().max(300).optional(),
  })
  .strict()
  .refine((field) => !(field.kind === 'attestation' && field.editable), {
    message: 'An attestation is stated by the requester in the conversation, never edited in place',
  });

/** What stopped a request, in words for the requester, and the one way forward. */
export const AskRockProblemSchema = z
  .object({
    code: line(80),
    message: line(300),
    action: z.enum(['retry', 'reconnect', 'check_status', 'none']),
  })
  .strict();

/** Present only when the request system has confirmed the record exists. */
export const AskRockReceiptSchema = z
  .object({
    title: line(240),
    url: z.url(),
    destination: line(240),
    submittedAt: z.iso.datetime(),
    verified: z.literal(true),
  })
  .strict();

export const AskRockArtifactSchema = z
  .object({
    draftId: line(120),
    /** Goes up by one on every change. A page ignores a revision older than the one it holds. */
    revision: z.number().int().nonnegative(),
    state: z.enum(ARTIFACT_STATES),
    template: z.object({ id: line(80), label: line(120) }).strict().nullable(),
    title: z.string().max(240),
    /** Where it will be filed, once the registry has resolved it. Never chosen by a model. */
    destination: z
      .object({ provider: line(40), project: line(120), list: z.string().max(120), verified: z.boolean() })
      .strict()
      .nullable(),
    /** Whose own grant files it. From the sign-in, never from the conversation. */
    actingAs: z.object({ displayName: line(120) }).strict().nullable(),
    fields: z
      .array(AskRockArtifactFieldSchema)
      .max(60)
      .refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length, {
        message: 'Field keys must be unique',
      }),
    unknowns: z.array(z.object({ key: line(80), question: line(300) }).strict()).max(20),
    approvalsNeeded: z.array(z.object({ role: line(80), reason: line(240) }).strict()).max(12),
    attachments: z.array(z.object({ name: line(160) }).strict()).max(24),
    /** `draftContentFingerprint` of the draft behind this view. What a confirmation is bound to. */
    contentFingerprint,
    problem: AskRockProblemSchema.nullable(),
    receipt: AskRockReceiptSchema.nullable(),
    /**
     * Where the person can download their own request, rendered in its template, on this service's origin.
     * Request content only (ADR 0014). Offered when the request is complete, and when filing failed with
     * nothing filed; never while the outcome of a filing is unknown.
     */
    downloadUrl: z.url({ protocol: /^https$/ }).max(2000).optional(),
  })
  .strict()
  .superRefine((artifact, context) => {
    const issue = (message: string) => context.addIssue({ code: 'custom', message });
    const missing = artifact.fields.some((field) => field.required && field.value.trim() === '');
    if (artifact.state === 'submitted' && artifact.receipt === null) {
      issue('A submitted request carries its verified receipt');
    }
    if (artifact.state !== 'submitted' && artifact.receipt !== null) {
      issue('Only a submitted request carries a receipt');
    }
    if (artifact.state === 'action_required' && artifact.problem === null) {
      issue('A request that needs action says what and how');
    }
    if (artifact.downloadUrl !== undefined && artifact.problem?.action === 'check_status') {
      issue('A request whose filing outcome is unknown offers no download');
    }
    if (artifact.state === 'ready_for_review' || artifact.state === 'submitting') {
      if (missing || artifact.unknowns.length > 0) {
        issue('A request with something missing is not ready for review');
      }
      if (artifact.destination === null || !artifact.destination.verified || artifact.actingAs === null) {
        issue('A request is ready only when where it goes and who files it are known');
      }
    }
  });

export type AskRockArtifact = z.infer<typeof AskRockArtifactSchema>;

/** `POST /v1/ask-rock/turns`. The same `clientTurnId` sent twice with the same conversation and message is one turn; with anything else it is refused (`turn_id_reused`). */
export const AskRockTurnRequestSchema = z
  .object({
    conversationId: line(120).nullable(),
    clientTurnId: line(120),
    message: z.string().trim().min(1).max(8000),
  })
  .strict();

/**
 * The events of one turn, in the order they are sent as `text/event-stream`.
 * An `activity` is a step this service's own code took, named in plain words.
 * It is never a model's reasoning.
 */
export const AskRockTurnEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('turn.started'), data: z.object({ conversationId: line(120) }).strict() }).strict(),
  z
    .object({
      event: z.literal('activity'),
      data: z
        .object({
          id: line(80),
          label: line(140),
          status: z.enum(['running', 'done', 'failed']),
          detail: z.string().max(200).optional(),
        })
        .strict(),
    })
    .strict(),
  z.object({ event: z.literal('message.delta'), data: z.object({ text: z.string().min(1) }).strict() }).strict(),
  z.object({ event: z.literal('artifact.updated'), data: z.object({ artifact: AskRockArtifactSchema }).strict() }).strict(),
  /**
   * The turn was not a request to Tech (scope guardrails, approved 2026-12-02).
   * The page shows a quiet notice under the reply, not an error. For
   * `unrelated` it also points to the person's own AI and the Favor AI
   * Guidelines. Nothing was drafted and no tool was called.
   */
  z
    .object({ event: z.literal('scope'), data: z.object({ kind: z.enum(['other_team', 'unrelated']) }).strict() })
    .strict(),
  z.object({ event: z.literal('turn.completed'), data: z.object({}).strict() }).strict(),
  z
    .object({
      event: z.literal('turn.failed'),
      data: z.object({ code: line(80), message: line(300), retryable: z.boolean() }).strict(),
    })
    .strict(),
]);

export type AskRockTurnEvent = z.infer<typeof AskRockTurnEventSchema>;

/** `PATCH /v1/ask-rock/drafts/{draftId}/fields/{key}`. The value becomes requester-stated. */
export const AskRockFieldEditSchema = z
  .object({ value: z.string().max(6000), baseRevision: z.number().int().nonnegative() })
  .strict();

/**
 * `POST /v1/ask-rock/drafts/{draftId}/submissions`. The body IS the
 * requester's confirmation: this exact content, by the signed-in person, now.
 * The service records it and runs `evaluateSubmission`; a fingerprint that is
 * not the draft's current one is refused with `confirmation-stale`.
 */
export const AskRockSubmissionRequestSchema = z.object({ confirmedContentFingerprint: contentFingerprint }).strict();

/** The answer to an edit, a submission and `GET /v1/ask-rock/drafts/{draftId}`. */
export const AskRockDraftResponseSchema = z.object({ artifact: AskRockArtifactSchema }).strict();
