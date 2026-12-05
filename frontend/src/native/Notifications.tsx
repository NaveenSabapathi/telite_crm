import { useState } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { native, installationId, FrontCamera } from "./runtime";
import { App } from "@capacitor/app";
import { get, put } from "../features/client";
import { Dialog } from "../enterprise/shared";
let timers: ReturnType<typeof setTimeout>[] = [];
let listeners: PluginListenerHandle[] = [];
export async function stopReminders() {
  timers.forEach(clearTimeout);
  timers = [];
  await Promise.all(listeners.map((l) => l.remove()));
  listeners = [];
  if (native) {
    const { LocalNotifications } =
      await import("@capacitor/local-notifications");
    const pending = await LocalNotifications.getPending();
    await LocalNotifications.cancel({
      notifications: pending.notifications.map((n) => ({ id: n.id })),
    });
  }
}
async function scheduleReminders() {
  const calendar = await get("/me/shift-calendar");
  const status = await get("/attendance/status");
  const notifications: {
    id: number;
    title: string;
    body: string;
    schedule: { at: Date };
    isExactNotification: boolean;
  }[] = [];
  let id = 1000;
  for (const shift of calendar.data) {
    if (!shift.workday || shift.on_leave) continue;
    const start = new Date(shift.scheduled_start).getTime(),
      end = new Date(shift.scheduled_end).getTime();
    const isToday = shift.date === status.shift_date;
    for (const [at, title, body] of [
      [
        start - calendar.pre_shift_minutes * 60000,
        "Shift starts soon",
        "Open Telite CRM to review your assigned shift.",
      ],
      [
        start + shift.grace_minutes * 60000,
        "Check your attendance",
        "If you have not punched in, open Telite CRM. Ignore this reminder if attendance is already recorded.",
      ],
      [
        end,
        "Shift ending",
        "If you are still punched in, record your punch-out in Telite CRM.",
      ],
    ] as [number, string, string][]) {
      if (
        at <= Date.now() ||
        (isToday && status.open && at <= start + shift.grace_minutes * 60000)
      )
        continue;
      notifications.push({
        id: id++,
        title,
        body,
        schedule: { at: new Date(at) },
        isExactNotification: false,
      });
    }
  }
  if (native) {
    const { LocalNotifications } =
      await import("@capacitor/local-notifications");
    const previous = await LocalNotifications.getPending();
    await LocalNotifications.cancel({
      notifications: previous.notifications.map((n) => ({ id: n.id })),
    });
    if (notifications.length)
      await LocalNotifications.schedule({ notifications });
  } else if (
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    timers.forEach(clearTimeout);
    timers = [];
    for (const n of notifications) {
      const delay = n.schedule.at.getTime() - Date.now();
      if (delay < 2147483647)
        timers.push(
          setTimeout(() => {
            if (Notification.permission === "granted")
              new Notification(n.title, { body: n.body });
          }, delay),
        );
    }
  }
}
export function NotificationSettings() {
  const [disclosure, setDisclosure] = useState(false),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      if (native) {
        const { LocalNotifications } =
          await import("@capacitor/local-notifications");
        if (
          (await LocalNotifications.requestPermissions()).display !== "granted"
        )
          throw Error(
            "Notifications declined. Your in-app inbox remains available.",
          );
      } else {
        if (!("Notification" in window))
          throw Error(
            "This browser does not support notifications. Use the in-app inbox.",
          );
        if ((await Notification.requestPermission()) !== "granted")
          throw Error(
            "Notifications declined. Your in-app inbox remains available.",
          );
      }
      await stopReminders();
      await scheduleReminders();
      if (native)
        listeners.push(
          await App.addListener("appStateChange", ({ isActive }) => {
            if (isActive)
              void scheduleReminders().catch((e) => setMessage(e.message));
          }),
        );
      setMessage(
        native
          ? "Shift reminders scheduled. Android may delay reminders under battery restrictions."
          : "Browser reminders enabled while this page stays open.",
      );
      setDisclosure(false);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function push() {
    setBusy(true);
    try {
      if (!native)
        throw Error(
          "Push registration is available in the Android app. Browser reminders and the inbox remain available.",
        );
      if (!(await FrontCamera.configuration()).pushConfigured)
        throw Error(
          "Push notifications require the matching Firebase google-services.json at Android build time. Local reminders and the inbox remain available.",
        );
      const { PushNotifications } =
        await import("@capacitor/push-notifications");
      if ((await PushNotifications.requestPermissions()).receive !== "granted")
        throw Error("Push permission declined.");
      const registration = await PushNotifications.addListener(
        "registration",
        (token) => {
          void installationId()
            .then((id) =>
              put("/me/push-device", {
                installation_id: id,
                token: token.value,
              }),
            )
            .then(() => setMessage("Push notifications registered."))
            .catch((e) => setMessage(e.message));
        },
      );
      const error = await PushNotifications.addListener(
        "registrationError",
        () =>
          setMessage(
            "Push registration failed. Check Firebase configuration; local reminders and the inbox remain available.",
          ),
      );
      listeners.push(registration, error);
      await PushNotifications.register();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel form-panel">
      <h2>Device notifications</h2>
      <p>
        Reminders use your tenant shift times. Local reminders are advisory; the
        server detects missed punches and notifies your supervisor when
        configured.
      </p>
      <button type="button" disabled={busy} onClick={() => setDisclosure(true)}>
        Enable attendance reminders
      </button>
      {native && (
        <button type="button" disabled={busy} onClick={() => void push()}>
          Enable push notifications
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void (async () => {
            setBusy(true);
            try {
              if (native)
                await put("/me/push-device", {
                  installation_id: await installationId(),
                  token: null,
                });
              await stopReminders();
              setMessage("Device reminders and push delivery disabled.");
            } catch (e) {
              setMessage((e as Error).message);
            } finally {
              setBusy(false);
            }
          })()
        }
      >
        Disable device notifications
      </button>
      {message && <p role="status">{message}</p>}
      {disclosure && (
        <Dialog
          title="Attendance notifications"
          onClose={() => setDisclosure(false)}
        >
          <p>
            Telite CRM schedules shift reminders on this device. Enabling
            notifications asks the operating system for permission. Reminders
            may appear on your lock screen; message content contains no company,
            customer or employee details. You can decline and use the in-app
            inbox.
          </p>
          <button type="button" disabled={busy} onClick={() => void enable()}>
            Agree and enable reminders
          </button>
          <button type="button" onClick={() => setDisclosure(false)}>
            Not now
          </button>
        </Dialog>
      )}
    </section>
  );
}
