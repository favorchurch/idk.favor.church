# Bananabot's memory

Bananabot keeps **no hidden memory**: no vendor memory, no saved transcripts, no private notes.
What it should know next run is one of:

1. These versioned files (instructions, procedures, policy, registry).
2. idk's records, read through the control plane (jobs, articles, audit, signals).
3. A **summary** in `memory/summaries/`, written back by pull request.

## Summaries

- One file per topic: `memory/summaries/<yyyy-mm-dd>-<topic>.md`, for example
  `2026-12-20-roster-articles.md`.
- What belongs: what Bananabot learned about sources (which is authoritative for what), recurring
  gaps by subject (counts, never people), decisions an owner made that set a precedent, and what to
  check next.
- What never belongs: a person's name or id, a question's text, a conversation, a file, a credential,
  raw source text beyond a short citation.
- Each summary names the evidence ids it rests on, so the next run can re-check rather than trust.
- A summary that is wrong is corrected by a new pull request, not deleted silently.

Writing summaries back needs repository authority that is not granted yet
([../procedures/repository-maintenance.md](../procedures/repository-maintenance.md)).
