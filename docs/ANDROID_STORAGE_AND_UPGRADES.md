# Android session storage and upgrade installs

## Login and encrypted storage

The pinned engine is `@aparajita/capacitor-secure-storage` 8.0.1. Capacitor sync links `:aparajita-capacitor-secure-storage` in both generated Gradle files. MainActivity explicitly registers its native `SecureStorage` class and the application's `AuthSessionPlugin` adapter.

The original login path awaited an encrypted write before installing the memory session and revoked the new server session when that write failed. Login now validates and activates the access/refresh tokens in memory first. Profile loading and authenticated API calls proceed immediately. Persistence runs in the background; a failure logs a generic warning rather than blocking entry or revoking the session. Memory-only sessions can continue rotating tokens while the app stays open, but may require sign-in after a restart if storage remains unavailable. There is no plaintext persistence fallback.

The adapter calls the pinned Android engine directly instead of its asynchronous JavaScript facade. Android's engine returns null for a missing value. The package's synchronize setting is an iOS Keychain option; its JavaScript implementation does nothing on Android, so calling it cannot fix an Android bridge stall.

All native presence/read/write/remove calls have a two-second JavaScript timeout. Auth storage operations run on a dedicated serial native executor, isolating a slow Keystore provider from Capacitor's shared camera/location plugin handler. A failed write triggers exact-key cleanup and one retry. The complete background recovery may take multiple bounded operations; it never delays navigation. Revisions and ordered writes/removes prevent a superseded account or logout from being overwritten by queued persistence.

The only key removed is `capacitor-storage_telite.auth.refresh`, including orphaned ciphertext whose Keystore alias disappeared. No global storage clear is used. Storage payloads and raw native errors are not logged. The sign-in screen does not offer Resume existing session unless a recoverable session has actually been detected; automatic startup restoration and its error screen already handle reconnecting.

## Why an installed APK may refuse an update

Android updates need the same application ID (`com.telitesystems.crm`) and signing identity, with an increasing version code. Changing the displayed version name alone cannot fix a certificate mismatch. The previous CI configuration allowed the Android tools to generate disposable runner debug keys. If the private key used for an installed APK was discarded with its runner, that APK's public certificate cannot recreate it. A new unrelated key cannot update that installation. Preserve and reuse an existing original key whenever it is available. For Play-installed apps, use Play App Signing and the Play update channel; an upload key is not necessarily the certificate on a Play-installed APK.

Official signing guidance: https://developer.android.com/studio/publish/app-signing

## Persistent CI signing

This workflow produces internal test APKs. Keep production release/Play signing separate. Configure these repository Actions secrets using the **original test APK** signing keystore:

| Secret | Value |
| --- | --- |
| `CRM_ANDROID_KEYSTORE_BASE64` | Base64 bytes of the original JKS/PKCS12 file |
| `CRM_ANDROID_KEYSTORE_PASSWORD` | Its store password |
| `CRM_ANDROID_KEY_ALIAS` | Existing signing-key alias |
| `CRM_ANDROID_KEY_PASSWORD` | Its key password |
| `CRM_ANDROID_CERT_SHA256` | Optional public certificate SHA-256 pin, with or without colons |

Keys are decoded only into the runner's private temporary directory. They are never committed, cached or uploaded as artifacts. Partial signing configuration fails explicitly. Configured builds are named **telite-crm-android-upgrade**. Without these secrets, CI still verifies the code but names its artifact **telite-crm-android-verification-only** and records the limitation in the job summary. Neither that name nor a configured key proves compatibility with an arbitrary installed APK; compare its certificate with the installed build.

CI version codes are `1000 + GITHUB_RUN_NUMBER`, increasing across subsequent runs of the same workflow. Local builds default to versionCode 4/versionName 0.3.3. When updating a CI-built app locally, explicitly choose a version code above that installed app's code. Keep signing-key backups and their credentials in your private signing vault. Do not generate a replacement key to update an existing installation.

## Build and verify an in-place upgrade

Set `VITE_API_ORIGIN` as documented in `../PLAYSTORE_DEPLOY.md`. Export the existing key's absolute path as `CRM_DEBUG_KEYSTORE_PATH`, its credentials as `CRM_DEBUG_KEYSTORE_PASSWORD`, `CRM_DEBUG_KEY_ALIAS`, `CRM_DEBUG_KEY_PASSWORD`, and a strictly higher `CRM_VERSION_CODE`. Keep the old APK outside the build output directory and set `CRM_PREVIOUS_APK` to its path. Then run from frontend:

```sh
npm ci
npm run android:upgrade
```

This performs the web build, Capacitor sync, signed assembleDebug and binary verification. It fails on missing signing settings. The verifier checks real APK signatures, application ID, signer certificate and versionCode against the previous APK. It writes public `signing-info.json` next to the APK. You can also compare already-built files directly:

```sh
node scripts/verify-android-upgrade.mjs "$CRM_NEW_APK" "$CRM_PREVIOUS_APK"
adb install -r "$CRM_NEW_APK"
```

`adb install -r` requests a data-preserving update; it cannot bypass a certificate mismatch. Verify force-stop/reopen, existing login restoration and retained company data on a physical device after installing. Binary compatibility checks do not constitute physical-device installation testing.

## Verification

Browser tests inject native bridge failures while forwarding authentication and workspace requests to the real disposable PostgreSQL-backed test API. They cover stalled writes, repeated failures, reset/retry recovery, memory-session refresh and absence of plaintext tokens in browser storage. Native builds validate actual Java bridge methods, plugin linkage and manifest permissions. Upgrade verification compares real signed APKs, rejecting certificate mismatch and non-increasing version codes.

Local verification passed all 26 browser tests, including successful memory-session login, refresh and logout despite failed encrypted writes/removal. Binary tests used a temporary validation key to verify a same-certificate 4→5 version upgrade and rejection of a different signer or non-increasing version. The temporary key is discarded and is not a release signing identity.
