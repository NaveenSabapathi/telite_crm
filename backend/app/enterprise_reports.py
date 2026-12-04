"""Weekly/monthly/yearly/custom attendance previews and exact export snapshots."""

import calendar
import csv
import io
from collections import defaultdict
from datetime import date, timedelta
from typing import Literal
from uuid import UUID
from xml.sax.saxutils import escape
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from openpyxl import Workbook
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Table, TableStyle, Spacer
from .db import one, many
from .security import now, fail
from .operations import schedule_on_date, require_feature
from .reporting import report_identity, safe_cell, flags, period
from .enterprise import local_today

router = APIRouter(prefix="/api/v1", tags=["Enterprise reports"])
COLUMNS = [
    "employee",
    "date",
    "status",
    "present",
    "absent",
    "late",
    "early_exit",
    "worked_hours",
    "calculated_overtime_hours",
    "overduty_hours",
    "leaves",
]


def period_bounds(kind, anchor, start=None, end=None):
    if kind == "weekly":
        start = anchor - timedelta(days=anchor.weekday())
        end = start + timedelta(days=6)
    elif kind == "monthly":
        start = anchor.replace(day=1)
        end = anchor.replace(day=calendar.monthrange(anchor.year, anchor.month)[1])
    elif kind == "yearly":
        start = date(anchor.year, 1, 1)
        end = date(anchor.year, 12, 31)
    elif kind != "custom" or start is None or end is None:
        fail(422, "CUSTOM_DATES_REQUIRED")
    if end < start or (end - start).days > 365:
        fail(422, "REPORT_RANGE_EXCEEDS_YEAR")
    return start, end


