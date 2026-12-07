"""Tenant-scoped enterprise administration, approvals, evidence and support APIs."""

import json
from datetime import date
from zoneinfo import ZoneInfo
from fastapi import Depends, Request
from ..db import one
from ..operations import guard, ADMIN
from ..security import now, fail

admin = guard(roles=ADMIN)
identity = guard()
TABLES = {"hierarchy_levels", "departments", "rosters", "expenses", "overduty_requests", "support_issues"}


def item(db, table, identifier, lock=False):
    if table not in TABLES | {"users", "media", "tickets", "leads", "sites", "customers", "assets"}:
        raise ValueError("Unsupported entity")
    row = one(
        db,
        f"SELECT * FROM app.{table} WHERE tenant_id=app.current_tenant() AND id=:id" + (" FOR UPDATE" if lock else ""),
        id=identifier,
    )
    if not row:
        fail(404, "NOT_FOUND")
    return row


def config(db, lock=False):
    return one(
        db,
        "SELECT * FROM app.enterprise_settings WHERE tenant_id=app.current_tenant()" + (" FOR UPDATE" if lock else ""),
    )


def local_today(db):
    zone = one(db, "SELECT timezone FROM control.operations_settings()")["timezone"]
    return now().astimezone(ZoneInfo(zone)).date()


def rank(db, user):
    row = one(
        db,
        "SELECT level_rank FROM app.hierarchy_levels WHERE tenant_id=app.current_tenant() AND id=:id",
        id=user["hierarchy_level_id"],
    )
    return row["level_rank"] if row else 5


def wide_approver(db, user):
    return user["role"] == "COMPANY_ADMIN" and rank(db, user) <= 2


def enterprise_admin(request: Request, db=Depends(admin)):
    if not wide_approver(db, request.state.user):
        fail(403, "HIERARCHY_ADMIN_REQUIRED")
    return db


admin = enterprise_admin


def supervisor(db, user):
    sid = user["reporting_supervisor_id"]
    if sid:
        target = item(db, "users", sid)
        if target["active"]:
            return sid
    # Legacy tenants without a reporting chain route to an active Level 1 admin.
    fallback = one(
        db,
        """SELECT u.id FROM app.users u JOIN app.hierarchy_levels l ON l.tenant_id=u.tenant_id AND l.id=u.hierarchy_level_id
        WHERE u.tenant_id=app.current_tenant() AND u.active AND u.role='COMPANY_ADMIN' AND l.level_rank=1 AND u.id<>:uid ORDER BY u.created_at,u.id LIMIT 1""",
        uid=user["id"],
    )
    if not fallback:
        fail(409, "REPORTING_SUPERVISOR_REQUIRED")
    return fallback["id"]


def owns_media(db, mid, uid, purpose, fresh=False):
    row = item(db, "media", mid)
    if row["uploaded_by"] != uid or row["purpose"] != purpose or row["state"] != "CLEAN":
        fail(404, "MEDIA_NOT_FOUND")
    if fresh and (not row["captured_at"] or abs((now() - row["captured_at"]).total_seconds()) > 180):
        fail(422, "FRESH_SELFIE_REQUIRED")
    return row


def attendance_photo(db, request, mid, purpose):
    if not mid:
        if request.state.user["require_attendance_photo"]:
            fail(422, "ATTENDANCE_PHOTO_REQUIRED")
        return
    owns_media(db, mid, request.state.user["id"], purpose, True)
    if one(
        db,
        "SELECT id FROM app.attendance WHERE tenant_id=app.current_tenant() AND (selfie_media_id=:id OR out_selfie_media_id=:id)",
        id=mid,
    ):
        fail(409, "SELFIE_ALREADY_USED")


def metadata_values(db, entity, values):
    import math

    specs = config(db)["custom_fields"].get(entity, {})
    if set(values) - set(specs):
        fail(422, "UNKNOWN_CUSTOM_FIELD")
    for key, spec in specs.items():
        val = values.get(key)
        if val is None:
            if spec.get("required"):
                fail(422, "REQUIRED_CUSTOM_FIELD")
            continue
        kind = spec["type"]
        valid = (
            kind == "text"
            and isinstance(val, str)
            and len(val) <= 2000
            or kind == "number"
            and type(val) in (int, float)
            and abs(val) <= 10**18
            and math.isfinite(val)
            or kind == "boolean"
            and type(val) is bool
            or kind == "select"
            and val in spec["options"]
        )
        if kind == "date":
            try:
                valid = isinstance(val, str) and date.fromisoformat(val).isoformat() == val
            except ValueError:
                valid = False
        if not valid:
            fail(422, "INVALID_CUSTOM_FIELD")
    if len(json.dumps(values)) > 12000:
        fail(422, "METADATA_TOO_LARGE")
    return json.dumps(values)
