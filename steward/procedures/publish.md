# Procedure: publish

1. Read the article and its published revision: `GET /v1/steward/articles/:id`. Note
   `publishedRevisionId`. For a new article there is none.
2. Write against that revision only. Components only (docs/design/article-components.md); no HTML,
   no addresses for pictures or files.
3. Validate: every claim has a source you may republish to the article's audience; nothing is on the
   sensitive list ([../policy/sensitive-categories.md](../policy/sensitive-categories.md)); the asker
   of any question behind it is not quoted or named.
4. `POST /v1/steward/publish` with `baseRevisionId` set to what you read, `change` (`published`,
   `updated`, `corrected`) and `sources` (source id, version, evidence id).
5. Read the result:
   - `200 { ok: true, revisionId, version }`: it is live. Only now may you emit `published` activity
     (with that `revisionId`, expiry 5 seconds or less) or mark a question `answered`.
   - `409 stale`: the article moved on while you worked. Discard your text. Read it again.
   - `422 invalid`: fix what the detail lists. Never publish around the check.
   - `403`, `404`, `503 switched_off`: stop and report in your job failure.
6. Complete the job with its fence.
