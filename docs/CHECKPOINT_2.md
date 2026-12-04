# Checkpoint 2 — Enterprise frontend handoff

Checkpoint 2 builds on local Checkpoint 1 commit `998a5a3`. No public push or production deployment is included. Android packaging and native SDK integration remain Checkpoint 3, pending the explicit instruction **Proceed to Checkpoint 3**.

## Existing application preserved

The React 19 / TypeScript / Vite portal retains the original platform/company login, invitations, employee access table, ticket completion, CRM conversion, monthly exports, month-end subscription controls, and account deletion request flow. Tenant access tokens remain in memory; existing same-origin refresh cookies and CSRF checks remain in use.

The company operations workspace adds sector-aware navigation. Server-derived hierarchy permissions control which administration links appear; every protected request is still checked by the backend. Request state is bounded, errors preserve form input, and record mutations retain optimistic versions. An idempotent command that loses its network response is retried once using the same request key; a repeated transport failure tells the user to inspect current state before resubmitting. Binary downloads and private media use the authenticated API client.

## Delivered screens and flows

| Area | Result |
|---|---|
| Executive dashboard | High-contrast KPI cards, attendance trend, ticket SLA, CRM funnel, expense summary, pending approval links and latest accepted field check-ins; refreshes every 45 seconds while visible |
| Location / branch setup | Leaflet map, public address search, current-location button, click/drag pin, manual coordinate entry, live 50–2000 m circle and radius controls |
| Employee management | Five configurable hierarchy names, departments, reporting supervisors, contact phones, employee selfie policy, scoped bulk policy and typed employee custom fields |
| Fixed / rotational schedules | Working weekdays/weekly offs, existing branch/shift assignment, weekly/biweekly/calendar-month rotation builder, custom daily cycles with off days, future roster cancellation |
| Attendance | Required or optional front-camera selfie on both punches, preview/retake/cancel, fresh GPS after capture, private admin photo views, worked/early/extra-time display and pagination |
| Expense claims | Category, amount, date, authorized work links, compressed receipt image, status/decision details and monthly reimbursement summary |
| OD | Device-time input explicitly labeled, duty date calculated in company timezone, overnight intervals, approval-window explanation and request status |
| Team approvals | Supervisor queue for expenses, OD and leave; typed decision reasons, partial expense approval, and explicit Level 1 expired-window override control |
| Reports Center | Weekly/monthly/yearly/custom filters; department, supervisor, level and employee choices; summary/daily preview and full Excel/CSV/PDF downloads |
| Immutable events | Search by action, actor and entity with paginated event/device detail views |
| Industry configuration | Five presets, terminology, module selections, custom-field definitions, OD/reminder settings and editable company SOPs/FAQs |
| Custom data | Typed editors for configured employee/ticket/lead/customer/site/asset fields, using current values and versions |
| WhatsApp administration | Write-only token field, phone ID, recipients, template/language, local delivery time, test action with safe provider feedback and delivery-job status |
| Help | Admin/HR/supervisor directory, call/WhatsApp/email links when configured, private in-app messages and company guidance |
| Developer issue reporting | Button throughout authenticated company screens; current screen, package version, platform, server-owned identity/time, optional screenshot/contact, durable support record and queued diagnostic email |

The report preview is invalidated when filters change, and downloads use the last successful preview's filters. Pagination never silently truncates a download. Duplicate employee names are disambiguated where appropriate, and form controls have explicit accessible labels. New enterprise dialogs use the native browser top layer and keyboard focus containment. Desktop and narrow mobile layouts use bounded tables and scrollable navigation.

## Camera and Android boundary

This checkpoint implements the Web `getUserMedia` front-camera flow. Disclosure appears before permission access. The camera stops after capture, on cancellation, when the tab is hidden, or when the view unmounts. Photos are compressed in memory and uploaded only after the user accepts the work-location step; the backend enforces purpose, ownership and freshness and adds its receipt timestamp.

No Capacitor packages or Android project are introduced here. Native adapters, Google Play compliance verification, native notifications, privacy-policy route, Android build/signing and release-guide updates remain for Checkpoint 3. Existing account deletion request controls are retained.

## Backend integration work

Frontend integration required small additive API changes: shared/rate-limited public address search, authorized work-site choices, current custom-value reads, region/permission metadata, contact phone updates, active roster status and employee names on claim/OD listings. No migration or reference DDL changed. All existing tenant policies, composite foreign keys and runtime role separation remain in effect.

