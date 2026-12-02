import { describe, expect, it } from 'vitest';
import { evaluateSubmission, type RequestDraft, draftContentFingerprint } from '../src/domain/request-draft.js';
import { templateStructureFingerprint, type TemplateStructure } from '../src/domain/template-structure.js';

const base: TemplateStructure = {
  fields: [
    { key: 'summary', kind: 'text', required: true },
    { key: 'details', kind: 'longtext', required: true },
    { key: 'urgency', kind: 'choice', required: false, choices: ['This week', 'This month'] },
  ],
  destinationKey: 'synthetic-tech-requests',
  titleFormat: '{summary}',
  tagged: ['synthetic-tech-lead'],
};

const print = templateStructureFingerprint(base);

describe('the structural template fingerprint (D6)', () => {
  it('ignores field order, choice order and tag order', () => {
    expect(
      templateStructureFingerprint({
        ...base,
        fields: [
          { key: 'urgency', kind: 'choice', required: false, choices: ['This month', 'This week'] },
          { key: 'details', kind: 'longtext', required: true },
          { key: 'summary', kind: 'text', required: true },
        ],
      }),
    ).toBe(print);
  });

  it.each<[string, TemplateStructure]>([
    ['a required field is added', { ...base, fields: [...base.fields, { key: 'budget', kind: 'text', required: true }] }],
    ['a field is removed', { ...base, fields: base.fields.slice(1) }],
    ['a field becomes optional', { ...base, fields: [{ key: 'summary', kind: 'text', required: false }, ...base.fields.slice(1)] }],
    ['a field changes kind', { ...base, fields: [{ key: 'summary', kind: 'longtext', required: true }, ...base.fields.slice(1)] }],
    [
      'a choice list changes',
      { ...base, fields: [...base.fields.slice(0, 2), { key: 'urgency', kind: 'choice', required: false, choices: ['Today'] }] },
    ],
    ['it is filed somewhere else', { ...base, destinationKey: 'synthetic-other-list' }],
    ['the title is formed differently', { ...base, titleFormat: 'Request: {summary}' }],
    ['someone else is tagged', { ...base, tagged: ['synthetic-someone-else'] }],
  ])('changes when %s', (_reason, changed) => {
    expect(templateStructureFingerprint(changed)).not.toBe(print);
  });

  it('lets a draft through a wording-only edit, and stops it after a structural one', () => {
    const draft: RequestDraft = {
      schemaVersion: 1,
      draftId: 'draft-synthetic-1',
      template: { id: 'tech-issue', version: '1', sourceFingerprint: print },
      requester: { rockPersonId: '9001' },
      fields: [
        { key: 'summary', value: 'Synthetic page shows last week', provenance: 'requester-stated' },
        { key: 'details', value: 'Synthetic details', provenance: 'requester-stated' },
      ],
      unknowns: [],
      approvalsNeeded: [],
      attachments: [],
      confirmation: null,
    };
    const confirmed: RequestDraft = {
      ...draft,
      confirmation: { byRockPersonId: '9001', contentFingerprint: draftContentFingerprint(draft), at: '2026-12-02T08:00:00.000Z' },
    };
    const context = {
      actingRockPersonId: '9001',
      requiredFieldKeys: ['summary', 'details'],
      attestationFieldKeys: [],
    };
    // A wording edit leaves the structure, so the fingerprint, unchanged.
    expect(evaluateSubmission(confirmed, { ...context, currentTemplateSourceFingerprint: print }).allowed).toBe(true);
    const overhauled = templateStructureFingerprint({ ...base, destinationKey: 'synthetic-other-list' });
    expect(evaluateSubmission(confirmed, { ...context, currentTemplateSourceFingerprint: overhauled })).toEqual({
      allowed: false,
      blockers: ['template-source-changed'],
    });
  });
});
