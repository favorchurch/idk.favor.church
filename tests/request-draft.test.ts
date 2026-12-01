import { describe, expect, it } from 'vitest';
import { compareCodeUnits } from '../src/domain/fingerprint.js';
import {
  draftContentFingerprint,
  evaluateSubmission,
  RequestDraftSchema,
  type RequestDraft,
  type SubmissionContext,
} from '../src/domain/request-draft.js';

const REQUESTER = 'rock-person-1001';
const TEMPLATE_SOURCE = 'template-source-fingerprint-a';

function draft(overrides: Partial<RequestDraft> = {}): RequestDraft {
  return {
    schemaVersion: 1,
    draftId: 'draft-0001',
    template: { id: 'form-request', version: '2026.12.0', sourceFingerprint: TEMPLATE_SOURCE },
    requester: { rockPersonId: REQUESTER },
    fields: [
      { key: 'title', value: 'Newcomers Lunch Signup', provenance: 'requester-stated' },
      { key: 'needs_rsvp', value: 'yes', provenance: 'requester-stated' },
      { key: 'department_head_qa', value: 'yes', provenance: 'requester-stated' },
      { key: 'summary', value: 'A signup form for the January newcomers lunch.', provenance: 'model-suggested' },
    ],
    unknowns: [],
    approvalsNeeded: [{ role: 'department-head', reason: 'Content QA before the form is built' }],
    attachments: [],
    confirmation: null,
    ...overrides,
  };
}

function confirmed(base: RequestDraft, byRockPersonId = REQUESTER): RequestDraft {
  return {
    ...base,
    confirmation: {
      byRockPersonId,
      contentFingerprint: draftContentFingerprint(base),
      at: '2026-01-15T09:00:00.000Z',
    },
  };
}

const context: SubmissionContext = {
  actingRockPersonId: REQUESTER,
  currentTemplateSourceFingerprint: TEMPLATE_SOURCE,
  requiredFieldKeys: ['title', 'needs_rsvp', 'department_head_qa'],
  attestationFieldKeys: ['department_head_qa'],
};

describe('RequestDraftSchema', () => {
  it('accepts a well-formed draft', () => {
    expect(RequestDraftSchema.safeParse(draft()).success).toBe(true);
  });

  it('rejects two fields with the same key', () => {
    const base = draft();
    const duplicated = {
      ...base,
      fields: [...base.fields, { key: 'title', value: 'A second title', provenance: 'requester-stated' }],
    };
    expect(RequestDraftSchema.safeParse(duplicated).success).toBe(false);
  });

  it('rejects unexpected properties, so a destination ID cannot ride along', () => {
    const smuggled = { ...draft(), destinationListId: '10153537397' };
    expect(RequestDraftSchema.safeParse(smuggled).success).toBe(false);
  });
});

describe('draftContentFingerprint', () => {
  it('is unchanged by field order and by confirming', () => {
    const base = draft();
    const reordered = draft({ fields: [...base.fields].reverse() });
    expect(draftContentFingerprint(reordered)).toBe(draftContentFingerprint(base));
    expect(draftContentFingerprint(confirmed(base))).toBe(draftContentFingerprint(base));
  });

  it('changes when any reviewed content changes', () => {
    const base = draftContentFingerprint(draft());
    const edited = draft();
    edited.fields[0] = { key: 'title', value: 'Newcomers Dinner Signup', provenance: 'requester-stated' };
    expect(draftContentFingerprint(edited)).not.toBe(base);
    expect(draftContentFingerprint(draft({ attachments: [{ name: 'banner', reference: 'file-1' }] }))).not.toBe(base);
  });
});

describe('compareCodeUnits', () => {
  it('orders keys the same way on every machine, unlike a locale-aware sort', () => {
    const keys = ['eventType', 'event-name', 'Event_date', 'event_date'];
    expect([...keys].sort(compareCodeUnits)).toEqual(['Event_date', 'event-name', 'eventType', 'event_date']);
    expect(compareCodeUnits('a', 'a')).toBe(0);
  });
});

