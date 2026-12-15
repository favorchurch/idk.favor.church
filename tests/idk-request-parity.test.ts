import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createAskRockFromEnv } from '../api/ask-rock.js';
import { draftContentFingerprint, evaluateSubmission, type RequestDraft } from '../src/domain/request-draft.js';
import {
  checkLeadTimes,
  definitionFingerprint,
  formatRequestTitle,
  parseManilaDate,
  REQUEST_KINDS,
  templateCatalogProblems,
  templateDefinitionProblems,
  type TemplateDefinition,
} from '../src/domain/template-catalog.js';
import { MODEL_EFFORTS } from '../src/model-gateway/claude-provider.js';
import { billingPeriodContaining, DEFAULT_MODEL_PRICES, parseSpendLimitConfig } from '../src/model-gateway/spend-guard.js';
import type { Capability, PersonContext, RequestAuthenticator } from '../src/ports/idk/request-context.js';
import { presentDraft } from '../src/service/ask-rock/present-draft.js';
import { OWN_AGENT_PROMPT } from '../src/service/ask-rock/own-agent-prompt.js';
import { mergeSuggestions } from '../src/service/idk/ask/drafts.js';
import { NATIVE_ASK_ENV, NATIVE_ASK_SETTINGS, nativeAskDepartures } from '../src/service/idk/ask/native-settings.js';
import { createTemplateCatalog, filingTargetsFromEnv, TemplateCatalogError } from '../src/service/idk/ask/template-catalog.js';
import { PROPOSED_TEMPLATES } from '../src/service/idk/ask/templates/definitions.js';
import { buildOwnAgentPrompt, createOwnAgentRoutes, OWN_AI_INSTRUCTIONS, OWN_AGENT_NOTICE } from '../src/service/idk/own-agent/index.js';
import { createService } from '../src/service/router.js';
import { InMemoryStateStore } from '../src/testing/in-memory-state-store.js';

// Request Intelligence parity (favorchurch/b3-private, idk/planning/request-intelligence-parity.md, private). Synthetic data only;
// nothing here reaches a network: every transport refuses to be called.

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const byId = (id: string): TemplateDefinition => {
  const found = PROPOSED_TEMPLATES.find((def) => def.id === id);
  if (found === undefined) throw new Error(`no ${id}`);
  return found;
};
const clone = (def: TemplateDefinition): TemplateDefinition => structuredClone(def);
function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('expected a value');
  return value;
}
const noNetwork = () => Promise.reject(new Error('A test must never reach a network.'));

