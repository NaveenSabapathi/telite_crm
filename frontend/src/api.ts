import { native, endpoint } from "./native/runtime";
export type Mode = "platform" | "tenant";
let access = "";
let nativeRefresh = "";
let refreshing: Promise<void> | null = null;
export function clearAccess() {
  access = "";
  nativeRefresh = "";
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
export async function login(mode: Mode, body: unknown) {
  if (native && mode === "platform")
    throw Error("Use the web platform console for platform administration.");
  if (native) body = { ...(body as object), client_type: "native" };
  const data = await call(
    prefix(mode) + "/login",
    { method: "POST", body: JSON.stringify(body) },
    mode,
    false,
  );
  access = data.access_token;
  nativeRefresh = data.refresh_token || "";
}
export async function refresh(mode: Mode) {
  if (!refreshing) {
    refreshing = (async () => {
      const r = await fetch(endpoint(prefix(mode) + "/refresh"), {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": cookie(mode + "_csrf"),
        },
        body: JSON.stringify(native ? { refresh_token: nativeRefresh } : {}),
      });
      if (!r.ok) {
        clearAccess();
        throw new Error("Your session has ended. Please sign in again.");
      }
      const data = await r.json();
      access = data.access_token;
      nativeRefresh = data.refresh_token || "";
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}
export async function logout(mode: Mode) {
  try {
    const { stopReminders } = await import("./native/Notifications");
    await stopReminders();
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
      ).catch(() => {});
    }
    await call(
      prefix(mode) + "/logout",
      {
        method: "POST",
        body: JSON.stringify(native ? { refresh_token: nativeRefresh } : {}),
        headers: { "X-CSRF-Token": cookie(mode + "_csrf") },
      },
      mode,
      false,
    );
  } finally {
    clearAccess();
    const { clearInstallation, FrontCamera } = await import("./native/runtime");
    try {
      if (native && (await FrontCamera.configuration()).pushConfigured) {
        const { PushNotifications } =
          await import("@capacitor/push-notifications");
        await PushNotifications.unregister();
      }
    } finally {
      await clearInstallation();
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
  if (access) headers.Authorization = "Bearer " + access;
  const request = () =>
    fetch(endpoint(path), { ...options, headers, credentials: "same-origin" });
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
    await refresh(mode);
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
