import { Capacitor, registerPlugin } from "@capacitor/core";
import { native } from "./runtime";
const key = "telite.auth.refresh";
const recovery = registerPlugin<{
  hasSession(): Promise<{ present: boolean }>;
  clearSession(): Promise<void>;
}>("AuthSession");
export class StoredSessionError extends Error {}
export async function bounded<T>(
  operation: Promise<T>,
  ms: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new StoredSessionError("Encrypted storage did not respond."),
            ),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function storage() {
  if (
    !native ||
    Capacitor.getPlatform() !== "android" ||
    !Capacitor.isPluginAvailable("SecureStorage")
  )
    throw new StoredSessionError(
      "Encrypted Android session storage is unavailable.",
    );
  // The plugin's plaintext Web fallback must never be loaded.
  return (await import("@aparajita/capacitor-secure-storage")).SecureStorage;
}
export async function clearStoredSession() {
  if (!native) return;
  // This also deletes orphaned ciphertext when its Keystore alias no longer exists.
  await bounded(recovery.clearSession(), 750);
}
export async function recoverStoredSession(
  read: () => Promise<string | null>,
  clear: () => Promise<void>,
): Promise<string> {
  try {
    return (await read()) || "";
  } catch {
    console.warn(
      "Saved session unavailable; clearing this device's session key.",
    );
    await clear().catch(() =>
      console.warn(
        "Session cleanup could not finish; manual sign-in remains available.",
      ),
    );
    throw new StoredSessionError(
      "Your previous session expired. Please sign in again.",
    );
  }
}
export async function readRefreshToken(): Promise<string> {
  if (!native) return "";
  return recoverStoredSession(async () => {
    const { present } = await bounded(recovery.hasSession(), 750);
    if (!present) return "";
    return bounded(
      storage().then((store) => store.getItem(key)),
      1000,
    );
  }, clearStoredSession);
}
export async function saveRefreshToken(token: string) {
  if (!native) return;
  if (!token) throw Error("The server returned no native refresh token.");
  await bounded(
    storage().then((store) => store.setItem(key, token)),
    1500,
  );
}
export const removeRefreshToken = clearStoredSession;
