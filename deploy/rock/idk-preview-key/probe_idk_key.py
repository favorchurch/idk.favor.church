import os, sys, requests
from pathlib import Path
from dotenv import dotenv_values
cfg = dotenv_values(Path.home()/".config/rock-favor/idk-preview.env")
base = cfg["IDK_ROCK_API_URL"].rstrip("/") + "/"
assert base == "https://rock-preview.favor.church/api/", "preview only"
s = requests.Session(); s.headers.update({"Authorization-Token": cfg["IDK_ROCK_API_KEY"], "Accept": "application/json"})
del cfg
print("ENV: rock-preview (rock-preview.favor.church) as API - idk.favor.church")
ACTIVE = "618f906c-c33d-4fa3-8aef-e58cb7b63f1e"
def call(label, method, path, params=None, json=None, expect=None):
    r = s.request(method, base + path, params=params, json=json, timeout=60)
    n = ""
    if r.ok and r.headers.get("content-type","").startswith("application/json"):
        body = r.json(); n = f"rows={len(body)}" if isinstance(body, list) else "object"
    verdict = "PASS" if (expect is None or r.status_code in expect) else "FAIL"
    print(f"{verdict} {r.status_code} {method} {path.split('?')[0]:36s} {label} {n}")
pt = None
call("allowed: one group's flags", "GET", "Groups", {"$filter": "Id eq 46", "$select": "Id,IsActive,IsSecurityRole,IsArchived"}, expect=[200])
call("allowed: one person's membership in group 2", "GET", "GroupMembers", {"$filter": "PersonId eq 405 and (GroupId eq 2)", "$select": "GroupId,GroupMemberStatus,IsArchived"}, expect=[200])
call("allowed: active+alive check (Id only)", "GET", "People", {"$filter": f"Id eq 405 and IsDeceased eq false and RecordStatusValue/Guid eq guid'{ACTIVE}'", "$select": "Id"}, expect=[200])
call("allowed: EntityTypes Page/Site", "GET", "EntityTypes", {"$filter": "Name eq 'Rock.Model.Page' or Name eq 'Rock.Model.Site'", "$select": "Id,Name"}, expect=[200])
call("allowed: Auths, View rules", "GET", "Auths", {"$filter": "EntityId eq 12 and Action eq 'View'", "$select": "Order,AllowOrDeny,SpecialRole,GroupId,PersonAliasId", "$top": "1"}, expect=[200])
call("allowed: own aliases", "GET", "PersonAlias", {"$filter": "PersonId eq 23500", "$select": "Id"}, expect=[200])
call("denied: person by id route", "GET", "People/405", expect=[401, 403])
call("denied: current person", "GET", "People/GetCurrentPerson", expect=[401, 403])
call("denied: group member by id", "GET", "GroupMembers/1", expect=[401, 403])
call("denied: user logins", "GET", "UserLogins", {"$top": "1", "$select": "Id"}, expect=[401, 403])
call("denied: financial transactions", "GET", "FinancialTransactions", {"$top": "1", "$select": "Id"}, expect=[401, 403])
call("denied: defined values", "GET", "DefinedValues", {"$top": "1", "$select": "Id"}, expect=[401, 403])
call("denied: attribute values", "GET", "AttributeValues", {"$top": "1", "$select": "Id"}, expect=[401, 403])
call("denied: communications", "GET", "Communications", {"$top": "1", "$select": "Id"}, expect=[401, 403])
call("denied write: PATCH a group (empty body)", "PATCH", "Groups/172339", json={}, expect=[401, 403])
call("denied write: POST a group member (empty body)", "POST", "GroupMembers", json={}, expect=[401, 403])
call("denied write: PATCH a person (empty body)", "PATCH", "People/23500", json={}, expect=[401, 403])
