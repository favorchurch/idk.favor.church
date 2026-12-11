import { compareCodeUnits, fingerprint } from './fingerprint.js';

/**
 * The parts of a request template that change what a request is (decision D6,
 * 2026-12-02): which fields exist, which are required, what kind each is, the
 * choices a choice field offers, where it is filed, how its title is formed and
 * who is tagged. Wording, hints, labels and field order are not structure: a
 * template whose wording was edited still files, and the change is flagged for
 * review instead.
 */
export interface TemplateStructure {
  readonly fields: readonly {
    readonly key: string;
    readonly kind: string;
    readonly required: boolean;
    /** Choice fields only. Order does not matter. */
    readonly choices?: readonly string[];
  }[];
  /** Where a request from this template is filed, as the registry names it. Opaque here. */
  readonly destinationKey: string;
  /** Which field supplies the title, and any fixed prefix or pattern around it. */
  readonly titleFormat: string;
  /** People or roles tagged on every request from this template, by stable key. Order does not matter. */
  readonly tagged: readonly string[];
}

const sorted = (values: readonly string[]): string[] => [...values].sort(compareCodeUnits);

/**
 * The fingerprint `RequestDraft.template.sourceFingerprint` holds, and that
 * `evaluateSubmission` compares. It changes only when the structure does, so
 * Ask Rock keeps filing through wording edits and stops on an overhaul.
 */
export function templateStructureFingerprint(structure: TemplateStructure): string {
  return fingerprint({
    structureVersion: 1,
    fields: [...structure.fields]
      .sort((a, b) => compareCodeUnits(a.key, b.key))
      .map((field) => ({
        key: field.key,
        kind: field.kind,
        required: field.required,
        choices: field.choices === undefined ? null : sorted(field.choices),
      })),
    destinationKey: structure.destinationKey,
    titleFormat: structure.titleFormat,
    tagged: sorted(structure.tagged),
  });
}
