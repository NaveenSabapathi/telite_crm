import { Capacitor, registerPlugin } from "@capacitor/core";
import { native } from "./runtime";
// These native method names and key prefix belong to the pinned 8.0.1 plugin.
// Using its Android bridge directly avoids loading its JS facade or Web fallback.
const prefixedKey = "capacitor-storage_telite.auth.refresh";
const recovery = registerPlugin<{
  hasSession(): Promise<{ present: boolean }>;
  getSession(options: {
    prefixedKey: string;
  }): Promise<{ data: string | null }>;
  setSession(options: { prefixedKey: string; data: string }): Promise<void>;
  clearSession(): Promise<void>;
}>("AuthSession");
export class StoredSessionError extends Error {}
export async function bounded<T>(operation: Promise<T>, ms = 2000): Promise<T> {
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
function requireStorage() {
  if (
    !native ||
    Capacitor.getPlatform() !== "android" ||
    !Capacitor.isPluginAvailable("SecureStorage") ||
    !Capacitor.isPluginAvailable("AuthSession")
  )
    throw new StoredSessionError(
      "Encrypted Android session storage is unavailable.",
    );
}
let revision = 0;
let mutations: Promise<void> = Promise.resolve();
export function cancelSessionPersistence() {
  revision++;
}
function serialize(operation: () => Promise<void>) {
  const result = mutations.then(operation);
  mutations = result.catch(() => {});
  return result;
}
async function resetEntry() {
  await bounded(recovery.clearSession());
}
export async function clearStoredSession() {
  if (!native) return;
  cancelSessionPersistence();
  // Ordered after writes, including timed-out bridge calls. Capacitor's native
  // task handler also executes these operations in posting order.
  await serialize(resetEntry);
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
    const { present } = await bounded(recovery.hasSession());
    if (!present) return "";
    requireStorage();
    const { data } = await bounded(recovery.getSession({ prefixedKey }));
    if (data !== null && (typeof data !== "string" || data.length > 512))
      throw new StoredSessionError("Invalid saved session.");
    return data;
  }, clearStoredSession);
}
export async function saveRefreshToken(token: string, isCurrent = () => true) {
  if (!native) return;
  if (!token) throw Error("The server returned no native refresh token.");
  const generation = ++revision;
  const current = () => generation === revision && isCurrent();
  await serialize(async () => {
    if (!current()) return;
    const write = async () => {
      requireStorage();
      await bounded(recovery.setSession({ prefixedKey, data: token }));
    };
    try {
      await write();
    } catch {
      console.warn(
        "Encrypted session write failed; resetting this device's session key before retrying.",
      );
      if (!current()) return;
      await resetEntry().catch(() =>
        console.warn("Session key reset did not finish."),
      );
      if (current()) await write();
    }
  });
}
export const removeRefreshToken = clearStoredSession;
