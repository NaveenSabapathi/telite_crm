import json
from uuid import UUID
from fastapi import APIRouter, Depends, Request
from ..db import one, many, run
from ..operations import command, version, public
from ..security import fail
from ..services import audit
from ..enterprise_presets import PRESETS
from ..enterprise_schemas import (
    EnterpriseConfig,
    Name,
    EmployeeHierarchy,
    PhotoPolicy,
    Metadata,
)

from .common import admin, config, identity, item, metadata_values, rank, wide_approver

router = APIRouter(prefix="/api/v1", tags=["Enterprise workforce"])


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


@router.get("/metadata/{entity}/{eid}")
def read_metadata(entity: str, eid: UUID, db=Depends(admin)):
    if entity not in {"users", "tickets", "leads", "customers", "sites", "assets"}:
        fail(404, "NOT_FOUND")
    row = item(db, entity, eid)
    return {"values": row["metadata"], "version": row["version"]}
