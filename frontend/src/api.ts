import { native, endpoint } from "./native/runtime";
import {
  readRefreshToken,
  saveRefreshToken,
  removeRefreshToken,
  StoredSessionError,
  cancelSessionPersistence,
} from "./native/session";
export type Mode = "platform" | "tenant";
export class SessionExpiredError extends Error {}
let access = "",
  nativeRefresh = "";
let accessMode: Mode | null = null;
let authEpoch = 0;
let ending = false;
const recoverable = new Set<Mode>();
export const hasRecoverableSession = (mode: Mode) =>
  !explicitlySignedOut(mode) && recoverable.has(mode);
const refreshing = new Map<Mode, { epoch: number; promise: Promise<void> }>();
export function clearAccess() {
  cancelSessionPersistence();
  recoverable.clear();
  access = "";
  nativeRefresh = "";
  accessMode = null;
  authEpoch++;
}
export function cookie(name: string) {
  return (
    document.cookie
      .split("; ")
      .find((x) => x.startsWith(name + "="))
      ?.slice(name.length + 1) || ""
  );
}
const prefix = (mode: Mode) =>
  mode === "platform" ? "/api/v1/platform/auth" : "/api/v1/auth";
export const explicitlySignedOut = (mode: Mode) =>
  localStorage.getItem("telite-signed-out-" + mode) === "true";