def attendance_data(db, start, end, department=None, supervisor=None, level=None, employee=None):
    require_feature(db, "attendance_gps")
    today = local_today(db)
    if start > today:
        fail(422, "FUTURE_REPORT_PERIOD")
    # Future days are excluded from attendance totals and kept explicit in period metadata.
    effective_end = min(end, today)
    users = many(
        db,
        """SELECT u.*,l.level_rank,d.name AS department FROM app.users u
        LEFT JOIN app.hierarchy_levels l ON l.tenant_id=u.tenant_id AND l.id=u.hierarchy_level_id
        LEFT JOIN app.departments d ON d.tenant_id=u.tenant_id AND d.id=u.department_id
        WHERE u.tenant_id=app.current_tenant() AND u.employment_starts_on<=:end
        AND (u.employment_ends_on IS NULL OR u.employment_ends_on>=:start)
        AND (CAST(:department AS uuid) IS NULL OR u.department_id=:department)
        AND (CAST(:supervisor AS uuid) IS NULL OR u.reporting_supervisor_id=:supervisor)
        AND (CAST(:level AS uuid) IS NULL OR u.hierarchy_level_id=:level)
        AND (CAST(:employee AS uuid) IS NULL OR u.id=:employee) ORDER BY u.display_name,u.id""",
        start=start,
        end=effective_end,
        department=department,
        supervisor=supervisor,
        level=level,
        employee=employee,
    )
    if len(users) * ((effective_end - start).days + 1) > 200000:
        fail(422, "NARROW_REPORT_FILTERS")
    attendance = many(
        db,
        "SELECT * FROM app.attendance WHERE tenant_id=app.current_tenant() AND shift_date BETWEEN :start AND :end",
        start=start,
        end=effective_end,
    )
    by_day = {(r["user_id"], r["shift_date"]): r for r in attendance}
    leaves = many(
        db,
        """SELECT * FROM app.leave_requests WHERE tenant_id=app.current_tenant() AND status='APPROVED'
        AND starts_at<CAST(:end AS date)+interval '2 days' AND ends_at>CAST(:start AS date)-interval '1 day'""",
        start=start,
        end=effective_end,
    )
    by_leave = defaultdict(list)
    for r in leaves:
        by_leave[r["user_id"]].append(r)
    ods = many(
        db,
        """SELECT user_id,duty_date,sum(extract(epoch FROM(ends_at-starts_at))/3600) AS hours FROM app.overduty_requests
        WHERE tenant_id=app.current_tenant() AND status='APPROVED' AND duty_date BETWEEN :start AND :end GROUP BY user_id,duty_date""",
        start=start,
        end=effective_end,
    )
    by_od = {(r["user_id"], r["duty_date"]): float(r["hours"]) for r in ods}
    holidays = {
        (r["branch_id"], r["holiday_date"])
        for r in many(
            db,
            "SELECT branch_id,holiday_date FROM app.holidays WHERE tenant_id=app.current_tenant() AND holiday_date BETWEEN :start AND :end",
            start=start,
            end=effective_end,
        )
    }
    configuration = {
        "branches": {r["id"]: r for r in many(db, "SELECT * FROM app.branches WHERE tenant_id=app.current_tenant()")},
        "shifts": {r["id"]: r for r in many(db, "SELECT * FROM app.shifts WHERE tenant_id=app.current_tenant()")},
        "rosters": defaultdict(list),
        "assignments": defaultdict(list),
    }
    for roster in many(
        db,
        "SELECT * FROM app.rosters WHERE tenant_id=app.current_tenant() AND active AND starts_on<=:end AND ends_on>=:start",
        start=start,
        end=effective_end,
    ):
        configuration["rosters"][roster["user_id"]].append(roster)
    for assignment in many(
        db,
        "SELECT * FROM app.shift_assignments WHERE tenant_id=app.current_tenant() AND effective_from<=:end AND (effective_to IS NULL OR effective_to>=:start) ORDER BY effective_from DESC",
        start=start,
        end=effective_end,
    ):
        configuration["assignments"][assignment["user_id"]].append(assignment)
    daily = []
    summary = []
    for user in users:
        totals = {k: 0 for k in COLUMNS[3:]}
        day = max(start, user["employment_starts_on"])
        stop = min(effective_end, user["employment_ends_on"] or effective_end)
        while day <= stop:
            _, shift, _, scheduled_start, scheduled_end = schedule_on_date(db, user, day, configuration)
            punch = by_day.get((user["id"], day))
            scheduled = bool(
                shift and day.isoweekday() in shift["weekdays"] and (user["branch_id"], day) not in holidays
            )
            leave = scheduled and any(
                r["starts_at"] < scheduled_end and r["ends_at"] > scheduled_start for r in by_leave[user["id"]]
            )
            status = "OFF"
            worked = 0.0
            early = False
            if punch:
                status = "REVIEW" if punch["status"] == "REVIEW" else "PRESENT" if punch["punch_out"] else "OPEN"
                if punch["punch_out"] and punch["status"] != "REVIEW":
                    worked = max(
                        0, (punch["punch_out"] - punch["punch_in"]).total_seconds() / 3600 - punch["break_minutes"] / 60
                    )
                    early = punch["punch_out"] < punch["scheduled_end"]
            elif leave:
                status = "LEAVE"
            elif scheduled:
                status = "ABSENT" if scheduled_end < now() else "SCHEDULED"
            row = {
                "employee_id": str(user["id"]),
                "employee": user["display_name"],
                "date": day.isoformat(),
                "status": status,
                "present": int(status in ("PRESENT", "OPEN")),
                "absent": int(status == "ABSENT"),
                "late": int(bool(punch and punch["late_minutes"] > 0 and status != "REVIEW")),
                "early_exit": int(early),
                "worked_hours": round(worked, 4),
                "calculated_overtime_hours": round(
                    max(
                        0,
                        worked
                        - max(
                            0,
                            (punch["scheduled_end"] - punch["scheduled_start"]).total_seconds() / 3600
                            - punch["break_minutes"] / 60,
                        ),
                    ),
                    4,
                )
                if punch and punch["punch_out"] and status != "REVIEW"
                else 0,
                "overduty_hours": round(by_od.get((user["id"], day), 0), 4),
                "leaves": int(status == "LEAVE"),
            }
            daily.append(row)
            for k in totals:
                totals[k] += row[k]
            day += timedelta(days=1)
        summary.append(
            {
                "employee_id": str(user["id"]),
                "employee": user["display_name"],
                **{k: round(v, 4) for k, v in totals.items()},
            }
        )
    tenant = one(db, "SELECT name FROM control.tenant_state()")["name"]
    zone = one(db, "SELECT timezone FROM control.operations_settings()")["timezone"]
    return {
        "tenant": tenant,
        "timezone": zone,
        "from": start.isoformat(),
        "to": end.isoformat(),
        "effective_to": effective_end.isoformat(),
        "snapshot_at": now().isoformat(),
        "daily": daily,
        "summary": summary,
        "notes": "Absent is recorded only after scheduled shift end. Open and review records exclude worked hours. Leave counts scheduled days with approved overlapping leave; partial leave duration remains in source records. Approved OD is separate from calculated extra hours.",
    }


