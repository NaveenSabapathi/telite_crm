"""Durable per-tenant scheduled jobs, bounded retries and provider-safe errors."""

import json
from datetime import timedelta
import re
import smtplib
import ssl
from email.message import EmailMessage
from html import escape
from zoneinfo import ZoneInfo
import httpx
from .config import settings
from .db import one, many, run, TenantSession
from .security import now, decrypt
from cryptography.fernet import InvalidToken
from .enterprise import config, local_today
from .enterprise_reports import attendance_data


class DeliveryError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def daily_summary(db, day):
    data = attendance_data(db, day, day)
    rows = data["daily"]
    field = one(
        db,
        """SELECT count(*) AS n FROM app.attendance WHERE tenant_id=app.current_tenant() AND shift_date=:day AND work_mode='FIELD' AND status<>'REVIEW'""",
        day=day,
    )["n"]
    return {
        "tenant": data["tenant"],
        "date": day.isoformat(),
        "total_staff": len(data["summary"]),
        "present": sum(r["present"] for r in rows),
        "late": sum(r["late"] for r in rows),
        "field_site": field,
        "on_leave": sum(r["leaves"] for r in rows),
        "absent": sum(r["absent"] for r in rows),
        "overduty_hours": round(sum(r["overduty_hours"] for r in rows), 2),
    }


def send_whatsapp(cfg, phone, summary, client=None):
    version = settings().meta_graph_version
    if not re.fullmatch(r"v\d{2}\.0", version):
        raise DeliveryError("INVALID_GRAPH_VERSION")
    if not re.fullmatch(r"\d{1,30}", cfg["whatsapp_phone_number_id"]):
        raise DeliveryError("INVALID_PHONE_NUMBER_ID")
    if not re.fullmatch(r"[1-9]\d{7,14}", phone):
        raise DeliveryError("INVALID_RECIPIENT_PHONE")
    try:
        token = decrypt(cfg["whatsapp_token_ciphertext"])
    except (InvalidToken, ValueError, TypeError):
        raise DeliveryError("WHATSAPP_TOKEN_UNREADABLE") from None
    # Approved template allows business-initiated reports outside the service window.
    ordered = ["tenant", "date", "total_staff", "present", "late", "field_site", "on_leave", "absent", "overduty_hours"]
    payload = {
        "messaging_product": "whatsapp",
        "to": phone,
        "type": "template",
        "template": {
            "name": cfg["whatsapp_template_name"],
            "language": {"code": cfg["whatsapp_template_language"]},
            "components": [
                {"type": "body", "parameters": [{"type": "text", "text": str(summary[k])} for k in ordered]}
            ],
        },
    }
    try:

        def send(c):
            return c.post(
                f"https://graph.facebook.com/{version}/{cfg['whatsapp_phone_number_id']}/messages",
                headers={"Authorization": "Bearer " + token},
                json=payload,
            )

        if client:
            response = send(client)
        else:
            with httpx.Client(timeout=20, follow_redirects=False) as c:
                response = send(c)
        if not response.is_success:
            try:
                code = response.json().get("error", {}).get("code")
            except (ValueError, AttributeError):
                code = None
            raise DeliveryError(f"META_{code}" if isinstance(code, int) else f"META_HTTP_{response.status_code}")
        result = response.json()
        if not result.get("messages") or not result["messages"][0].get("id"):
            raise DeliveryError("META_INVALID_RESPONSE")
        return result["messages"][0]["id"]
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise DeliveryError("META_DELIVERY_FAILED") from None


def support_message(issue, screenshot=None):
    cfg = settings()
    message = EmailMessage()
    message["From"] = cfg.smtp_from_address
    message["To"] = "contact@telitesystems.com"
    message["Subject"] = f"Telite CRM support [{issue['category']}] {issue['id']}"
    diagnostics = issue["diagnostics"]
    payload = {
        **diagnostics,
        "issue_id": str(issue["id"]),
        "category": issue["category"],
        "description": issue["description"],
        "contact_number": issue["contact_number"],
    }
    text = json.dumps(payload, indent=2, ensure_ascii=False)
    message.set_content(text)
    message.add_alternative("<h1>Telite CRM Support</h1><pre>" + escape(text) + "</pre>", subtype="html")
    message.add_attachment(text.encode(), maintype="application", subtype="json", filename="diagnostics.json")
    if screenshot:
        message.add_attachment(screenshot, maintype="image", subtype="jpeg", filename="screenshot.jpg")
    return message


