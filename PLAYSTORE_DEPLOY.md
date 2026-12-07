# Telite CRM Android release

Checkpoint 3 implements bundled Capacitor Android packaging for `com.telitesystems.crm`, app name **Telite CRM**, web assets `frontend/dist`. There is no remote `server.url`, background location, broad photo-library access, microphone or exact-alarm permission. App identity and package-name availability must be verified in your Play Console before first upload.

## Toolchain and install

Use Node 24, JDK 21, Android Studio supporting API 36, Android platform 36 and build tools 36.0.0 plus AGP's default 35.0.0. Capacitor core/Android/CLI 8.6.3 and each native plugin are pinned in `frontend/package-lock.json`. Gradle wrapper 8.14.3 and Android Gradle Plugin 8.13.2 are committed. Do not run `cap add android` again: the project already exists.

```bash
cd frontend
npm ci
export ANDROID_HOME="$HOME/Android/Sdk"
export VITE_API_ORIGIN=https://crm.mindhootlabs.cloud
npm run android:debug
```

Set `VITE_API_ORIGIN` to the actual deployed CRM HTTPS origin, without a path or trailing slash, before each native build. It is a public build setting, not a secret. `android:debug` runs the web production build, `cap sync android` and Gradle `assembleDebug`. The generated APK is `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. Normal `npm run build` produces the same-origin website without a native API override.

The native app uses bearer authentication with the existing backend's `client_type=native` flow. Access and native refresh tokens remain active in memory immediately after authentication; encrypted persistence runs in the background and does not block login on a storage failure. Every native storage call has a two-second bound, with exact-key reset and one write retry. Rotating refresh tokens are encrypted with Android Keystore through the pinned `@aparajita/capacitor-secure-storage` plugin, allowing silent restoration on app restart/WebView reload. Network/server errors retain the saved session and show a retry screen; explicit 401/403 rejection or sign-out clears it. Tokens are not stored in Preferences, localStorage or the APK. Preferences holds only the installation ID. The tenant API permits the exact bundled WebView origin `https://localhost` with explicit methods/headers and without cookie credentials. Platform administration remains web-only. Deploy the backend CORS change before using the Android app; never allow arbitrary origins or disable HTTPS verification.

## Camera, GPS, files and permission behavior

Attendance first presents the camera disclosure, then requests permission. Android attendance uses the registered `FrontCamera` Capacitor bridge and a CameraX activity that binds only the front lens. Capacitor's generic camera direction option is not guaranteed on Android, so it is not used to choose the attendance lens. No-front-camera devices receive an attendance-exception message. Capture is foreground-only, temporary files are removed, images are compressed to fit server limits, and users confirm/retake/cancel the preview. A killed camera process never submits an attendance action automatically; reopen the app, allow session restoration and retry. The web fallback uses front-facing `getUserMedia` and stops the stream after capture or cancellation.

Other photo attachments use `@capacitor/camera` only after a separate disclosure; the Web fallback remains the file chooser. Downloads on Android use private cache files and the system share sheet (`@capacitor/filesystem` / `@capacitor/share`); the temporary export is scheduled for cache removal five minutes after sharing. Web uses normal browser downloads.

Location disclosure precedes `@capacitor/geolocation` permission requests. The Web fallback uses `navigator.geolocation`. Only fresh foreground fixes accompany explicit work actions. Approximate/denied/stale or unavailable location is reported, with no fabricated coordinates. The final merged manifest is checked by `frontend/scripts/check-manifest.py` for required and forbidden permissions.

## Notifications and Firebase

Profile → Device notifications provides an explicit explanation and opt-in. Local reminders are generated from the authenticated tenant shift calendar and its absolute timestamps, including overnight/timezone shifts, weekly offs and approved leave. They use **inexact** alarms and may be delayed by Android battery restrictions. They are advisory; actual missed-punch checks and supervisor delivery remain server-worker responsibilities. The app resyncs when resumed after enabling reminders. Sign-out cancels local reminders and removes the server push-token association when online. Browser reminders work only while the page remains open; the durable in-app inbox is always the fallback.

To enable FCM, create a Firebase Android app with package `com.telitesystems.crm` and place its matching `google-services.json` at `frontend/android/app/google-services.json` before build/sync. This file is ignored by Git. Configure the backend worker's FCM service account separately on the server using `FCM_SERVICE_ACCOUNT_FILE`; never package that private key. Without Firebase client configuration the push button reports the setup requirement, and local reminders/inbox continue working. Permission denial does not block other screens. Verify token registration and foreground/background delivery on a physical device; a web test cannot prove Android push delivery.

## Upload signing and AAB

Create and retain the real upload key **outside the repository** (interactive passwords):

```bash
mkdir -p "$HOME/telite-signing"
keytool -genkeypair -v -keystore "$HOME/telite-signing/telite-crm-upload.jks" \
  -alias upload -keyalg RSA -keysize 3072 -validity 10000
```

Back up this key securely and use Play App Signing. Do not replace an existing application's upload key or application ID. Release signing reads environment variables only. The release task fails if signing settings are incomplete, rather than producing an unnoticed unsigned release or using a debug key.

