import { z } from 'zod';
import { templateStructureFingerprint, type TemplateStructure } from './template-structure.js';

/**
 * The template registry's entries (ADR 0006), provider-neutral. A definition is a reviewed,
 * versioned reading of one request template. The request system's own template stays the source;
 * a definition records which reading of it this is, and the structural fingerprint that a draft
 * is bound to (decision D6).
 *
 * The model fills a typed draft against a definition. Code owns the rest: where it is filed, the
 * title format, who is tagged (as roles, never people) and the lead-time rules.
 */

export const TEMPLATE_FIELD_KINDS = ['text', 'longtext', 'choice', 'date', 'link', 'attestation'] as const;
export type TemplateFieldKind = (typeof TEMPLATE_FIELD_KINDS)[number];

/** The five request kinds the gold design offers. One template each. */
export const REQUEST_KINDS = ['issue', 'feature', 'form', 'email', 'app'] as const;
export type RequestKindKey = (typeof REQUEST_KINDS)[number];

/** A role is lower-case words joined by hyphens. Never a name, an address or an ID. */
const ROLE = /^[a-z]+(-[a-z]+)*$/;
const KEY = /^[a-z][a-z0-9_]*$/;
const ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** The one placeholder a title format may hold: the value of the template's title field. */
export const TITLE_PLACEHOLDER = '{title}';
/** Favor works in Manila time, which has no daylight saving: UTC+8 all year. */
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

const FieldSchema = z.object({
  key: z.string().regex(KEY).max(80),
  label: z.string().trim().min(1).max(160),
  kind: z.enum(TEMPLATE_FIELD_KINDS),
  required: z.boolean(),
  hint: z.string().trim().min(1).max(300).optional(),
  choices: z.array(z.string().trim().min(1).max(160)).max(24).optional(),
}).strict();

const LeadTimeRuleSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('notice-hours'),
    dateFieldKey: z.string().regex(KEY),
    hours: z.number().int().positive().max(24 * 90),
    /** `weekdays`: only when the date is Monday to Friday (a weekend has its own cut-off). */
    appliesTo: z.enum(['any', 'weekdays']),
    reason: z.string().trim().min(1).max(200),
  }).strict(),
  z.object({
    kind: z.literal('weekend-cutoff'),
    dateFieldKey: z.string().regex(KEY),
    /** 0 is Sunday. The cut-off is the last such day before the weekend date. */
    cutoffWeekday: z.number().int().min(0).max(6),
    /** Manila time, inclusive to the end of that minute. */
    cutoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    reason: z.string().trim().min(1).max(200),
  }).strict(),
]);
export type LeadTimeRule = z.infer<typeof LeadTimeRuleSchema>;

export const TemplateDefinitionSchema = z.object({
  id: z.string().regex(ID).max(60),
  requestKind: z.enum(REQUEST_KINDS),
  label: z.string().trim().min(1).max(120),
  /** A registry version. A draft records the one it began with. */
  version: z.string().trim().min(1).max(60),
  /** `proposed` until the registry decision (issue #19) ratifies the entry. */
  status: z.enum(['proposed', 'ratified']),
  /** Operator text for the model and for a person's own agent: when this template fits. */
  whenToUse: z.string().trim().min(1).max(300),
  /** Which reading of the source this is. Names and dates only; no person. */
  source: z.object({
    templateName: z.string().trim().min(1).max(120),
    sourceUpdatedAt: z.iso.date(),
    readOn: z.iso.date(),
    evidence: z.string().trim().min(1).max(200),
  }).strict(),
  /**
   * Where it is filed, by name, as the template states it. `null` when the template does not
   * say: such a template is offered but never ready to file until the registry decides.
   */
  destination: z.object({
    key: z.string().regex(ID).max(60),
    project: z.string().trim().min(1).max(120),
    list: z.string().trim().min(1).max(120),
  }).strict().nullable(),
  titleFieldKey: z.string().regex(KEY),
  /** For example `EMAIL | {title}`. Code applies it; the model never writes a title format. */
  titleFormat: z.string().trim().min(1).max(80),
  fields: z.array(FieldSchema).min(1).max(60),
  /** Roles tagged on every request from this template. Resolved to people by code at filing. */
  taggedRoles: z.array(z.string().regex(ROLE).max(40)).max(12),
  /** Approvals the template requires. Recorded and shown, never asserted by the system. */
  approvalsNeeded: z.array(z.object({ role: z.string().regex(ROLE).max(40), reason: z.string().trim().min(1).max(200) }).strict()).max(8),
  /** Things that must exist outside the request, each carried by a required link field. */
  artifacts: z.array(z.object({ fieldKey: z.string().regex(KEY), description: z.string().trim().min(1).max(200) }).strict()).max(8),
  leadTimes: z.array(LeadTimeRuleSchema).max(6),
  /** Plain-words notes for the person, from the template's own guidance. */
  notes: z.array(z.string().trim().min(1).max(300)).max(8),
}).strict();