def csv_export(data):
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        ["Tenant", safe_cell(data["tenant"]), "From", data["from"], "To", data["to"], "Timezone", data["timezone"]]
    )
    writer.writerow(["employee_id"] + COLUMNS)
    for row in data["daily"]:
        writer.writerow([safe_cell(row[k]) for k in ["employee_id"] + COLUMNS])
    return out.getvalue().encode("utf-8-sig")


def xlsx_export(data):
    book = Workbook()
    book.remove(book.active)
    for title, rows, columns in [
        ("Summary", data["summary"], ["employee_id", "employee"] + COLUMNS[3:]),
        ("Daily", data["daily"], ["employee_id"] + COLUMNS),
    ]:
        sheet = book.create_sheet(title)
        sheet.append([safe_cell(data["tenant"]), data["from"], data["to"], data["timezone"]])
        sheet.append(columns)
        for row in rows:
            sheet.append([safe_cell(row[k]) if isinstance(row[k], str) else row[k] for k in columns])
        sheet.freeze_panes = "B3"
        sheet.auto_filter.ref = f"A2:{sheet.cell(2, len(columns)).column_letter}{sheet.max_row}"
        for col in sheet.columns:
            sheet.column_dimensions[col[0].column_letter].width = 24 if col[0].column == 1 else 18
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def pdf_export(data):
    output = io.BytesIO()
    styles = getSampleStyleSheet()
    doc = SimpleDocTemplate(
        output, pagesize=landscape(A4), leftMargin=24, rightMargin=24, topMargin=30, bottomMargin=30
    )
    title = Paragraph(escape(data["tenant"]) + " — Attendance", styles["Title"])
    subtitle = Paragraph(
        escape(f"{data['from']} to {data['to']} | {data['timezone']} | Snapshot: {data['snapshot_at']}"),
        styles["Normal"],
    )
    cols = ["employee"] + COLUMNS[3:]
    rows = [[Paragraph(escape(k.replace("_", " ").title()), styles["Normal"]) for k in cols]]
    for r in data["summary"]:
        rows.append([Paragraph(escape(str(r[k])), styles["Normal"]) for k in cols])
    table = Table(rows, repeatRows=1, colWidths=[145] + [70] * (len(cols) - 1))
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dce6f1")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
            ]
        )
    )

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.drawString(24, 16, f"Attendance report — Page {doc.page}")
        canvas.restoreState()

    doc.build(
        [title, subtitle, Spacer(1, 12), table, Spacer(1, 12), Paragraph(escape(data["notes"]), styles["Normal"])],
        onFirstPage=page,
        onLaterPages=page,
    )
    return output.getvalue()


