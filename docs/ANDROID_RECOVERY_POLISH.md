# Android recovery and interface update

## Authentication recovery

Startup distinguishes missing credentials, rejected credentials, encrypted-storage failure, connection failure and an authenticated workspace. Empty Android storage is checked through a small native presence call before attempting decryption. The short initial checking state avoids a restoring-message flash on the empty-session fast path; actual timing depends on the device's native bridge and scheduler.

The overall startup deadline and refresh network deadline are five seconds. AbortController cancels stalled HTTP requests. Profile requests use the same startup signal. Expired or unreadable native credentials return to sign-in with a helper note. Every restore error includes **Sign in again**, which opens the form immediately and invalidates outstanding startup work. **Retry connection** is available for connectivity failures and deadlines. Network cleanup never blocks manual sign-in.

`AuthSessionPlugin` checks presence and removes only `capacitor-storage_telite.auth.refresh` from the pinned secure-storage plugin's encrypted preferences and Android Keystore. Cleanup removes orphaned ciphertext even if its key alias is missing. Tokens remain encrypted through the existing AES-GCM plugin. No access or refresh token is saved in browser storage or Capacitor Preferences; warning logs contain no credentials or raw native errors.

## Backend organization

`app/enterprise.py` remains the compatibility entry point. Its routers are composed from:

| Module | Responsibility |
| --- | --- |
| `routers/common.py` | Tenant-scoped lookup, organization permissions, media ownership, approval helpers |
| `routers/hierarchy.py` | Industry settings, hierarchy, departments, employee policy, custom metadata |
| `routers/shifts_attendance.py` | Rosters, rotation, calendar, work sites and attendance/receipt media |
| `routers/overduty_expenses.py` | Claims, OD, supervisor decisions and reimbursement summaries |
| `routers/whatsapp_reports.py` | WhatsApp configuration, test delivery and delivery-job visibility |
| `routers/audit_support.py` | Event logs, support, help directory, messages and push-device registration |

Existing helper imports used by workers and attendance are re-exported. The canonical OpenAPI document is identical before and after the split across all 89 API paths. Business SQL and authorization checks are moved intact; no migration or production-data change is required.

## Interface

Core and enterprise CSS use the single token block in `src/style.css`, including spacing, radii, semantic colors and safe-area insets. Sign-in has password visibility, autofill and inline field validation. A global connectivity banner is visible offline; work forms pause while offline and navigation remains usable. Successful punch, expense, OD and ticket updates publish dismissible, expiring toasts. Loading placeholders and empty-state cards distinguish waiting from empty results. Gesture-safe spacing and 44px-or-larger interactive controls are retained on mobile.

## Verification and device acceptance

Step 1 passed 82 Pytest tests and 22 Playwright tests before the refactor and interface work. Post-refactor Pytest passed all 82 tests, and the API contract comparison passed. The final browser suite passed all 23 tests, including password visibility, autofill, validation, offline feedback, punch/expense/OD/ticket toasts and customer signature capture. The frontend production build and Capacitor sync passed for Android 0.3.2 (versionCode 3).

Android storage failure tests use a simulated Capacitor bridge to exercise empty storage, decryption errors and unresponsive reads. Backend tests use a real disposable PostgreSQL database and verify missing/malformed credentials, native rotation and revocation. Browser timeout tests interrupt real request transport, then retry the real API. These tests do not prove physical-device Keystore behavior.

Install the rebuilt APK, then verify fresh-install sign-in, sign-in/restart restoration, manual sign-in after a restore timeout, offline/reconnect, password visibility, work-action confirmation and gesture-bar spacing on a physical Android device. APK updates require the same signing certificate as the installed app. Build and upload steps remain in `../PLAYSTORE_DEPLOY.md`.
