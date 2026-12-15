import type { TemplateDefinition } from '../../../../domain/template-catalog.js';

/**
 * The first template catalog for idk: PROPOSED per issue #19 (ADR 0006). Not yet ratified.
 *
 * Each entry is a reading of one of the five request templates in the GUIDE list of the request
 * pipeline project in Basecamp, as recorded in the private repository favorchurch/b3-private, idk/context/basecamp-sop-audit.md (read live on
 * 2026-12-01). The Basecamp to-do stays the template; this is a reviewed-in-git reading of it, and
 * is never a second place to edit one. Where the audit does not say something (the feature
 * template's list, the nine "why it matters" choices), the entry says so rather than inventing it.
 *
 * No person, no address and no Basecamp ID is written here. People are tagged by role; where a
 * template is filed in Basecamp's own IDs is supplied by the deployment (`IDK_REQUEST_FILING_TARGETS`),
 * and until it is, no template can be filed.
 */

const VERSION = 'proposed-2026-12-10.1';
const AUDIT = 'https://github.com/favorchurch/b3-private/blob/main/idk/context/basecamp-sop-audit.md';
const PIPELINE = 'ROCK REQUEST PIPELINE';

const generalIssue: TemplateDefinition = {
  id: 'general-issue',
  requestKind: 'issue',
  label: 'General issue request',
  version: VERSION,
  status: 'proposed',
  whenToUse: 'Something live is not working: a page, form, email or process in Rock that used to work, or does not work as it should.',
  source: { templateName: 'GENERAL ISSUE REQUEST', sourceUpdatedAt: '2026-10-21', readOn: '2026-12-01', evidence: AUDIT },
  destination: { key: 'for-triage', project: PIPELINE, list: '[FOR TRIAGE]' },
  titleFieldKey: 'title',
  titleFormat: '{title}',
  fields: [
    { key: 'title', label: 'Request title', kind: 'text', required: true, hint: 'What is wrong, in one line' },
    { key: 'requester_team', label: 'Requester and team', kind: 'text', required: true },
    { key: 'first_reported', label: 'First reported by, and when', kind: 'text', required: true, hint: 'Who noticed it first, and on what date?' },
    { key: 'site_url', label: 'Site URL', kind: 'link', required: true, hint: 'The address of the page where it happens' },
    { key: 'description', label: 'What happens, and what you expected', kind: 'longtext', required: true },
    {
      key: 'severity', label: 'Severity', kind: 'choice', required: true,
      choices: ['S1: weekly operations affected', 'S2: a workaround is available'],
      hint: 'Is this stopping weekly operations, or is there a workaround?',
    },
    { key: 'workarounds', label: 'Workarounds tried', kind: 'longtext', required: false },
  ],
  taggedRoles: ['pm', 'related-team'],
  approvalsNeeded: [],
  artifacts: [],
  leadTimes: [],
  notes: [
    'Attach screenshots or files that show the problem.',
    'Tech aims to act on S1 within seven business days and S2 within fourteen.',
  ],
};

