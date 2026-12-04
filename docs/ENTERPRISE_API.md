# Enterprise backend API — Checkpoint 1

All paths below use `/api/v1`. Identity and tenant context come from validated authentication; none accept a caller-supplied tenant ID. The platform support reader is under `/api/v1/platform` and requires independent platform authentication. FastAPI OpenAPI schemas provide complete field types and validation constraints.

POST commands use a UUID `Idempotency-Key`. Updates of existing records require their latest integer `If-Match` version unless explicitly noted. Command replay returns its saved response. Successful writes and their audit events commit together.

## Existing architecture and compatibility

- FastAPI, Pydantic, SQLAlchemy 2, psycopg and PostgreSQL 17; most domain repositories use parameterized SQL rather than ORM models.
- Alembic `0001_phase2` → `0002_rate_retention` → `0003_phase3_operations` → `0004_enterprise_multitenant`. Frozen migrations and reference DDL are unchanged.
- `TenantSession` binds transaction-local `app.tenant_id`; all 59 business tables have enabled and forced RLS. Composite tenant foreign keys prevent foreign-tenant references. No runtime role owns tables or has superuser/BYPASSRLS privileges.
- Tenant JWT access authentication, absolute refresh expiry, refresh-family rotation/replay protection, CSRF-protected web refresh, password-reset session revocation, and independent MFA platform authentication are preserved.
- Existing employees receive Level 1 when their role is `COMPANY_ADMIN`, otherwise Level 5. Selfies remain disabled until configured. Existing feature flags continue to authorize the original workflows.
- React 19, TypeScript, Vite 7 and Tailwind 4 frontend, with Pytest integration tests and Playwright browser tests. The frontend client already supplies optimistic versions and idempotency keys. Frontend updates belong to Checkpoint 2; Capacitor and release documentation changes belong to Checkpoint 3.

## Organization and industry

| Method | Path | Purpose |
|---|---|---|
| GET | `/industry-presets` | Five industry presets, terminology and module configuration |
| GET / PUT | `/enterprise/settings` | Effective labels, modules, custom fields, SOPs/FAQs, OD window and reminders |
| GET | `/organization` | Hierarchy level IDs/names/ranks and departments |
| PATCH | `/hierarchy-levels/{id}` | Rename a level, keeping its rank immutable |
| POST | `/departments` | Create department |
| PATCH | `/users/{id}/hierarchy` | Set level, supervisor, department, photo policy and user metadata |
| POST | `/users/attendance-photo-policy` | Bulk photo policy, scoped by department and/or level |
| PATCH | `/metadata/{entity}/{id}` | Validate and save industry-specific custom-field values |

`POST /platform/tenants` accepts `industry`, default `hardware_service`. Platform tenant detail returns this industry. Allowed values: `hardware_service`, `textiles`, `hardware_manufacturing`, `construction`, `healthcare`.

Configuration administration requires a Company Admin at Level 1 or 2. Only Level 1 can assign or alter Level 1/2 membership. Supervisor approvals do not require the Company Admin role. Reporting links must point to an active employee of the same tenant with a strictly higher rank. Both API validation and a serialized database trigger enforce the reporting chain. Last Level 1 protection applies to hierarchy reassignment; the original last-Company-Admin protection remains in employee administration.

Hierarchy updates carry a complete organization profile: `hierarchy_level_id`, `reporting_supervisor_id`, `department_id`, `require_attendance_photo`, `metadata`. Clients must preserve current values when changing one setting.

Custom-field entities: `users`, `tickets`, `leads`, `customers`, `sites`, `assets`. Field types: `text`, `number`, `boolean`, `date`, `select`; definitions support `label`, `required`, and select `options`. Values use `{ "values": { ... } }`; unknown keys and invalid types are rejected. No further DDL is needed to configure fields. Preset module switches configure sector UI/workflow selection; they never grant roles or bypass existing capability authorization. Manufacturing-specific logs can be represented through the configured metadata; presets do not claim integration with external manufacturing systems.

## Attendance, evidence and rosters

| Method | Path | Purpose |
|---|---|---|
| GET / POST | `/rosters` | List authorized rosters / create explicit daily cyclic roster |
| POST | `/rosters/rotation` | Generate weekly, biweekly or calendar-month rotation |
| DELETE | `/rosters/{id}` | Cancel an unstarted roster, preserving its history |
| GET | `/me/shift-calendar` | Employee schedule and reminder inputs for up to 63 dates |
| POST | `/workforce/media` | Validate, re-encode, compress and privately store evidence |
| GET | `/workforce/media/{id}` | Authorized JPEG retrieval with no-store caching |
| PUT | `/me/push-device` | Register or remove encrypted FCM token; installation ownership enforced |

