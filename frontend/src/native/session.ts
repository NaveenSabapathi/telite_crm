import { Capacitor } from "@capacitor/core";
import { native } from "./runtime";
const key = "telite.auth.refresh";
async function storage() {
  if (
    !native ||
    Capacitor.getPlatform() !== "android" ||
    !Capacitor.isPluginAvailable("SecureStorage")
  )
    throw Error(
      "Encrypted Android session storage is unavailable. Install the updated APK and retry.",
    );
  // Never load or use the plugin's plaintext Web fallback.
  return (await import("@aparajita/capacitor-secure-storage")).SecureStorage;
}
export async function readRefreshToken(): Promise<string> {
  if (!native) return "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return (
      (await Promise.race([
        storage().then((store) => store.getItem(key)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(Error("Secure storage timed out")),
            8000,
          );
        }),
      ])) || ""
    );
  } catch {
    throw Error(
      "Could not read the encrypted session. Unlock the device and retry.",
    );
  } finally {
    clearTimeout(timer);
  }
}
export async function saveRefreshToken(token: string) {
  if (!native) return;
  if (!token) throw Error("The server returned no native refresh token.");
  try {
    await (await storage()).setItem(key, token);
  } catch {
    throw Error(
      "Could not save the encrypted session. Check device storage and retry.",
    );
  }
}
export async function removeRefreshToken() {
  if (!native) return;
  try {
    await (await storage()).removeItem(key);
  } catch {
    throw Error(
      "Could not clear encrypted session storage. Retry sign-out on this device.",
    );
  }
}