@router.get("/reports/attendance")
def attendance_report(
    period_type: Literal["weekly", "monthly", "yearly", "custom"] = "monthly",
    anchor: date | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    department_id: UUID | None = None,
    supervisor_id: UUID | None = None,
    hierarchy_level_id: UUID | None = None,
    employee_id: UUID | None = None,
    format: Literal["json", "csv", "xlsx", "pdf"] = "json",
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db=Depends(report_identity),
):
    start, end = period_bounds(period_type, anchor or local_today(db), date_from, date_to)
    data = attendance_data(db, start, end, department_id, supervisor_id, hierarchy_level_id, employee_id)
    if format == "json":
        total = len(data["daily"])
        data["daily"] = data["daily"][offset : offset + limit]
        return {**data, "total_daily_rows": total, "offset": offset}
    exporters = {
        "csv": (csv_export, "text/csv"),
        "xlsx": (xlsx_export, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "pdf": (pdf_export, "application/pdf"),
    }
    exporter, mime = exporters[format]
    return Response(
        exporter(data),
        media_type=mime,
        headers={
            "Content-Disposition": f'attachment; filename="attendance-{period_type}-{start}-{end}.{format}"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/dashboard/executive")
def executive(db=Depends(report_identity)):
    enabled = flags(db)
    day = local_today(db)
    start = day.replace(day=1)
    result = {
        "date": day,
        "attendance": None,
        "attendance_trend": [],
        "field_team": [],
        "tickets": None,
        "crm_funnel": [],
        "expenses": [],
        "pending_approvals": {},
    }
    if enabled.get("attendance_gps"):
        data = attendance_data(db, day, day)
        totals = {key: sum(row[key] for row in data["daily"]) for key in COLUMNS[3:]}
        result["attendance"] = totals
        result["attendance_trend"] = many(
            db,
            """SELECT shift_date,count(*) AS present,count(*) FILTER(WHERE late_minutes>0) AS late
            FROM app.attendance WHERE tenant_id=app.current_tenant() AND shift_date BETWEEN :start AND :end GROUP BY shift_date ORDER BY shift_date""",
            start=day - timedelta(days=29),
            end=day,
        )
        result["field_team"] = many(
            db,
            """SELECT DISTINCT ON(l.user_id) l.user_id,u.display_name,l.lat,l.lng,l.captured_at
            FROM app.location_events l JOIN app.users u ON u.tenant_id=l.tenant_id AND u.id=l.user_id
            WHERE l.tenant_id=app.current_tenant() AND u.active AND u.work_mode='FIELD' AND l.verification='ACCEPTED' AND l.redacted_at IS NULL
            AND l.captured_at>now()-interval '24 hours' ORDER BY l.user_id,l.captured_at DESC LIMIT 1000""",
        )
    if enabled.get("field_service_tickets"):
        month_start, _ = period(
            day.strftime("%Y-%m"), one(db, "SELECT timezone FROM control.operations_settings()")["timezone"]
        )
        result["tickets"] = one(
            db,
            """SELECT count(*) FILTER(WHERE status NOT IN ('COMPLETED','CANCELLED')) AS open,
            count(*) FILTER(WHERE completed_at>=:start) AS completed,
            count(*) FILTER(WHERE completed_at>=:start AND completed_at<=sla_due_at+make_interval(secs=>sla_paused_seconds)) AS sla_met
            FROM app.tickets WHERE tenant_id=app.current_tenant()""",
            start=month_start,
        )
    if enabled.get("sales_crm"):
        result["crm_funnel"] = many(
            db,
            "SELECT stage,count(*) AS count,sum(estimated_value) AS value FROM app.leads WHERE tenant_id=app.current_tenant() GROUP BY stage",
        )
    result["expenses"] = many(
        db,
        """SELECT status,currency,sum(amount) AS requested,sum(approved_amount) AS approved FROM app.expenses
        WHERE tenant_id=app.current_tenant() AND expense_date>=:start GROUP BY status,currency""",
        start=start,
    )
    for table in ("expenses", "overduty_requests", "leave_requests"):
        result["pending_approvals"][table] = one(
            db, f"SELECT count(*) AS count FROM app.{table} WHERE tenant_id=app.current_tenant() AND status='PENDING'"
        )["count"]
    return result
