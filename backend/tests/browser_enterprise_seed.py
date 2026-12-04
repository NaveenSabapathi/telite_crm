"""Enterprise UI fixtures, restricted by the existing disposable database guard."""

import json
import sys
from sqlalchemy import text
from conftest import system
from test_enterprise import manager_and_staff, assign, org
from test_phase3_4 import always_shift, post, ticket_body

fixture = system.__wrapped__()
s = next(fixture)
try:
    tid, auth, mid, manager, uid, worker = manager_and_staff(s)
    always_shift(s, tid)
    ticket = post(s["api"], auth, "/tickets", ticket_body(uid))
    assert ticket.status_code == 201, ticket.text
    if "photo" in sys.argv:
        assert assign(s["api"], auth, uid, org(s["api"], auth)[5], mid, photo=True).status_code == 200
    with s["owner"].begin() as db:
        db.execute(
            text("UPDATE app.users SET phone='919000000001' WHERE tenant_id=:tid AND role='COMPANY_ADMIN'"),
            {"tid": tid},
        )
        db.execute(
            text(
                'UPDATE app.enterprise_settings SET help_content=\'[{"title":"Attendance support","body":"Contact your reporting supervisor for punch exceptions."}]\'::jsonb WHERE tenant_id=:tid'
            ),
            {"tid": tid},
        )
    print(json.dumps({"tenant_id": tid, "user_id": uid, "manager_id": mid, "ticket_id": ticket.json()["id"]}))
finally:
    try:
        next(fixture)
    except StopIteration:
        pass
