/**
 * A minimal directory of names (migration 0017, `idk.people`): a person id to the name the person
 * signed in with. Only names: never an email, a Rock id beyond the person id, or a role. B3 is never
 * in it; its id is `b3` everywhere.
 *
 * Names reach another person only as a projection beside a knowledge record that already names the
 * person id (a writer, a publisher, a stamp), and only for records the reader may read. Nothing
 * Bananabot or the operator's gap views read carries a name.
 */
export interface PersonName {
  readonly id: string;
  readonly name: string;
}

export interface PeopleNames {
  /** Records the name a person signed in with, as that person. Best effort: a failure is not a sign-in failure. */
  record(personId: string, displayName: string): Promise<void>;
}