Existing `/branches` and `/shifts` APIs remain. Branch `lat`, `lng`, `radius_m` map directly to the frontend geofence controls; new writes require radius 50–2000 metres. Legacy out-of-range radii are retained by a NOT VALID migration constraint, avoiding a destructive cleanup on upgrade.

Explicit roster: `user_id`, `starts_on`, `ends_on`, `cycle_days`, `shift_ids`. One array element per cycle day; `null` is an off day. Weekly patterns use 7 elements; biweekly patterns use 14. The preset generator accepts `mode: WEEKLY | BIWEEKLY | MONTHLY` and ordered `shifts`; weekly and biweekly segments start at `starts_on`, while monthly segments change at calendar month boundaries. Preset horizons are at most 366 days and are expanded into dated assignments. Arbitrary daily patterns can repeat across longer explicit roster horizons. Overlapping active rosters are rejected under an employee lock.

Resolution order: active dated roster → dated fixed assignment → default employee shift. Tenant-created branches use tenant timezone. Overnight duty retains its previous shift date after midnight. Existing DST gap/fold resolution remains in use. Punch records snapshot scheduled start/end, grace, geofence and breaks. Responses calculate worked hours, early exits and extra minutes; report totals separately show calculated extra hours and approved OD hours.

`/attendance/punch-in` and `/attendance/{id}/punch-out` accept optional `selfie_media_id`; it becomes mandatory when the employee policy requires it. Media purposes are `ATTENDANCE_IN`, `ATTENDANCE_OUT`, `RECEIPT`, `SUPPORT`. Upload fields: `purpose`, `image_base64`, `captured_at`. Attendance photos must be fresh at capture and punch, belong to the employee, have the correct purpose and be unused. The server adds a receipt timestamp watermark; it cannot attest that an uploaded image depicts the current person. Camera capture and disclosure UI are implemented in later checkpoints.

Uploads accept bounded PNG/JPEG images, enforce pixel/byte limits, strip original EXIF metadata by re-encoding, and reserve tenant storage quota transactionally. Employee media is private; Company Admins can review it, and designated supervisors can read receipts for their claims. Android push registration uses `installation_id` and `token`; `token: null` unregisters it. The worker does not send location or photo content in push payloads.

## Requests and supervisor decisions

| Method | Path | Purpose |
|---|---|---|
| GET / POST | `/expenses` | List authorized expense claims / submit claim |
| GET | `/expenses/reimbursements?month=YYYY-MM` | Monthly requested/approved totals by employee and currency |
| GET / POST | `/overduty` | List authorized OD requests / submit completed duty |
| GET | `/team-approvals` | Pending expense, OD and leave requests for the supervisor or eligible admin |
| POST | `/team-approvals/expense/{id}/decision` | Approve, reject or partially approve claim |
| POST | `/team-approvals/overduty/{id}/decision` | Approve/reject OD; explicit Level 1 expired-window override |
| POST | `/leave-requests/{id}/decision` | Existing decision endpoint now supports the designated supervisor |

Expenses include category, amount, expense date, notes and optional ticket/lead/site and receipt references. Amounts are positive decimal values with two fractional digits; partial approval must be strictly between zero and the requested amount. Rejections require a reason, as do approvals. Currency comes from tenant settings. Future expenses are rejected.

OD includes duty date, aware start/end timestamps, reason and optional ticket/site references. Intervals must be completed, positive and at most 24 hours. Duty date is checked in tenant timezone. Duplicate/overlapping unrejected intervals are blocked. Submission and approval remain allowed through the end of `duty_date + overduty_approval_window_days` inclusive. Default window is 3, configurable 1–15. The worker marks expired pending requests `EXPIRED`; approval checks the deadline independently of worker execution. Only Level 1 Company Admins can explicitly override expiry, with a reason. Self-approval is always forbidden.

Requests snapshot the reporting supervisor. Legacy employees without one route to an active Level 1 Company Admin other than themselves; a request without a possible independent approver is rejected. Level 1/2 Company Admins can escalate decisions. Legacy admin leave requests without a supervisor remain pending for another authorized admin, preserving the prior flow.

## Reports, dashboard and immutable events

