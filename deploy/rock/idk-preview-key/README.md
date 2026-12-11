# idk's least-privilege Rock key: Rock Preview (issue #63)

Preserved from the access lane on 2026-12-10 so the key can be audited, reproduced and revoked.
It belongs in `favorchurch/rock-security` long term (Rock grants live there; AGENTS.md routing);
move it there with its k19 dependency when that repository next changes.

| What | Value |
|---|---|
| Environment | Rock **Preview** only (`rock-preview.favor.church`). Production is not created; it is a separate gate |
| Account | Person `API - idk.favor.church` (23500), login 5756, in no group |
| Permissions | `View` on six GET RestActions only: People, GroupMembers, Groups, EntityTypes, Auths, PersonAlias (`idk_rest_grants.csv`); Auth rows 18813 to 18818, keyed by Guid |
| Key | Minted in-process, written only to `~/.config/rock-favor/idk-preview.env` (0600). Fingerprint `2cdecc11bfc0` (sha256, first 12). Never printed, never in git |
| Probed | Six granted reads 200; eight other reads and three writes 401 (`probe_idk_key.py`) |
| Limit | Rock cannot restrict a read to fields or people: the key can read any person's full record through those endpoints. idk asks only for one person's Id and standing |

## Revoke

1. `python3 provision_idk_preview_key.py --revoke` (deletes exactly the six Guid-keyed Auth rows).
2. Clear the preview cache (`rock-favor:clear-rock-cache`).
3. Lock login 5756 and set person 23500 Inactive. Disable, do not delete.

The scripts import rock-security's `scripts/lib.py` and `k19_grant_staff_hr.py`; their paths at the
top of the file point at the checkout used on the day and must be adjusted to rerun.
