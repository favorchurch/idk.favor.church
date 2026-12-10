# Procedure: freshness check

1. The scheduled `steward.freshness-scan` queues one `steward.freshness` job per published article
   whose last validation is due or that was never validated. It carries `{ articleId, revisionId }`.
2. If the article's published revision is no longer `revisionId`, complete the job: a newer version
   will get its own check.
3. Re-read the article's sources. Emit `reading` then `verifying` activity on the article (30 seconds
   or less each).
4. Sources match: record the check (through the knowledge lane's check record when it exists) and
   complete. Sources changed and settle it: publish an update ([publish.md](publish.md)). Sources
   disagree, or a sensitive subject: escalate ([escalation.md](escalation.md)). Source unreachable:
   fail the job as retryable; after its attempts it goes to the dead letters for a person to look at.
