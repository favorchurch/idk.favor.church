# idk knowledge and variants

An article is a family of variants. Each variant owns its KB number, slug, campus and audience
sets, published revision, history, and endorsements. The variant's provenance includes
authorship and may link a revision to an artifact in `favorchurch/favor-skills`. A revision pins
the path and commit. The optional `IDK_FAVOR_SKILLS_URL` points to Bananabot's skills page.

## View and Edit

- View is shared by interactive reads, dependency rechecks, and PostgreSQL row policies.
  Search groups matches by family after resolving the caller's View. Counts use the same
  visible families. Related links, anchors, paths, assets, and activity use the same scope.
- Site and campus audiences are exact. Campus guidance displays only notes the caller can
  View on that campus. Full-text retrieval uses the title and summary for variants with campus
  guidance to keep individual campus notes out of shared snippets.
- Active and Outdated variants remain readable. Inactive variants are hidden. A Proposed
  variant can be opened by its proposer or Bananabot.
- Direct Edit uses the current revision and saves a new one atomically. Rollback records a
  new version from the prior revision. Scope changes remain within the editor's authority.
  Bananabot chooses how to review, update and endorse variants.
- Any reader can suggest a change to a variant they can View. Suggestions and their captured
  scopes are private to the proposer and Bananabot. A scope requested in a suggestion stays
  within the proposer's View.
- The last version or confirmed review starts a six-month window. Bananabot's scheduled job
  marks past-due variants Outdated. Bananabot confirms a review against the current revision
  to return it to Active.

Migration `0021_knowledge_access_v2.sql` converts scalar scopes and previous states, assigns
each existing variant a KB number, and preserves superseded replacement links as related links.
Unknown legacy campuses become Inactive. Old assets remain hidden until bound to a variant
through publication. See the [HTTP API](idk-api.md) and [authorization](idk-authorization.md).
