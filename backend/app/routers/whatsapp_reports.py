import json
from fastapi import APIRouter, Depends, Request, Query
from ..db import many, run
from ..operations import version
from ..security import fail, encrypt
from ..services import audit, rate
from ..enterprise_schemas import (
    WhatsAppConfig,
)

from .common import admin, config, local_today

router = APIRouter(prefix="/api/v1", tags=["Enterprise workforce"])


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
    from ..enterprise_worker import daily_summary, send_whatsapp, DeliveryError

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
