# Persistent session restoration

The browser and Android app restore sessions before rendering the sign-in form. Access tokens remain in memory. Refreshing preserves the URL and account-scoped workspace tab. Browser storage contains only UI preferences and explicit sign-out flags, never tokens.

## Browser

Startup calls the existing tenant `/api/v1/auth/refresh` or platform `/api/v1/platform/auth/refresh` endpoint with credentials, then loads the authenticated user and workspace. Refresh cookies are HttpOnly, use SameSite=Lax and path `/`, and persist for the configured refresh TTL. Production must retain `COOKIE_SECURE=true` and HTTPS. This flow assumes the existing same-site web deployment; arbitrary cross-site web hosting requires a separate cookie/CORS policy review.

On rotation the server expires the previous path-scoped cookie before issuing the root cookie, preventing duplicate cookie names during upgrades. Logout expires both paths. Server-side family rotation, replay detection, absolute expiry, revocation and tenant scoping remain enforced.

Concurrent unauthorized requests share one refresh promise and retry once. Web Locks serialize refresh across browser tabs where supported. Requests from a superseded account context cannot be replayed under a different account. Network failures, rate limiting and server errors retain the saved session and offer manual sign-in. Connectivity failures also offer a retry action. Authentication rejection clears the session; explicit sign-out also records a nonsecret flag to prevent restoration after an offline logout.

## Android

`@aparajita/capacitor-secure-storage` 8.0.1 stores the refresh credential using Android Keystore-backed AES-GCM encryption. Only the native Android implementation is loaded; the plugin's browser fallback is never used. No auth credentials are stored in Capacitor Preferences, localStorage or sessionStorage. Native bridge logging is disabled.

Native login sends `client_type: "native"`. Startup reads the encrypted refresh token, posts it as JSON to the existing refresh endpoint, and activates the new in-memory tokens immediately. Encrypted persistence is attempted in the background; a storage failure does not revoke or block the active session. Native requests omit cookies. Logout removes the exact secure-storage key and revokes the server session. Missing credentials open sign-in immediately. Storage errors trigger exact-key cleanup and open sign-in with an expiry helper note, without falling back to plaintext storage.

Version 0.3.3 defaults to Android versionCode 4; CI uses monotonically increasing `1000 + run_number` codes. Build with the production HTTPS API origin and sync before compiling, as documented in `../PLAYSTORE_DEPLOY.md`. Existing installations require one new sign-in because earlier APKs kept the refresh credential only in memory. Install updates using the same signing certificate; uninstalling removes local session data. A debug APK cannot update an installation signed with a different certificate.

## Verification

Startup and refresh requests have five-second deadlines. Empty native storage is detected before decryption. Unreadable or unresponsive encrypted storage is cleared and returns to sign-in. A network timeout preserves the saved credential and offers Sign in again and Retry connection. Late startup completion cannot replace the manual sign-in screen with an outdated workspace. See `ANDROID_RECOVERY_POLISH.md` for recovery details and device acceptance checks.

Automated coverage includes persistent cookie flags, cookie rotation and logout revocation, native JSON rotation with preserved family/absolute expiry, browser reload with no login flash and unchanged URL, restored report selection, recoverable network failure, concurrent unauthorized requests with one refresh, and explicit logout followed by reload. Existing tenant-isolation and feature tests remain included.

Before distributing an APK, test on a physical Android device: sign in, force-stop/reopen, reload the WebView, disconnect/reconnect the network, explicitly sign out/reopen, and revoke the session from another client. These device scenarios are distinct from the automated browser suite and native compile/lint checks.

See `ANDROID_STORAGE_AND_UPGRADES.md` for two-second native storage limits, persistence recovery and signing requirements for in-place APK updates.
