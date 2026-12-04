"""Tenant-scoped enterprise administration, approvals, evidence and support APIs."""

import base64
import hashlib
import io
import json
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo
from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError
from fastapi import APIRouter, Depends, Request, Query
from fastapi.responses import Response
from .db import one, many, run
from .operations import guard, ADMIN, command, version, notify, public, schedule_on_date
from .security import now, fail, encrypt
from .services import audit, rate
from .enterprise_presets import PRESETS
from .enterprise_schemas import (
    EnterpriseConfig,
    Name,
    EmployeeHierarchy,
    PhotoPolicy,
    Roster,
    Upload,
    Expense,
    Overduty,
    Approval,
    WhatsAppConfig,
    SupportIssue,
    Metadata,
    DirectMessage,
    PushDevice,
    Rotation,
)

router = APIRouter(prefix="/api/v1", tags=["Enterprise workforce"])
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


@router.get("/industry-presets")
def presets(db=Depends(identity)):
    return PRESETS


@router.get("/enterprise/settings")
def read_settings(request: Request, db=Depends(identity)):
    row = config(db)
    preset = PRESETS[row["industry"]]
    regional = one(db, "SELECT timezone,currency FROM control.operations_settings()")
    return {
        **{
            k: row[k]
            for k in (
                "id",
                "version",
                "industry",
                "custom_fields",
                "help_content",
                "overduty_approval_window_days",
                "pre_shift_minutes",
                "notify_supervisor",
            )
        },
        "permissions": {
            "manage_enterprise": wide_approver(db, request.state.user),
            "override_expired_od": request.state.user["role"] == "COMPANY_ADMIN" and rank(db, request.state.user) == 1,
        },
        "timezone": regional["timezone"],
        "currency": regional["currency"],
        "labels": {**preset["labels"], **row["labels"]},
        "modules": {**dict.fromkeys(preset["modules"], True), **row["modules"]},
    }


@router.put("/enterprise/settings")
def update_settings(body: EnterpriseConfig, request: Request, db=Depends(admin)):
    row = config(db, True)
    version(row, request)
    values = body.model_dump()
    for k in ("labels", "modules", "custom_fields", "help_content"):
        values[k] = json.dumps(values[k])
    run(
        db,
        """UPDATE app.enterprise_settings SET industry=:industry,labels=CAST(:labels AS jsonb),modules=CAST(:modules AS jsonb),
        custom_fields=CAST(:custom_fields AS jsonb),help_content=CAST(:help_content AS jsonb),overduty_approval_window_days=:overduty_approval_window_days,
        pre_shift_minutes=:pre_shift_minutes,notify_supervisor=:notify_supervisor WHERE tenant_id=app.current_tenant()""",
        **values,
    )
    audit(db, request, "ENTERPRISE_CONFIG_UPDATED", row["id"])
    return read_settings(request, db)


@router.get("/organization")
def organization(db=Depends(admin)):
    return {
        "levels": many(
            db,
            "SELECT id,name,level_rank,version FROM app.hierarchy_levels WHERE tenant_id=app.current_tenant() ORDER BY level_rank",
        ),
        "departments": many(
            db, "SELECT id,name,version FROM app.departments WHERE tenant_id=app.current_tenant() ORDER BY name"
        ),
    }


@router.patch("/hierarchy-levels/{lid}")
def rename_level(lid: UUID, body: Name, request: Request, db=Depends(admin)):
    row = item(db, "hierarchy_levels", lid, True)
    version(row, request)
    run(
        db,
        "UPDATE app.hierarchy_levels SET name=:name WHERE tenant_id=app.current_tenant() AND id=:id",
        id=lid,
        name=body.name,
    )
    audit(db, request, "HIERARCHY_RENAMED", lid)
    return public(item(db, "hierarchy_levels", lid))


@router.post("/departments", status_code=201)
def department(body: Name, request: Request, db=Depends(admin)):
    def action():
        row = one(
            db,
            "INSERT INTO app.departments(tenant_id,name) VALUES(app.current_tenant(),:name) RETURNING id,name,version",
            name=body.name,
        )
        audit(db, request, "DEPARTMENT_CREATED", row["id"])
        return dict(row)

    return command(db, request, body, action)


