# Checkpoint 3 — Android packaging and release handoff

Base: `3099afb09fe827aeceb22247c6b5cfed094c1a92`. Review branch: `feature/checkpoint-3-android`. No production deployment, Play upload, real upload-key creation or database migration is performed by this checkpoint.

## Delivered behavior

- Bundled Capacitor Android application `com.telitesystems.crm` / Telite CRM, pinned major-8 plugins, API/target 36, Gradle wrapper with checksum, branded icon/splash and environment-based release signing.
- Foreground native GPS with Web fallback and disclosures for attendance/work check-ins **and branch setup**. Fresh front-camera-only attendance capture uses a registered CameraX bridge; generic native photo attachments use Capacitor Camera, with browser capture/file fallbacks. Preview, cancel, retake, permission denial and unavailable hardware do not submit an attendance record.
- HTTPS API build configuration and exact `https://localhost` tenant API CORS without cookie credentials. Native tenant refresh tokens now use Keystore encryption (see `SESSION_RESTORATION.md`); platform administration stays web-only. Preferences stores only the resettable installation ID.
- Optional local shift reminders, native push registration with explicit Firebase-configuration feedback, browser notification fallback, in-app inbox, sign-out cleanup and private-cache export sharing. Actual missed attendance checks remain on the existing tenant-scoped server worker.
- Public `/privacy` and `/delete-account` routes, existing password-confirmed in-app deletion request, revoked-device/push-token cleanup, native app version/platform diagnostics and defensive logout UI cleanup.
- Android debug build/lint/merged-permission CI and expanded Playwright verification, including branch location disclosure, mobile public privacy/deletion help, notification disclosure and session-revoking deletion.

## Changed/created source

- `.github/workflows/android.yml`: debug APK build, native lint, merged-manifest inspection and APK/report artifacts.
- `frontend/android/`: generated Android project, wrapper, SDK/Gradle settings, signing guard, manifest, private file provider, backup exclusions, native `MainActivity`, `FrontCameraPlugin`, `FrontCameraActivity`, branded resources.
- `frontend/capacitor.config.ts`, `frontend/package.json`, `frontend/package-lock.json`, `.gitignore`, `.gitattributes`: pinned plugins and build integration; generated assets, credentials and build products remain excluded.
- `frontend/scripts/android-build.mjs`, `frontend/scripts/check-manifest.py`: validated native build entry point and merged-permission checks.
- `frontend/src/native/runtime.ts`, `Notifications.tsx`, `Privacy.tsx`, `env.d.ts`: adapters, reminders, app lifecycle, public routes and native build types.
- `frontend/src/api.ts`, `main.tsx`, `style.css`, `app/Administration.tsx`, `views/OperationsWorkspace.tsx`: native authentication/cleanup, app entry point, safe-area/privacy links and Profile notifications.
- `frontend/src/components/LocationDisclosure.tsx`, `enterprise/Evidence.tsx`, `Maps.tsx`, `Support.tsx`, `shared.tsx`: native/Web GPS and camera paths, disclosures, diagnostics and export sharing.
- `backend/app/main.py`, `backend/app/privacy.py`, `backend/tests/test_mobile_cors.py`: exact native-origin CORS and tenant-scoped deletion device cleanup with integration coverage.
- `frontend/tests/mobile.spec.ts`, `frontend/tests/enterprise.spec.ts`: browser regression coverage; no skipped tests or mocked API responses added.
- `PLAYSTORE_DEPLOY.md`: executable build, signing, ADB, Firebase, privacy, Play Console and physical-device instructions.

## Verification

- PostgreSQL integration suite: **79 passed**, using existing non-owner roles and migration preservation tests.
- Browser integration: **12 passed**, including all previous flows; no retries or skipped tests were added.
- Production frontend build and Capacitor sync passed.
- Android debug APK, app native lint and merged permission checks passed. Background location, broad photo/storage, microphone and exact-alarm permissions are forbidden by the checker. Android backup/transfer is disabled for app data.
- APK 16 KB ZIP alignment check passed. This does not replace Play's native-library/device compatibility analysis.
- `bundleRelease` was built and its JAR signature checked using an explicitly temporary validation-only key outside the repository. The key was deleted. That validation AAB is **not a Play upload deliverable**.
- A release build without signing credentials was tested and correctly rejected. No debug-key fallback is configured for release.
- Ruff, formatting and whitespace checks passed; existing migration files and tenant isolation mechanisms are preserved.

## Owner steps before Play release

Follow `PLAYSTORE_DEPLOY.md`. Supply the real upload key locally/through protected CI secrets, verify a monotonically increasing version code, and configure the matching Firebase client file plus backend FCM service account if push is to be enabled. Test the release on physical devices, including front camera, permission denial, GPS accuracy, lifecycle/process death, timezone/night shift and push delivery. Review the legal developer identity, retention/deletion operations and Data Safety answers, then upload through internal testing before any public promotion. No provider keys or passwords should be shared in chat or committed to Git.

Implementation review is the checkpoint boundary. Merge, production deployment and Play publication require the owner's next instruction.