| Method | Path | Purpose |
|---|---|---|
| GET | `/reports/attendance` | Tabular preview or CSV/XLSX/PDF export |
| GET | `/dashboard/executive` | Attendance KPIs/trend, ticket SLA, CRM funnel, expenses, approval counts and latest field GPS |
| GET | `/event-logs` | Search immutable events by action, actor and entity, with pagination |

Report parameters:

- `period_type`: `weekly`, `monthly`, `yearly`, `custom`; defaults to monthly.
- `anchor`: date within the requested week/month/year; defaults to tenant-local today. Weeks start Monday.
- Custom ranges require `date_from`, `date_to`, inclusive, up to 366 days.
- Optional `department_id`, `supervisor_id`, `hierarchy_level_id`, `employee_id`.
- `format`: `json`, `csv`, `xlsx`, `pdf`. JSON supports `limit` (1–1000) and `offset`; downloads include the full filtered result. Very broad reports above the bounded employee/date workload require narrower filters.

Examples: `/reports/attendance?period_type=weekly&anchor=2026-12-04&format=xlsx`, `/reports/attendance?period_type=yearly&anchor=2026-01-01&format=pdf`.

Preview contains daily rows and employee summaries. Future dates do not count as absences. Absent is assigned after the planned shift ends; off days/holidays are excluded. Open/review records do not contribute worked hours. Approved leave counts scheduled days overlapping that leave, including partial-day permission; the original leave intervals retain the duration detail. Reimbursement and OD approvals remain separate from attendance-derived extra time.

Exports use a repeatable-read snapshot. XLSX has Summary and Daily sheets; CSV/XLSX include employee IDs to distinguish identical names and neutralize formula injection. PDF has tenant name, period, timezone, snapshot time, repeated headers and page numbers. Existing monthly snapshot reports and scheduled month-end SMTP delivery remain available.

Events append to `app.event_logs` alongside existing audit logs. Runtime roles cannot update/delete event rows, and a database trigger also rejects mutation. Login, punches, GPS/photo references, configuration edits, roster edits, requests, approvals, ticket changes, messaging and support actions are recorded with actor, timestamp, entity and bounded request/device metadata. No access token or WhatsApp token is written to an event.

## Help, support and delivery

| Method | Path | Purpose |
|---|---|---|
| GET | `/help` | Company Admin/HR/supervisor contacts and configured SOPs/FAQs |
| GET / POST | `/messages` | Private employee conversations within the tenant |
| POST | `/support/issues` | Persist issue and queue structured developer email |
| GET / PUT | `/whatsapp/settings` | Redacted settings / configure encrypted WhatsApp credentials |
| POST | `/whatsapp/test-report` | Explicit test send with per-recipient sanitized API error codes |
| GET | `/enterprise/delivery-jobs` | Redacted delivery status and retry state |
| GET | `/platform/tenants/{id}/support-issues` | Authenticated, audited platform support review for a selected tenant |

Support categories: `BUG`, `UI`, `GPS_CAMERA`, `FEATURE`. Body includes description, route, app version, platform and optional screenshot/contact. Tenant, user identity, timestamp and request ID are server-owned. Query/fragment portions are stripped from routes. The developer email goes to `contact@telitesystems.com` with escaped HTML and a JSON diagnostic attachment; optional screenshot bytes are attached. Issues persist even when SMTP is unavailable.

WhatsApp settings include `phone_number_id`, write-only `access_token`, international-digit `recipient_admin_phones`, `daily_report_time`, `enabled`, `template_name`, `template_language`. Omit the token to preserve the existing encrypted token. Defaults: template `telite_daily_attendance`, language `en`. All configuration PUTs use `If-Match`; push-device registration does not require it because it is an ownership-checked upsert.

The report uses an approved Meta template with nine body parameters in this order: company, date, total staff, present, late, field/site, on leave, absent, approved OD hours. Configure that exact approved template or specify an equivalent approved name/language. Provider acceptance is distinct from delivery to the phone; there is no claim of delivery/read confirmation without provider webhooks. The API error response reveals only trusted error codes, not provider text or credentials.

`app.mail_worker` retains existing auth/monthly mail and runs enterprise queueing/delivery on its existing loop. The worker schedules pre-shift, missed punch-in, optional supervisor and punch-out alerts, expires OD requests, queues daily reports in tenant timezone, and sends support email and optional FCM notifications. Per-recipient/day and per-notification/device keys prevent routine duplicate queueing. Failed sends back off exponentially, capped at one hour, for eight failures. External delivery is at-least-once: a crash after provider acceptance and before database commit can repeat a message. In-app alerts remain the durable fallback.

## Provider and deployment setup

