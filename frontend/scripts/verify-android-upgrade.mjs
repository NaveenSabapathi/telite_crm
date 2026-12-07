import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const apk =
  process.argv[2] ||
  path.join(root, "android/app/build/outputs/apk/debug/app-debug.apk");
const previous = process.argv[3];
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk)
  throw Error("Set ANDROID_HOME to verify the APK signing certificate.");
const buildToolsVersion = process.env.CRM_BUILD_TOOLS_VERSION || "36.0.0";
const tools = path.join(sdk, "build-tools", buildToolsVersion);
if (!existsSync(tools))
  throw Error(
    "Install Android build-tools " +
      buildToolsVersion +
      " before verifying APKs.",
  );
function run(binary, args) {
  const java = process.env.JAVA_HOME
    ? path.join(
        process.env.JAVA_HOME,
        "bin",
        process.platform === "win32" ? "java.exe" : "java",
      )
    : "java";
  const executable =
    binary === "apksigner"
      ? java
      : path.join(tools, "aapt" + (process.platform === "win32" ? ".exe" : ""));
  const commandArgs =
    binary === "apksigner"
      ? ["-jar", path.join(tools, "lib/apksigner.jar"), ...args]
      : args;
  const result = spawnSync(executable, commandArgs, { encoding: "utf8" });
  if (result.error || result.status !== 0)
    throw Error(
      `Android ${binary} verification failed: ${result.error?.message || result.stderr}`,
    );
  return result.stdout;
}
function inspect(file) {
  if (!existsSync(file)) throw Error("APK does not exist: " + file);
  const signed = run("apksigner", ["verify", "--print-certs", file]);
  const fingerprints = [
    ...signed.matchAll(
      /^Signer(?:\s+\([^\r\n]*\))?\s+#\d+ certificate SHA-256 digest:\s*([a-fA-F0-9]{64})\b/gm,
    ),
  ]
    .map((m) => m[1].toLowerCase())
    .sort();
  if (!fingerprints.length)
    throw Error(
      "Could not parse the verified certificate from apksigner " +
        buildToolsVersion +
        ": " +
        signed,
    );
  const pkg = run("aapt", ["dump", "badging", file]).match(
    /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'/m,
  );
  if (!pkg) throw Error("Could not read APK package metadata.");
  return {
    applicationId: pkg[1],
    versionCode: Number(pkg[2]),
    versionName: pkg[3],
    certificateSha256: fingerprints,
  };
}
const current = inspect(apk);
if (current.applicationId !== "com.telitesystems.crm")
  throw Error("Unexpected application ID; this APK cannot update Telite CRM.");
const expected = process.env.CRM_DEBUG_CERT_SHA256?.replaceAll(
  ":",
  "",
).toLowerCase();
if (
  expected &&
  (!/^[a-f0-9]{64}$/.test(expected) ||
    current.certificateSha256.length !== 1 ||
    current.certificateSha256[0] !== expected)
)
  throw Error("APK signing certificate does not match CRM_DEBUG_CERT_SHA256.");
if (previous) {
  const old = inspect(previous);
  if (
    old.applicationId !== current.applicationId ||
    JSON.stringify(old.certificateSha256) !==
      JSON.stringify(current.certificateSha256)
  )
    throw Error(
      "Upgrade rejected: application ID or signing certificate differs from the installed APK. The original signing key is required.",
    );
  if (current.versionCode <= old.versionCode)
    throw Error("Upgrade rejected: use a strictly higher CRM_VERSION_CODE.");
}
const result = {
  ...current,
  persistentSigningConfigured: Boolean(process.env.CRM_DEBUG_KEYSTORE_PATH),
  previousApkVerified: Boolean(previous),
};
writeFileSync(
  path.join(path.dirname(apk), "signing-info.json"),
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify(result, null, 2));