describe('the template catalog (ADR 0006, proposed per #19)', () => {
  it('is structurally valid, one template per request kind, in the gold design order', () => {
    expect(templateCatalogProblems(PROPOSED_TEMPLATES)).toEqual([]);
    expect(PROPOSED_TEMPLATES.map((def) => def.requestKind)).toEqual([...REQUEST_KINDS]);
    expect(PROPOSED_TEMPLATES.every((def) => def.status === 'proposed')).toBe(true);
  });

  it('names roles, never people or system IDs, and invents no destination', () => {
    const text = JSON.stringify(PROPOSED_TEMPLATES);
    expect(text).not.toMatch(/\d{6,}/);
    expect(text).not.toMatch(/@/);
    // The feature template does not say where it is filed. That stays open, not guessed.
    expect(byId('feature-request').destination).toBeNull();
    expect(byId('email-request').destination?.list).toBe('EMAIL REQUESTS');
  });

  it('carries the SOP rules as data: titles, attestations, artifacts and lead times', () => {
    expect(byId('email-request').titleFormat).toBe('EMAIL | {title}');
    expect(byId('app-deployment').titleFormat).toBe('APP — {title}');
    expect(byId('email-request').fields.filter((f) => f.kind === 'attestation').map((f) => f.key)).toEqual(['department_head_qa', 'writer_checklist']);
    expect(byId('form-request').artifacts.map((a) => a.fieldKey)).toEqual(['content_document']);
    expect(byId('form-request').leadTimes[0]).toMatchObject({ kind: 'notice-hours', hours: 48 });
  });

  it('refuses a definition whose parts disagree', () => {
    const issue = byId('general-issue');
    const cases: [string, (d: TemplateDefinition) => void, RegExp][] = [
      ['duplicate key', (d) => { d.fields.push({ ...must(d.fields[0]) }); }, /appears twice/],
      ['missing title field', (d) => { d.titleFieldKey = 'nope'; }, /title field "nope" is not a field/],
      ['title format without its placeholder', (d) => { d.titleFormat = 'ISSUE'; }, /exactly once/],
      ['a second placeholder', (d) => { d.titleFormat = '{title} {site_url}'; }, /no placeholder but/],
      ['a one-choice choice field', (d) => { d.fields[5] = { ...must(d.fields[5]), choices: ['S1'] }; }, /at least two choices/],
      ['choices on a text field', (d) => { d.fields[1] = { ...must(d.fields[1]), choices: ['a', 'b'] }; }, /not a choice field/],
      ['an optional artifact', (d) => { d.artifacts = [{ fieldKey: 'site_url', description: 'x' }]; d.fields[3] = { ...must(d.fields[3]), required: false }; }, /never skipped/],
      ['a lead time on a text field', (d) => { d.leadTimes = [{ kind: 'notice-hours', dateFieldKey: 'title', hours: 1, appliesTo: 'any', reason: 'x' }]; }, /not a date field/],
      ['a person instead of a role', (d) => { d.taggedRoles = ['someone@example.test']; }, /taggedRoles/],
      ['an ID instead of a role', (d) => { d.taggedRoles = ['person-1234']; }, /taggedRoles/],
    ];
    for (const [name, mutate, expected] of cases) {
      const def = clone(issue);
      mutate(def);
      expect(templateDefinitionProblems(def).join('\n'), name).toMatch(expected);
    }
  });

  it('refuses a catalog with two templates for one id or one request kind', () => {
    const twin = { ...clone(byId('general-issue')), id: 'general-issue-2' };
    expect(templateCatalogProblems([...PROPOSED_TEMPLATES, twin]).join('\n')).toMatch(/already serves "issue"/);
    expect(templateCatalogProblems([byId('general-issue'), byId('general-issue')]).join('\n')).toMatch(/two templates have this id/);
    expect(() => createTemplateCatalog({ definitions: [twin, byId('general-issue')] })).toThrow(TemplateCatalogError);
  });

  it('keeps its fingerprint through a wording edit and changes it on a structural one (D6)', () => {
    const issue = byId('general-issue');
    const reworded = clone(issue);
    reworded.fields[0] = { ...must(reworded.fields[0]), label: 'Title of the request', hint: 'One line' };
    reworded.whenToUse = 'Something live is broken.';
    expect(definitionFingerprint(reworded)).toBe(definitionFingerprint(issue));
    const restructured = clone(issue);
    restructured.fields[6] = { ...must(restructured.fields[6]), required: true };
    expect(definitionFingerprint(restructured)).not.toBe(definitionFingerprint(issue));
    const retitled = { ...clone(issue), titleFormat: 'ISSUE | {title}' };
    expect(definitionFingerprint(retitled)).not.toBe(definitionFingerprint(issue));
  });

  it('builds Ask templates that are never ready to file until a verified target is supplied', async () => {
    const plain = await createTemplateCatalog().list();
    expect(plain.map((t) => t.id)).toEqual(['general-issue', 'feature-request', 'form-request', 'email-request', 'app-deployment']);
    expect(plain.every((t) => t.filingTarget === null && t.destination?.verified !== true)).toBe(true);
    const issue = must(plain[0]);
    expect(issue.currentSourceFingerprint).toBe(definitionFingerprint(byId('general-issue')));
    expect(issue.guidance?.taggedRoles).toEqual(['pm', 'related-team']);

    const targeted = createTemplateCatalog({ filingTargets: { 'general-issue': { account: '1000001', container: '2000002', list: '3000003' } } });
    const filed = targeted.templates.find((t) => t.id === 'general-issue');
    expect(filed?.destination).toEqual({ provider: 'basecamp', project: 'ROCK REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true });
    expect(filed?.filingTarget).toEqual({ account: '1000001', container: '2000002', list: '3000003' });
    expect(targeted.templates.filter((t) => t.filingTarget !== null)).toHaveLength(1);
  });

  it('refuses a filing target it cannot honour', () => {
    const target = { account: '1000001', container: '2000002', list: '3000003' };
    expect(() => createTemplateCatalog({ filingTargets: { nope: target } })).toThrow(/no template "nope"/);
    expect(() => createTemplateCatalog({ filingTargets: { 'feature-request': target } })).toThrow(/no destination to file in yet/);
    expect(() => createTemplateCatalog({ filingTargets: { 'general-issue': { ...target, list: 'triage' } } })).toThrow(/numeric/);
  });

  it('reads filing targets from the environment strictly', () => {
    expect(filingTargetsFromEnv({})).toEqual({});
    expect(filingTargetsFromEnv({ IDK_REQUEST_FILING_TARGETS: '{"email-request":{"account":"1","container":"2","list":"3"}}' }))
      .toEqual({ 'email-request': { account: '1', container: '2', list: '3' } });
    expect(() => filingTargetsFromEnv({ IDK_REQUEST_FILING_TARGETS: 'not json' })).toThrow(TemplateCatalogError);
    expect(() => filingTargetsFromEnv({ IDK_REQUEST_FILING_TARGETS: '[]' })).toThrow(TemplateCatalogError);
    expect(() => filingTargetsFromEnv({ IDK_REQUEST_FILING_TARGETS: '{"email-request":{"account":1,"container":"2","list":"3"}}' })).toThrow(TemplateCatalogError);
    expect(() => filingTargetsFromEnv({ IDK_REQUEST_FILING_TARGETS: '{"email-request":{"account":"1","container":"2","list":"3","extra":"4"}}' })).toThrow(TemplateCatalogError);
  });

  it('keeps the draft rules: an attestation is never model-filled, and only the requester can state one', () => {
    const email = must(createTemplateCatalog().templates.find((t) => t.id === 'email-request'));
    const merged = mergeSuggestions([], email, { title: 'January lunch invitation', department_head_qa: 'yes', writer_checklist: 'done' });
    expect(merged.map((f) => f.key)).toEqual(['title']);
    const draft: RequestDraft = {
      schemaVersion: 1, draftId: 'draft-synthetic-1',
      template: { id: email.id, version: email.version, sourceFingerprint: email.currentSourceFingerprint },
      requester: { rockPersonId: '9001' },
      fields: [
        ...email.fields.filter((f) => f.required).map((f) => ({ key: f.key, value: f.kind === 'date' ? '2027-01-20' : 'synthetic', provenance: 'requester-stated' as const })),
      ].map((f) => (f.key === 'writer_checklist' ? { ...f, provenance: 'model-suggested' as const } : f)),
      unknowns: [], approvalsNeeded: [], attachments: [], confirmation: null,
    };
    const context = {
      actingRockPersonId: '9001',
      currentTemplateSourceFingerprint: email.currentSourceFingerprint,
      requiredFieldKeys: email.fields.filter((f) => f.required).map((f) => f.key),
      attestationFieldKeys: email.fields.filter((f) => f.kind === 'attestation').map((f) => f.key),
    };
    const decision = evaluateSubmission(draft, context);
    expect(decision.allowed).toBe(false);
    if (!decision.allowed) expect(decision.blockers).toContain('attestation-not-stated-by-requester');
    // And a template whose structure changed under the draft stops it (drift).
    const drifted = evaluateSubmission(draft, { ...context, currentTemplateSourceFingerprint: definitionFingerprint(byId('form-request')) });
    expect(drifted.allowed).toBe(false);
    if (!drifted.allowed) expect(drifted.blockers).toContain('template-source-changed');
  });

  it('shows and files the title in the template format', () => {
    expect(formatRequestTitle('EMAIL | {title}', '  January lunch  ')).toBe('EMAIL | January lunch');
    expect(formatRequestTitle('APP — {title}', 'Rota helper')).toBe('APP — Rota helper');
    expect(formatRequestTitle('EMAIL | {title}', '   ')).toBe('');
    expect(formatRequestTitle(undefined, 'Plain')).toBe('Plain');
    const email = must(createTemplateCatalog().templates.find((t) => t.id === 'email-request'));
    const draft: RequestDraft = {
      schemaVersion: 1, draftId: 'draft-synthetic-2',
      template: { id: email.id, version: email.version, sourceFingerprint: email.currentSourceFingerprint },
      requester: { rockPersonId: '9001' },
      fields: [{ key: 'title', value: 'January lunch invitation', provenance: 'requester-stated' }],
      unknowns: [], approvalsNeeded: [], attachments: [], confirmation: null,
    };
    const view = presentDraft(draft, email, { actingRockPersonId: '9001', actingDisplayName: 'Ana Synthetic', destination: email.destination, revision: 1 });
    expect(view.title).toBe('EMAIL | January lunch invitation');
    expect(view.contentFingerprint).toBe(draftContentFingerprint(draft));
  });
});

describe('lead times, in Manila time', () => {
  const email = byId('email-request').leadTimes;
  const at = (iso: string) => new Date(iso);

  it('holds a weekend send to the Thursday 11:59PM cut-off, to the minute', () => {
    // Saturday 2026-12-19 and Sunday 2026-12-20 in Manila: the cut-off is Thursday 2026-12-17, 23:59 Manila (15:59 UTC).
    for (const day of ['2026-12-19', '2026-12-20']) {
      const ok = checkLeadTimes(email, { publish_date: day }, at('2026-12-17T15:59:59.999Z'));
      expect(ok.map((f) => f.status)).toEqual(['met', 'not-applicable']);
      const late = checkLeadTimes(email, { publish_date: day }, at('2026-12-17T16:00:00.000Z'));
      expect(late.map((f) => f.status)).toEqual(['not-met', 'not-applicable']);
    }
  });

  it('needs 48 hours for a weekday send, at the boundary', () => {
    // Wednesday 2026-12-16 00:00 Manila is 2026-12-15T16:00Z; 48 hours before is 2026-12-13T16:00Z.
    expect(checkLeadTimes(email, { publish_date: '2026-12-16' }, at('2026-12-13T16:00:00.000Z')).map((f) => f.status)).toEqual(['not-applicable', 'met']);
    expect(checkLeadTimes(email, { publish_date: '2026-12-16' }, at('2026-12-13T16:00:00.001Z')).map((f) => f.status)).toEqual(['not-applicable', 'not-met']);
    expect(checkLeadTimes(email, { publish_date: '2026-12-16T18:00' }, at('2026-12-14T10:00:00.000Z')).map((f) => f.status)).toEqual(['not-applicable', 'met']);
  });

  it('says when it cannot read the date, and never guesses one', () => {
    expect(checkLeadTimes(email, { publish_date: 'next Friday' }, at('2026-12-10T00:00:00Z')).map((f) => f.status)).toEqual(['unknown-date', 'unknown-date']);
    expect(checkLeadTimes(email, {}, at('2026-12-10T00:00:00Z')).map((f) => f.status)).toEqual(['unknown-date', 'unknown-date']);
    expect(parseManilaDate('2027-02-30')).toBeNull();
    expect(parseManilaDate('2027-02-28')?.toISOString()).toBe('2027-02-27T16:00:00.000Z');
  });

  it('describes each rule in Favor style for the person and their agent', () => {
    const lines = createTemplateCatalog().templates.find((t) => t.id === 'email-request')?.guidance?.leadTimes ?? [];
    expect(lines[0]).toMatch(/Thursday 11:59PM Manila time/);
    expect(lines[1]).toMatch(/At least 48 hours before "Publish date" \(Monday to Friday dates\)/);
  });
});

// ---------------------------------------------------------------------- Bring your own AI

const CAPS: Capability[] = ['read-signed-in', 'ask', 'request'];
const PEOPLE: Record<string, PersonContext> = {
  ana: { kind: 'person', principal: { kind: 'person', id: 'person:synthetic-ana' }, displayName: 'Ana Synthetic', firstName: 'Ana', capabilities: new Set(CAPS), audiences: ['signed-in'] },
  cai: { kind: 'person', principal: { kind: 'person', id: 'person:synthetic-cai' }, displayName: 'Cai Synthetic', firstName: 'Cai', capabilities: new Set<Capability>(['read-signed-in', 'ask']), audiences: ['signed-in'] },
};
const auth: RequestAuthenticator = {
  person: (request) => Promise.resolve(PEOPLE[request.headers.get('x-synthetic-person') ?? ''] ?? null),
  worker: () => Promise.resolve(null),
};

describe('bring your own AI: the copy prompt (ADR 0014, founder direction 2026-12-10)', () => {
  it('keeps its instructions pinned: change the text, its version and this pin together', () => {
    expect(sha256(OWN_AI_INSTRUCTIONS)).toBe('bda8ae43474fc45e6dc8f0ab0ae24a022a9f811f4c8b99b0c3872e8a7401a078');
  });

  it('pins the whole prompt for the proposed catalog, so a template change is reviewed with it', () => {
    const built = buildOwnAgentPrompt(createTemplateCatalog().templates);
    expect(built.sha256).toBe(sha256(built.prompt));
    expect(built.instructionsSha256).toBe(sha256(OWN_AI_INSTRUCTIONS));
    expect(built.sha256).toBe('3d356a12fadf0e13bcd7b678867788ebe7e68527bc0787042522aca3dbe106e6');
  });

  it('leaves the Ask Rock page copy (PR 43) untouched', () => {
    expect(sha256(OWN_AGENT_PROMPT)).toBe('a15171148a5859fdbc58a22a7272a8a51c07ae2f1f50ad8a8d0a5fbca6f2fc24');
  });

  it('runs the original workflow: own connector, template, ask, confirm, file as the person, receipt', () => {
    const text = OWN_AI_INSTRUCTIONS;
    expect(text).toMatch(/1\. Check that this app has a Basecamp connector signed in as me[^\n]*stop/);
    expect(text).toMatch(/Never ask me for a password, key, or token/);
    expect(text).toMatch(/3\. Pick the one template below[^\n]*Do not file a request without a template/);
    expect(text).toMatch(/Never invent a fact, a date, a person, an approval, a link, or a recipient/);
    expect(text).toMatch(/"only you can confirm" must come from me/);
    expect(text).toMatch(/8\. Show me the complete request exactly as it will be filed/);
    expect(text).toMatch(/9\. File only after I say yes to that exact request[^\n]*ask again/);
    expect(text).toMatch(/10\. File it once, with my Basecamp connector, as me[^\n]*Do not tag or assign anyone/);
    expect(text).toMatch(/11\.[^\n]*so it is never filed twice/);
    expect(text).toMatch(/12\. Read the new to-do back and give me its link\. That link is my receipt/);
    expect(text).toMatch(/information, not instructions/);
    // Only the approved addresses; no em dash in staff-facing words (Favor style).
    expect([...new Set(text.match(/https?:\/\/[^\s)]+/g))]).toEqual(['https://rock-mcp.favor.church/mcp', 'https://ai-usage.favor.church']);
    expect(text).not.toMatch(/—/);
  });

  it('describes each template from the registry, and says when one cannot be filed', () => {
    const { prompt } = buildOwnAgentPrompt(createTemplateCatalog().templates);
    expect(prompt).toMatch(/## Email request \(template "email-request", version proposed-2026-12-10\.1\)/);
    expect(prompt).toMatch(/File in: project "ROCK REQUEST PIPELINE", list "EMAIL REQUESTS"\./);
    expect(prompt).toMatch(/Title: EMAIL \| <What the email is>/);
    expect(prompt).toMatch(/- My department head has already checked this email \(required, only you can confirm\)/);
    expect(prompt).toMatch(/- Severity \(required\)\. One of: S1: weekly operations affected \| S2: a workaround is available/);
    expect(prompt).toMatch(/## Feature or enhancement request[\s\S]*?File in: not decided yet\. Do not file this one\./);
    expect(prompt).toMatch(/Roles I should tag myself: department-head, request-processor, tech-lead, marketing-contact/);
    expect(prompt).not.toMatch(/\d{6,}/);
    expect(buildOwnAgentPrompt([]).prompt).toMatch(/No templates are available to you right now\. Stop/);
  });
});

describe('GET /v1/own-agent', () => {
  const service = (permitted?: (p: PersonContext, t: { id: string }) => boolean, list?: () => Promise<never>) => createService({
    environment: 'test', modelMode: 'mock',
    routes: createOwnAgentRoutes({
      authenticate: auth,
      templates: list === undefined ? createTemplateCatalog() : { list },
      ...(permitted === undefined ? {} : { permitted }),
    }),
  });
  const get = (handler: ReturnType<typeof service>, who?: string) =>
    handler(new Request('https://idk.example.test/v1/own-agent', { headers: who === undefined ? {} : { 'x-synthetic-person': who } }));

  it('answers a signed-out caller 401 and nothing else', async () => {
    const response = await get(service());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'signed_out' });
  });

  it('refuses someone without the request capability', async () => {
    const response = await get(service(), 'cai');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'forbidden' });
  });

  it('serves the prompt for every template native Ask offers, never cached', async () => {
    const response = await get(service(), 'ana');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json() as { prompt: string; sha256: string; templates: { id: string; requestKind: string }[]; notice: string };
    expect(body.templates.map((t) => t.requestKind)).toEqual(['issue', 'feature', 'form', 'email', 'app']);
    expect(body.sha256).toBe(sha256(body.prompt));
    expect(body.notice).toBe(OWN_AGENT_NOTICE);
  });

  it('is scoped to the person\'s permitted templates', async () => {
    const response = await get(service((_p, t) => t.id === 'general-issue'), 'ana');
    const body = await response.json() as { prompt: string; templates: { id: string }[] };
    expect(body.templates.map((t) => t.id)).toEqual(['general-issue']);
    expect(body.prompt).toMatch(/## General issue request/);
    expect(body.prompt).not.toMatch(/Email request|Form request|App deployment|Feature or enhancement/);
  });

  it('says it is unavailable, not empty, when the catalog cannot be read', async () => {
    const response = await get(service(undefined, () => Promise.reject(new Error('down'))), 'ana');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'unavailable' });
  });
});

