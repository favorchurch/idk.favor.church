#!/usr/bin/env python3
"""Provision the `API - idk.favor.church` REST key on ROCK PREVIEW ONLY (idk #63).

Person (RestUser shape mirrored from a sibling preview account) + one Database-provider
UserLogin with a key minted in-process + person-scoped `View` Allows on six exact GET
RestActions, via rock-security's k19 functions with ACCOUNT/GRANTS overridden (same Guid
convention `REST KEY::<account>|Rock.Model.RestAction|<id>|View`, same preflight, same
dead-Allow guard). No group membership. The key value is never printed: it goes only to
~/.config/rock-favor/idk-preview.env (0600). Only sha256(key)[:12] is printed.

Idempotent: person by LastName; a login is minted only when none exists; Auth rows by Guid.
Rollback: --revoke deletes exactly the six Guid-keyed Auth rows; disable the login
(IsLockedOut) and inactivate the person rather than delete.
"""
import argparse, hashlib, os, secrets, string, sys, uuid
from pathlib import Path
os.environ.setdefault("ROCK_API_DIR", "/Users/marcotiongson/.claude/plugins/cache/rock-favor-marketplace/rock-favor/1.10.4/tools")
sys.path.insert(0, "/tmp/idk-access-ext/rock-security/scripts")
import lib, k19_grant_staff_hr as k19

ACCOUNT = "API - idk.favor.church"
SIBLING = "API - hr.favor.church"
GRANTS = Path("/tmp/idk-access-scripts/idk_rest_grants.csv")
SECRET_FILE = Path.home() / ".config/rock-favor/idk-preview.env"
API_URL = "https://rock-preview.favor.church/api"
k19.ACCOUNT = ACCOUNT
k19.GRANTS_PATH = GRANTS

def find_person(rock, title):
    rows = rock.get("People", params={"$filter": f"LastName eq '{title}'", "$select": "Id,Guid,LastName,RecordTypeValueId,RecordStatusValueId,ConnectionStatusValueId", "$top": 2}) or []
    rows = [r for r in rows if r.get("LastName") == title]
    if len(rows) > 1:
        raise SystemExit(f"ABORT: {len(rows)} people titled {title!r}")
    return rows[0] if rows else None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--revoke", action="store_true")
    a = ap.parse_args()
    rock = lib.make("preview")
    targets = k19.load_targets(GRANTS)
    if a.revoke:
        n = k19.revoke(rock, targets, a.dry_run); print(("PLANNED_REVOKES=" if a.dry_run else "REVOKES=") + str(n)); return
    changes = 0
    sib = find_person(rock, SIBLING)
    if not sib: raise SystemExit(f"ABORT: sibling {SIBLING!r} absent on preview")
    shape = {k: sib[k] for k in ("RecordTypeValueId", "RecordStatusValueId", "ConnectionStatusValueId")}
    print(f"  shape from {SIBLING!r} (person {sib['Id']}): {shape}")
    person = find_person(rock, ACCOUNT)
    if person:
        print(f"  person: EXISTS id={person['Id']}")
    elif a.dry_run:
        print(f"  person: WOULD CREATE {ACCOUNT!r}"); changes += 1
    else:
        pid = rock.post("People", {"FirstName": "", "NickName": "", "LastName": ACCOUNT, "IsSystem": False, "Gender": 0,
                                   "EmailPreference": 0, "IsEmailActive": True, **shape})
        person = find_person(rock, ACCOUNT); print(f"  person: CREATED id={person['Id']} (post returned {pid})"); changes += 1
    if person:
        logins = rock.get("UserLogins", params={"$filter": f"PersonId eq {person['Id']}", "$select": "Id,PersonId,EntityTypeId,IsConfirmed,IsLockedOut"}) or []
        if logins:
            print(f"  userlogin: EXISTS {[l['Id'] for l in logins]} -- not minting; secret file present: {SECRET_FILE.exists()}")
            if not SECRET_FILE.exists():
                raise SystemExit("ABORT: a login exists but the local secret file does not; rotate deliberately instead")
        elif a.dry_run:
            print("  userlogin: WOULD CREATE one Database-provider login with a minted key"); changes += 1
        else:
            provider = k19.database_auth_provider_id(rock)
            key = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(24))
            fp = hashlib.sha256(key.encode()).hexdigest()[:12]
            SECRET_FILE.parent.mkdir(mode=0o700, exist_ok=True)
            tmp = SECRET_FILE.with_suffix(".tmp")
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as fh:
                fh.write("# Rock PREVIEW least-privilege key for idk.favor.church (API - idk.favor.church). Preview only.\n")
                fh.write(f"IDK_ROCK_API_URL={API_URL}\nIDK_ROCK_API_KEY={key}\n")
            try:
                lid = rock.post("UserLogins", {"PersonId": person["Id"], "UserName": str(uuid.uuid4()), "ApiKey": key,
                                               "EntityTypeId": provider, "IsConfirmed": True})
            except Exception as exc:  # noqa: BLE001 - the body carries the key
                tmp.unlink(missing_ok=True)
                raise SystemExit(f"UserLogin creation failed ({type(exc).__name__}); detail suppressed") from None
            finally:
                key = None
            os.replace(tmp, SECRET_FILE)
            print(f"  userlogin: CREATED id={lid} fingerprint={fp} -> {SECRET_FILE} (0600)"); changes += 1
    changes += k19.apply(rock, targets, a.dry_run)
    print(("PLANNED_CHANGES=" if a.dry_run else "CHANGES=") + str(changes))

if __name__ == "__main__":
    main()