function identity(token: string) {
  try {
    const claims = JSON.parse(
      atob(token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")),
    );
    return `${claims.tid || "platform"}:${claims.sub}`;
  } catch {
    throw Error("The server returned an invalid access token.");
  }
}
async function installSession(mode: Mode, data: any, epoch: number) {
  if (epoch !== authEpoch) throw Error("Session restoration was superseded.");
  if (typeof data.access_token !== "string")
    throw Error("The server returned no access token.");
  const nextIdentity = identity(data.access_token);
  if (access && accessMode === mode && identity(access) !== nextIdentity) {
    clearAccess();
    window.dispatchEvent(
      new CustomEvent("telite-auth-context", { detail: mode }),
    );
    throw Error("Your signed-in account changed. Restoring its workspace.");
  }
  if (native && (typeof data.refresh_token !== "string" || !data.refresh_token))
    throw Error("The server returned no native refresh token.");
  if (epoch !== authEpoch) throw Error("Session restoration was superseded.");
  access = data.access_token;
  nativeRefresh = data.refresh_token || "";
  accessMode = mode;
  if (native) {
    const token = nativeRefresh;
    void saveRefreshToken(
      token,
      () => epoch === authEpoch && nativeRefresh === token && !ending,
    )
      .then(() => {
        if (epoch === authEpoch && nativeRefresh === token)
          recoverable.add(mode);
      })
      .catch(() => {
        if (epoch === authEpoch) recoverable.delete(mode);
        console.warn(
          "Session is active in memory. Encrypted persistence failed; sign-in may be required after restart.",
        );
      });
  }
}
export async function login(mode: Mode, body: unknown) {
  if (native && mode === "platform")
    throw Error("Use the web platform console for platform administration.");
  ending = false;
  clearAccess();
  const epoch = authEpoch;
  if (native) body = { ...(body as object), client_type: "native" };
  const data = await call(
    prefix(mode) + "/login",
    { method: "POST", body: JSON.stringify(body) },
    mode,
    false,
  );
  await installSession(mode, data, epoch);
  localStorage.removeItem("telite-signed-out-" + mode);
}
export async function refresh(
  mode: Mode,
  signal?: AbortSignal,
  onCredentialReady?: () => void,
) {
  if (ending || explicitlySignedOut(mode))
    throw new SessionExpiredError("You are signed out. Please sign in again.");
  const previous = refreshing.get(mode);
  if (previous?.epoch === authEpoch) return previous.promise;
  const epoch = authEpoch;
  const operation = async () => {
    if (epoch !== authEpoch) throw Error("Session restoration was superseded.");
    let token = "";
    try {
      token = native ? nativeRefresh || (await readRefreshToken()) : "";
    } catch (error) {
      if (error instanceof StoredSessionError)
        throw new SessionExpiredError(error.message);
      throw error;
    }
    if (epoch !== authEpoch || signal?.aborted)
      throw Error("Session restoration was cancelled.");
    if (!native && !cookie(mode + "_csrf"))
      throw new SessionExpiredError("No saved session. Please sign in.");
    if (native && !token) {
      clearAccess();
      window.dispatchEvent(
        new CustomEvent("telite-auth-expired", { detail: mode }),
      );
      throw new SessionExpiredError("No saved session. Please sign in.");
    }
    if (native) nativeRefresh = token;
    recoverable.add(mode);
    onCredentialReady?.();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, 5000);
    let response: Response;
    try {
      response = await fetch(endpoint(prefix(mode) + "/refresh"), {
        method: "POST",
        signal: controller.signal,
        credentials: native ? "omit" : "include",
        headers: {
          "Content-Type": "application/json",
          ...(native ? {} : { "X-CSRF-Token": cookie(mode + "_csrf") }),
        },
        body: JSON.stringify(native ? { refresh_token: token } : {}),
      });
      if (epoch !== authEpoch)
        throw Error("Session restoration was superseded.");
      if (response.status === 401 || response.status === 403) {
        clearAccess();
        void removeRefreshToken().catch(() =>
          console.warn("Could not finish local session cleanup."),
        );
        window.dispatchEvent(
          new CustomEvent("telite-auth-expired", { detail: mode }),
        );
        throw new SessionExpiredError(
          "Your session has ended. Please sign in again.",
        );
      }
      if (!response.ok)
        throw Error(
          response.status === 429
            ? "Session restoration is temporarily rate limited. Wait and retry."
            : "The server could not restore your session. Retry shortly.",
        );
      await installSession(mode, await response.json(), epoch);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  };
  // Read the latest cookie/CSRF pair inside the cross-tab lock.
  const promise: Promise<void> = (
    !native && navigator.locks
      ? navigator.locks.request("telite-refresh-" + mode, operation)
      : operation()
  )
    .then(() => undefined)
    .finally(() => {
      if (refreshing.get(mode)?.promise === promise) refreshing.delete(mode);
    });
  refreshing.set(mode, { epoch, promise });
  return promise;
}
export function abandonSession(mode: Mode) {
  localStorage.setItem("telite-signed-out-" + mode, "true");
  const token = nativeRefresh;
  clearAccess();
  void removeRefreshToken().catch(() =>
    console.warn("Could not finish local session cleanup."),
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  void fetch(endpoint(prefix(mode) + "/logout"), {
    method: "POST",
    credentials: native ? "omit" : "include",
    signal: controller.signal,
    headers: {
      "Content-Type": "application/json",
      ...(native ? {} : { "X-CSRF-Token": cookie(mode + "_csrf") }),
    },
    body: JSON.stringify(native ? { refresh_token: token } : {}),
  })
    .catch(() => {})
    .finally(() => clearTimeout(timer));
}
export async function logout(mode: Mode) {
  ending = true;
  localStorage.setItem("telite-signed-out-" + mode, "true");
  // Finish rotation before revoking its replacement; never restore after logout.
  await Promise.allSettled([...refreshing.values()].map((r) => r.promise));
  try {
    const { stopReminders } = await import("./native/Notifications");
    await stopReminders();
    const token = native ? nativeRefresh || (await readRefreshToken()) : "";
    if (native && access) {
      const { installationId } = await import("./native/runtime");
      await call(
        "/api/v1/me/push-device",
        {
          method: "PUT",
          body: JSON.stringify({
            installation_id: await installationId(),
            token: null,
          }),
        },
        "tenant",
        false,
      ).catch(() => {});
    }
    await call(
      prefix(mode) + "/logout",
      {
        method: "POST",
        body: JSON.stringify(native ? { refresh_token: token } : {}),
        headers: native ? {} : { "X-CSRF-Token": cookie(mode + "_csrf") },
      },
      mode,
      false,
    );
  } finally {
    clearAccess();
    try {
      await removeRefreshToken().catch(() =>
        console.warn(
          "Signed out locally; encrypted session cleanup could not finish.",
        ),
      );
    } finally {
      const { clearInstallation, FrontCamera } =
        await import("./native/runtime");
      try {
        if (native && (await FrontCamera.configuration()).pushConfigured) {
          const { PushNotifications } =
            await import("@capacitor/push-notifications");
          await PushNotifications.unregister();
        }
      } finally {
        await clearInstallation();
        ending = false;
      }
    }
  }
}
export async function call(
  path: string,
  options: RequestInit = {},
  mode: Mode = "platform",
  retry = true,
): Promise<any> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) || {}),
  };
  const requestEpoch = authEpoch;
  const sentAccess = accessMode === mode ? access : "";
  if (sentAccess) headers.Authorization = "Bearer " + sentAccess;
  const request = () =>
    fetch(endpoint(path), {
      ...options,
      headers,
      credentials: native ? "omit" : "include",
    });
  let response: Response;
  try {
    response = await request();
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (headers["Idempotency-Key"]) {
      try {
        response = await request();
      } catch {
        throw new Error(
          "Connection lost. Refresh the record or list to check whether this action completed before trying again.",
        );
      }
    } else throw error;
  }
  if (response.status === 401 && retry) {
    if (requestEpoch !== authEpoch)
      throw Error(
        "Your session changed. Reload this record before trying again.",
      );
    // A slower 401 may belong to the token another request already replaced.
    if (!access || access === sentAccess || accessMode !== mode)
      await refresh(mode);
    if (requestEpoch !== authEpoch)
      throw Error(
        "Your session changed. Reload this record before trying again.",
      );
    return call(path, options, mode, false);
  }
  if (response.status === 204) return null;
  if (
    response.ok &&
    (response.headers.get("content-type")?.includes("application/pdf") ||
      response.headers.get("content-type")?.includes("text/csv") ||
      response.headers.get("content-type")?.includes("spreadsheetml") ||
      response.headers.get("content-type")?.startsWith("image/"))
  )
    return response.blob();
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = body.error?.code || "REQUEST_FAILED";
    const messages: Record<string, string> = {
      VERSION_CONFLICT: "This record changed. Reload it before saving.",
      CONSTRAINT_CONFLICT:
        "This conflicts with an existing record or the employee limit.",
      INVALID_CREDENTIALS: "Check your credentials and authenticator code.",
      INVALID_INPUT: "Check the form fields and try again.",
      LAST_ADMIN_PROTECTED:
        "Assign another administrator before removing the last one.",
      TENANT_INACTIVE:
        "This company is suspended or its subscription has expired.",
      RATE_LIMITED: "Too many attempts. Please try again later.",
      ATTENDANCE_PHOTO_REQUIRED:
        "Capture a fresh selfie before punching attendance.",
      FRESH_SELFIE_REQUIRED: "The photo expired. Retake it and try again.",
      OD_WINDOW_EXPIRED:
        "The OD approval window has expired. Contact your Level 1 administrator.",
      SELF_APPROVAL_FORBIDDEN: "You cannot approve your own request.",
      REPORTING_SUPERVISOR_REQUIRED:
        "Ask your administrator to assign your reporting supervisor.",
      HIERARCHY_ADMIN_REQUIRED:
        "Only Level 1 or 2 administrators can change these settings.",
      WHATSAPP_NOT_CONFIGURED:
        "Save a sender phone ID, access token and recipients before sending a test report.",
      GEOCODER_BUSY: "Address search is busy. Wait a moment and search again.",
      GEOCODER_UNAVAILABLE:
        "Address search is unavailable. Place the pin or enter coordinates instead.",
      QUOTA_BELOW_CURRENT_USAGE: "The new limit is below current usage.",
    };
    throw new Error(messages[code] || code.replaceAll("_", " "));
  }
  return body;
}