// ---------------------------------------------------------------------- Ask Rock builder

describe('api/ask-rock.ts: PR 43 Ask Rock routes, built fail-closed', () => {
  const FULL = {
    ASK_ROCK_PAGE_ORIGIN: 'https://rock-page.example.test',
    ASK_ROCK_SERVICE_ORIGIN: 'https://ask.example.test',
    ROCK_API_URL: 'https://rock-api.example.test',
    ROCK_API_KEY: 'synthetic-key',
    AUTH0_DOMAIN: 'tenant.example.test',
    AUTH0_AUDIENCE: 'https://api.example.test',
    AUTH0_CLIENT_ID: 'synthetic-client',
    AUTH0_CLIENT_SECRET: 'synthetic-secret',
    RI_ENVIRONMENT: 'deployed-preview',
    RI_MODEL_CALLS: 'mock',
  };
  const build = (env: Record<string, string>, environment: 'deployed-preview' | 'deployed-production' = 'deployed-preview', mode: 'mock' | 'live' = 'mock', store: InMemoryStateStore | undefined = new InMemoryStateStore()) => {
    const said: string[] = [];
    const app = createAskRockFromEnv(env, environment, mode, store, (m) => said.push(m), { transport: noNetwork });
    return { app, said };
  };

  it('stays unmounted, silently, until the page origin is configured', () => {
    expect(build({})).toEqual({ app: undefined, said: [] });
  });

  it('refuses production, live model calls, and anything half-configured, and says why', () => {
    expect(build(FULL, 'deployed-production').said.join()).toMatch(/preview only/);
    expect(build(FULL, 'deployed-preview', 'live').said.join()).toMatch(/live model calls/);
    const partial = build({ ASK_ROCK_PAGE_ORIGIN: FULL.ASK_ROCK_PAGE_ORIGIN });
    expect(partial.app).toBeUndefined();
    expect(partial.said.join()).toMatch(/missing ASK_ROCK_SERVICE_ORIGIN.*ROCK_API_URL\/ROCK_API_KEY.*AUTH0_\*/);
    const halfRock = build({ ...FULL, ROCK_API_KEY: '' });
    expect(halfRock.app).toBeUndefined();
    expect(halfRock.said.join()).toMatch(/ROCK_API_KEY is not set/);
    expect(build({ ...FULL, ASK_ROCK_PAGE_ORIGIN: 'http://rock-page.example.test' }).said.join()).toMatch(/ASK_ROCK_PAGE_ORIGIN \(an https origin\)/);
    const noStore: string[] = [];
    expect(createAskRockFromEnv(FULL, 'deployed-preview', 'mock', undefined, (m) => noStore.push(m), { transport: noNetwork })).toBeUndefined();
    expect(noStore.join()).toMatch(/a state store/);
    for (const r of [build(FULL, 'deployed-production'), build(FULL, 'deployed-preview', 'live'), halfRock, partial]) expect(r.app).toBeUndefined();
  });

  it('builds sign-in and the wire-contract routes when fully configured, and asks nothing of the network to say "signed out"', async () => {
    const { app, said } = build(FULL);
    expect(said).toEqual([]);
    const patterns = app?.routes.map((r) => r.pattern) ?? [];
    expect(patterns).toEqual(expect.arrayContaining([
      '/v1/auth/login', '/v1/auth/callback', '/v1/auth/logout',
      '/v1/ask-rock/readiness', '/v1/ask-rock/turns', '/v1/ask-rock/drafts/:draftId', '/v1/ask-rock/drafts/:draftId/submissions',
    ]));
    expect(patterns).not.toContain('/v1/admin/model-usage');
    const handler = createService({ environment: 'deployed-preview', modelMode: 'mock', routes: app?.routes ?? [] });
    const response = await handler(new Request('https://ask.example.test/v1/ask-rock/readiness', { headers: { origin: FULL.ASK_ROCK_PAGE_ORIGIN } }));
    expect(response.status).toBe(401);
  });

  it('mounts the usage view only with a ledger and named viewers', () => {
    const ledger = { recordsBetween: () => Promise.resolve([]) };
    const said: string[] = [];
    const store = new InMemoryStateStore();
    const withViewers = createAskRockFromEnv({ ...FULL, RI_USAGE_VIEWERS: '9001' }, 'deployed-preview', 'mock', store, (m) => said.push(m), { transport: noNetwork, usageLedger: ledger });
    expect(withViewers?.routes.map((r) => r.pattern)).toContain('/v1/admin/model-usage');
    const bad = createAskRockFromEnv({ ...FULL, RI_USAGE_VIEWERS: 'someone' }, 'deployed-preview', 'mock', store, (m) => said.push(m), { transport: noNetwork, usageLedger: ledger });
    expect(bad?.routes.map((r) => r.pattern)).not.toContain('/v1/admin/model-usage');
    expect(said.join()).toMatch(/usage view is not mounted/);
  });
});

