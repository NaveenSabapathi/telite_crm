"""Compatibility exports and registration for the enterprise workforce routers."""

from fastapi import APIRouter
from .routers.common import (
    item as item,
    config as config,
    local_today as local_today,
    rank as rank,
    wide_approver as wide_approver,
    enterprise_admin as enterprise_admin,
    supervisor as supervisor,
    owns_media as owns_media,
    attendance_photo as attendance_photo,
    metadata_values as metadata_values,
)
from .routers import hierarchy, shifts_attendance, overduty_expenses, whatsapp_reports, audit_support

router = APIRouter()
router.include_router(hierarchy.router)
router.include_router(shifts_attendance.router)
router.include_router(overduty_expenses.router)
router.include_router(whatsapp_reports.router)
router.include_router(audit_support.router)
