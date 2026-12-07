from datetime import datetime, timezone
from http.cookies import SimpleCookie
from uuid import UUID
from conftest import create_tenant
from test_phase2 import bearer
from app.config import settings
from app.db import tenant_db, one


def test_persistent_root_cookie_rotation_and_logout(system):
    create_tenant(system)
    api = system["api"]
    result = api.post(
        "/api/v1/auth/login",
        json={"slug": "alpha-company", "email": "owner@example.com", "password": "Tenant-Test-Password-42"},
    )
    assert result.status_code == 200
    issued = []
    for header in result.headers.get_list("set-cookie"):
        cookies = SimpleCookie()
        cookies.load(header)
        for cookie in cookies.values():
            if cookie.key == "tenant_refresh" and cookie["max-age"] != "0":
                issued.append(cookie)
    assert len(issued) == 1
    cookie = issued[0]
    assert cookie["path"] == "/"
    assert cookie["httponly"]
    assert cookie["samesite"].lower() == "lax"
    assert int(cookie["max-age"]) == settings().refresh_token_ttl_seconds
    assert bool(cookie["secure"]) == settings().cookie_secure
    before = api.cookies.get("tenant_refresh")
    headers = {"Origin": "http://testserver", "X-CSRF-Token": api.cookies.get("tenant_csrf")}
    refreshed = api.post("/api/v1/auth/refresh", json={}, headers=headers)
    assert refreshed.status_code == 200, refreshed.text
    assert "refresh_token" not in refreshed.json()
    after = api.cookies.get("tenant_refresh")
    assert after != before
    assert api.get("/api/v1/me", headers=bearer(refreshed.json())).status_code == 200
    logout = api.post(
        "/api/v1/auth/logout", json={}, headers={**headers, "X-CSRF-Token": api.cookies.get("tenant_csrf")}
    )
    assert logout.status_code == 204
    assert not api.cookies.get("tenant_refresh")
    assert api.post("/api/v1/auth/refresh", json={}, headers=headers).status_code == 401
    assert api.get("/api/v1/me", headers=bearer(refreshed.json())).status_code == 401


def test_native_restore_rotates_and_logout_revokes_entire_family(system):
    tid, initial = create_tenant(system)
    api = system["api"]
    original = initial["refresh_token"]
    response = api.post("/api/v1/auth/refresh", json={"refresh_token": original})
    assert response.status_code == 200
    assert not response.headers.get_list("set-cookie")
    replacement = response.json()
    assert replacement["refresh_token"] != original
    old_id = UUID(original.split(".")[1])
    new_id = UUID(replacement["refresh_token"].split(".")[1])
    with tenant_db(tid, "operations") as db:
        old = one(
            db,
            "SELECT revoked_at,family_id,expires_at FROM app.auth_sessions WHERE tenant_id=app.current_tenant() AND id=:id",
            id=old_id,
        )
        new = one(
            db,
            "SELECT revoked_at,family_id,expires_at FROM app.auth_sessions WHERE tenant_id=app.current_tenant() AND id=:id",
            id=new_id,
        )
        assert old["revoked_at"] is not None and new["revoked_at"] is None
        assert old["family_id"] == new["family_id"]
        assert old["expires_at"] == new["expires_at"] > datetime.now(timezone.utc)
    assert api.post("/api/v1/auth/logout", json={"refresh_token": replacement["refresh_token"]}).status_code == 204
    assert api.post("/api/v1/auth/refresh", json={"refresh_token": replacement["refresh_token"]}).status_code == 401
    assert api.get("/api/v1/me", headers=bearer(replacement)).status_code == 401


def test_missing_and_corrupt_native_credentials_are_rejected_without_affecting_valid_session(system):
    _, valid = create_tenant(system)
    api = system["api"]
    assert api.post("/api/v1/auth/refresh", json={}).status_code == 401
    assert api.post("/api/v1/auth/refresh", json={"refresh_token": "corrupted-keystore-value"}).status_code == 401
    assert api.post("/api/v1/auth/refresh", json={"refresh_token": valid["refresh_token"]}).status_code == 200
