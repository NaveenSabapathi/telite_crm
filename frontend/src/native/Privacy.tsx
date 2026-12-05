import { useEffect, useState } from "react";
import Administration from "../app/Administration";
import { App } from "@capacitor/app";
import { native } from "./runtime";
export function Application() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    window.addEventListener("popstate", update);
    const listener = native
      ? App.addListener("backButton", () => {
          if (location.pathname !== "/") {
            history.pushState(null, "", "/");
            update();
          } else if (history.length > 1) history.back();
          else void App.exitApp();
        })
      : null;
    return () => {
      window.removeEventListener("popstate", update);
      void listener?.then((h) => h.remove());
    };
  }, []);
  return (
    <>
      {path === "/privacy" || path === "/delete-account" ? (
        <main className="content">
          <section className="panel form-panel">
            <h1>
              {path === "/privacy"
                ? "Telite CRM Privacy Policy"
                : "Request account and data deletion"}
            </h1>
            {path === "/privacy" ? (
              <>
                <p>
                  Telite CRM is provided by Telite Systems. Your employer
                  administers your company workspace. Contact
                  contact@telitesystems.com for app privacy questions and
                  contact your company administrator for access to company
                  records.
                </p>
                <h2>Information used by the app</h2>
                <p>
                  We process your account name, email, phone, company and
                  reporting assignments; attendance and shift records; submitted
                  work GPS coordinates, accuracy and timestamps; attendance
                  selfies when required by your employer; tickets, sales,
                  expenses, receipts, messages and approvals. Support reports
                  include the screen, app version, platform, user and tenant
                  identity, timestamp, description and optional
                  screenshot/contact number. Security and audit records include
                  IP and device metadata.
                </p>
                <h2>Location and camera</h2>
                <p>
                  Location is requested only when you perform a work action
                  after disclosure. The Android app does not request background
                  location and does not track your route while closed. Camera
                  capture starts only after you agree. Selfies are reviewed as
                  attendance evidence; this app does not perform facial
                  recognition. Images are compressed and stored in
                  company-scoped records. Declining permission leaves unrelated
                  features available; contact your supervisor for an attendance
                  exception.
                </p>
                <h2>Notifications and device storage</h2>
                <p>
                  Optional reminders use your assigned shifts. Android push
                  delivery uses Firebase Cloud Messaging, a device registration
                  token and a resettable installation identifier. The Android
                  refresh token is encrypted with Android Keystore so your
                  session can resume after an app restart. Preferences stores
                  the installation identifier; account tokens are not stored
                  there. Browser notification reminders require an open page.
                  Notification text is kept generic to reduce lock-screen
                  exposure.
                </p>
                <h2>Access, providers and security</h2>
                <p>
                  Authorized company staff can access records according to their
                  roles. Data is transmitted over HTTPS to your CRM server.
                  Email providers deliver invitations, reports and support
                  messages; configured Meta WhatsApp services deliver
                  administrator attendance reports; Firebase delivers enabled
                  Android pushes. Address search uses OpenStreetMap Nominatim
                  and sends only the search text. No advertising SDK is
                  included. Your employer selects its infrastructure and
                  messaging configuration.
                </p>
                <h2>Retention and your choices</h2>
                <p>
                  Company administrators manage record retention, including
                  employment, financial and immutable audit obligations. Ask
                  your administrator for the retention period applicable to your
                  company. Deletion requests are scheduled for review within 30
                  days; this is not a promise that all company records can be
                  erased. Backups and legally retained records require
                  administrator handling. You can revoke location consent in
                  Profile, disable notifications in Profile or OS settings, and
                  submit a deletion request.
                </p>
              </>
            ) : (
              <>
                <p>
                  For Telite CRM by Telite Systems, sign in and open{" "}
                  <strong>Profile → Account &amp; data deletion request</strong>
                  . Confirm your password and submit the request. Your sessions
                  are revoked and the request is queued for company review
                  within 30 days.
                </p>
                <p>
                  If you cannot access the app, email{" "}
                  <a href="mailto:contact@telitesystems.com?subject=Telite%20CRM%20account%20deletion%20request">
                    contact@telitesystems.com
                  </a>{" "}
                  with your company slug and registered email address. Do not
                  include your password, OTP or identity documents. The team
                  will verify your identity through your registered contact
                  before processing.
                </p>
                <p>
                  Request removal of your account and unneeded personal profile
                  data. Work assignment transfer, last-administrator ownership,
                  statutory employment/expense records and audit retention
                  require company review. You will be informed about retained
                  categories and their applicable retention period; a request
                  does not mean erasure is complete.
                </p>
              </>
            )}
            <a href="/">Return to sign in</a>
          </section>
        </main>
      ) : (
        <Administration />
      )}
      <footer className="privacy-links">
        <a href="/privacy">Privacy Policy</a> ·{" "}
        <a href="/delete-account">Account deletion help</a>
      </footer>
    </>
  );
}
