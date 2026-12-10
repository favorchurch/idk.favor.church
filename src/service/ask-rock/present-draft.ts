import {
  draftContentFingerprint,
  evaluateSubmission,
  type RequestDraft,
  type SubmissionBlocker,
} from '../../domain/request-draft.js';
import { formatRequestTitle } from '../../domain/template-catalog.js';
import type { AskRockArtifact } from './contract.js';

/** What a registry version says about one field of a template. Proposed with the registry (ADR 0006). */
export interface TemplateFieldView {
  readonly key: string;
  readonly label: string;
  readonly kind: AskRockArtifact['fields'][number]['kind'];
  readonly required: boolean;
  readonly hint?: string;
  readonly choices?: readonly string[];
}

export interface TemplateView {
  readonly id: string;
  readonly label: string;
  /** Fingerprint of the template source as it stands right now. */
  readonly currentSourceFingerprint: string;
  /** In the template's own order. */
  readonly fields: readonly TemplateFieldView[];
  /** Which field's value is the request's title. */
  readonly titleFieldKey: string;
  /** The registry's title format, e.g. `EMAIL | {title}`. Absent: the title field's value as it is. */
  readonly titleFormat?: string;
}

export interface PresentDraftContext {
  /** The signed-in person. Never taken from the draft or the page. */
  readonly actingRockPersonId: string;
  readonly actingDisplayName: string;
  /** Resolved by code from the registry's routing. Null until it is. */
  readonly destination: AskRockArtifact['destination'];
  /** Changes whenever the draft does. */
  readonly revision: number;
}

/** In words for the requester. Only blockers a person can do something about are listed. */
const BLOCKER_PROBLEMS: Partial<Record<SubmissionBlocker, AskRockArtifact['problem']>> = {
  'draft-invalid': {
    code: 'draft-invalid',
    message: 'This request cannot be read. Start a new one.',
    action: 'none',
  },
  'acting-person-is-not-requester': {
    code: 'acting-person-is-not-requester',
    message: 'This request belongs to someone else. Only the person who started it can file it.',
    action: 'none',
  },
  'template-source-changed': {
    code: 'template-source-changed',
    message: 'This template changed after you started. File this one by hand, or start again.',
    action: 'none',
  },
};

/**
 * The page's view of a draft, before anything is filed. Pure.
 *
 * The state is derived from `evaluateSubmission`, the one place the submit
 * rule lives, so the page can never be shown "ready" for a draft that code
 * would refuse. A missing confirmation is the only blocker that still counts
 * as ready: confirming is what the review step is for.
 */
export function presentDraft(draft: RequestDraft, template: TemplateView, context: PresentDraftContext): AskRockArtifact {
  const byKey = new Map(draft.fields.map((field) => [field.key, field]));
  const attestationKeys = template.fields.filter((field) => field.kind === 'attestation').map((field) => field.key);
  const decision = evaluateSubmission(draft, {
    actingRockPersonId: context.actingRockPersonId,
    currentTemplateSourceFingerprint: template.currentSourceFingerprint,
    requiredFieldKeys: template.fields.filter((field) => field.required).map((field) => field.key),
    attestationFieldKeys: attestationKeys,
  });
  const blockers: readonly SubmissionBlocker[] = decision.allowed ? [] : decision.blockers;
  const stopping = blockers.find((blocker) => BLOCKER_PROBLEMS[blocker] !== undefined);
  const incomplete = blockers.some((blocker) =>
    ['unknowns-outstanding', 'required-field-missing', 'attestation-not-stated-by-requester'].includes(blocker),
  );
  const routed = context.destination !== null && context.destination.verified;

  let state: AskRockArtifact['state'] = 'ready_for_review';
  if (stopping !== undefined) state = 'action_required';
  else if (incomplete || !routed) state = 'needs_information';

  return {
    draftId: draft.draftId,
    revision: context.revision,
    state,
    template: { id: template.id, label: template.label },
    title: formatRequestTitle(template.titleFormat, byKey.get(template.titleFieldKey)?.value ?? ''),
    destination: context.destination,
    actingAs: { displayName: context.actingDisplayName },
    fields: template.fields.map((field) => {
      const held = byKey.get(field.key);
      const attestation = field.kind === 'attestation';
      // An attestation the requester did not state is shown as not given.
      const usable = held !== undefined && !(attestation && held.provenance !== 'requester-stated');
      return {
        key: field.key,
        label: field.label,
        kind: field.kind,
        value: usable ? held.value : '',
        required: field.required,
        editable: !attestation,
        provenance: usable ? held.provenance : null,
        ...(field.choices === undefined ? {} : { choices: [...field.choices] }),
        ...(field.hint === undefined ? {} : { hint: field.hint }),
      };
    }),
    unknowns: draft.unknowns.map((unknown) => ({ key: unknown.key, question: unknown.question })),
    approvalsNeeded: draft.approvalsNeeded.map((approval) => ({ role: approval.role, reason: approval.reason })),
    attachments: draft.attachments.map((attachment) => ({ name: attachment.name })),
    contentFingerprint: draftContentFingerprint(draft),
    problem: stopping === undefined ? null : (BLOCKER_PROBLEMS[stopping] ?? null),
    receipt: null,
  };
}
