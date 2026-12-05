"""Android's bundled origin may call the tenant API without browser cookies."""

from app.main import create_app
from fastapi.testclient import TestClient


def test_native_origin_preflight_is_exact_and_has_no_cookie_permission():
    # No DB work is needed for CORS preflight; do not run startup role checks.
    client = TestClient(create_app())
    headers = {
        "Origin": "https://localhost",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type,idempotency-key,if-match",
    }
    response = client.options("/api/v1/attendance/punch-in", headers=headers)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "https://localhost"
    assert "access-control-allow-credentials" not in response.headers
    for origin in ["http://localhost", "https://localhost.evil.example", "https://other.example"]:
        response = client.options("/api/v1/attendance/punch-in", headers={**headers, "Origin": origin})
        assert response.status_code == 400
        assert "access-control-allow-origin" not in response.headers
    platform = TestClient(create_app(True))
    assert "access-control-allow-origin" not in platform.options("/api/v1/platform/auth/login", headers=headers).headers


def test_deletion_revokes_devices_and_clears_push_tokens(system):
    from uuid import uuid4
    from conftest import create_tenant
    from test_phase3_4 import post
    from app.db import tenant_db, one
    from app.security import encrypt
    from sqlalchemy import text

    tid, auth = create_tenant(system)
    installation = uuid4()
    with system["owner"].begin() as db:
        uid = db.execute(text("SELECT id FROM app.users WHERE tenant_id=:tid"), {"tid": tid}).scalar_one()
        db.execute(
            text(
                "INSERT INTO app.devices(tenant_id,user_id,installation_id,platform,push_token_ciphertext) VALUES(:tid,:uid,:installation,'android',:token)"
            ),
            {"tid": tid, "uid": uid, "installation": installation, "token": encrypt("test-device-registration-token")},
        )
    response = post(system["api"], auth, "/me/deletion-requests", {"password": "Tenant-Test-Password-42"})
    assert response.status_code == 202, response.text
    with tenant_db(tid, "operations") as db:
        device = one(
            db,
            "SELECT revoked_at,push_token_ciphertext FROM app.devices WHERE tenant_id=app.current_tenant() AND installation_id=:id",
            id=installation,
        )
        assert device["revoked_at"] is not None
        assert device["push_token_ciphertext"] is None