@router.patch("/users/{uid}/hierarchy")
def employee_hierarchy(uid: UUID, body: EmployeeHierarchy, request: Request, db=Depends(admin)):
    # Match existing employee administration lock order before serializing the graph.
    run(db, "SELECT control.lock_tenant()")
    run(
        db,
        "SELECT pg_advisory_xact_lock(hashtextextended(CAST(app.current_tenant() AS text)||:suffix,0))",
        suffix=":hierarchy",
    )
    row = item(db, "users", uid, True)
    version(row, request)
    level = item(db, "hierarchy_levels", body.hierarchy_level_id)
    if rank(db, request.state.user) != 1 and (rank(db, row) <= 2 or level["level_rank"] <= 2):
        fail(403, "LEVEL_ONE_ADMIN_REQUIRED")
    if level["level_rank"] <= 2 and row["role"] != "COMPANY_ADMIN":
        fail(422, "ADMIN_ROLE_REQUIRED")
    if body.department_id:
        item(db, "departments", body.department_id)
    if body.reporting_supervisor_id:
        parent = item(db, "users", body.reporting_supervisor_id)
        if not parent["active"] or rank(db, parent) >= level["level_rank"] or parent["id"] == uid:
            fail(422, "INVALID_REPORTING_CHAIN")
    if row["role"] == "COMPANY_ADMIN" and rank(db, row) == 1 and level["level_rank"] != 1:
        n = one(
            db,
            """SELECT count(*) AS n FROM app.users u JOIN app.hierarchy_levels l ON l.tenant_id=u.tenant_id AND l.id=u.hierarchy_level_id
            WHERE u.tenant_id=app.current_tenant() AND u.active AND u.role='COMPANY_ADMIN' AND l.level_rank=1""",
        )["n"]
        if n <= 1:
            fail(409, "LAST_LEVEL_ONE_ADMIN_PROTECTED")
    values = body.model_dump()
    values["metadata"] = metadata_values(db, "users", body.metadata)
    run(
        db,
        """UPDATE app.users SET hierarchy_level_id=:hierarchy_level_id,reporting_supervisor_id=:reporting_supervisor_id,
        department_id=:department_id,require_attendance_photo=:require_attendance_photo,metadata=CAST(:metadata AS jsonb),
        phone=CASE WHEN :phone_set THEN :phone ELSE phone END
        WHERE tenant_id=app.current_tenant() AND id=:id""",
        id=uid,
        phone_set="phone" in body.model_fields_set,
        **values,
    )
    audit(db, request, "EMPLOYEE_HIERARCHY_UPDATED", uid)
    return {"id": uid, "version": row["version"] + 1}


@router.post("/users/attendance-photo-policy")
def photo_policy(body: PhotoPolicy, request: Request, db=Depends(admin)):
    def action():
        if body.department_id:
            item(db, "departments", body.department_id)
        if body.hierarchy_level_id:
            item(db, "hierarchy_levels", body.hierarchy_level_id)
        rows = many(
            db,
            """UPDATE app.users SET require_attendance_photo=:required WHERE tenant_id=app.current_tenant()
            AND (CAST(:dep AS uuid) IS NULL OR department_id=:dep) AND (CAST(:level AS uuid) IS NULL OR hierarchy_level_id=:level) RETURNING id""",
            required=body.required,
            dep=body.department_id,
            level=body.hierarchy_level_id,
        )
        audit(db, request, "BULK_SELFIE_POLICY_UPDATED", changes={"count": len(rows), "required": body.required})
        return {"updated": len(rows)}

    return command(db, request, body, action)


@router.get("/rosters")
def rosters(request: Request, db=Depends(identity)):
    return {
        "data": many(
            db,
            """SELECT id,user_id,starts_on,ends_on,cycle_days,shift_ids,version,active FROM app.rosters
        WHERE tenant_id=app.current_tenant() AND (:admin OR user_id=:uid) ORDER BY starts_on DESC LIMIT 100""",
            admin=request.state.user["role"] == "COMPANY_ADMIN",
            uid=request.state.user["id"],
        )
    }


@router.post("/rosters", status_code=201)
def create_roster(body: Roster, request: Request, db=Depends(admin)):
    def action():
        item(db, "users", body.user_id, True)
        for sid in set(body.shift_ids) - {None}:
            if not one(db, "SELECT id FROM app.shifts WHERE tenant_id=app.current_tenant() AND id=:id", id=sid):
                fail(404, "SHIFT_NOT_FOUND")
        if one(
            db,
            """SELECT id FROM app.rosters WHERE tenant_id=app.current_tenant() AND active AND user_id=:uid AND starts_on<=:end AND ends_on>=:start""",
            uid=body.user_id,
            start=body.starts_on,
            end=body.ends_on,
        ):
            fail(409, "OVERLAPPING_ROSTER")
        row = one(
            db,
            """INSERT INTO app.rosters(tenant_id,user_id,starts_on,ends_on,cycle_days,shift_ids)
            VALUES(app.current_tenant(),:user_id,:starts_on,:ends_on,:cycle_days,:shift_ids) RETURNING *""",
            **body.model_dump(),
        )
        audit(db, request, "ROSTER_CREATED", row["id"])
        return public(row)

    return command(db, request, body, action)