Run migration and privilege provisioning together using the existing release process:

```bash
cd backend
python -m alembic upgrade head
python -m app.provision roles
```

The existing production deploy script takes its backup before running migrations. Do not run the reference `db/schema.sql` on an existing database. Migration `0004` is additive and intentionally forward-only; old application binaries must not be assumed safe after upgrading. Recovery requires a reviewed forward fix or the tested backup/restore process.

Existing SMTP environment variables remain authoritative: `SMTP_HOST`, `SMTP_PORT`, `SMTP_STARTTLS`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_ADDRESS`. TLS remains mandatory in production. Configure WhatsApp through its authenticated settings API; the Fernet key is the existing `FIELD_ENCRYPTION_KEY`. Both Compose variants pass configurable `META_GRAPH_VERSION`, default `v25.0`.

FCM is optional until native enrollment. Keep its service-account JSON outside Git and app assets. Set worker-only `FCM_SERVICE_ACCOUNT_FILE` to a readable path **inside** the worker container. Mount the file read-only using a private Compose override or secret; grant the container user UID 10001 read access. Never put the service-account contents in frontend variables. Without a configured file, in-app reminders work and no FCM jobs are queued. The OAuth scope is restricted to Firebase messaging. Android Firebase configuration and device validation belong to Checkpoint 3.

Official provider contracts reviewed for this implementation:

- [Meta messages API](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api)
- [Meta Graph versions](https://developers.facebook.com/docs/graph-api/changelog/versions/)
- [FCM HTTP v1 authentication](https://firebase.google.com/docs/cloud-messaging/send/v1-api)
- [FCM send endpoint](https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send)

Live SMTP/Meta/FCM credentials were not supplied. Automated verification uses real local SMTP, actual RSA-signed OAuth requests against a controlled HTTP transport, and real PostgreSQL roles; it does not send messages to external recipients.

## Checkpoint 2 frontend integration additions

The enterprise frontend now uses these authenticated additions without changing migration `0004` or adding tables:

| Method | Path | Contract |
|---|---|---|
| POST | `/maps/search` | Company Admin submits `{ "query": "public address or landmark" }`; returns `data` entries with `label`, `lat`, `lng` |
| GET | `/work-sites` | Authorized work-site choices, restricted to the employee's assigned tickets/leads or Company Admin access |
| GET | `/metadata/{entity}/{id}` | Level 1/2 Company Admin reads current custom values and optimistic version |

`GET /enterprise/settings` also returns `timezone`, `currency`, and effective `permissions.manage_enterprise` / `permissions.override_expired_od`. These are derived from authenticated server state; the UI does not grant authority. Roster listing includes `active`, and expense/OD listings include the request employee's display name through tenant-scoped joins.

Employee hierarchy updates accept optional `phone`, an international number with 8–15 digits and an optional leading `+`. Omit it to preserve the stored number; explicit null clears it. `/me` and employee listings include this existing contact column. The frontend organization editor saves contact details atomically with the organization profile, then refreshes the original access table and current profile.

**Run privilege provisioning when deploying Checkpoint 2**, even though no migration is added: the operations role needs `UPDATE(phone)` on `app.users`. The existing migration service already runs `alembic upgrade head` followed by `python -m app.provision roles`.

### Map provider operation

Leaflet 1.9.4 renders OpenStreetMap tiles, draggable pins and geofence circles without an API key. Address search is deliberate, submit-only Nominatim search; there is no autocomplete or periodic geocoding. A database advisory lock shared by all tenants/processes holds until at least 1.05 seconds after an upstream request ends. Concurrent searches fail fast with a retry message. An in-memory bounded cache holds up to 256 public address results for 24 hours per process. No authorization header or tenant identifier is sent to the geocoder.

`GEOCODER_SEARCH_URL` defaults to `https://nominatim.openstreetmap.org/search` and is configurable on the server without rebuilding the frontend. Both Compose variants pass it to the API. Use HTTPS. For public Nominatim, the operator must keep application-wide traffic moderate, retain attribution and the identifying headers, avoid personal/confidential input, and comply with the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/). Switch to a suitable hosted/self-hosted service if application scale or provider requirements call for it. Multiple independent deployments must not collectively exceed provider limits. The UI links to the policy and explains what is sent.

External geocoder and tile reachability depend on network access. The editor retains manual coordinates, pin placement and circle controls when tiles/search fail. Provider responses are validated, and upstream errors expose safe application codes. Geocoder tests use a controlled HTTP transport; no live public geocoding was used for automated verification.
