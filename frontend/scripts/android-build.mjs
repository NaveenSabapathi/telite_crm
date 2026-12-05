import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const mode = process.argv[2];
if (!["debug", "release"].includes(mode))
  throw Error("Use android-build.mjs debug or release");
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