@router.delete("/rosters/{rid}", status_code=204)
def cancel_roster(rid: UUID, request: Request, db=Depends(admin)):
    row = item(db, "rosters", rid, True)
    version(row, request)
    today = local_today(db)
    if row["starts_on"] <= today:
        fail(409, "STARTED_ROSTER_IMMUTABLE")
    run(db, "UPDATE app.rosters SET active=false WHERE tenant_id=app.current_tenant() AND id=:id", id=rid)
    audit(db, request, "ROSTER_CANCELLED", rid)


@router.post("/workforce/media", status_code=201)
def upload(body: Upload, request: Request, db=Depends(identity)):
    rate(request, "evidence", str(request.state.user["id"]))

    def action():
        if body.captured_at > now() + timedelta(seconds=30) or (
            body.purpose.startswith("ATTENDANCE") and abs((now() - body.captured_at).total_seconds()) > 180
        ):
            fail(422, "FRESH_SELFIE_REQUIRED")
        try:
            data = base64.b64decode(body.image_base64, validate=True)
            with Image.open(io.BytesIO(data)) as picture:
                if (
                    picture.format not in ("PNG", "JPEG")
                    or picture.width * picture.height > 4000000
                    or min(picture.size) < 32
                ):
                    raise ValueError("Invalid image")
                picture.load()
                picture = ImageOps.exif_transpose(picture).convert("RGB")
                picture.thumbnail((1024, 1024))
                if body.purpose.startswith("ATTENDANCE"):
                    stamp = now().isoformat(timespec="seconds")
                    draw = ImageDraw.Draw(picture)
                    draw.rectangle((0, max(0, picture.height - 22), picture.width, picture.height), fill="black")
                    draw.text((4, max(0, picture.height - 18)), stamp, fill="white")
                output = io.BytesIO()
                picture.save(output, "JPEG", quality=75)
                data = output.getvalue()
        except (ValueError, UnidentifiedImageError, OSError, Image.DecompressionBombError):
            fail(422, "INVALID_IMAGE")
        if len(data) > 100000:
            fail(413, "IMAGE_TOO_LARGE")
        run(db, "SELECT control.reserve_evidence(:size)", size=len(data))
        mid = uuid4()
        run(
            db,
            """INSERT INTO app.media(tenant_id,id,uploaded_by,object_key,content_type,bytes,sha256,state,purpose,inline_data,captured_at)
            VALUES(app.current_tenant(),:id,:uid,:key,'image/jpeg',:size,:hash,'CLEAN',:purpose,:data,:captured)""",
            id=mid,
            uid=request.state.user["id"],
            key=f"{request.state.tenant_id}/workforce/{mid}",
            size=len(data),
            hash=hashlib.sha256(data).hexdigest(),
            purpose=body.purpose,
            data=data,
            captured=body.captured_at,
        )
        audit(db, request, "WORKFORCE_EVIDENCE_UPLOADED", mid, {"purpose": body.purpose})
        return {"id": mid, "captured_at": body.captured_at}

    return command(db, request, body, action)


@router.get("/workforce/media/{mid}")
def media(mid: UUID, request: Request, db=Depends(identity)):
    row = item(db, "media", mid)
    allowed = row["uploaded_by"] == request.state.user["id"] or request.state.user["role"] == "COMPANY_ADMIN"
    if not allowed:
        allowed = bool(
            one(
                db,
                """SELECT id FROM app.expenses WHERE tenant_id=app.current_tenant() AND receipt_media_id=:mid AND supervisor_id=:uid""",
                mid=mid,
                uid=request.state.user["id"],
            )
        )
    if (
        not allowed
        or row["purpose"] not in ("ATTENDANCE_IN", "ATTENDANCE_OUT", "RECEIPT", "SUPPORT")
        or row["state"] != "CLEAN"
    ):
        fail(404, "NOT_FOUND")
    return Response(
        bytes(row["inline_data"]),
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store", "Content-Disposition": 'inline; filename="evidence.jpg"'},
    )