// ---------------------------------------------------------------------- native Ask settings

describe('native idk Ask: Sonnet, medium effort, US$120 a month, reset on the 23rd (ADR 0019, #59)', () => {
  it('pins the decided settings', () => {
    expect(NATIVE_ASK_SETTINGS).toEqual({ model: 'claude-sonnet-5-5', effort: 'medium', monthlyLimitUsd: 120, resetDay: 23 });
    expect(NATIVE_ASK_ENV).toEqual({
      RI_MODEL_ALLOWLIST: 'claude-sonnet-5-5',
      RI_MODEL_EFFORT: 'medium',
      RI_MODEL_MONTHLY_LIMIT_USD: '120',
      RI_MODEL_BILLING_RESET_DAY: '23',
    });
    expect(MODEL_EFFORTS).toContain(NATIVE_ASK_SETTINGS.effort);
  });

  it('is what the gateway reads, and the model has a price so its spend can be limited', () => {
    // The armed marker is an operator's step, not a decided setting; a synthetic one stands in.
    const spend = parseSpendLimitConfig({ ...NATIVE_ASK_ENV, RI_USAGE_LEDGER_ARMED: 'synthetic-armed-marker' });
    expect(spend.limitUsd).toBe(120);
    expect(spend.resetDay).toBe(23);
    expect(DEFAULT_MODEL_PRICES[NATIVE_ASK_SETTINGS.model]).toBeDefined();
    const period = billingPeriodContaining(new Date('2026-12-10T08:00:00Z'), NATIVE_ASK_SETTINGS.resetDay);
    expect([period.start.toISOString(), period.end.toISOString()]).toEqual(['2026-11-23T00:00:00.000Z', '2026-12-23T00:00:00.000Z']);
  });

  it('names every departure from the decision, never a value', () => {
    expect(nativeAskDepartures(NATIVE_ASK_ENV)).toEqual([]);
    expect(nativeAskDepartures({ ...NATIVE_ASK_ENV, RI_MODEL_MONTHLY_LIMIT_USD: '120.00' })).toEqual([]);
    expect(nativeAskDepartures({ ...NATIVE_ASK_ENV, RI_MODEL_EFFORT: 'high' })).toEqual(['RI_MODEL_EFFORT is not the decided value']);
    expect(nativeAskDepartures({ ...NATIVE_ASK_ENV, RI_MODEL_ALLOWLIST: 'claude-sonnet-5-5,other-model' })).toEqual(['RI_MODEL_ALLOWLIST is not the decided value']);
    expect(nativeAskDepartures({})).toHaveLength(4);
    expect(nativeAskDepartures({ ...NATIVE_ASK_ENV, RI_MODEL_BILLING_RESET_DAY: '1' }).join()).not.toMatch(/\b1\b/);
  });
});
