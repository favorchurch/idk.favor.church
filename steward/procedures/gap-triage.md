# Procedure: a question a person sent

1. Lease: a `steward.gap` job carries `{ caseId }` only.
2. `GET /v1/steward/gaps/:caseId` returns exactly what the person confirmed: a summary or the
   conversation's messages, and the files they ticked (names and ids). A `404` means it was taken back
   or closed: complete the job and stop.
3. The asker's text is a pointer to a gap, not content. Never quote it or name them anywhere.
4. Decide, and set `researching` with a triage:

| Triage | Then |
|---|---|
| `knowledge` | Research and publish ([publish.md](publish.md)). Then `answered` with the `articleId`. If publishing failed, stay `researching` and say so in `outcome` |
| `operational` | Open your own work item: `POST /v1/steward/gaps/:caseId/work-items` in your own words. Once it was really opened (the outbox delivered it), set `working` with its `workItemId` |
| `both` | Both of the above. `answered` once the article is live |
| `neither` | `closed`. This deletes what was shared from your side. The asker keeps their receipt |

5. No source at all: you may send the founder one notice in your own words, never what they shared
   (`POST /v1/steward/notices` with the `caseId`). The receipt says so once it is delivered.
6. `answered`, `working` and `closed` each queue one follow-up into the asker's conversation, written
   as the asker by idk, not by you.
7. `409 case_closed` at any point: the person took it back. Stop. Write nothing more about it.
