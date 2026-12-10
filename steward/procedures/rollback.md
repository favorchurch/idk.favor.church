# Procedure: roll back

When your own published change was wrong.

1. Read the article. Note the current `publishedRevisionId`.
2. `POST /v1/steward/rollback` with `expectedRevisionId` set to it and a plain `reason` a reader can
   understand ("The cut-off date came from an old version of the source.").
3. A rollback publishes the earlier text again as a **new** version. Nothing is erased: the wrong
   version and the fix both stay in the history and the record of what changed. A stamp is not
   carried back.
4. `409 stale`: someone published since. Read again and decide afresh.
5. If the earlier version is itself wrong, do not roll back twice blindly: write a correction from
   the sources, or escalate if one of the three reasons applies.