def linked_entities(db, body, request):
    for field, table in [("ticket_id", "tickets"), ("lead_id", "leads"), ("site_id", "sites")]:
        identifier = getattr(body, field, None)
        if identifier:
            row = item(db, table, identifier)
            if (
                table in ("tickets", "leads")
                and request.state.user["role"] != "COMPANY_ADMIN"
                and row["assigned_to"] != request.state.user["id"]
            ):
                fail(404, "NOT_FOUND")


@router.get("/expenses")
def expenses(request: Request, db=Depends(identity)):
    return {
        "data": many(
            db,
            """SELECT e.*,u.display_name FROM app.expenses e JOIN app.users u ON u.tenant_id=e.tenant_id AND u.id=e.user_id
        WHERE e.tenant_id=app.current_tenant() AND (:wide OR e.user_id=:uid OR e.supervisor_id=:uid)
        ORDER BY e.expense_date DESC,e.id LIMIT 100""",
            wide=wide_approver(db, request.state.user),
            uid=request.state.user["id"],
        )
    }


@router.post("/expenses", status_code=201)
def expense(body: Expense, request: Request, db=Depends(identity)):
    def action():
        if body.expense_date > local_today(db):
            fail(422, "FUTURE_EXPENSE_DATE")
        linked_entities(db, body, request)
        if body.receipt_media_id:
            owns_media(db, body.receipt_media_id, request.state.user["id"], "RECEIPT")
        sid = supervisor(db, request.state.user)
        row = one(
            db,
            """INSERT INTO app.expenses(tenant_id,user_id,supervisor_id,category,amount,currency,expense_date,ticket_id,lead_id,site_id,notes,receipt_media_id)
            VALUES(app.current_tenant(),:uid,:sid,:category,:amount,(SELECT currency FROM control.operations_settings()),:expense_date,:ticket_id,:lead_id,:site_id,:notes,:receipt_media_id) RETURNING *""",
            uid=request.state.user["id"],
            sid=sid,
            **body.model_dump(),
        )
        audit(db, request, "EXPENSE_SUBMITTED", row["id"])
        notify(db, sid, "EXPENSE_APPROVAL_REQUIRED", row["id"], f"expense:{row['id']}")
        return public(row)

    return command(db, request, body, action)


def od_expired(db, duty_date):
    return local_today(db) > duty_date + timedelta(days=config(db)["overduty_approval_window_days"])


@router.get("/overduty")
def overduties(request: Request, db=Depends(identity)):
    return {
        "data": many(
            db,
            """SELECT e.*,u.display_name FROM app.overduty_requests e JOIN app.users u ON u.tenant_id=e.tenant_id AND u.id=e.user_id
        WHERE e.tenant_id=app.current_tenant() AND (:wide OR e.user_id=:uid OR e.supervisor_id=:uid)
        ORDER BY e.duty_date DESC,e.id LIMIT 100""",
            wide=wide_approver(db, request.state.user),
            uid=request.state.user["id"],
        )
    }


@router.post("/overduty", status_code=201)
def overduty(body: Overduty, request: Request, db=Depends(identity)):
    def action():
        zone = ZoneInfo(one(db, "SELECT timezone FROM control.operations_settings()")["timezone"])
        if (
            body.duty_date > local_today(db)
            or body.ends_at > now()
            or body.starts_at.astimezone(zone).date() != body.duty_date
        ):
            fail(422, "INVALID_DUTY_DATE")
        if od_expired(db, body.duty_date) and not (
            request.state.user["role"] == "COMPANY_ADMIN" and rank(db, request.state.user) == 1
        ):
            fail(409, "OD_WINDOW_EXPIRED")
        linked_entities(db, body, request)
        item(db, "users", request.state.user["id"], True)
        if one(
            db,
            """SELECT id FROM app.overduty_requests WHERE tenant_id=app.current_tenant() AND user_id=:uid AND status<>'REJECTED'
            AND starts_at<:end AND ends_at>:start""",
            uid=request.state.user["id"],
            start=body.starts_at,
            end=body.ends_at,
        ):
            fail(409, "OVERLAPPING_OVERDUTY")
        sid = supervisor(db, request.state.user)
        row = one(
            db,
            """INSERT INTO app.overduty_requests(tenant_id,user_id,supervisor_id,duty_date,starts_at,ends_at,reason,ticket_id,site_id)
            VALUES(app.current_tenant(),:uid,:sid,:duty_date,:starts_at,:ends_at,:reason,:ticket_id,:site_id) RETURNING *""",
            uid=request.state.user["id"],
            sid=sid,
            **body.model_dump(),
        )
        audit(db, request, "OVERDUTY_SUBMITTED", row["id"])
        notify(db, sid, "OD_APPROVAL_REQUIRED", row["id"], f"od:{row['id']}")
        return public(row)

    return command(db, request, body, action)