export type TemplateDefinition = z.infer<typeof TemplateDefinitionSchema>;

/**
 * Every structural problem with one definition, in words. Empty means it is usable. The schema
 * checks shapes; this checks that the parts agree with each other.
 */
export function templateDefinitionProblems(input: unknown): string[] {
  const parsed = TemplateDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => `${issue.path.join('.') || 'definition'}: ${issue.message}`);
  }
  const def = parsed.data;
  const at = (what: string) => `${def.id}: ${what}`;
  const problems: string[] = [];
  const byKey = new Map<string, TemplateDefinition['fields'][number]>();
  for (const field of def.fields) {
    if (byKey.has(field.key)) problems.push(at(`field "${field.key}" appears twice`));
    byKey.set(field.key, field);
    if (field.kind === 'choice') {
      const choices = field.choices ?? [];
      if (choices.length < 2) problems.push(at(`choice field "${field.key}" needs at least two choices`));
      if (new Set(choices).size !== choices.length) problems.push(at(`choice field "${field.key}" repeats a choice`));
    } else if (field.choices !== undefined) {
      problems.push(at(`field "${field.key}" has choices but is not a choice field`));
    }
  }
  const title = byKey.get(def.titleFieldKey);
  if (title === undefined) problems.push(at(`title field "${def.titleFieldKey}" is not a field`));
  else if (title.kind !== 'text' || !title.required) problems.push(at('the title field must be a required text field'));
  if (def.titleFormat.split(TITLE_PLACEHOLDER).length !== 2) {
    problems.push(at(`the title format must hold ${TITLE_PLACEHOLDER} exactly once`));
  } else if (/[{}]/.test(def.titleFormat.replace(TITLE_PLACEHOLDER, ''))) {
    problems.push(at(`the title format may hold no placeholder but ${TITLE_PLACEHOLDER}`));
  }
  for (const artifact of def.artifacts) {
    const field = byKey.get(artifact.fieldKey);
    if (field === undefined) problems.push(at(`artifact field "${artifact.fieldKey}" is not a field`));
    else if (field.kind !== 'link' || !field.required) {
      problems.push(at(`artifact field "${artifact.fieldKey}" must be a required link: an artifact is never skipped`));
    }
  }
  for (const rule of def.leadTimes) {
    if (byKey.get(rule.dateFieldKey)?.kind !== 'date') {
      problems.push(at(`lead-time rule names "${rule.dateFieldKey}", which is not a date field`));
    }
  }
  if (new Set(def.taggedRoles).size !== def.taggedRoles.length) problems.push(at('a tagged role appears twice'));
  return problems;
}

