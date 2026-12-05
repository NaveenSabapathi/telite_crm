import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { App } from "@capacitor/app";
import packageInfo from "../../package.json";
export const native = Capacitor.isNativePlatform();
export const platform = native ? "android" : "web";
export const apiOrigin = native ? import.meta.env.VITE_API_ORIGIN || "" : "";
if (
  native &&
  (!/^https:\/\/[^/]+$/.test(apiOrigin) ||
    new URL(apiOrigin).origin !== apiOrigin ||
    new URL(apiOrigin).username ||
    new URL(apiOrigin).password)
)
  throw Error(
    "Build Android with VITE_API_ORIGIN set to your HTTPS CRM origin, without a path.",
  );
export const endpoint = (path: string) => apiOrigin + path;
export async function installationId(): Promise<string> {
  const key = "telite-installation";
  let value = native
    ? (await Preferences.get({ key })).value
    : sessionStorage.getItem(key);
  if (!value) {
    value = crypto.randomUUID();
    if (native) await Preferences.set({ key, value });
    else sessionStorage.setItem(key, value);
  }
  return value;
}
export async function appVersion() {
  return native ? (await App.getInfo()).version : packageInfo.version;
}
export const FrontCamera = registerPlugin<{
  capture(): Promise<{ image: string }>;
  configuration(): Promise<{ pushConfigured: boolean }>;
}>("FrontCamera");
export async function freshPosition() {
  if (native && Capacitor.isPluginAvailable("Geolocation")) {
    const { Geolocation } = await import("@capacitor/geolocation");
    let permission = await Geolocation.checkPermissions();
    if (permission.location !== "granted")
      permission = await Geolocation.requestPermissions({
        permissions: ["location"],
      });
    if (permission.location !== "granted")
      throw Error(
        "Precise location permission is required for this work action.",
      );
    return Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15000,
    });
  }
  if (!navigator.geolocation)
    throw Error("Location is unavailable on this device.");
  return new Promise<GeolocationPosition>((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15000,
    }),
  );
}
export async function saveFile(blob: Blob, filename: string) {
  if (native) {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const { Share } = await import("@capacitor/share");
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error("Could not prepare export."));
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.readAsDataURL(blob);
    });
    const name =
      crypto.randomUUID() + "-" + filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const file = await Filesystem.writeFile({
      directory: Directory.Cache,
      path: name,
      data,
    });
    try {
      await Share.share({ title: "Telite CRM export", files: [file.uri] });
    } finally {
      // Share targets may finish reading after the chooser returns.
      setTimeout(() => {
        void Filesystem.deleteFile({
          directory: Directory.Cache,
          path: name,
        }).catch(() => {});
      }, 300000);
    }
    return;
  }
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function clearInstallation() {
  sessionStorage.removeItem("telite-installation");
  if (native) await Preferences.remove({ key: "telite-installation" });
}