const featureRequest: TemplateDefinition = {
  id: 'feature-request',
  requestKind: 'feature',
  label: 'Feature or enhancement request',
  version: VERSION,
  status: 'proposed',
  whenToUse: 'You want something new in Rock, or something that exists changed: a new feature, an enhancement or a configuration change.',
  source: { templateName: 'FEATURE/ENHANCEMENT REQUEST', sourceUpdatedAt: '2026-08-04', readOn: '2026-12-01', evidence: AUDIT },
  // The template body does not say which list it is filed in. Decided by #19, not guessed here.
  destination: null,
  titleFieldKey: 'title',
  titleFormat: '{title}',
  fields: [
    { key: 'title', label: 'Request title', kind: 'text', required: true },
    { key: 'request_type', label: 'Type', kind: 'choice', required: true, choices: ['New feature', 'Enhancement', 'Configuration change', 'Other'] },
    { key: 'requester_team', label: 'Requester and team', kind: 'text', required: true },
    { key: 'first_reported', label: 'First raised by', kind: 'text', required: true },
    { key: 'site_url', label: 'Site URL', kind: 'link', required: false, hint: 'Where in Rock this would live, if it has a page today' },
    { key: 'problem', label: 'The problem', kind: 'longtext', required: true },
    { key: 'success', label: 'What success looks like', kind: 'longtext', required: true },
    { key: 'why_it_matters', label: 'Why it matters', kind: 'longtext', required: true, hint: 'The template lists reasons to choose from; say which fits best' },
    { key: 'who_uses_it', label: 'Who uses it, and how many', kind: 'text', required: true },
    { key: 'current_process', label: 'How it is done today', kind: 'longtext', required: true },
    { key: 'proposed_solution', label: 'Proposed solution', kind: 'longtext', required: false },
    { key: 'expected_improvements', label: 'Expected improvements', kind: 'longtext', required: true },
    { key: 'needed_by', label: 'When it is needed', kind: 'date', required: true, hint: 'A date, for example 2027-02-01' },
    {
      key: 'story_points', label: 'Story points', kind: 'longtext', required: true,
      hint: 'User-journey sentences, for example "As a team leader, I can see who is serving this Sunday"',
    },
  ],
  taggedRoles: ['pm'],
  approvalsNeeded: [],
  artifacts: [],
  leadTimes: [],
  notes: [
    'Work starts only once the whole template is answered.',
    'Next: the developer refines the story points, then an agreement meeting and a timeline meeting with the PM.',
  ],
};

const formRequest: TemplateDefinition = {
  id: 'form-request',
  requestKind: 'form',
  label: 'Form request',
  version: VERSION,
  status: 'proposed',
  whenToUse: 'You need a form built in Rock: a signup, registration or other form people fill in.',
  source: { templateName: 'FORM REQUEST TEMPLATE', sourceUpdatedAt: '2026-12-01', readOn: '2026-12-01', evidence: AUDIT },
  destination: { key: 'for-triage', project: PIPELINE, list: '[FOR TRIAGE]' },
  titleFieldKey: 'title',
  titleFormat: '{title}',
  fields: [
    { key: 'title', label: 'Form name', kind: 'text', required: true },
    { key: 'requesting_team', label: 'Requesting team', kind: 'text', required: true },
    { key: 'needed_by', label: 'When the form must be live', kind: 'date', required: true, hint: 'A date, for example 2027-01-20' },
    {
      key: 'content_document', label: 'Form details document', kind: 'link', required: true,
      hint: 'A link to your copy of the form details Google Doc, filled in',
    },
    { key: 'rsvp_or_checkin', label: 'RSVP or check-in', kind: 'choice', required: true, choices: ['RSVP', 'Check-in', 'Both', 'Neither'] },
    { key: 'summary', label: 'What the form is for', kind: 'longtext', required: false },
    {
      key: 'assets_ready', label: 'I have every image and font ready to upload, each compressed to about 1 to 2 MB', kind: 'attestation', required: true,
    },
  ],
  taggedRoles: ['tech-lead', 'request-processor', 'requester', 'department-head'],
  approvalsNeeded: [{ role: 'department-head', reason: 'Content: QA Approved, before the form is built' }],
  artifacts: [{ fieldKey: 'content_document', description: 'A duplicated and filled form details Google Doc' }],
  leadTimes: [{ kind: 'notice-hours', dateFieldKey: 'needed_by', hours: 48, appliesTo: 'any', reason: 'Form requests need 48 hours' }],
  notes: ['Upload every image and font into the request in Basecamp.'],
};

