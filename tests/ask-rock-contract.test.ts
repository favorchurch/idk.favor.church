import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { draftContentFingerprint, evaluateSubmission, type RequestDraft } from '../src/domain/request-draft.js';
import {
  AI_GUIDELINES_URL,
  AskRockArtifactSchema,
  AskRockReadinessSchema,
  AskRockSubmissionRequestSchema,
  AskRockTurnEventSchema,
  AskRockTurnRequestSchema,
  OWN_AGENT_PROMPT,
  presentDraft,
  ROCK_MCP_URL,
  type AskRockArtifact,
  type PresentDraftContext,
  type TemplateView,
} from '../src/service/ask-rock/index.js';

const example = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../examples/${name}.synthetic.json`, import.meta.url), 'utf8'));

const REQUESTER = 'rock-person-1001';
const SOURCE = 'template-source-fingerprint-a';

const TEMPLATE: TemplateView = {
  id: 'form-request',
  label: 'Form request',
  currentSourceFingerprint: SOURCE,
  titleFieldKey: 'title',
  fields: [
    { key: 'title', label: 'Request title', kind: 'text', required: true },
    { key: 'needs_rsvp', label: 'RSVP or check-in', kind: 'choice', required: true, choices: ['RSVP only', 'Check-in'] },
    { key: 'department_head_qa', label: 'Your department head has checked the content', kind: 'attestation', required: true },
    { key: 'summary', label: 'Summary', kind: 'longtext', required: false, hint: 'One or two sentences' },
  ],
};

const CONTEXT: PresentDraftContext = {
  actingRockPersonId: REQUESTER,
  actingDisplayName: 'Sample Staff',
  destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: 'FORM REQUESTS', verified: true },
  revision: 4,
};

function draft(overrides: Partial<RequestDraft> = {}): RequestDraft {
  return {
    schemaVersion: 1,
    draftId: 'draft-0001',
    template: { id: 'form-request', version: '2026.12.0', sourceFingerprint: SOURCE },
    requester: { rockPersonId: REQUESTER },
    fields: [
      { key: 'title', value: 'Newcomers Lunch Signup', provenance: 'requester-stated' },
      { key: 'needs_rsvp', value: 'RSVP only', provenance: 'requester-stated' },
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

describe('the Ask Rock wire contract', () => {
  it('accepts the synthetic examples', () => {
    expect(AskRockReadinessSchema.safeParse(example('ask-rock-readiness')).success).toBe(true);
    expect(AskRockArtifactSchema.safeParse(example('ask-rock-artifact.needs-information')).success).toBe(true);
    expect(AskRockArtifactSchema.safeParse(example('ask-rock-artifact.submitted')).success).toBe(true);
    const turn = example('ask-rock-turn') as { request: unknown; events: unknown[] };
    expect(AskRockTurnRequestSchema.safeParse(turn.request).success).toBe(true);
    for (const event of turn.events) {
      expect(AskRockTurnEventSchema.safeParse(event).success, JSON.stringify(event).slice(0, 80)).toBe(true);
    }
    expect(turn.events.at(0)).toMatchObject({ event: 'turn.started' });
    expect(turn.events.at(-1)).toMatchObject({ event: 'turn.completed' });
  });

  const submitted = () => structuredClone(example('ask-rock-artifact.submitted')) as AskRockArtifact;
  const pending = () => structuredClone(example('ask-rock-artifact.needs-information')) as AskRockArtifact;

  it('never lets a request read as submitted without a verified receipt', () => {
    expect(AskRockArtifactSchema.safeParse({ ...submitted(), receipt: null }).success).toBe(false);
    const unverified = submitted();
    (unverified.receipt as { verified: boolean }).verified = false;
    expect(AskRockArtifactSchema.safeParse(unverified).success).toBe(false);
    expect(AskRockArtifactSchema.safeParse({ ...pending(), receipt: submitted().receipt }).success).toBe(false);
  });

  it('never lets a request read as ready while something is missing or unrouted', () => {
    expect(AskRockArtifactSchema.safeParse({ ...pending(), state: 'ready_for_review' }).success).toBe(false);
    const complete = { ...submitted(), state: 'ready_for_review' as const, receipt: null };
    expect(AskRockArtifactSchema.safeParse(complete).success).toBe(true);
    expect(AskRockArtifactSchema.safeParse({ ...complete, destination: null }).success).toBe(false);
    expect(AskRockArtifactSchema.safeParse({ ...complete, actingAs: null }).success).toBe(false);
    expect(
      AskRockArtifactSchema.safeParse({ ...complete, unknowns: [{ key: 'campus', question: 'Which campus?' }] }).success,
    ).toBe(false);
    const unverified = structuredClone(complete);
    (unverified.destination as { verified: boolean }).verified = false;
    expect(AskRockArtifactSchema.safeParse(unverified).success).toBe(false);
  });

  it('requires a problem when action is required, and refuses an editable attestation', () => {
    expect(AskRockArtifactSchema.safeParse({ ...pending(), state: 'action_required' }).success).toBe(false);
    const editableAttestation = pending();
    editableAttestation.fields.push({
      key: 'qa', label: 'Checked by your department head', kind: 'attestation', value: '', required: true, editable: true, provenance: null,
    });
    expect(AskRockArtifactSchema.safeParse(editableAttestation).success).toBe(false);
  });

  it('offers a download of the request over https, and never while a filing outcome is unknown', () => {
    const complete = { ...submitted(), state: 'ready_for_review' as const, receipt: null };
    const downloadUrl = 'https://request-intelligence-preview.vercel.app/v1/ask-rock/drafts/d1/download';
    expect(AskRockArtifactSchema.safeParse({ ...complete, downloadUrl }).success).toBe(true);
    expect(AskRockArtifactSchema.safeParse({ ...complete, downloadUrl: downloadUrl.replace('https', 'http') }).success).toBe(false);
    const unknown = {
      ...pending(),
      state: 'action_required' as const,
      problem: { code: 'outcome-unknown', message: 'We could not tell whether it was filed.', action: 'check_status' as const },
    };
    expect(AskRockArtifactSchema.safeParse(unknown).success).toBe(true);
    expect(AskRockArtifactSchema.safeParse({ ...unknown, downloadUrl }).success).toBe(false);
  });

  it('takes a confirmation only as a content fingerprint, and nothing else in the body', () => {
    expect(AskRockSubmissionRequestSchema.safeParse({ confirmedContentFingerprint: 'a'.repeat(64) }).success).toBe(true);
    expect(AskRockSubmissionRequestSchema.safeParse({ confirmedContentFingerprint: 'yes' }).success).toBe(false);
    expect(
      AskRockSubmissionRequestSchema.safeParse({ confirmedContentFingerprint: 'a'.repeat(64), byRockPersonId: 'someone-else' }).success,
    ).toBe(false);
  });

  it('has no event that carries model reasoning or an instruction to the page', () => {
    for (const event of ['thinking', 'reasoning', 'tool.call', 'navigate', 'submit']) {
      expect(AskRockTurnEventSchema.safeParse({ event, data: {} }).success, event).toBe(false);
    }
  });
});

describe('presenting a draft to the page', () => {
  it('shows a complete draft as ready, bound to the fingerprint the submit rule checks', () => {
    const artifact = presentDraft(draft(), TEMPLATE, CONTEXT);
    expect(AskRockArtifactSchema.safeParse(artifact).success).toBe(true);
    expect(artifact.state).toBe('ready_for_review');
    expect(artifact.title).toBe('Newcomers Lunch Signup');
    expect(artifact.contentFingerprint).toBe(draftContentFingerprint(draft()));
    expect(artifact.actingAs).toEqual({ displayName: 'Sample Staff' });
    expect(artifact.fields.map((field) => field.key)).toEqual(TEMPLATE.fields.map((field) => field.key));
  });

  it('confirming the fingerprint the page was shown is exactly what lets the draft be submitted', () => {
    const shown = presentDraft(draft(), TEMPLATE, CONTEXT);
    const confirmed = draft({
      confirmation: { byRockPersonId: REQUESTER, contentFingerprint: shown.contentFingerprint, at: '2026-01-15T09:00:00.000Z' },
    });
    const context = {
      actingRockPersonId: REQUESTER,
      currentTemplateSourceFingerprint: SOURCE,
      requiredFieldKeys: ['title', 'needs_rsvp', 'department_head_qa'],
      attestationFieldKeys: ['department_head_qa'],
    };
    expect(evaluateSubmission(confirmed, context).allowed).toBe(true);
    // The same confirmation does not cover changed content.
    const changed = { ...confirmed, fields: confirmed.fields.map((f) => (f.key === 'title' ? { ...f, value: 'Other' } : f)) };
    expect(evaluateSubmission(changed, context)).toEqual({ allowed: false, blockers: ['confirmation-stale'] });
    expect(presentDraft(changed, TEMPLATE, CONTEXT).contentFingerprint).not.toBe(shown.contentFingerprint);
  });

  it('shows needs information for a missing field, an open question or an unrouted request', () => {
    const missing = draft({ fields: draft().fields.filter((field) => field.key !== 'needs_rsvp') });
    expect(presentDraft(missing, TEMPLATE, CONTEXT).state).toBe('needs_information');
    const open = draft({ unknowns: [{ key: 'campus', question: 'Which campus is this for?' }] });
    expect(presentDraft(open, TEMPLATE, CONTEXT).state).toBe('needs_information');
    expect(presentDraft(draft(), TEMPLATE, { ...CONTEXT, destination: null }).state).toBe('needs_information');
    for (const artifact of [presentDraft(missing, TEMPLATE, CONTEXT), presentDraft(open, TEMPLATE, CONTEXT)]) {
      expect(AskRockArtifactSchema.safeParse(artifact).success).toBe(true);
    }
  });

  it('never shows an attestation the requester did not state, and never offers to edit one', () => {
    const suggested = draft({
      fields: draft().fields.map((field) =>
        field.key === 'department_head_qa' ? { ...field, provenance: 'model-suggested' as const } : field,
      ),
    });
    const artifact = presentDraft(suggested, TEMPLATE, CONTEXT);
    const qa = artifact.fields.find((field) => field.key === 'department_head_qa');
    expect(qa).toMatchObject({ value: '', provenance: null, editable: false });
    expect(artifact.state).toBe('needs_information');
  });

  it('stops, with words for the requester, when the template changed or the person is not the requester', () => {
    const changed = presentDraft(draft(), { ...TEMPLATE, currentSourceFingerprint: 'template-source-fingerprint-b' }, CONTEXT);
    expect(changed.state).toBe('action_required');
    expect(changed.problem?.code).toBe('template-source-changed');
    const other = presentDraft(draft(), TEMPLATE, { ...CONTEXT, actingRockPersonId: 'rock-person-2002' });
    expect(other.state).toBe('action_required');
    expect(other.problem?.code).toBe('acting-person-is-not-requester');
    expect(AskRockArtifactSchema.safeParse(changed).success).toBe(true);
  });

  it('never produces a receipt: only a confirmed record in the request system can', () => {
    const confirmed = draft({
      confirmation: { byRockPersonId: REQUESTER, contentFingerprint: draftContentFingerprint(draft()), at: '2026-01-15T09:00:00.000Z' },
    });
    const artifact = presentDraft(confirmed, TEMPLATE, CONTEXT);
    expect(artifact.receipt).toBeNull();
    expect(artifact.state).toBe('ready_for_review');
  });
});

describe('the own-agent prompt', () => {
  it('names the approved endpoint, the guidelines and one real tool, and nothing else', () => {
    expect(ROCK_MCP_URL).toBe('https://rock-mcp.favor.church/mcp');
    expect(AI_GUIDELINES_URL).toBe('https://ai-usage.favor.church');
    const urls = (OWN_AGENT_PROMPT.match(/https?:\/\/[^\s]+/g) ?? []).map((url) => url.replace(/[.,]$/, ''));
    expect(urls).toEqual([ROCK_MCP_URL, AI_GUIDELINES_URL]);
    expect([...new Set(OWN_AGENT_PROMPT.match(/\brock_[a-z_]+\b/g))]).toEqual(['rock_usage']);
    expect(OWN_AGENT_PROMPT).not.toMatch(/\[[A-Z ]+\]/);
  });

  it('tells the agent to check first, to stop when something is missing, and to file only what the person confirmed', () => {
    expect(OWN_AGENT_PROMPT).toMatch(/2\. Sign in when Rock MCP asks/);
    expect(OWN_AGENT_PROMPT).toMatch(/3\. Call rock_usage[^\n]*Basecamp connection are ready/);
    expect(OWN_AGENT_PROMPT).toMatch(/4\. If[^\n]*: stop\.[^\n]*Do not prepare, format, or file the request another way/);
    expect(OWN_AGENT_PROMPT).toMatch(/6\. Do not file anything before I confirm[^\n]*confirm in Rock[^\n]*Once Rock shows it as confirmed/);
    expect(OWN_AGENT_PROMPT).toMatch(/3\.[^\n]*Basecamp connector signed in as me/);
    expect(OWN_AGENT_PROMPT).toMatch(/Never ask me for a password, key, or token/);
  });

  it('is the same text the Ask Rock page carries', () => {
    // Recorded in an internal repository too (pages/internal/requests/ask_rock/tests/core_checks.js).
    // Change both copies and both fingerprints together.
    expect(createHash('sha256').update(OWN_AGENT_PROMPT, 'utf8').digest('hex')).toBe(
      'a15171148a5859fdbc58a22a7272a8a51c07ae2f1f50ad8a8d0a5fbca6f2fc24',
    );
  });
});