@router.get("/team-approvals")
def approvals(request: Request, db=Depends(identity)):
    result = {}
    for name in ("expenses", "overduty_requests", "leave_requests"):
        result[name] = many(
            db,
            f"""SELECT r.*,u.display_name FROM app.{name} r JOIN app.users u ON u.tenant_id=r.tenant_id AND u.id=r.user_id
            WHERE r.tenant_id=app.current_tenant() AND r.user_id<>:uid AND r.status='PENDING'
            AND (:wide OR r.supervisor_id=:uid) ORDER BY r.created_at LIMIT 100""",
            uid=request.state.user["id"],
            wide=wide_approver(db, request.state.user),
        )
    return result


@router.post("/team-approvals/{kind}/{rid}/decision")
def approve(kind: str, rid: UUID, body: Approval, request: Request, db=Depends(identity)):
    table = {"expense": "expenses", "overduty": "overduty_requests"}.get(kind)
    if not table:
        fail(404, "NOT_FOUND")
    row = item(db, table, rid, True)

    def action():
        version(row, request)
        uid = request.state.user["id"]
        if row["user_id"] == uid:
            fail(403, "SELF_APPROVAL_FORBIDDEN")
        if row["supervisor_id"] != uid and not wide_approver(db, request.state.user):
            fail(404, "NOT_FOUND")
        if row["status"] not in ("PENDING", "EXPIRED"):
            fail(409, "ALREADY_REVIEWED")
        if table == "overduty_requests":
            if body.decision == "PARTIAL" or body.approved_amount is not None:
                fail(422, "INVALID_OD_DECISION")
            if od_expired(db, row["duty_date"]) and not (
                body.override_expired
                and request.state.user["role"] == "COMPANY_ADMIN"
                and rank(db, request.state.user) == 1
            ):
                fail(409, "OD_WINDOW_EXPIRED")
        else:
            if body.override_expired:
                fail(422, "INVALID_EXPENSE_OVERRIDE")
            amount = (
                row["amount"]
                if body.decision == "APPROVED"
                else Decimal(0)
                if body.decision == "REJECTED"
                else body.approved_amount
            )
            if (
                amount is None
                or not 0 <= amount <= row["amount"]
                or body.decision == "PARTIAL"
                and not 0 < amount < row["amount"]
            ):
                fail(422, "INVALID_APPROVED_AMOUNT")
            if body.decision != "PARTIAL" and body.approved_amount is not None and body.approved_amount != amount:
                fail(422, "INVALID_APPROVED_AMOUNT")
            run(
                db,
                "UPDATE app.expenses SET approved_amount=:amount WHERE tenant_id=app.current_tenant() AND id=:id",
                id=rid,
                amount=amount,
            )
        run(
            db,
            f"UPDATE app.{table} SET status=:status,reviewed_by=:uid,reviewed_at=now(),decision_reason=:reason WHERE tenant_id=app.current_tenant() AND id=:id",
            status=body.decision,
            uid=uid,
            reason=body.reason,
            id=rid,
        )
        audit(
            db,
            request,
            kind.upper() + "_DECIDED",
            rid,
            {"decision": body.decision, "reason": body.reason, "override_expired": body.override_expired},
        )
        notify(db, row["user_id"], kind.upper() + "_" + body.decision, rid, f"{kind}:{rid}:decision")
        return public(item(db, table, rid))

    return command(db, request, body, action)


@router.get("/expenses/reimbursements")
def reimbursement(month: str = Query(pattern=r"^20\d{2}-(0[1-9]|1[0-2])$"), db=Depends(admin)):
    return {
        "month": month,
        "data": many(
            db,
            """SELECT u.id,u.display_name,e.currency,sum(e.amount) AS requested,
        COALESCE(sum(e.approved_amount) FILTER(WHERE e.status IN ('APPROVED','PARTIAL')),0) AS approved,
        count(*) FILTER(WHERE e.status='PENDING') AS pending FROM app.expenses e JOIN app.users u ON u.tenant_id=e.tenant_id AND u.id=e.user_id
        WHERE e.tenant_id=app.current_tenant() AND to_char(e.expense_date,'YYYY-MM')=:month GROUP BY u.id,u.display_name,e.currency ORDER BY u.display_name""",
            month=month,
        ),
    }