Deployment must include both backend and frontend and re-run `python -m app.provision roles` so the existing phone column has the reviewed operations-role update grant. The current Alembic head remains `0004_enterprise_multitenant`.

Map policy, provider setup and exact API additions are documented in [ENTERPRISE_API.md](ENTERPRISE_API.md).

## Verification

- **76 backend tests pass** against real disposable PostgreSQL with separate non-owner runtime roles, including all Checkpoint 1 tests.
- **10 Playwright browser tests pass**, including the three original browser workflows and seven enterprise workflows.
- Real browser/API/database flows cover map and radius edits; all report periods and real downloads; immutable event search; terminology/custom-value persistence; organization/contact/bulk photo policy; roster creation/cancellation; WhatsApp configuration feedback; expense/OD submission and partial/supervisor review; directory messaging; issue reporting; selfie cancellation, capture and both punches; permission-denial feedback; and same-key recovery after a deliberately dropped expense response.
- Browser media tests use explicit simulated camera hardware and geolocation. Camera denial and transport loss are injected only in tests. Business APIs and persistence are real; no sample responses are embedded in the application.
- The production TypeScript/Vite build passes. Leaflet is split into a separate vendor chunk to keep the application chunk below the build warning threshold.
- Ruff, Prettier checks on changed source, Git whitespace checks and Compose YAML parsing pass.

The original dependency deprecation warnings remain non-failing. External map tiles/geocoder availability, live SMTP/Meta/FCM acceptance and physical Android behavior are not claimed by these browser tests. Tests exercise tile failure/manual editing and controlled provider responses without sending reports to real recipients.

## Apply the package

The review archive contains two alternatives. **Choose only one**:

1. If Checkpoint 1 is already applied, apply `telite-crm-checkpoint-2.patch` using `git am` on a clean review branch.
2. If starting from original base `c49cde66f70e1fc1273f81761858b764a435d132`, apply `telite-crm-checkpoints-1-2.patch` using `git am`; it contains both commits.

Do not apply the cumulative patch after the Checkpoint 2-only patch. Each package includes the complete source changes, not snippets. Patch application is verified against the appropriate base and compared with the tested final Git tree. Production changes require the existing backup-first release process; this handoff performs none.

## Stop point

Checkpoint 2 ends here. Start Capacitor / Android work only after **Proceed to Checkpoint 3**.

## Created files

- `backend/app/map_search.py`
- `backend/tests/browser_enterprise_seed.py`
- `backend/tests/test_maps_ui_api.py`
- `docs/CHECKPOINT_2.md`
- `frontend/src/enterprise/Evidence.tsx`
- `frontend/src/enterprise/Maps.tsx`
- `frontend/src/enterprise/Metadata.tsx`
- `frontend/src/enterprise/Organization.tsx`
- `frontend/src/enterprise/Reports.tsx`
- `frontend/src/enterprise/Requests.tsx`
- `frontend/src/enterprise/Settings.tsx`
- `frontend/src/enterprise/Support.tsx`
- `frontend/src/enterprise/shared.tsx`
- `frontend/src/enterprise/style.css`
- `frontend/tests/enterprise.spec.ts`

## Modified files

- `backend/app/config.py`
- `backend/app/enterprise.py`
- `backend/app/enterprise_schemas.py`
- `backend/app/main.py`
- `backend/app/provision.py`
- `backend/app/services.py`
- `compose.yaml`
- `docs/ENTERPRISE_API.md`
- `frontend/package-lock.json`
- `frontend/package.json`
- `frontend/playwright.config.ts`
- `frontend/src/api.ts`
- `frontend/src/app/Administration.tsx`
- `frontend/src/features/Attendance.tsx`
- `frontend/src/features/Dashboard.tsx`
- `frontend/src/features/Leads.tsx`
- `frontend/src/features/Setup.tsx`
- `frontend/src/features/Tickets.tsx`
- `frontend/src/main.tsx`
- `frontend/src/views/CompanyViews.tsx`
- `frontend/src/views/OperationsWorkspace.tsx`
- `frontend/src/views/PlatformViews.tsx`
- `frontend/tsconfig.json`
- `frontend/vite.config.ts`
- `infra/production/compose.yaml`
