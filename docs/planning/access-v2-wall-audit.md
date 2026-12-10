# Access v2 wall: implementation audit (WIP)

This is a work list, not evidence that v2 is enforced. The existing runtime is not safe to activate under contract v2.

## Database wall and dependencies

- `0005_roles_and_policies.sql`: `idk.audiences()` and `idk.article_visible()` are tier-only. Article and asset SELECT policies inspect a scalar audience; dependent revisions, sources, contributors, endorsements, aliases, related links, paths, validation receipts and activity depend on `article_visible`. Asset rows have no article foreign key; an explicit, trustworthy article-to-asset association is needed to enforce inheritance. The person's insert/update endorsement grants must be removed for bot-only stamps.
- `0006_knowledge.sql`: `owns_article` and escalation policies still use scalar audiences; revision policy exposes contribution text to a section owner deciding an escalation, contrary to private suggestions. Owner-publish write policies need to be reconciled with the new scoped, versioned Edit path, without permitting RLS bypass.
- `0017_sessions_and_names.sql`: person-name visibility uses scalar audience tests for revisions, publication and endorsements. These paths must use the same campus wall, or names can leak across the wall.
- Inspect every remaining policy that invokes the above functions after schema changes; `idk_app`, `idk_worker` and `idk_system` have different privileges. Set transaction-local scope from verified identity only; absent or malformed scope must deny. Test using actual non-owner runtime roles, including direct queries and unset scope.

## Service queries

- `src/service/idk/knowledge/read.ts`: summaries, search, counts, related records, asset bytes and state checks still use scalar audiences or `active` only. `knowledge/saved-answers.ts` rechecks revision and scalar audience, but not campus. `knowledge/publisher.ts` validates asset scalar audience.
- `src/service/idk/knowledge/routes.ts` and `knowledge/personal.ts`: article, asset and personal projections must preserve absent/unreadable equivalence. Review all lookup and response paths, including redirects and per-campus guidance.
- `src/service/idk/activity*.ts`, `activity/feed.ts`, `steward/control-plane.ts`, `steward/routes.ts` and `research.ts`: filter article references and gap answers against the recipient's scoped View; a worker credential is not the recipient's authority.
- `src/service/idk/mcp/tools.ts`, `api/idk.ts`, knowledge types, request context, and database transaction scope transport legacy audience values and must move together with the database. Review Ask retrieval and saved answers end-to-end; changing UI filters alone is not a wall.

## Article family representation

Each existing article row becomes one variant. The family key groups variants while the row keeps
its own UUID, slug, KB number, taxonomy node, scope, publication pointer and version history.
Variants share no content or access inheritance. Bananabot creates another variant by naming an
existing family. New articles get a new family. A KB number is assigned once and stays with the
variant through moves, edits and rollback. Only visible variants participate in search grouping or
variant navigation. Agent links are part of a revision, pinned to a path and commit in
`favorchurch/favor-skills`, so rollback restores the prior link.

## Migration constraints

Apply the mappings in `rulings-access-1.md` with explicit synthetic tests for known/unknown campus, old audience values, all old states, related replacement links, boolean authorship and the open kind vocabulary. Until schema, services and policies are changed together, neither a new migration nor v2 code should be deployed. The approved preview count of zero articles is second-hand judge evidence, not verified by this lane.
