"""Enterprise integration coverage uses real PostgreSQL roles and HTTP authentication."""

import io
import json
from datetime import date, datetime, time, timezone, timedelta
from uuid import UUID, uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from app.db import tenant_db, one, many, run, engine
from app.enterprise import config
from app.enterprise_reports import period_bounds
from app.enterprise_worker import send_whatsapp, DeliveryError, deliver_jobs, queue_jobs, support_message
from app.operations import schedule, schedule_on_date
from app.security import now, decrypt
from conftest import create_tenant, tenant_payload
from test_phase2 import bearer
from test_phase3_4 import staff, post, image, consent, fix, always_shift


def get(api, auth, path):
    return api.get("/api/v1" + path, headers=bearer(auth))


def patch(api, auth, path, body, version):
    return api.patch("/api/v1" + path, json=body, headers={**bearer(auth), "If-Match": str(version)})


def configure(api, auth, **values):
    old = get(api, auth, "/enterprise/settings").json()
    body = {
        k: old[k]
        for k in (
            "industry",
            "custom_fields",
            "help_content",
            "overduty_approval_window_days",
            "pre_shift_minutes",
            "notify_supervisor",
        )
    }
    body.update(labels={}, modules={}, **values)
    response = api.put(
        "/api/v1/enterprise/settings", json=body, headers={**bearer(auth), "If-Match": str(old["version"])}
    )
    assert response.status_code == 200, response.text
    return response.json()


def org(api, auth):
    data = get(api, auth, "/organization").json()
    return {r["level_rank"]: r["id"] for r in data["levels"]}


def assign(api, auth, uid, level, parent=None, photo=False, department=None):
    row = get(api, auth, f"/users/{uid}").json()
    return patch(
        api,
        auth,
        f"/users/{uid}/hierarchy",
        {
            "hierarchy_level_id": level,
            "reporting_supervisor_id": parent,
            "require_attendance_photo": photo,
            "department_id": department,
        },
        row["version"],
    )


def manager_and_staff(system):
    tid, auth = create_tenant(system, cap=8)
    api = system["api"]
    levels = org(api, auth)
    mid, manager = staff(system, auth, tid, "COMPANY_ADMIN", "manager@example.com")
    uid, worker = staff(system, auth, tid)
    owner = get(api, auth, "/me").json()["user"]["id"]
    assert assign(api, auth, mid, levels[3], owner).status_code == 200
    assert assign(api, auth, uid, levels[5], mid).status_code == 200
    return tid, auth, mid, manager, uid, worker


def test_platform_onboarding_industry_and_five_seeded_levels(system):
    payload = tenant_payload("hospital-company")
    payload["industry"] = "healthcare"
    r = system["platform"].post("/api/v1/platform/tenants", json=payload, headers={"Idempotency-Key": str(uuid4())})
    assert r.status_code == 201, r.text
    with tenant_db(r.json()["id"], "operations") as db:
        assert config(db)["industry"] == "healthcare"
        assert [
            r["level_rank"]
            for r in many(
                db,
                "SELECT level_rank FROM app.hierarchy_levels WHERE tenant_id=app.current_tenant() ORDER BY level_rank",
            )
        ] == [1, 2, 3, 4, 5]


def test_hierarchy_foreign_ids_rank_cycle_and_last_level_one(system):
    tid, auth, mid, manager, uid, worker = manager_and_staff(system)
    api = system["api"]
    levels = org(api, auth)
    assert assign(api, auth, mid, levels[3], uid).status_code == 422
    assert assign(api, auth, uid, levels[5], uid).status_code == 422
    assert assign(api, auth, uid, levels[5], str(uuid4())).status_code == 404
    owner = get(api, auth, "/me").json()["user"]["id"]
    assert assign(api, auth, owner, levels[2]).status_code == 409
    assert assign(api, auth, uid, levels[2]).status_code == 422
    other, foreign = create_tenant(system, "beta-company")
    foreign_level = org(api, foreign)[5]
    assert assign(api, auth, uid, foreign_level).status_code == 404
    with tenant_db(tid, "operations") as db:
        with pytest.raises(DBAPIError):
            run(
                db,
                "UPDATE app.users SET reporting_supervisor_id=:uid WHERE tenant_id=app.current_tenant() AND id=:id",
                uid=uid,
                id=mid,
            )


