from datetime import timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo
from fastapi import APIRouter, Depends, Request, Query
from ..db import one, many, run
from ..operations import command, version, notify, public
from ..security import now, fail
from ..services import audit
from ..enterprise_schemas import (
    Expense,
    Overduty,
    Approval,
)

from .common import admin, config, identity, item, local_today, owns_media, rank, supervisor, wide_approver

router = APIRouter(prefix="/api/v1", tags=["Enterprise workforce"])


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