@router.get("/event-logs")
def events(
    action: str = Query(default="", max_length=100),
    actor_id: UUID | None = None,
    entity_id: UUID | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db=Depends(admin),
):
    return {
        "data": many(
            db,
            """SELECT id,actor_id,action,entity_type,entity_id,occurred_at,ip_address,device_metadata,details FROM app.event_logs
        WHERE tenant_id=app.current_tenant() AND (:action='' OR action ILIKE :search)
        AND (CAST(:actor AS uuid) IS NULL OR actor_id=:actor) AND (CAST(:entity AS uuid) IS NULL OR entity_id=:entity)
        ORDER BY occurred_at DESC,id LIMIT :limit OFFSET :offset""",
            action=action,
            search="%" + action + "%",
            actor=actor_id,
            entity=entity_id,
            limit=limit,
            offset=offset,
        )
    }


@router.patch("/metadata/{entity}/{eid}")
def metadata(entity: str, eid: UUID, body: Metadata, request: Request, db=Depends(admin)):
    if entity not in {"users", "tickets", "leads", "customers", "sites", "assets"}:
        fail(404, "NOT_FOUND")
    row = item(db, entity, eid, True)
    version(row, request)
    data = metadata_values(db, entity, body.values)
    run(
        db,
        f"UPDATE app.{entity} SET metadata=CAST(:data AS jsonb) WHERE tenant_id=app.current_tenant() AND id=:id",
        id=eid,
        data=data,
    )
    audit(db, request, "CUSTOM_FIELDS_UPDATED", eid, {"entity": entity})
    return {"metadata": body.values, "version": row["version"] + 1}


@router.get("/help")
def help_directory(request: Request, db=Depends(identity)):
    return {
        "contacts": many(
            db,
            """SELECT DISTINCT u.id,u.display_name,u.email,u.phone,u.role,d.name AS department FROM app.users u
        LEFT JOIN app.departments d ON d.tenant_id=u.tenant_id AND d.id=u.department_id
        WHERE u.tenant_id=app.current_tenant() AND u.active AND (u.role='COMPANY_ADMIN' OR u.id=:sid OR lower(d.name) IN ('hr','human resources')) ORDER BY u.display_name""",
            sid=request.state.user["reporting_supervisor_id"],
        ),
        "content": config(db)["help_content"],
    }


@router.post("/support/issues", status_code=201)
def support(body: SupportIssue, request: Request, db=Depends(identity)):
    rate(request, "support-issue", str(request.state.user["id"]))

    def action():
        if body.screenshot_media_id:
            owns_media(db, body.screenshot_media_id, request.state.user["id"], "SUPPORT")
        diagnostics = {
            "route": body.route.split("?")[0].split("#")[0],
            "app_version": body.app_version,
            "platform": body.platform,
            "tenant_id": str(request.state.tenant_id),
            "user_id": str(request.state.user["id"]),
            "user_name": request.state.user["display_name"],
            "timestamp": now().isoformat(),
            "request_id": str(request.state.request_id),
        }
        row = one(
            db,
            """INSERT INTO app.support_issues(tenant_id,user_id,category,description,diagnostics,screenshot_media_id,contact_number)
            VALUES(app.current_tenant(),:uid,:category,:description,CAST(:diagnostics AS jsonb),:screenshot_media_id,:contact_number) RETURNING id""",
            uid=request.state.user["id"],
            category=body.category,
            description=body.description,
            diagnostics=json.dumps(diagnostics),
            screenshot_media_id=body.screenshot_media_id,
            contact_number=body.contact_number,
        )
        run(
            db,
            """INSERT INTO app.enterprise_jobs(tenant_id,kind,dedupe_key,payload)
            VALUES(app.current_tenant(),'SUPPORT_EMAIL',:key,CAST(:payload AS jsonb))""",
            key=f"support:{row['id']}",
            payload=json.dumps({"issue_id": str(row["id"])}),
        )
        audit(db, request, "SUPPORT_ISSUE_REPORTED", row["id"])
        return {"id": row["id"], "email_status": "QUEUED"}

    return command(db, request, body, action)


@router.get("/whatsapp/settings")
def whatsapp_settings(db=Depends(admin)):
    row = config(db)
    return {
        "phone_number_id": row["whatsapp_phone_number_id"],
        "token_configured": bool(row["whatsapp_token_ciphertext"]),
        "recipient_admin_phones": row["recipient_admin_phones"],
        "daily_report_time": row["daily_report_time"],
        "enabled": row["whatsapp_enabled"],
        "template_name": row["whatsapp_template_name"],
        "template_language": row["whatsapp_template_language"],
        "version": row["version"],
    }