def test_industry_settings_custom_fields_and_optimistic_concurrency(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    current = configure(
        api,
        auth,
        industry="construction",
        custom_fields={"sites": {"project_code": {"type": "text", "required": True}}},
    )
    assert current["labels"]["ticket"] == "Site Issue"
    assert current["modules"]["multi_site_gps"] is True
    stale = api.put(
        "/api/v1/enterprise/settings", json={"industry": "healthcare"}, headers={**bearer(auth), "If-Match": "1"}
    )
    assert stale.status_code == 409
    invalid = api.put(
        "/api/v1/enterprise/settings",
        json={"industry": "textiles", "custom_fields": {"users": {"bad": {"type": "script"}}}},
        headers={**bearer(auth), "If-Match": str(current["version"])},
    )
    assert invalid.status_code == 422
    uid = get(api, auth, "/me").json()["user"]["id"]
    row = get(api, auth, f"/users/{uid}").json()
    bad = patch(api, auth, f"/metadata/users/{uid}", {"values": {"tenant_id": "evil"}}, row["version"])
    assert bad.status_code == 422


def test_bulk_photo_policy_scope_and_cross_tenant(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    dep = post(api, auth, "/departments", {"name": "Service"}).json()
    assert assign(api, auth, uid, org(api, auth)[5], department=dep["id"]).status_code == 200
    invalid = post(api, auth, "/users/attendance-photo-policy", {"required": True})
    assert invalid.status_code == 422
    response = post(api, auth, "/users/attendance-photo-policy", {"required": True, "department_id": dep["id"]})
    assert response.status_code == 200, response.text
    assert response.json()["updated"] == 1
    assert get(api, worker, "/me").json()["user"]["require_attendance_photo"]


def test_selfie_required_secure_upload_both_punches_and_replay(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    always_shift(system, tid)
    uid, worker = staff(system, auth, tid)
    assert assign(api, auth, uid, org(api, auth)[5], photo=True).status_code == 200
    consent(api, worker)
    body = {"location": fix(), "work_mode": "FIELD"}
    assert post(api, worker, "/attendance/punch-in", body).status_code == 422
    upload = {"purpose": "ATTENDANCE_IN", "image_base64": image(), "captured_at": now().isoformat()}
    photo = post(api, worker, "/workforce/media", upload)
    assert photo.status_code == 201, photo.text
    mid = photo.json()["id"]
    key = uuid4()
    body["selfie_media_id"] = mid
    punch = post(api, worker, "/attendance/punch-in", body, key=key)
    assert punch.status_code == 201, punch.text
    assert punch.json()["selfie_media_id"] == mid
    assert post(api, worker, "/attendance/punch-in", body, key=key).json()["id"] == punch.json()["id"]
    checkout = {"location": fix()}
    assert (
        post(api, worker, f"/attendance/{punch.json()['id']}/punch-out", checkout, punch.json()["version"]).status_code
        == 422
    )
    upload["purpose"] = "ATTENDANCE_OUT"
    upload["captured_at"] = now().isoformat()
    checkout["selfie_media_id"] = post(api, worker, "/workforce/media", upload).json()["id"]
    out = post(api, worker, f"/attendance/{punch.json()['id']}/punch-out", checkout, punch.json()["version"])
    assert out.status_code == 200, out.text
    assert out.json()["out_selfie_media_id"] == checkout["selfie_media_id"]
    assert get(api, auth, f"/workforce/media/{mid}").headers["content-type"] == "image/jpeg"
    _, foreign = create_tenant(system, "beta-company")
    assert get(api, foreign, f"/workforce/media/{mid}").status_code == 404


def test_selfie_and_attendance_committed_before_response(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    always_shift(system, tid)
    uid, worker = staff(system, auth, tid)
    assert assign(api, auth, uid, org(api, auth)[5], photo=True).status_code == 200
    consent(api, worker)
    observed = []

    async def observe_response(scope, receive, send):
        status = None
        body = bytearray()

        async def inspect(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            if message["type"] == "http.response.body":
                body.extend(message.get("body", b""))
                if not message.get("more_body", False) and status in (200, 201):
                    result = json.loads(body)
                    table = "media" if scope["path"].endswith("/media") else "attendance"
                    # Observe at the wire boundary, before request-scoped cleanup.
                    # TestClient alone waits for cleanup and hides this race.
                    with tenant_db(tid, "operations") as db:
                        row = one(
                            db,
                            f"SELECT * FROM app.{table} WHERE tenant_id=app.current_tenant() AND id=:id",
                            id=result["id"],
                        )
                        assert row is not None, f"{table} success sent before commit"
                        if scope["path"].endswith("/punch-out"):
                            assert row["punch_out"] is not None
                    observed.append(scope["path"])
            await send(message)

        await api.app(scope, receive, inspect)

    with TestClient(observe_response) as client:
        photo = post(
            client,
            worker,
            "/workforce/media",
            {
                "purpose": "ATTENDANCE_IN",
                "image_base64": image(),
                "captured_at": now().isoformat(),
            },
        )
        assert photo.status_code == 201, photo.text
        punch = post(
            client,
            worker,
            "/attendance/punch-in",
            {
                "location": fix(),
                "work_mode": "FIELD",
                "selfie_media_id": photo.json()["id"],
            },
        )
        assert punch.status_code == 201, punch.text
        photo = post(
            client,
            worker,
            "/workforce/media",
            {
                "purpose": "ATTENDANCE_OUT",
                "image_base64": image(),
                "captured_at": now().isoformat(),
            },
        )
        assert photo.status_code == 201, photo.text
        checkout = post(
            client,
            worker,
            f"/attendance/{punch.json()['id']}/punch-out",
            {
                "location": fix(),
                "selfie_media_id": photo.json()["id"],
            },
            punch.json()["version"],
        )
        assert checkout.status_code == 200, checkout.text
    assert len(observed) == 4


def test_invalid_and_stale_selfies_rejected(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    stale = {
        "purpose": "ATTENDANCE_IN",
        "image_base64": image(),
        "captured_at": (now() - timedelta(minutes=10)).isoformat(),
    }
    assert post(api, auth, "/workforce/media", stale).status_code == 422
    stale.update(captured_at=now().isoformat(), image_base64="a" * 40)
    assert post(api, auth, "/workforce/media", stale).status_code == 422


def test_rotational_night_shift_offday_and_overlap(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    night = post(
        api,
        auth,
        "/shifts",
        {
            "name": "Night",
            "start_local": "22:00",
            "end_local": "06:00",
            "end_day_offset": 1,
            "weekdays": [1, 2, 3, 4, 5, 6, 7],
        },
    ).json()
    today = date.today()
    body = {
        "user_id": uid,
        "starts_on": today.isoformat(),
        "ends_on": (today + timedelta(days=14)).isoformat(),
        "cycle_days": 2,
        "shift_ids": [night["id"], None],
    }
    created = post(api, auth, "/rosters", body)
    assert created.status_code == 201, created.text
    assert post(api, auth, "/rosters", body).status_code == 409
    with tenant_db(tid, "operations") as db:
        user = one(db, "SELECT * FROM app.users WHERE tenant_id=app.current_tenant() AND id=:id", id=uid)
        scheduled = schedule_on_date(db, user, today)
        assert scheduled[4] - scheduled[3] == timedelta(hours=8)
        next_morning = scheduled[3] + timedelta(hours=7)
        assert schedule(db, user, next_morning)[2] == today
        assert schedule_on_date(db, user, today + timedelta(days=1))[1] is None
        assert schedule(db, user, next_morning + timedelta(hours=4))[1]["weekdays"] == []


def test_expense_supervisor_partial_approval_and_self_approval(system):
    tid, auth, mid, manager, uid, worker = manager_and_staff(system)
    api = system["api"]
    body = {
        "category": "Travel",
        "amount": "850.50",
        "expense_date": date.today().isoformat(),
        "notes": "Customer site travel",
    }
    expense = post(api, worker, "/expenses", body)
    assert expense.status_code == 201, expense.text
    row = expense.json()
    assert row["supervisor_id"] == mid
    queue = get(api, manager, "/team-approvals").json()
    assert len(queue["expenses"]) == 1
    uid2, unrelated = staff(system, auth, tid, "ENGINEER", "other@example.com")
    assert get(api, unrelated, "/team-approvals").json()["expenses"] == []
    decision = {"decision": "PARTIAL", "reason": "Fuel claim adjustment", "approved_amount": "500.00"}
    assert (
        post(api, unrelated, f"/team-approvals/expense/{row['id']}/decision", decision, row["version"]).status_code
        == 404
    )
    assert (
        post(api, worker, f"/team-approvals/expense/{row['id']}/decision", decision, row["version"]).status_code == 403
    )
    response = post(api, manager, f"/team-approvals/expense/{row['id']}/decision", decision, row["version"])
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "PARTIAL" and float(response.json()["approved_amount"]) == 500.00
    report = get(api, auth, "/expenses/reimbursements?month=" + date.today().strftime("%Y-%m")).json()
    assert float(report["data"][0]["approved"]) == 500.00


def test_od_window_expiry_level_one_override_and_no_overlap(system):
    tid, auth, mid, manager, uid, worker = manager_and_staff(system)
    api = system["api"]
    day = date.today() - timedelta(days=1)
    start = datetime.combine(day, time(18), timezone.utc)
    body = {
        "duty_date": day.isoformat(),
        "starts_at": start.isoformat(),
        "ends_at": (start + timedelta(hours=2)).isoformat(),
        "reason": "Extended site support",
    }
    row = post(api, worker, "/overduty", body)
    assert row.status_code == 201, row.text
    assert post(api, worker, "/overduty", body).status_code == 409
    row = row.json()
    with system["owner"].begin() as db:
        db.execute(
            text("UPDATE app.overduty_requests SET duty_date=duty_date-5 WHERE tenant_id=:tid AND id=:id"),
            {"tid": tid, "id": row["id"]},
        )
    with tenant_db(tid, "operations") as db:
        queue_jobs(db)
    row = get(api, worker, "/overduty").json()["data"][0]
    assert row["status"] == "EXPIRED"
    decision = {"decision": "APPROVED", "reason": "Reviewed old duty record", "override_expired": True}
    assert (
        post(api, manager, f"/team-approvals/overduty/{row['id']}/decision", decision, row["version"]).status_code
        == 409
    )
    response = post(api, auth, f"/team-approvals/overduty/{row['id']}/decision", decision, row["version"])
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "APPROVED"
    body["duty_date"] = (day - timedelta(days=7)).isoformat()
    assert post(api, worker, "/overduty", body).status_code == 422


def test_leave_routes_to_supervisor_and_allows_manager_decision(system):
    tid, auth, mid, manager, uid, worker = manager_and_staff(system)
    api = system["api"]
    start = now() + timedelta(days=2)
    row = post(
        api,
        worker,
        "/leave-requests",
        {
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "kind": "PERMISSION",
            "reason": "Personal appointment",
        },
    ).json()
    assert row["supervisor_id"] == mid
    response = post(
        api,
        manager,
        f"/leave-requests/{row['id']}/decision",
        {"decision": "APPROVED", "reason": "Permission granted"},
        row["version"],
    )
    assert response.status_code == 200, response.text


@pytest.mark.parametrize("kind", ["weekly", "monthly", "yearly", "custom"])
def test_all_periods_exports_preview_and_tenant_scope(system, kind):
    tid, auth = create_tenant(system)
    api = system["api"]
    today = date.today().isoformat()
    query = f"?period_type={kind}&date_from={today}&date_to={today}"
    data = get(api, auth, "/reports/attendance" + query)
    assert data.status_code == 200, data.text
    assert len(data.json()["summary"]) == 1
    for format in ("csv", "xlsx", "pdf"):
        exported = get(api, auth, "/reports/attendance" + query + "&format=" + format)
        assert exported.status_code == 200, exported.text
        assert "attachment;" in exported.headers["content-disposition"]
        if format == "xlsx":
            book = load_workbook(io.BytesIO(exported.content))
            assert book.sheetnames == ["Summary", "Daily"]
        if format == "pdf":
            assert exported.content.startswith(b"%PDF")
        if format == "csv":
            assert b"Alpha-Company" in exported.content
    _, foreign = create_tenant(system, "beta-company")
    uid = get(api, auth, "/me").json()["user"]["id"]
    filtered = get(api, foreign, "/reports/attendance" + query + "&employee_id=" + uid)
    assert filtered.status_code == 200 and filtered.json()["summary"] == []


def test_report_calendar_validation_formulas_and_dashboard(system):
    assert period_bounds("weekly", date(2026, 1, 1)) == (date(2025, 12, 29), date(2026, 1, 4))
    assert period_bounds("yearly", date(2024, 2, 29)) == (date(2024, 1, 1), date(2024, 12, 31))
    tid, auth = create_tenant(system)
    api = system["api"]
    with system["owner"].begin() as db:
        db.execute(text("UPDATE app.users SET display_name='=HYPERLINK(\"bad\")' WHERE tenant_id=:tid"), {"tid": tid})
    r = get(api, auth, "/reports/attendance?format=xlsx")
    assert r.status_code == 200, r.text
    cell = load_workbook(io.BytesIO(r.content))["Summary"]["B3"]
    assert cell.data_type == "s" and cell.value.startswith("'=")
    assert get(api, auth, "/reports/attendance?period_type=custom").status_code == 422
    assert (
        get(api, auth, "/reports/attendance?period_type=custom&date_from=2024-01-01&date_to=2026-01-01").status_code
        == 422
    )
    r = get(api, auth, "/dashboard/executive")
    assert r.status_code == 200, r.text
    assert r.json()["attendance"]["present"] == 0


def test_event_immutability_and_support_diagnostics(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    body = {
        "category": "BUG",
        "description": "Attendance page fails to render",
        "route": "/attendance?secret=hidden",
        "app_version": "0.3.0",
        "platform": "android",
    }
    response = post(api, auth, "/support/issues", body)
    assert response.status_code == 201, response.text
    with tenant_db(tid, "operations") as db:
        row = one(db, "SELECT * FROM app.support_issues WHERE tenant_id=app.current_tenant()")
        assert row["diagnostics"]["route"] == "/attendance"
        assert row["diagnostics"]["tenant_id"] == tid
        msg = support_message(row)
        assert msg["To"] == "contact@telitesystems.com"
        assert any(part.get_filename() == "diagnostics.json" for part in msg.walk())
    logs = get(api, auth, "/event-logs?action=SUPPORT").json()["data"]
    assert len(logs) == 1
    with system["owner"].begin() as db:
        with pytest.raises(DBAPIError):
            db.execute(text("DELETE FROM app.event_logs WHERE tenant_id=:tid"), {"tid": tid})
    with tenant_db(tid, "operations") as db:
        with pytest.raises(DBAPIError):
            run(db, "UPDATE app.event_logs SET action=:action WHERE tenant_id=app.current_tenant()", action="FAKE")


def test_whatsapp_encrypted_config_delivery_errors_and_retry(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    old = get(api, auth, "/whatsapp/settings").json()
    token = "secret-token-that-must-never-be-returned"
    body = {
        "phone_number_id": "123456",
        "access_token": token,
        "recipient_admin_phones": ["919000000001"],
        "daily_report_time": "00:00",
        "enabled": True,
    }
    response = api.put(
        "/api/v1/whatsapp/settings", json=body, headers={**bearer(auth), "If-Match": str(old["version"])}
    )
    assert response.status_code == 200, response.text
    assert token not in response.text
    with tenant_db(tid, "operations") as db:
        cfg = config(db)
        assert cfg["whatsapp_token_ciphertext"] != token and decrypt(cfg["whatsapp_token_ciphertext"]) == token
        queue_jobs(db)
        queue_jobs(db)
        assert (
            one(
                db,
                "SELECT count(*) AS n FROM app.enterprise_jobs WHERE tenant_id=app.current_tenant() AND kind='WHATSAPP_REPORT'",
            )["n"]
            == 1
        )
        summary = one(db, "SELECT payload FROM app.enterprise_jobs WHERE tenant_id=app.current_tenant()")["payload"][
            "summary"
        ]

        def transport(request):
            assert request.url.host == "graph.facebook.com"
            assert json.loads(request.content)["type"] == "template"
            return httpx.Response(400, json={"error": {"code": 190, "message": token}})

        with httpx.Client(transport=httpx.MockTransport(transport)) as client:
            with pytest.raises(DeliveryError, match="META_190"):
                send_whatsapp(cfg, "919000000001", summary, client)

        def fail_sender(*args):
            raise DeliveryError("META_190")

        assert deliver_jobs(db, whatsapp_sender=fail_sender) == 0
        job = one(db, "SELECT * FROM app.enterprise_jobs WHERE tenant_id=app.current_tenant()")
        assert job["attempts"] == 1 and job["last_error_code"] == "META_190" and token not in str(job)


def test_help_messages_and_tenant_isolation(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    owner = get(api, auth, "/me").json()["user"]["id"]
    assert get(api, worker, "/help").json()["contacts"][0]["id"] == owner
    msg = post(api, worker, "/messages", {"recipient_id": owner, "body": "Please review my attendance"})
    assert msg.status_code == 201, msg.text
    assert len(get(api, auth, "/messages?peer_id=" + uid).json()["data"]) == 1
    _, foreign = create_tenant(system, "beta-company")
    assert get(api, foreign, "/messages?peer_id=" + uid).json()["data"] == []
    assert post(api, foreign, "/messages", {"recipient_id": owner, "body": "Cross tenant attempt"}).status_code == 404


def test_new_tables_reject_foreign_writes_and_no_context(system):
    tid, auth = create_tenant(system)
    other, _ = create_tenant(system, "beta-company")
    with tenant_db(tid, "operations") as db:
        with pytest.raises(DBAPIError):
            run(db, "INSERT INTO app.departments(tenant_id,name) VALUES(:other,:name)", other=other, name="Foreign")
    with engine("operations").connect() as db:
        for table in (
            "hierarchy_levels",
            "enterprise_settings",
            "departments",
            "rosters",
            "expenses",
            "overduty_requests",
            "event_logs",
            "support_issues",
            "enterprise_jobs",
            "direct_messages",
        ):
            try:
                assert db.execute(text(f"SELECT count(*) FROM app.{table}")).scalar_one() == 0
            except DBAPIError:
                db.rollback()


def test_push_registration_ownership_queue_and_encryption(system, monkeypatch):
    from app.config import settings
    from app.operations import notify

    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    installation = str(uuid4())
    token = "firebase-registration-token-for-testing"
    r = api.put(
        "/api/v1/me/push-device", json={"installation_id": installation, "token": token}, headers=bearer(worker)
    )
    assert r.status_code == 200, r.text
    assert token not in r.text
    rejected = api.put(
        "/api/v1/me/push-device", json={"installation_id": installation, "token": token}, headers=bearer(auth)
    )
    assert rejected.status_code == 403
    monkeypatch.setattr(settings(), "fcm_service_account_file", "test-worker-configuration")
    with tenant_db(tid, "operations") as db:
        device = one(db, "SELECT * FROM app.devices WHERE tenant_id=app.current_tenant() AND id=:id", id=r.json()["id"])
        assert decrypt(device["push_token_ciphertext"]) == token
        notify(db, UUID(uid), "SHIFT_UPCOMING", UUID(uid), "push-test")
        queue_jobs(db)
        queue_jobs(db)
        assert (
            one(
                db,
                "SELECT count(*) AS n FROM app.enterprise_jobs WHERE tenant_id=app.current_tenant() AND kind='PUSH_NOTIFICATION'",
            )["n"]
            == 1
        )
        accepted = []
        assert (
            deliver_jobs(db, push_sender=lambda device, notification: accepted.append(str(notification["user_id"])))
            == 1
        )
        assert accepted == [uid]
        assert deliver_jobs(db, push_sender=lambda *args: pytest.fail("Already delivered")) == 0


def test_fcm_oauth_signature_message_and_token_cache(tmp_path, monkeypatch):
    from app.config import settings
    from app.enterprise_push import send_push, _cached
    from app.security import encrypt
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives import serialization
    import jwt
    from urllib.parse import parse_qs

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    account = {
        "project_id": "telite-crm-test",
        "client_email": "sender@telite-crm-test.iam.gserviceaccount.com",
        "private_key": key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        ).decode(),
    }
    source = tmp_path / "fcm.json"
    source.write_text(json.dumps(account))
    source.chmod(0o600)
    monkeypatch.setattr(settings(), "fcm_service_account_file", str(source))
    _cached.clear()
    requests = []

    def transport(request):
        requests.append(request.url.host)
        if request.url.host == "oauth2.googleapis.com":
            assertion = parse_qs(request.content.decode())["assertion"][0]
            claims = jwt.decode(
                assertion, key.public_key(), algorithms=["RS256"], audience="https://oauth2.googleapis.com/token"
            )
            assert claims["scope"] == "https://www.googleapis.com/auth/firebase.messaging"
            return httpx.Response(200, json={"access_token": "google-oauth-access-token", "expires_in": 3600})
        assert request.url.host == "fcm.googleapis.com"
        payload = json.loads(request.content)
        assert payload["message"]["token"] == "test-fcm-device-token"
        return httpx.Response(200, json={"name": "projects/telite-crm-test/messages/accepted"})

    device = {"push_token_ciphertext": encrypt("test-fcm-device-token")}
    notification = {
        "id": uuid4(),
        "kind": "SHIFT_UPCOMING",
        "title": "Shift upcoming",
        "body": "Open your workspace for details.",
    }
    with httpx.Client(transport=httpx.MockTransport(transport)) as client:
        send_push(device, notification, client)
        send_push(device, notification, client)
    assert requests == ["oauth2.googleapis.com", "fcm.googleapis.com", "fcm.googleapis.com"]
    _cached.clear()


def test_support_smtp_transmits_html_and_json_attachment(system, monkeypatch):
    from app.config import settings
    from app.enterprise_worker import send_support
    import socketserver
    import threading
    from email import policy
    from email.parser import BytesParser

    received = []

    class SMTPHandler(socketserver.StreamRequestHandler):
        def handle(self):
            self.wfile.write(b"220 localhost SMTP\r\n")
            while True:
                line = self.rfile.readline()
                if not line:
                    return
                verb = line.split(b" ", 1)[0].strip().upper()
                if verb == b"DATA":
                    self.wfile.write(b"354 End with dot\r\n")
                    data = []
                    while True:
                        line = self.rfile.readline()
                        if line == b".\r\n":
                            break
                        if not line:
                            return
                        data.append(line[1:] if line.startswith(b"..") else line)
                    received.append(b"".join(data))
                    self.wfile.write(b"250 accepted\r\n")
                elif verb == b"QUIT":
                    self.wfile.write(b"221 bye\r\n")
                    return
                else:
                    self.wfile.write(b"250 OK\r\n")

    tid, auth = create_tenant(system)
    response = post(
        system["api"],
        auth,
        "/support/issues",
        {
            "category": "GPS_CAMERA",
            "description": "Camera capture is unavailable",
            "route": "/attendance",
            "app_version": "0.3.0",
            "platform": "web",
        },
    )
    assert response.status_code == 201
    server = socketserver.TCPServer(("127.0.0.1", 0), SMTPHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        for name, value in [
            ("smtp_host", "127.0.0.1"),
            ("smtp_port", server.server_address[1]),
            ("smtp_starttls", False),
            ("smtp_from_address", "crm@example.com"),
            ("smtp_username", ""),
        ]:
            monkeypatch.setattr(settings(), name, value)
        with tenant_db(tid, "operations") as db:
            assert deliver_jobs(db, support_sender=send_support) == 1
        assert len(received) == 1
        message = BytesParser(policy=policy.default).parsebytes(received[0])
        assert message["To"] == "contact@telitesystems.com"
        assert message.get_body(("html",)) is not None
        attachments = list(message.iter_attachments())
        assert attachments[0].get_filename() == "diagnostics.json"
        assert json.loads(attachments[0].get_content())["tenant_id"] == tid
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_supervisor_attendance_reminders_deduplicate(system, monkeypatch):
    from zoneinfo import ZoneInfo
    from app.operations_worker import reminders

    tid, auth, mid, manager, uid, worker = manager_and_staff(system)
    clock = datetime.combine(date.today(), time(9, 20), ZoneInfo("Asia/Kolkata")).astimezone(timezone.utc)
    with system["owner"].begin() as db:
        db.execute(
            text("UPDATE app.shifts SET weekdays=ARRAY[1,2,3,4,5,6,7]::smallint[] WHERE tenant_id=:tid"), {"tid": tid}
        )
    monkeypatch.setattr("app.operations_worker.now", lambda: clock)
    with tenant_db(tid, "operations") as db:
        reminders(db)
        reminders(db)
        assert (
            one(
                db,
                "SELECT count(*) AS n FROM app.notifications WHERE tenant_id=app.current_tenant() AND user_id=:uid AND kind='SHIFT_UPCOMING'",
                uid=uid,
            )["n"]
            == 1
        )
    clock += timedelta(minutes=40)
    with tenant_db(tid, "operations") as db:
        reminders(db)
        reminders(db)
        assert (
            one(
                db,
                "SELECT count(*) AS n FROM app.notifications WHERE tenant_id=app.current_tenant() AND user_id=:uid AND kind='TEAM_MISSED_PUNCH_IN'",
                uid=mid,
            )["n"]
            == 1
        )


def test_superadmin_support_reader_remains_tenant_scoped(system):
    tid, auth = create_tenant(system)
    other, foreign = create_tenant(system, "beta-company")
    post(
        system["api"],
        auth,
        "/support/issues",
        {
            "category": "BUG",
            "description": "Review attendance issue",
            "route": "/attendance",
            "app_version": "0.3.0",
            "platform": "web",
        },
    )
    platform = system["platform"]
    response = platform.get("/api/v1/platform/tenants/" + tid + "/support-issues")
    assert response.status_code == 200, response.text
    assert len(response.json()["data"]) == 1
    assert platform.get("/api/v1/platform/tenants/" + other + "/support-issues").json()["data"] == []


def test_supervisor_cannot_promote_self_to_override_admin(system):
    tid, auth, mid, manager, uid, worker = manager_and_staff(system)
    api = system["api"]
    levels = org(api, auth)
    row = get(api, auth, f"/users/{mid}").json()
    response = patch(api, manager, f"/users/{mid}/hierarchy", {"hierarchy_level_id": levels[1]}, row["version"])
    assert response.status_code == 403
    current = get(api, auth, "/enterprise/settings").json()
    response = api.put(
        "/api/v1/enterprise/settings",
        json={"industry": "healthcare"},
        headers={**bearer(manager), "If-Match": str(current["version"])},
    )
    assert response.status_code == 403


@pytest.mark.parametrize("mode", ["WEEKLY", "BIWEEKLY", "MONTHLY"])
def test_rotation_presets_and_calendar_api(system, mode):
    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    shift = get(api, auth, "/shifts").json()["data"][0]["id"]
    start = date(2027, 1, 15)
    end = date(2027, 3, 10)
    response = post(
        api,
        auth,
        "/rosters/rotation",
        {"user_id": uid, "starts_on": start.isoformat(), "ends_on": end.isoformat(), "mode": mode, "shifts": [shift]},
    )
    assert response.status_code == 201, response.text
    assert response.json()["cycle_days"] == (end - start).days + 1
    calendar = get(api, worker, "/me/shift-calendar?date_from=2027-01-15&date_to=2027-02-28")
    assert calendar.status_code == 200, calendar.text
    assert len(calendar.json()["data"]) == 45
    assert calendar.json()["data"][0]["shift_id"] == shift


def test_concurrent_settings_updates_reject_stale_version(system):
    from concurrent.futures import ThreadPoolExecutor

    tid, auth = create_tenant(system)
    api = system["api"]
    cfg = get(api, auth, "/enterprise/settings").json()
    headers = {**bearer(auth), "If-Match": str(cfg["version"])}

    def write(industry):
        return api.put("/api/v1/enterprise/settings", json={"industry": industry}, headers=headers).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(write, ["textiles", "healthcare"]))
    assert sorted(results) == [200, 409]


def test_database_protects_last_active_level_one_admin(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    mid, manager = staff(system, auth, tid, "COMPANY_ADMIN", "operations@example.com")
    levels = org(api, auth)
    owner = get(api, auth, "/me").json()["user"]["id"]
    assert assign(api, auth, mid, levels[2], owner).status_code == 200
    with tenant_db(tid) as db:
        with pytest.raises(DBAPIError):
            run(db, "UPDATE app.users SET active=false WHERE tenant_id=app.current_tenant() AND id=:id", id=owner)
