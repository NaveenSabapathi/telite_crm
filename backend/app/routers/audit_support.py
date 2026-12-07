import json
from uuid import UUID
from fastapi import APIRouter, Depends, Request, Query
from ..db import one, many, run
from ..operations import command, notify
from ..security import now, fail, encrypt
from ..services import audit, rate
from ..enterprise_schemas import (
    SupportIssue,
    DirectMessage,
    PushDevice,
)

from .common import admin, config, identity, item, owns_media

router = APIRouter(prefix="/api/v1", tags=["Enterprise workforce"])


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
