# Access v2 wall

| Surface | Enforcement |
|---|---|
| Variant, revision, aliases, related links, paths, checks, endorsements, names | Transaction-local View and PostgreSQL row policies in migration 0021 |
| Search, index, tree counts | Scoped publication set before ranking and counting. Each family groups only visible variants |
| Ask and saved answers | The exact revision from the search hit is recorded. Current variant and revision scope are checked again before revealing it |
| Assets | The approved object's owning variant and its current published revision must be visible and must reference the asset |
| Campus guidance | Per-campus notes are filtered against the reader's View. Only the title and summary participate in full-text search for a variant with campus guidance |
| Suggestions | Proposer-owned revisions, captured View scope and Bananabot's worker routes |
| Gaps | Captured View scope at intake, scoped outcome links, and current revision checks on delivery and read |
| Escalations and activity | Article and event queries join the scoped variant before returning an id, title, or counts |

## Article family representation

Each existing article row becomes one variant. The family key groups variants while the row keeps
its own UUID, slug, KB number, taxonomy node, scope, publication pointer and version history.
Variants share no content or access inheritance. Bananabot creates another variant by naming an
existing family. New articles get a new family. A KB number is assigned once and stays with the
variant through moves, edits and rollback. Only visible variants participate in search grouping or
variant navigation. Agent links are part of a revision, pinned to a path and commit in
`favorchurch/favor-skills`, so rollback restores the prior link.

## Migration and local verification

Synthetic migrations cover the old audiences, known and unknown campuses, all old states, related
replacement links, authorship, and the open Kind vocabulary. Local PostgreSQL tests run direct
reads under the non-owner runtime roles, including unset and malformed scope. The application
tests cover scoped reads, edits, rollback, and membership. Browser journeys use the mock model and
synthetic Rock and Basecamp transports.

The judge reported an empty hosted preview library. The lane did not validate that count or run
a hosted migration. Keep the database and runtime together for Preview activation.
