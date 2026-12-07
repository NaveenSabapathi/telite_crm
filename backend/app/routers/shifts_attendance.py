import base64
import hashlib
import io
from datetime import date, timedelta
from uuid import UUID, uuid4
from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError
from fastapi import APIRouter, Depends, Request, Query
from fastapi.responses import Response
from ..db import one, many, run
from ..operations import command, version, public, schedule_on_date
from ..security import now, fail
from ..services import audit, rate
from ..enterprise_schemas import (
    Roster,
    Upload,
    Rotation,
)

from .common import admin, config, identity, item, local_today

router = APIRouter(prefix="/api/v1", tags=["Enterprise workforce"])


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
