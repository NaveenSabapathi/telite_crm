"""Validated enterprise commands; identity and tenant are always server-owned."""

from datetime import date, time
from decimal import Decimal
from typing import Literal
from uuid import UUID
from pydantic import Field, AwareDatetime, model_validator
from .schemas import Strict

Industry = Literal["hardware_service", "textiles", "hardware_manufacturing", "construction", "healthcare"]


class EnterpriseConfig(Strict):
    industry: Industry
    labels: dict[str, str] = Field(default_factory=dict, max_length=30)
    modules: dict[str, bool] = Field(default_factory=dict, max_length=30)
    custom_fields: dict[str, dict] = Field(default_factory=dict, max_length=10)
    help_content: list[dict[str, str]] = Field(default_factory=list, max_length=50)
    overduty_approval_window_days: int = Field(default=3, ge=1, le=15)
    pre_shift_minutes: int = Field(default=15, ge=1, le=120)
    notify_supervisor: bool = True

    @model_validator(mode="after")
    def bounded(self):
        import json

        if len(json.dumps(self.model_dump())) > 24000:
            raise ValueError("Configuration too large")
        if any(len(k) > 80 or not 1 <= len(v) <= 120 for k, v in self.labels.items()):
            raise ValueError("Invalid label")
        allowed = {"users", "tickets", "leads", "customers", "sites", "assets"}
        for entity, fields in self.custom_fields.items():
            if entity not in allowed or len(fields) > 30:
                raise ValueError("Invalid custom fields")
            for key, spec in fields.items():
                if not key.isidentifier() or len(key) > 60 or not isinstance(spec, dict):
                    raise ValueError("Invalid field")
                if set(spec) - {"type", "label", "required", "options"} or spec.get("type") not in {
                    "text",
                    "number",
                    "boolean",
                    "date",
                    "select",
                }:
                    raise ValueError("Invalid field specification")
                if type(spec.get("required", False)) is not bool or (
                    "label" in spec and (not isinstance(spec["label"], str) or not 1 <= len(spec["label"]) <= 120)
                ):
                    raise ValueError("Invalid field label or requirement")
                if spec.get("type") == "select" and (
                    not isinstance(spec.get("options"), list)
                    or not 1 <= len(spec["options"]) <= 50
                    or any(not isinstance(v, str) or len(v) > 120 for v in spec["options"])
                ):
                    raise ValueError("Invalid field options")
        return self


class Name(Strict):
    name: str = Field(min_length=1, max_length=120)


class EmployeeHierarchy(Strict):
    phone: str | None = Field(default=None, pattern=r"^\+?[1-9]\d{7,14}$")
    hierarchy_level_id: UUID
    reporting_supervisor_id: UUID | None = None
    department_id: UUID | None = None
    require_attendance_photo: bool = False
    metadata: dict = Field(default_factory=dict)


class PhotoPolicy(Strict):
    required: bool
    department_id: UUID | None = None
    hierarchy_level_id: UUID | None = None

    @model_validator(mode="after")
    def scope(self):
        if not self.department_id and not self.hierarchy_level_id:
            raise ValueError("Bulk scope required")
        return self


class Roster(Strict):
    user_id: UUID
    starts_on: date
    ends_on: date
    cycle_days: int = Field(ge=1, le=366)
    shift_ids: list[UUID | None] = Field(min_length=1, max_length=366)

    @model_validator(mode="after")
    def interval(self):
        if (
            self.ends_on < self.starts_on
            or (self.ends_on - self.starts_on).days > 3660
            or len(self.shift_ids) != self.cycle_days
        ):
            raise ValueError("Invalid roster cycle")
        return self


class Upload(Strict):
    purpose: Literal["ATTENDANCE_IN", "ATTENDANCE_OUT", "RECEIPT", "SUPPORT"]
    image_base64: str = Field(min_length=20, max_length=55000)
    captured_at: AwareDatetime


class Expense(Strict):
    category: str = Field(min_length=1, max_length=80)
    amount: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    expense_date: date
    ticket_id: UUID | None = None
    lead_id: UUID | None = None
    site_id: UUID | None = None
    notes: str = Field(min_length=5, max_length=2000)
    receipt_media_id: UUID | None = None


class Overduty(Strict):
    duty_date: date
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    ticket_id: UUID | None = None
    site_id: UUID | None = None
    reason: str = Field(min_length=5, max_length=2000)

    @model_validator(mode="after")
    def interval(self):
        hours = (self.ends_at - self.starts_at).total_seconds() / 3600
        if not 0 < hours <= 24:
            raise ValueError("Invalid OD duration")
        return self


class Approval(Strict):
    decision: Literal["APPROVED", "REJECTED", "PARTIAL"]
    reason: str = Field(min_length=5, max_length=1000)
    approved_amount: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    override_expired: bool = False


class WhatsAppConfig(Strict):
    template_name: str = Field(default="telite_daily_attendance", pattern=r"^[a-z][a-z0-9_]{0,100}$")
    template_language: str = Field(default="en", pattern=r"^[a-z]{2,3}(_[A-Z]{2})?$")
    phone_number_id: str = Field(default="", pattern=r"^\d{0,30}$")
    access_token: str | None = Field(default=None, min_length=20, max_length=4096)
    recipient_admin_phones: list[str] = Field(default_factory=list, max_length=20)
    daily_report_time: time = time(18, 30)
    enabled: bool = False

    @model_validator(mode="after")
    def phones(self):
        import re

        if any(not re.fullmatch(r"[1-9]\d{7,14}", p) for p in self.recipient_admin_phones):
            raise ValueError("International digits required")
        if self.enabled and (not self.phone_number_id or not self.recipient_admin_phones):
            raise ValueError("WhatsApp configuration incomplete")
        if self.daily_report_time.tzinfo or self.daily_report_time.second or self.daily_report_time.microsecond:
            raise ValueError("Local hour and minute required")
        return self


class SupportIssue(Strict):
    category: Literal["BUG", "UI", "GPS_CAMERA", "FEATURE"]
    description: str = Field(min_length=10, max_length=8000)
    route: str = Field(min_length=1, max_length=500)
    app_version: str = Field(min_length=1, max_length=60)
    platform: Literal["web", "android"]
    screenshot_media_id: UUID | None = None
    contact_number: str | None = Field(default=None, max_length=40)


class Metadata(Strict):
    values: dict = Field(max_length=30)


class DirectMessage(Strict):
    recipient_id: UUID
    body: str = Field(min_length=1, max_length=2000)


class PushDevice(Strict):
    installation_id: UUID
    token: str | None = Field(default=None, min_length=20, max_length=4096)


class Rotation(Strict):
    user_id: UUID
    starts_on: date
    ends_on: date
    mode: Literal["WEEKLY", "BIWEEKLY", "MONTHLY"]
    shifts: list[UUID] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def interval(self):
        if not 0 <= (self.ends_on - self.starts_on).days <= 365:
            raise ValueError("Rotation horizon must be at most 366 days")
        return self
