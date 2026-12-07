import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const mode = process.argv[2];
if (!["debug", "release", "upgrade"].includes(mode))
  throw Error("Use android-build.mjs debug, upgrade or release");
const origin = process.env.VITE_API_ORIGIN;
if (
  !origin ||
  new URL(origin).protocol !== "https:" ||
  new URL(origin).origin !== origin ||
  new URL(origin).username ||
  new URL(origin).password
)
  throw Error(
    "VITE_API_ORIGIN must be the HTTPS CRM origin without path or trailing slash.",
  );
if (
  process.env.CRM_VERSION_CODE &&
  (!/^[1-9][0-9]*$/.test(process.env.CRM_VERSION_CODE) ||
    Number(process.env.CRM_VERSION_CODE) > 2100000000)
)
  throw Error(
    "CRM_VERSION_CODE must be a positive Android version code at most 2100000000.",
  );
if (mode === "upgrade") {
  for (const key of [
    "CRM_DEBUG_KEYSTORE_PATH",
    "CRM_DEBUG_KEYSTORE_PASSWORD",
    "CRM_DEBUG_KEY_ALIAS",
    "CRM_DEBUG_KEY_PASSWORD",
    "CRM_VERSION_CODE",
  ])
    if (!process.env[key])
      throw Error(
        "Upgrade build requires " +
          key +
          ". Reuse the installed app's signing key.",
      );
  process.env.CRM_REQUIRE_UPGRADE_SIGNING = "true";
}
if (mode === "release") {
  for (const key of [
    "CRM_KEYSTORE_PATH",
    "CRM_KEYSTORE_PASSWORD",
    "CRM_KEY_ALIAS",
    "CRM_KEY_PASSWORD",
    "CRM_VERSION_CODE",
  ])
    if (!process.env[key]) throw Error("Missing release setting: " + key);
  if (!/^[1-9][0-9]*$/.test(process.env.CRM_VERSION_CODE))
    throw Error("CRM_VERSION_CODE must be a positive Play version code.");
}
for (const [command, args, cwd] of [
  ["npm", ["run", "build"], root],
  ["npx", ["cap", "sync", "android"], root],
  [
    "./gradlew",
    [
      mode === "release" ? ":app:bundleRelease" : ":app:assembleDebug",
      "--no-daemon",
    ],
    root + "/android",
  ],
]) {
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

if (mode !== "release") {
  const result = spawnSync(
    process.execPath,
    [
      "scripts/verify-android-upgrade.mjs",
      ...(process.env.CRM_PREVIOUS_APK
        ? [
            "android/app/build/outputs/apk/debug/app-debug.apk",
            process.env.CRM_PREVIOUS_APK,
          ]
        : []),
    ],
    { cwd: root, env: process.env, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