describe('evaluateSubmission', () => {
  it('allows a complete draft the requester has confirmed', () => {
    const decision = evaluateSubmission(confirmed(draft()), context);
    expect(decision.allowed).toBe(true);
  });

  it('gives the same idempotency key for the same confirmed content', () => {
    const first = evaluateSubmission(confirmed(draft()), context);
    const second = evaluateSubmission(confirmed(draft()), context);
    expect(first.allowed && second.allowed && first.idempotencyKey === second.idempotencyKey).toBe(true);
  });

  it('never submits a draft that was not explicitly confirmed', () => {
    expect(evaluateSubmission(draft(), context)).toEqual({ allowed: false, blockers: ['not-confirmed'] });
  });

  it('treats a confirmation as void once the content changes', () => {
    const stale = confirmed(draft());
    stale.fields[0] = { key: 'title', value: 'A different title', provenance: 'requester-stated' };
    expect(evaluateSubmission(stale, context)).toEqual({ allowed: false, blockers: ['confirmation-stale'] });
  });

  it('does not accept a confirmation from anyone but the requester', () => {
    const decision = evaluateSubmission(confirmed(draft(), 'rock-person-2002'), context);
    expect(decision).toEqual({ allowed: false, blockers: ['confirmed-by-someone-else'] });
  });

  it('does not let another signed-in person submit the requester’s draft', () => {
    const decision = evaluateSubmission(confirmed(draft()), { ...context, actingRockPersonId: 'rock-person-2002' });
    expect(decision).toEqual({ allowed: false, blockers: ['acting-person-is-not-requester'] });
  });

  it('blocks when the authoritative template changed after the draft was started', () => {
    const decision = evaluateSubmission(confirmed(draft()), {
      ...context,
      currentTemplateSourceFingerprint: 'template-source-fingerprint-b',
    });
    expect(decision).toEqual({ allowed: false, blockers: ['template-source-changed'] });
  });

  it('blocks while a question is still open', () => {
    const open = confirmed(draft({ unknowns: [{ key: 'event_date', question: 'What date is the lunch?' }] }));
    expect(evaluateSubmission(open, context)).toEqual({ allowed: false, blockers: ['unknowns-outstanding'] });
  });

  it('blocks when a required field is missing or blank', () => {
    const base = draft();
    const blank = confirmed({
      ...base,
      fields: base.fields.map((field) => (field.key === 'needs_rsvp' ? { ...field, value: '   ' } : field)),
    });
    expect(evaluateSubmission(blank, context)).toEqual({ allowed: false, blockers: ['required-field-missing'] });
  });

  it('never lets the model supply an approval the requester did not state', () => {
    const base = draft();
    const invented = confirmed({
      ...base,
      fields: base.fields.map((field) =>
        field.key === 'department_head_qa' ? { ...field, provenance: 'model-suggested' as const } : field,
      ),
    });
    expect(evaluateSubmission(invented, context)).toEqual({
      allowed: false,
      blockers: ['attestation-not-stated-by-requester'],
    });
  });

  it('refuses a draft that does not validate, whatever else is true', () => {
    const base = draft();
    // A second, requester-stated copy of an attestation must not be able to mask a model-suggested one.
    const masked = confirmed({
      ...base,
      fields: [
        ...base.fields.map((field) =>
          field.key === 'department_head_qa' ? { ...field, provenance: 'model-suggested' as const } : field,
        ),
        { key: 'department_head_qa', value: 'yes', provenance: 'requester-stated' as const },
      ],
    });
    expect(evaluateSubmission(masked, context)).toEqual({ allowed: false, blockers: ['draft-invalid'] });
  });

  it('reports every blocker at once', () => {
    const decision = evaluateSubmission(draft({ unknowns: [{ key: 'event_date', question: 'When?' }] }), {
      ...context,
      actingRockPersonId: 'rock-person-2002',
      currentTemplateSourceFingerprint: 'changed',
    });
    expect(decision).toEqual({
      allowed: false,
      blockers: [
        'acting-person-is-not-requester',
        'template-source-changed',
        'unknowns-outstanding',
        'not-confirmed',
      ],
    });
  });
});