```bash
cd frontend
export VITE_API_ORIGIN=https://crm.mindhootlabs.cloud
export CRM_KEYSTORE_PATH="$HOME/telite-signing/telite-crm-upload.jks"
export CRM_KEY_ALIAS=upload
read -rs -p 'Keystore password: ' CRM_KEYSTORE_PASSWORD; echo
export CRM_KEYSTORE_PASSWORD
read -rs -p 'Key password: ' CRM_KEY_PASSWORD; echo
export CRM_KEY_PASSWORD
export CRM_VERSION_CODE=4
export CRM_VERSION_NAME=0.3.3
npm run android:release
unset CRM_KEYSTORE_PASSWORD CRM_KEY_PASSWORD
```

Use a strictly higher `CRM_VERSION_CODE` for every Play upload. Output: `frontend/android/app/build/outputs/bundle/release/app-release.aab`. `android:release` builds/syncs before `bundleRelease`. Direct Gradle commands, after build/sync, are `./gradlew assembleDebug` and `./gradlew bundleRelease`. Do not upload an AAB signed with a temporary validation key.

```bash
cd frontend/android
jarsigner -verify -verbose -certs app/build/outputs/bundle/release/app-release.aab
./gradlew :app:lintDebug
python3 ../scripts/check-manifest.py
```

Review the release manifest too before upload. Firebase and all merged dependency permissions must match Play declarations. Debug CI artifacts are for testing and are not Play production artifacts. The Android workflow builds an APK, runs native lint and checks merged permissions on each relevant PR; it does not publish to Play or handle the real upload key.

## ADB and physical-device verification

```bash
adb devices
adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.telitesystems.crm/.MainActivity
adb logcat -c
adb logcat --pid="$(adb shell pidof -s com.telitesystems.crm)"
```

On Android 13+, test notification denial and later grant in OS Settings. Test precise/approximate location, GPS disabled, camera denial/cancellation, front-camera absence, screen rotation, background/resume during capture, process death and offline requests. Check that cancelling capture produces no attendance record. Verify both punches with photos and fresh GPS, report PDF/XLSX share, expenses, OD, notifications, sign-out and account deletion. Use a staging tenant for deletion tests. For upgrade-capable test APKs, configure persistent CRM_ANDROID signing secrets and reuse the installed app's original certificate as described in `docs/ANDROID_STORAGE_AND_UPGRADES.md`. Unsigned-identity verification builds are explicitly named `telite-crm-android-verification-only`; they cannot promise an update of a previous installation. Never uninstall a production app merely to bypass a signing mismatch. Exercise a night shift in the tenant timezone, revoke a session, and confirm another tenant cannot access records. Do not capture customer/employee data in public test screenshots or paste tokens into issue reports.

## Privacy and account deletion

Public routes `/privacy` and `/delete-account` work without authentication and are linked from every screen. The latter provides the external identity-verified support request channel `contact@telitesystems.com`. The signed-in Profile screen confirms the password, submits `/me/deletion-requests`, and revokes sessions. This queues review within 30 days; it does not falsely claim immediate erasure. Company records, immutable audit retention, reassignment and last-admin ownership need administrator handling. Establish the company's retention schedule and complete deletion/backup procedures before publishing the store listing. The privacy page explicitly describes these limits instead of inventing a retention period.

Use `https://crm.mindhootlabs.cloud/privacy` and `https://crm.mindhootlabs.cloud/delete-account` only after deploying and checking those public pages on the actual domain. The developer's declared legal identity, support inbox ownership, privacy content and data inventory must be reviewed by the account owner. The app collects employee/account details, work GPS, photos, work activity, optional receipt/financial records, diagnostics, installation ID and push token for the documented functions. It does not include an advertising SDK or face recognition. Verify exact Data Safety answers and sharing categories against the server/provider configuration; do not mark data as uncollected because it stays in a tenant workspace.

## Play Console upload

1. Open/create the app for `com.telitesystems.crm` under the actual developer account. Select Play App Signing and retain the upload certificate.
2. Complete store listing, contact details, privacy policy URL, account deletion URL, target audience, content rating, app access instructions with a review-only tenant/account, and accurate Data Safety responses.
3. Create an Internal testing release, upload the signed `app-release.aab`, inspect package/version/signing/target API and permission warnings, and resolve all blocking errors.
4. Install from the internal Play link on a real Android device, repeat the above flows and inspect the Play pre-launch report. Complete any account-specific closed-testing eligibility requirements shown by Console.
5. Promote to the eligible production track only after owner review. This code change does not upload or publish a release, create a developer account, or claim Google approval.

API 36 is configured; Google's currently published 2026 target API requirement is Android 16/API 36 for normal new apps and updates. Recheck deadlines and account eligibility at upload.

Official references: [Capacitor Android](https://capacitorjs.com/docs/v8/android), [Camera](https://capacitorjs.com/docs/v8/apis/camera), [Local notifications](https://capacitorjs.com/docs/v8/apis/local-notifications), [Push notifications](https://capacitorjs.com/docs/v8/apis/push-notifications), [Google target API](https://developer.android.com/google/play/requirements/target-sdk), [User data](https://support.google.com/googleplay/android-developer/answer/10144311), [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111).