@router.put("/whatsapp/settings")
def update_whatsapp(body: WhatsAppConfig, request: Request, db=Depends(admin)):
    row = config(db, True)
    version(row, request)
    cipher = encrypt(body.access_token) if body.access_token else row["whatsapp_token_ciphertext"]
    if body.enabled and not cipher:
        fail(422, "WHATSAPP_TOKEN_REQUIRED")
    run(
        db,
        """UPDATE app.enterprise_settings SET whatsapp_phone_number_id=:pid,whatsapp_token_ciphertext=:token,
        recipient_admin_phones=CAST(:phones AS jsonb),daily_report_time=:time,whatsapp_enabled=:enabled,whatsapp_template_name=:template,whatsapp_template_language=:language WHERE tenant_id=app.current_tenant()""",
        template=body.template_name,
        language=body.template_language,
        pid=body.phone_number_id,
        token=cipher,
        phones=json.dumps(body.recipient_admin_phones),
        time=body.daily_report_time,
        enabled=body.enabled,
    )
    audit(db, request, "WHATSAPP_CONFIG_UPDATED", row["id"])
    return whatsapp_settings(db)


@router.post("/whatsapp/test-report")
def test_whatsapp(request: Request, db=Depends(admin)):
    from .enterprise_worker import daily_summary, send_whatsapp, DeliveryError

    rate(request, "whatsapp-test", str(request.state.user["id"]))
    cfg = config(db)
    if not cfg["whatsapp_token_ciphertext"] or not cfg["whatsapp_phone_number_id"] or not cfg["recipient_admin_phones"]:
        fail(422, "WHATSAPP_NOT_CONFIGURED")
    # Explicit user action is the only synchronous send; scheduled sends use durable jobs.
    results = []
    for phone in cfg["recipient_admin_phones"]:
        try:
            send_whatsapp(cfg, phone, daily_summary(db, local_today(db)))
            results.append({"phone": phone, "status": "SENT"})
        except DeliveryError as exc:
            results.append({"phone": phone, "status": "FAILED", "error": exc.code})
    audit(db, request, "WHATSAPP_TEST_REPORT", changes={"sent": sum(r["status"] == "SENT" for r in results)})
    return {"results": results}


@router.get("/messages")
def messages(
    peer_id: UUID,
    request: Request,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db=Depends(identity),
):
    return {
        "data": many(
            db,
            """SELECT id,sender_id,recipient_id,body,created_at FROM app.direct_messages
        WHERE tenant_id=app.current_tenant() AND ((sender_id=:uid AND recipient_id=:peer) OR (sender_id=:peer AND recipient_id=:uid))
        ORDER BY created_at DESC,id LIMIT :limit OFFSET :offset""",
            uid=request.state.user["id"],
            peer=peer_id,
            limit=limit,
            offset=offset,
        )
    }


@router.post("/messages", status_code=201)
def send_message(body: DirectMessage, request: Request, db=Depends(identity)):
    rate(request, "direct-message", str(request.state.user["id"]))

    def action():
        recipient = item(db, "users", body.recipient_id)
        if not recipient["active"] or recipient["id"] == request.state.user["id"]:
            fail(422, "INVALID_RECIPIENT")
        row = one(
            db,
            """INSERT INTO app.direct_messages(tenant_id,sender_id,recipient_id,body)
            VALUES(app.current_tenant(),:sender,:recipient,:body) RETURNING id,created_at""",
            sender=request.state.user["id"],
            recipient=body.recipient_id,
            body=body.body,
        )
        notify(db, body.recipient_id, "DIRECT_MESSAGE", row["id"], f"message:{row['id']}")
        audit(db, request, "MESSAGE_SENT", row["id"])
        return dict(row)

    return command(db, request, body, action)


@router.put("/me/push-device")
def push_device(body: PushDevice, request: Request, db=Depends(identity)):
    rate(request, "push-device", str(request.state.user["id"]))
    row = one(
        db,
        """INSERT INTO app.devices(tenant_id,user_id,installation_id,platform,push_token_ciphertext,last_seen_at)
        VALUES(app.current_tenant(),:uid,:installation,'android',:token,now())
        ON CONFLICT(tenant_id,installation_id) DO UPDATE SET push_token_ciphertext=:token,last_seen_at=now()
        WHERE devices.user_id=:uid AND devices.revoked_at IS NULL RETURNING id""",
        uid=request.state.user["id"],
        installation=body.installation_id,
        token=encrypt(body.token) if body.token else None,
    )
    if not row:
        fail(403, "DEVICE_NOT_OWNED")
    audit(db, request, "PUSH_DEVICE_UPDATED", row["id"])
    return {"id": row["id"], "registered": body.token is not None}


