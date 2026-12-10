# idk knowledge: what the knowledge lane built

Status: built and tested against in-process Postgres (PGlite) with the real migrations, roles and
row policies. Not deployed, not wired into `api/` or `start.ts`, not run against Supabase.

## Pieces

| Piece | Where | What it does |
|---|---|---|
| Block registry | `src/domain/idk/blocks.ts` | The 29 components as a closed `Map`, so inherited names never resolve. Each type has its allowed fields; any other field is refused. `validateBlocks(blocks, { images, files, linkHosts, sourceCount })` runs at publish (any issue refuses) and at read (a failing block is left out and counted in `unshown`). Pure, so the web client can import it |
| Migration | `db/migrations/0006_knowledge.sql` | Search text, ordered sources with display labels, `idk.owns_article()`, unpublished text readable only by its writer or the deciding owner, a person's contribution insert, an owner's publish rights in their own section, escalations for owners, publication audit readable with the article |
| Read model | `src/service/idk/knowledge/read.ts` | Tree, index, search, article projection, section anchors, reading paths, the record of changes, asset lookup. Every query filters by the reader's audiences itself, on top of the row policies |
| Publisher | `src/service/idk/knowledge/publisher.ts` | `publishInTx` is the one door. Kill switch, row lock, compare-and-set on the published revision, validation, then revision, sources, contributor, pointer, publication audit, audit log and section aliases in one transaction. `PostgresKnowledgePublisher` implements the port for B3, plus `deprecate` and `publishContribution` |
| Personal state | `src/service/idk/knowledge/personal.ts` | Stars, helpfulness, ticks, reading, preferences, the corner, contributions, stamps, escalations |
| Saved answers | `src/service/idk/knowledge/saved-answers.ts` | `savedAnswersInTx` and `savedAnswerVisibility` for the ask lane |
| Routes | `src/service/idk/knowledge/routes.ts` | `createKnowledgeRoutes({ db, auth, now, linkHosts, objects? })` |

## Rules it keeps

- Signed out answers `401 { error: 'signed_out' }` and nothing else. Unsafe methods need `Origin`
  equal to the request's own origin.
- Unreadable answers exactly like missing (`404 not_found`): articles, nodes, paths, sections,
  assets, escalations.
- Counts, filters, snippets and ranks are computed only over the reader's readable, active,
  published revisions. Search fixes that set before ranking.
- Unpublished text has `change = 'contribution'`. Every other revision was created by the
  publisher in the transaction that published it. That is what keeps drafts, proposals and other
  people's corrections out of reads and search.
- The AI line: `aiAuthored` is true when B3 wrote the text or published it.
- A heading without an id gets one from its words when published. If a heading's id changes, the
  old id becomes a section alias, matched by position among headings of the same level.
- Stale writes (publish, rollback, deprecate, contribution, stamp, escalation decision) write
  nothing.
- Rollback creates a new version with the earlier text, its sources and a reason. It runs even
  with the kill switch engaged, so a mistake can always be undone; new text never does.
- Helpfulness is keyed by version, so counts restart when the article changes. B3 reads counts
  and notes only through the 0004 views.

## Deviations from the API map and the contract

- **Article response** adds `id`, `canonicalSlug`, `anchors`, `aiAuthored`, `category`, `state`,
  `replacedBy`, `unshown` and `mine` (the reader's star, answer and ticks). `keywords` is `[]`,
  `previous` is omitted (the design shows history, not old text) and `answer` comes from the
  `answer` block, or from the summary if there is none.
- **`check`** is required by the contract. With no check on record it is
  `{ result: 'unreachable' }`, never `match`.
- **Names** are ids: `writtenBy`, `publishedBy` and `stamp.by` are person ids, and B3 is `b3`.
  There is no people directory to resolve names from.
- **History** lists published versions, checks and stamps. Flags, escalations and decisions are
  not listed.
- **`/v1/me/knowledge`** has no sent questions: those come from `/v1/me/gaps` (steward lane).
  `personal.ticks` is keyed by checklist id, as in the prototype, which is ambiguous if two
  articles share a checklist id.
- **Contributions** are corrections to existing articles only. A new article needs an article
  row that a person cannot create.
- **Request bodies:** endorse is `{ revisionId }` and decide is `{ choice, sawRevisionId, note? }`.
  Search returns `{ hits: [{ article, snippet }] }`, and snippets mark matches with `**`.
- **Assets** answer 404 until an object store is passed as `objects`.
- **Publishing does not require a `validation_receipts` row**, unlike Sol's `Knowledge.publish`.
  It also writes no `steward_outbox` item.
- **`src/service/router.ts`**: `RouteMethod` now includes `PUT` and `DELETE`, which the API map
  needs.

## Not built

The steward routes that call the publisher (`/v1/steward/publish`, `/rollback`), the job runner
for `knowledge.contribution`, wiring into `api/`, an object store, a people directory, new-article
contributions, and the CORS policy for a Rock embed origin.