const emailRequest: TemplateDefinition = {
  id: 'email-request',
  requestKind: 'email',
  label: 'Email request',
  version: VERSION,
  status: 'proposed',
  whenToUse: 'You need an email sent to people from Rock.',
  source: { templateName: 'EMAIL REQUEST TEMPLATE', sourceUpdatedAt: '2026-12-01', readOn: '2026-12-01', evidence: AUDIT },
  destination: { key: 'email-requests', project: PIPELINE, list: 'EMAIL REQUESTS' },
  titleFieldKey: 'title',
  titleFormat: 'EMAIL | {title}',
  fields: [
    { key: 'title', label: 'What the email is', kind: 'text', required: true, hint: 'A short description, for example "January newcomers lunch invitation"' },
    { key: 'requesting_team', label: 'Requesting team or person', kind: 'text', required: true },
    { key: 'department_head_qa', label: 'My department head has already checked this email', kind: 'attestation', required: true },
    { key: 'publish_date', label: 'Publish date', kind: 'date', required: true, hint: 'When it should go out. It can differ from the due date' },
    { key: 'context', label: 'Context', kind: 'longtext', required: true },
    {
      key: 'banner', label: 'Banner', kind: 'text', required: true,
      hint: 'A link to the banner, or say you need a design request (that is filed in a different Basecamp project)',
    },
    { key: 'test_recipients', label: 'Test recipients', kind: 'text', required: true },
    { key: 'content_document', label: 'Email content document', kind: 'link', required: true, hint: 'A link to your copy of the email content Google Doc' },
    { key: 'graphics', label: 'Graphics', kind: 'text', required: false },
    { key: 'writer_checklist', label: "I have gone through the writer's QA checklist in the template", kind: 'attestation', required: true },
  ],
  taggedRoles: ['department-head', 'request-processor', 'tech-lead', 'marketing-contact'],
  approvalsNeeded: [{ role: 'department-head', reason: 'Initial QA of the email' }],
  artifacts: [{ fieldKey: 'content_document', description: 'A copy of the email content Google Doc' }],
  leadTimes: [
    { kind: 'weekend-cutoff', dateFieldKey: 'publish_date', cutoffWeekday: 4, cutoffTime: '23:59', reason: 'A Saturday or Sunday send must be in by Thursday 11:59PM' },
    { kind: 'notice-hours', dateFieldKey: 'publish_date', hours: 48, appliesTo: 'weekdays', reason: 'Otherwise email requests need 48 hours' },
  ],
  notes: ['QA takes about 48 hours.', 'Tech checks sender, subject, header, greeting, body and footer before sending.'],
};

const appRequest: TemplateDefinition = {
  id: 'app-deployment',
  requestKind: 'app',
  label: 'App deployment request',
  version: VERSION,
  status: 'proposed',
  whenToUse: 'You need a new app set up or deployed. One request per app.',
  source: { templateName: 'APP DEPLOYMENT REQUEST TEMPLATE', sourceUpdatedAt: '2026-11-19', readOn: '2026-12-01', evidence: AUDIT },
  destination: { key: 'for-triage', project: PIPELINE, list: '[FOR TRIAGE]' },
  titleFieldKey: 'title',
  titleFormat: 'APP — {title}',
  fields: [
    { key: 'title', label: 'App name', kind: 'text', required: true },
    { key: 'requesting_team', label: 'Requesting team', kind: 'text', required: true },
    { key: 'owner_attestation', label: 'I am a Favor staff member and I own this request', kind: 'attestation', required: true },
    { key: 'developer', label: 'External or volunteer developer, if any', kind: 'text', required: false },
    { key: 'summary', label: 'What the app does', kind: 'longtext', required: true },
    { key: 'questionnaire_document', label: 'App questionnaire document', kind: 'link', required: true, hint: 'A link to your filled copy of the app deployment questionnaire' },
    { key: 'no_secrets', label: 'This request holds no API keys, passwords, tokens or connection strings', kind: 'attestation', required: true },
  ],
  taggedRoles: ['requester', 'department-head', 'tech-lead'],
  approvalsNeeded: [{ role: 'tech-lead', reason: 'Deployment approval' }],
  artifacts: [{ fieldKey: 'questionnaire_document', description: 'The full app deployment questionnaire Google Doc' }],
  leadTimes: [],
  notes: ['A developer may supply the technical detail, but a Favor staff member submits and owns the request.'],
};

/** The proposed catalog, in the gold design's order: issue, feature, form, email, app. */
export const PROPOSED_TEMPLATES: readonly TemplateDefinition[] = [generalIssue, featureRequest, formRequest, emailRequest, appRequest];