def send_support(issue, screenshot=None):
    cfg = settings()
    if not cfg.smtp_host or not cfg.smtp_from_address:
        raise DeliveryError("SMTP_NOT_CONFIGURED")
    with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=20) as smtp:
        smtp.ehlo()
        if cfg.smtp_starttls:
            smtp.starttls(context=ssl.create_default_context())
            smtp.ehlo()
        if cfg.smtp_username:
            smtp.login(cfg.smtp_username, cfg.smtp_password)
        smtp.send_message(support_message(issue, screenshot))


def queue_jobs(db):
    cfg = config(db)
    day = local_today(db)
    run(
        db,
        """UPDATE app.overduty_requests SET status='EXPIRED' WHERE tenant_id=app.current_tenant() AND status='PENDING'
        AND duty_date+CAST(:days AS integer)<:day""",
        days=cfg["overduty_approval_window_days"],
        day=day,
    )
    zone = ZoneInfo(one(db, "SELECT timezone FROM control.operations_settings()")["timezone"])
    local = now().astimezone(zone)
    from .reporting import flags

    if settings().fcm_service_account_file:
        for entry in many(
            db,
            """SELECT n.id AS notification_id,d.id AS device_id FROM app.notifications n
            JOIN app.devices d ON d.tenant_id=n.tenant_id AND d.user_id=n.user_id
            JOIN app.users u ON u.tenant_id=n.tenant_id AND u.id=n.user_id
            WHERE n.tenant_id=app.current_tenant() AND n.created_at>now()-interval '1 hour'
            AND n.read_at IS NULL AND u.active AND NOT u.must_reset_password AND d.revoked_at IS NULL
            AND d.platform='android' AND d.push_token_ciphertext IS NOT NULL
            AND NOT EXISTS(SELECT 1 FROM app.enterprise_jobs j WHERE j.tenant_id=n.tenant_id AND j.dedupe_key='push-'||n.id::text||'-'||d.id::text) LIMIT 1000""",
        ):
            run(
                db,
                """INSERT INTO app.enterprise_jobs(tenant_id,kind,dedupe_key,payload)
                VALUES(app.current_tenant(),'PUSH_NOTIFICATION',:key,CAST(:payload AS jsonb)) ON CONFLICT(tenant_id,dedupe_key) DO NOTHING""",
                key=f"push-{entry['notification_id']}-{entry['device_id']}",
                payload=json.dumps({k: str(v) for k, v in entry.items()}),
            )
    if (
        cfg["whatsapp_enabled"]
        and flags(db).get("attendance_gps")
        and local.time().replace(tzinfo=None) >= cfg["daily_report_time"]
    ):
        summary = daily_summary(db, day)
        for phone in cfg["recipient_admin_phones"]:
            payload = json.dumps({"phone": phone, "summary": summary})
            run(
                db,
                """INSERT INTO app.enterprise_jobs(tenant_id,kind,dedupe_key,payload)
                VALUES(app.current_tenant(),'WHATSAPP_REPORT',:key,CAST(:payload AS jsonb)) ON CONFLICT(tenant_id,dedupe_key) DO NOTHING""",
                key=f"whatsapp:{day}:{phone}",
                payload=payload,
            )


