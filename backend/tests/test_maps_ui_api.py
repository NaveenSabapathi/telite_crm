"""Map integration enforces tenant auth and caches the externally resolved address."""

import httpx
from app.db import tenant_db, one
from app import map_search
from conftest import create_tenant
from test_phase2 import bearer
from test_phase3_4 import staff, ticket_body, post


def test_enterprise_config_exposes_regional_and_permission_metadata(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    admin = api.get("/api/v1/enterprise/settings", headers=bearer(auth)).json()
    employee = api.get("/api/v1/enterprise/settings", headers=bearer(worker)).json()
    assert admin["timezone"] == "Asia/Kolkata" and admin["currency"] == "INR"
    assert admin["permissions"] == {"manage_enterprise": True, "override_expired_od": True}
    assert not employee["permissions"]["manage_enterprise"]


def test_map_search_validates_role_and_caches_result(system, monkeypatch):
    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    assert post(api, worker, "/maps/search", {"query": "Erode railway station"}).status_code == 403
    assert post(api, auth, "/maps/search", {"query": "x"}).status_code == 422
    map_search._cache.clear()
    requests = []
    original = httpx.Client

    def respond(request):
        requests.append(request)
        assert request.url.host == "nominatim.openstreetmap.org"
        assert request.headers["User-Agent"].startswith("TeliteCRM/")
        return httpx.Response(200, json=[{"lat": "11.34", "lon": "77.72", "display_name": "Erode railway station"}])

    def client(**kwargs):
        return original(transport=httpx.MockTransport(respond), **kwargs)

    # Only the geocoder client is substituted; TestClient transport remains real application HTTP.
    with monkeypatch.context() as m:
        m.setattr(map_search.httpx, "Client", client)
        first = post(api, auth, "/maps/search", {"query": "Erode railway station"})
        second = post(api, auth, "/maps/search", {"query": "Erode railway station"})
    assert first.status_code == second.status_code == 200, first.text
    assert first.json()["data"][0]["lat"] == 11.34
    assert len(requests) == 1
    map_search._cache.clear()


def test_metadata_and_work_sites_remain_tenant_scoped(system):
    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)
    response = post(api, auth, "/tickets", ticket_body(uid))
    assert response.status_code == 201
    ticket = response.json()
    other, foreign = create_tenant(system, "beta-company")
    assert api.get("/api/v1/metadata/tickets/" + ticket["id"], headers=bearer(foreign)).status_code == 404
    assert api.get("/api/v1/metadata/tickets/" + ticket["id"], headers=bearer(worker)).status_code == 403
    assert api.get("/api/v1/work-sites", headers=bearer(foreign)).json()["data"] == []
    assert len(api.get("/api/v1/work-sites", headers=bearer(worker)).json()["data"]) == 1
    with tenant_db(tid, "operations") as db:
        assert one(db, "SELECT count(*) AS n FROM app.event_logs WHERE tenant_id=app.current_tenant()")["n"] > 0


def test_contact_phone_updates_are_validated_and_preserved_when_omitted(system):
    from test_enterprise import org

    tid, auth = create_tenant(system)
    api = system["api"]
    uid, worker = staff(system, auth, tid)

    def update(body):
        current = api.get("/api/v1/users/" + uid, headers=bearer(auth)).json()
        return api.patch(
            "/api/v1/users/" + uid + "/hierarchy",
            json={"hierarchy_level_id": org(api, auth)[5], **body},
            headers={**bearer(auth), "If-Match": str(current["version"])},
        )

    assert update({"phone": "not a phone"}).status_code == 422
    response = update({"phone": "+919000000002"})
    assert response.status_code == 200, response.text
    assert update({}).status_code == 200
    assert api.get("/api/v1/users/" + uid, headers=bearer(auth)).json()["phone"] == "+919000000002"
