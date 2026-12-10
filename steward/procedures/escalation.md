# Procedure: stop for a person

Only for `conflict`, `restricted-source` or `policy`. Nothing else escalates: a date, a deadline, a
price or an owner that a source settles is yours to publish.

1. Do not publish the change.
2. `POST /v1/steward/escalations` with the `articleId`, the `reason`, `summary` (what you were going
   to do), `why` (why you stopped), `evidence` (only sources the deciding owner may read: source,
   kind, what it says) and `proposalRevisionId` if you drafted one.
3. The article shows every reader a fixed sentence for the reason, never the detail. Readers keep the
   published version.
4. The section owner decides against the version they saw. You do not chase them; the owner's
   decision is theirs to record.