/** Every problem with a whole catalog: each definition's, plus ids and request kinds that collide. */
export function templateCatalogProblems(definitions: readonly unknown[]): string[] {
  const problems = definitions.flatMap((definition) => templateDefinitionProblems(definition));
  const parsed = definitions.map((definition) => TemplateDefinitionSchema.safeParse(definition)).flatMap((r) => (r.success ? [r.data] : []));
  const ids = new Set<string>();
  const kinds = new Set<string>();
  for (const def of parsed) {
    if (ids.has(def.id)) problems.push(`${def.id}: two templates have this id`);
    if (kinds.has(def.requestKind)) problems.push(`${def.id}: another template already serves "${def.requestKind}"`);
    ids.add(def.id);
    kinds.add(def.requestKind);
  }
  return problems;
}

/** The parts of a definition that change what a request is (D6), for its fingerprint. */
export function definitionStructure(def: TemplateDefinition): TemplateStructure {
  return {
    fields: def.fields.map((field) => ({
      key: field.key,
      kind: field.kind,
      required: field.required,
      ...(field.choices === undefined ? {} : { choices: field.choices }),
    })),
    destinationKey: def.destination?.key ?? 'unresolved',
    titleFormat: def.titleFormat,
    tagged: def.taggedRoles,
  };
}

export function definitionFingerprint(def: TemplateDefinition): string {
  return templateStructureFingerprint(definitionStructure(def));
}

/** The title as filed: the title field's value inside the template's format. Empty stays empty. */
export function formatRequestTitle(titleFormat: string | undefined, value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '';
  if (titleFormat === undefined || !titleFormat.includes(TITLE_PLACEHOLDER)) return trimmed.slice(0, 240);
  return titleFormat.replace(TITLE_PLACEHOLDER, trimmed).slice(0, 240);
}

export type LeadTimeFinding =
  | { readonly rule: LeadTimeRule; readonly status: 'met' | 'not-met'; readonly deadline: Date }
  | { readonly rule: LeadTimeRule; readonly status: 'not-applicable' | 'unknown-date' };

/** A Manila wall-clock date, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`, as an instant. Anything else is null. */
export function parseManilaDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(value.trim());
  if (match === null) return null;
  const [, y, mo, d, h = '00', mi = '00'] = match;
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
  const check = new Date(utc);
  if (check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d) || Number(h) > 23 || Number(mi) > 59) return null;
  return new Date(utc - MANILA_OFFSET_MS);
}

function manilaWeekday(instant: Date): number {
  return new Date(instant.getTime() + MANILA_OFFSET_MS).getUTCDay();
}

/** Midnight Manila of the day `instant` falls on, `days` later. */
function manilaMidnight(instant: Date, days = 0): number {
  const local = new Date(instant.getTime() + MANILA_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days) - MANILA_OFFSET_MS;
}

/**
 * Whether each lead-time rule is met for a draft's values, at `now`. Pure. It tells the person;
 * it never waives a rule and never stops a filing on its own.
 */
export function checkLeadTimes(rules: readonly LeadTimeRule[], values: Readonly<Record<string, string>>, now: Date): LeadTimeFinding[] {
  return rules.map((rule): LeadTimeFinding => {
    const raw = values[rule.dateFieldKey];
    const date = raw === undefined ? null : parseManilaDate(raw);
    if (date === null) return { rule, status: 'unknown-date' };
    const weekday = manilaWeekday(date);
    const weekend = weekday === 0 || weekday === 6;
    if (rule.kind === 'notice-hours') {
      if (rule.appliesTo === 'weekdays' && weekend) return { rule, status: 'not-applicable' };
      const deadline = new Date(date.getTime() - rule.hours * 60 * 60 * 1000);
      return { rule, status: now.getTime() <= deadline.getTime() ? 'met' : 'not-met', deadline };
    }
    if (!weekend) return { rule, status: 'not-applicable' };
    let back = 1;
    while (manilaWeekday(new Date(manilaMidnight(date, -back))) !== rule.cutoffWeekday) back += 1;
    const [hh = '0', mm = '0'] = rule.cutoffTime.split(':');
    const deadline = new Date(manilaMidnight(date, -back) + (Number(hh) * 60 + Number(mm) + 1) * 60 * 1000 - 1);
    return { rule, status: now.getTime() <= deadline.getTime() ? 'met' : 'not-met', deadline };
  });
}