@router.get("/me/shift-calendar")
def shift_calendar(request: Request, date_from: date | None = None, date_to: date | None = None, db=Depends(identity)):
    start = date_from or local_today(db)
    end = date_to or start + timedelta(days=14)
    if end < start or (end - start).days > 62:
        fail(422, "INVALID_CALENDAR_RANGE")
    cfg = config(db)
    result = []
    day = start
    while day <= end:
        branch, shift, _, scheduled_start, scheduled_end = schedule_on_date(db, request.state.user, day)
        holiday = one(
            db,
            "SELECT id FROM app.holidays WHERE tenant_id=app.current_tenant() AND branch_id=:bid AND holiday_date=:day",
            bid=branch["id"],
            day=day,
        )
        workday = bool(shift and day.isoweekday() in shift["weekdays"] and not holiday)
        leave = workday and one(
            db,
            """SELECT id FROM app.leave_requests WHERE tenant_id=app.current_tenant() AND user_id=:uid AND status='APPROVED'
            AND starts_at<:end AND ends_at>:start""",
            uid=request.state.user["id"],
            start=scheduled_start,
            end=scheduled_end,
        )
        result.append(
            {
                "date": day,
                "shift_id": shift["id"] if shift else None,
                "scheduled_start": scheduled_start,
                "scheduled_end": scheduled_end,
                "workday": workday,
                "on_leave": bool(leave),
                "grace_minutes": shift["grace_minutes"] if shift else 0,
            }
        )
        day += timedelta(days=1)
    return {
        "data": result,
        "pre_shift_minutes": cfg["pre_shift_minutes"],
        "require_attendance_photo": request.state.user["require_attendance_photo"],
    }


@router.get("/enterprise/delivery-jobs")
def delivery_jobs(limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0), db=Depends(admin)):
    return {
        "data": many(
            db,
            """SELECT id,kind,attempts,available_at,delivered_at,last_error_code,created_at,
        CASE WHEN delivered_at IS NOT NULL THEN 'DELIVERED' WHEN attempts>=8 THEN 'FAILED' ELSE 'QUEUED' END AS status
        FROM app.enterprise_jobs WHERE tenant_id=app.current_tenant() ORDER BY created_at DESC,id LIMIT :limit OFFSET :offset""",
            limit=limit,
            offset=offset,
        )
    }


@router.post("/rosters/rotation", status_code=201)
def rotation(body: Rotation, request: Request, db=Depends(admin)):
    count = (body.ends_on - body.starts_on).days + 1
    shifts = []
    for index in range(count):
        day = body.starts_on + timedelta(days=index)
        if body.mode == "MONTHLY":
            segment = (day.year - body.starts_on.year) * 12 + day.month - body.starts_on.month
        else:
            segment = index // (7 if body.mode == "WEEKLY" else 14)
        shifts.append(body.shifts[segment % len(body.shifts)])
    return create_roster(
        Roster(
            user_id=body.user_id, starts_on=body.starts_on, ends_on=body.ends_on, cycle_days=count, shift_ids=shifts
        ),
        request,
        db,
    )


@router.get("/work-sites")
def work_sites(request: Request, limit: int = Query(1000, ge=1, le=1000), db=Depends(identity)):
    return {
        "data": many(
            db,
            """SELECT s.id,s.name,s.address FROM app.sites s WHERE s.tenant_id=app.current_tenant()
        AND (:admin OR EXISTS(SELECT 1 FROM app.tickets t WHERE t.tenant_id=s.tenant_id AND t.site_id=s.id AND t.assigned_to=:uid)
        OR EXISTS(SELECT 1 FROM app.leads l WHERE l.tenant_id=s.tenant_id AND l.site_id=s.id AND l.assigned_to=:uid))
        ORDER BY s.name,s.id LIMIT :limit""",
            admin=request.state.user["role"] == "COMPANY_ADMIN",
            uid=request.state.user["id"],
            limit=limit,
        )
    }


@router.get("/metadata/{entity}/{eid}")
def read_metadata(entity: str, eid: UUID, db=Depends(admin)):
    if entity not in {"users", "tickets", "leads", "customers", "sites", "assets"}:
        fail(404, "NOT_FOUND")
    row = item(db, entity, eid)
    return {"values": row["metadata"], "version": row["version"]}