def deliver_jobs(db, whatsapp_sender=send_whatsapp, support_sender=send_support, push_sender=None):
    count = 0
    # Lock per-recipient jobs. At-least-once external delivery is explicit; a process
    # crash after provider acceptance but before commit can repeat a message.
    for job in many(
        db,
        """SELECT * FROM app.enterprise_jobs WHERE tenant_id=app.current_tenant() AND delivered_at IS NULL
        AND attempts<8 AND available_at<=now() ORDER BY available_at,id FOR UPDATE SKIP LOCKED LIMIT 20""",
    ):
        try:
            if job["kind"] == "WHATSAPP_REPORT":
                cfg = config(db)
                if not cfg["whatsapp_enabled"] or job["payload"]["phone"] not in cfg["recipient_admin_phones"]:
                    run(
                        db,
                        "UPDATE app.enterprise_jobs SET delivered_at=now(),last_error_code='CANCELLED' WHERE tenant_id=app.current_tenant() AND id=:id",
                        id=job["id"],
                    )
                    continue
                whatsapp_sender(cfg, job["payload"]["phone"], job["payload"]["summary"])
            elif job["kind"] == "PUSH_NOTIFICATION":
                from .enterprise_push import send_push

                device = one(
                    db,
                    """SELECT d.* FROM app.devices d JOIN app.users u ON u.tenant_id=d.tenant_id AND u.id=d.user_id
                    WHERE d.tenant_id=app.current_tenant() AND d.id=:id AND d.revoked_at IS NULL AND u.active AND NOT u.must_reset_password""",
                    id=job["payload"]["device_id"],
                )
                notification = one(
                    db,
                    "SELECT * FROM app.notifications WHERE tenant_id=app.current_tenant() AND id=:id AND read_at IS NULL",
                    id=job["payload"]["notification_id"],
                )
                if (
                    not device
                    or not notification
                    or not device["push_token_ciphertext"]
                    or device["user_id"] != notification["user_id"]
                    or notification["created_at"] < now() - timedelta(hours=1)
                ):
                    run(
                        db,
                        "UPDATE app.enterprise_jobs SET delivered_at=now(),last_error_code='CANCELLED' WHERE tenant_id=app.current_tenant() AND id=:id",
                        id=job["id"],
                    )
                    continue
                (push_sender or send_push)(device, notification)
            else:
                issue = one(
                    db,
                    "SELECT * FROM app.support_issues WHERE tenant_id=app.current_tenant() AND id=:id",
                    id=job["payload"]["issue_id"],
                )
                if not issue:
                    raise DeliveryError("ISSUE_NOT_FOUND")
                screenshot = None
                if issue["screenshot_media_id"]:
                    media = one(
                        db,
                        "SELECT inline_data FROM app.media WHERE tenant_id=app.current_tenant() AND id=:id AND purpose='SUPPORT' AND state='CLEAN'",
                        id=issue["screenshot_media_id"],
                    )
                    if media:
                        screenshot = bytes(media["inline_data"])
                support_sender(issue, screenshot)
            run(
                db,
                "UPDATE app.enterprise_jobs SET delivered_at=now(),last_error_code=NULL WHERE tenant_id=app.current_tenant() AND id=:id",
                id=job["id"],
            )
            count += 1
        except Exception as exc:
            # Persist only trusted error codes; provider exceptions can contain credentials.
            code = exc.code if isinstance(exc, DeliveryError) else "DELIVERY_FAILED"
            attempts = job["attempts"] + 1
            if code == "FCM_UNREGISTERED":
                run(
                    db,
                    "UPDATE app.devices SET push_token_ciphertext=NULL WHERE tenant_id=app.current_tenant() AND id=:id",
                    id=job["payload"]["device_id"],
                )
                attempts = 8
            run(
                db,
                """UPDATE app.enterprise_jobs SET attempts=:attempts,last_error_code=:code,
                available_at=now()+make_interval(secs=>:delay) WHERE tenant_id=app.current_tenant() AND id=:id""",
                id=job["id"],
                attempts=attempts,
                code=code,
                delay=min(3600, 30 * 2**attempts),
            )
    return count


def tick_enterprise(discovery_engine, operations_engine, whatsapp_sender=send_whatsapp, support_sender=send_support):
    from sqlalchemy import text

    with discovery_engine.connect() as conn:
        tenants = (
            conn.execute(text("SELECT id FROM control.tenants WHERE status='ACTIVE' AND valid_until>now() ORDER BY id"))
            .scalars()
            .all()
        )
    count = 0
    for tid in tenants:
        # Persist queue before network I/O, and isolate failures to one tenant.
        with TenantSession(operations_engine, tenant_id=tid) as db, db.begin():
            queue_jobs(db)
        with TenantSession(operations_engine, tenant_id=tid) as db, db.begin():
            count += deliver_jobs(db, whatsapp_sender, support_sender)
    return count
