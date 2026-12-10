import type { EnvSource } from '../../../config/environment.js';
import {
  definitionFingerprint,
  templateCatalogProblems,
  TemplateDefinitionSchema,
  type LeadTimeRule,
  type TemplateDefinition,
} from '../../../domain/template-catalog.js';
import type { FilingTarget } from '../../../ports/idk/filing.js';
import type { IdkAskTemplate, IdkAskTemplateCatalog } from './dependencies.js';
import { PROPOSED_TEMPLATES } from './templates/definitions.js';

/**
 * The template catalog idk drafts from (ADR 0006, issue #19). Versioned and reviewed in git:
 * `templates/definitions.ts` holds the entries, `src/domain/template-catalog.ts` the rules they
 * must satisfy. A catalog that breaks a rule refuses to build, so a deployment never offers a
 * template it cannot check a draft against.
 */

export const FILING_TARGETS_ENV = 'IDK_REQUEST_FILING_TARGETS';

export class TemplateCatalogError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`The template catalog is not valid: ${problems.join('; ')}`);
    this.name = 'TemplateCatalogError';
  }
}

export interface TemplateCatalogOptions {
  /** Defaults to the proposed catalog. Tests pass their own. */
  readonly definitions?: readonly TemplateDefinition[];
  /**
   * Where each template files, in the request system's own IDs, verified by a person and supplied
   * by the deployment. A template without one is offered and drafted but never filed.
   */
  readonly filingTargets?: Readonly<Record<string, FilingTarget>>;
}

export interface IdkTemplateCatalog extends IdkAskTemplateCatalog {
  /** The reviewed definitions behind `list()`, for the own-agent path and for review. */
  readonly definitions: readonly TemplateDefinition[];
  /** Synchronous view of `list()`. */
  readonly templates: readonly IdkAskTemplate[];
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A lead-time rule in plain words, for the person and their own agent. */
export function describeLeadTime(rule: LeadTimeRule, fieldLabel: string): string {
  if (rule.kind === 'notice-hours') {
    const when = rule.appliesTo === 'weekdays' ? ' (Monday to Friday dates)' : '';
    return `At least ${rule.hours} hours before "${fieldLabel}"${when}. ${rule.reason}.`;
  }
  const [hh = '0', mm = '00'] = rule.cutoffTime.split(':');
  const hour = Number(hh);
  // Favor's style: 7PM, 7:15PM, 11:59PM.
  const time = `${hour % 12 === 0 ? 12 : hour % 12}${mm === '00' ? '' : `:${mm}`}${hour < 12 ? 'AM' : 'PM'}`;
  return `For a Saturday or Sunday "${fieldLabel}", in by ${WEEKDAYS[rule.cutoffWeekday] ?? '?'} ${time} Manila time before it. ${rule.reason}.`;
}

function toTemplate(def: TemplateDefinition, target: FilingTarget | undefined): IdkAskTemplate {
  const label = (key: string) => def.fields.find((field) => field.key === key)?.label ?? key;
  return {
    id: def.id,
    label: def.label,
    version: def.version,
    whenToUse: def.whenToUse,
    titleFieldKey: def.titleFieldKey,
    titleFormat: def.titleFormat,
    currentSourceFingerprint: definitionFingerprint(def),
    fields: def.fields.map((field) => ({
      key: field.key,
      label: field.label,
      kind: field.kind,
      required: field.required,
      ...(field.hint === undefined ? {} : { hint: field.hint }),
      ...(field.choices === undefined ? {} : { choices: field.choices }),
    })),
    destination: def.destination === null
      ? null
      : { provider: 'basecamp', project: def.destination.project, list: def.destination.list, verified: target !== undefined },
    filingTarget: def.destination === null ? null : (target ?? null),
    requestKind: def.requestKind,
    guidance: {
      taggedRoles: def.taggedRoles,
      approvalsNeeded: def.approvalsNeeded,
      artifacts: def.artifacts.map((artifact) => `${artifact.description} ("${label(artifact.fieldKey)}")`),
      leadTimes: def.leadTimes.map((rule) => describeLeadTime(rule, label(rule.dateFieldKey))),
      notes: def.notes,
      status: def.status,
    },
  };
}

/**
 * Build the catalog for the composition root. Throws `TemplateCatalogError` when a definition
 * breaks a structural rule, or a filing target names a template that is not there or has no
 * destination to file in.
 */
export function createTemplateCatalog(options: TemplateCatalogOptions = {}): IdkTemplateCatalog {
  const definitions = options.definitions ?? PROPOSED_TEMPLATES;
  const problems = templateCatalogProblems(definitions);
  const targets = options.filingTargets ?? {};
  for (const [id, target] of Object.entries(targets)) {
    const def = definitions.find((entry) => entry.id === id);
    if (def === undefined) problems.push(`${FILING_TARGETS_ENV}: no template "${id}"`);
    else if (def.destination === null) problems.push(`${FILING_TARGETS_ENV}: "${id}" has no destination to file in yet`);
    if (![target.account, target.container, target.list].every((part) => /^[1-9][0-9]{0,19}$/.test(part))) {
      problems.push(`${FILING_TARGETS_ENV}: "${id}" must give numeric account, container and list IDs`);
    }
  }
  if (problems.length > 0) throw new TemplateCatalogError(problems);
  const parsed = definitions.map((def) => TemplateDefinitionSchema.parse(def));
  const templates = parsed.map((def) => toTemplate(def, targets[def.id]));
  return {
    definitions: parsed,
    templates,
    list: () => Promise.resolve(templates),
  };
}

/**
 * `IDK_REQUEST_FILING_TARGETS`: JSON mapping a template id to `{account, container, list}`.
 * Unset or empty: no targets, so nothing is filed. Anything malformed is an error, never ignored.
 */
export function filingTargetsFromEnv(env: EnvSource): Record<string, FilingTarget> {
  const raw = env[FILING_TARGETS_ENV]?.trim() ?? '';
  if (raw === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TemplateCatalogError([`${FILING_TARGETS_ENV} is not valid JSON`]);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TemplateCatalogError([`${FILING_TARGETS_ENV} must be an object of template id to target`]);
  }
  const out: Record<string, FilingTarget> = {};
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    const v = value as Record<string, unknown> | null;
    const keys = v === null || typeof v !== 'object' ? [] : Object.keys(v).sort();
    if (keys.join(',') !== 'account,container,list' || ![v?.['account'], v?.['container'], v?.['list']].every((p) => typeof p === 'string')) {
      throw new TemplateCatalogError([`${FILING_TARGETS_ENV}: "${id}" must be {"account","container","list"} as strings`]);
    }
    out[id] = { account: v?.['account'] as string, container: v?.['container'] as string, list: v?.['list'] as string };
  }
  return out;
}
