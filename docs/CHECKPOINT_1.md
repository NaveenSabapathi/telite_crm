# Checkpoint 1 handoff — Telite CRM

Checkpoint 1 implements the enterprise backend and additive migration. Checkpoints 2 and 3 require the user's explicit confirmation before work begins.

## Audit outcome

Inspected `backend/`, `frontend/`, `db/`, and `PLAYSTORE_DEPLOY.md` before implementation. Baseline commit: `c49cde66f70e1fc1273f81761858b764a435d132`.

The backend is FastAPI/Pydantic with SQLAlchemy/psycopg parameterized repositories and PostgreSQL 17. Alembic executes frozen SQL migrations. Tenant sessions set transaction-local tenant context; forced RLS, tenant-composite foreign keys and separated database roles enforce isolation. Tenant JWT/refresh-family authentication, CSRF-protected web refresh, and independent platform MFA remain in place. The frontend is React 19, TypeScript, Vite and Tailwind. Pytest uses disposable real PostgreSQL with non-owner runtime roles; Playwright supplies existing browser workflows. The Play Store guide was a design-only document at audit time.

## Implemented behavior

- Per-tenant five-level hierarchy, department membership, reporting-chain validation and database-level cycle/rank checks. Hierarchy administration is restricted to Level 1/2 Company Admins; only Level 1 can alter Level 1/2 membership.
- Five sector profiles, terminology/module configuration, typed custom fields and JSONB values, including platform onboarding industry selection.
- Dated fixed/rotating schedules, explicit off days, weekly/biweekly/calendar-month presets, timezone/DST/overnight handling and native reminder calendar API.
- Employee/bulk selfie policy; fresh purpose-bound, compressed, timestamped private evidence on both punches; worked/early/overtime calculations.
- Supervisor-routed expense, OD and leave approvals, partial expense approval, monthly reimbursement totals and Level 1 audited expiry overrides.
- Tenant-local scheduled reminders, durable inbox fallback, encrypted FCM registration and HTTP v1 delivery, daily Meta template reports, and existing month-end/auth SMTP flows preserved.
- Weekly/monthly/yearly/custom attendance preview and CSV/XLSX/PDF exports with filters, tenant header, formula injection protection and repeatable-read snapshots.
- Executive dashboard data, immutable events, help directory/SOP configuration, private messages and structured developer issue email.
- Runtime privileges, worker wiring, reproducible export dependencies and provider configuration passed through both Compose variants.

Full request contracts, migration commands and provider setup: [ENTERPRISE_API.md](ENTERPRISE_API.md).

## Validation

- Original baseline: **41 passed** on PostgreSQL 17.7 before applying the upgrade.
- Final backend: **72 passed**; includes all original 41 cases and 31 enterprise/migration cases. No skipped tests.
- Real PostgreSQL runtime roles, all 59 business tables with forced RLS, foreign-ID/write attempts, no-context rejection, self-approval prevention and immutable events.
- Populated `0003` → `0004` upgrade preserves employee IDs, password hashes and token versions, backfills five levels and keeps selfie policy disabled. Re-running Alembic at head is safe.
- Real local SMTP transmission verifies HTML and JSON diagnostics. Controlled HTTP transport verifies actual RSA-signed FCM OAuth requests, token reuse, Meta errors, token encryption, queue deduplication and retry state. No external messages were sent.
- Backend Ruff lint/format and Git whitespace checks pass.
- Existing frontend `npm ci` and production TypeScript/Vite build pass; frontend source was not changed.
- Both Compose YAML files parse successfully.

The test runner emits existing dependency deprecations from Starlette's HTTPX test client and Alembic's path separator fallback. These are warnings, not skipped or failing tests.

## Operational boundaries

No production database was accessed, migrated or deployed. Previous migrations, `db/`, frontend source and `PLAYSTORE_DEPLOY.md` remain unchanged in this checkpoint. Migration is forward-only and the existing deploy script backs up before migration; the runtime privilege provisioning step is required after upgrade.

Live SMTP/Meta/FCM acceptance requires operator credentials. Meta needs an approved nine-parameter report template, phone ID/token and recipients. FCM needs a private read-only service-account mount; the mobile Firebase project and physical-device proof belong to Checkpoint 3. External sends are at-least-once, so a crash between provider acceptance and database commit can repeat a message.

Industry presets configure workflows and fields; they do not turn off server-side authorization or silently enable native/background location. Native capture, permission disclosures, local notification scheduling and Android packaging remain for their approved checkpoints.

## Created files

- `backend/app/enterprise.py`
- `backend/app/enterprise_presets.py`
- `backend/app/enterprise_push.py`
- `backend/app/enterprise_reports.py`
- `backend/app/enterprise_schemas.py`
- `backend/app/enterprise_worker.py`
- `backend/migrations/sql/0004_enterprise_multitenant.sql`
- `backend/migrations/versions/0004_enterprise_multitenant.py`
- `backend/tests/test_enterprise.py`
- `backend/tests/test_enterprise_migration.py`
- `docs/CHECKPOINT_1.md`
- `docs/ENTERPRISE_API.md`

## Modified files

- `backend/app/auth.py`
- `backend/app/config.py`
- `backend/app/mail_worker.py`
- `backend/app/main.py`
- `backend/app/operations.py`
- `backend/app/operations_schemas.py`
- `backend/app/operations_worker.py`
- `backend/app/platform.py`
- `backend/app/privacy.py`
- `backend/app/provision.py`
- `backend/app/schemas.py`
- `backend/app/services.py`
- `backend/app/workforce.py`
- `backend/requirements.in`
- `backend/requirements.lock`
- `backend/tests/test_phase2.py`
- `compose.yaml`
- `infra/production/compose.yaml`

The existing RLS test changes its expected schema count from 49 to 59, retaining the original forced-RLS assertions for every table. No existing test is removed or skipped.

## Required next instruction

Stop here. Begin frontend implementation only after: **Proceed to Checkpoint 2**.
