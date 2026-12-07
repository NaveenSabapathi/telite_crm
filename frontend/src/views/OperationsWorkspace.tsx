import { BusyContext, Skeleton, useOnline } from "../components/Feedback";
import { navigationKey } from "../app/navigation";
import { NotificationSettings, stopReminders } from "../native/Notifications";
import { useEffect, useState, useRef } from "react";
import { ReportsCenter, EventLogs } from "../enterprise/Reports";
import { Expenses, OverDuty, TeamApprovals } from "../enterprise/Requests";
import { IndustrySettings, WhatsAppSettings } from "../enterprise/Settings";
import { HelpDirectory, IssueReporter } from "../enterprise/Support";
import { useEnterprise } from "../enterprise/shared";
import { Attendance } from "../features/Attendance";
import { Tickets } from "../features/Tickets";
import { Leads } from "../features/Leads";
import { Setup } from "../features/Setup";
import { Dashboard } from "../features/Dashboard";
import { Field } from "../components/Field";
import { useLocation } from "../components/LocationDisclosure";
import { get, post, form } from "../features/client";
export function OperationsWorkspace({ profile, onAdmin, onLogout }: any) {
  const online = useOnline();
  const admin = profile.user.role === "COMPANY_ADMIN",
    desktop = admin || profile.user.role === "DISPATCHER";
  const [tab, setTab] = useState(() => {
      const previous = sessionStorage.getItem(
        navigationKey("tenant", profile) + ":tab",
      );
      return (
        previous ||
        (admin ? "Dashboard" : desktop ? "Service Tickets" : "Attendance")
      );
    }),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [alerts, setAlerts] = useState<any[]>([]),
    [shift, setShift] = useState<any>(null);
  const { locate, modal, message } = useLocation();
  useEffect(
    () => () => {
      void stopReminders().catch(() => {});
    },
    [],
  );
  const { config, error: configError } = useEnterprise();
  const operationsCount = useRef(0);
  async function run(fn: () => Promise<void>) {
    operationsCount.current++;
    setBusy(true);
    setError("");
    try {
      await fn();
      if (profile.features.attendance_gps)
        setShift(await get("/attendance/status"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      operationsCount.current--;
      setBusy(operationsCount.current > 0);
    }
  }
  useEffect(() => {
    void run(async () => {
      setAlerts((await get("/notifications")).data);
      if (profile.features.attendance_gps)
        setShift(await get("/attendance/status"));
    });
  }, [tab]);
  const ticketLabel =
    config?.labels.ticket && config.labels.ticket !== "Ticket"
      ? config.labels.ticket + "s"
      : "Service Tickets";
  const canManage = config?.permissions?.manage_enterprise === true;
  const tabs = [
    ...(admin ? ["Dashboard", "Employees", "Setup", "Reports Center"] : []),
    "Attendance",
    "Service Tickets",
    ...(["COMPANY_ADMIN", "SALES"].includes(profile.user.role)
      ? ["Leads (CRM)"]
      : []),
    "Expenses",
    "Over-Duty",
    "Team Approvals",
    ...(canManage
      ? ["Industry Settings", "WhatsApp Reports", "Event Logs"]
      : []),
    "Help & Directory",
    "Profile",
  ];
  useEffect(() => {
    if (tabs.includes(tab) && tab !== "Employees")
      sessionStorage.setItem(navigationKey("tenant", profile) + ":tab", tab);
    else
      setTab(admin ? "Dashboard" : desktop ? "Service Tickets" : "Attendance");
  }, [tab, profile.user.id]);
  const visibleTabs = tabs
    .filter(
      (t) =>
        t !== "Service Tickets" ||
        (config?.modules.tickets !== false &&
          config?.modules.biomedical_tickets !== false &&
          config?.modules.machine_breakdown !== false),
    )
    .filter((t) => t !== "Leads (CRM)" || config?.modules.sales_crm !== false);
  const nav = (
    <nav
      aria-label={desktop ? "Company navigation" : "Employee navigation"}
      className={desktop ? "" : "bottom-nav"}
    >
      {visibleTabs.map((t) => (
        <button
          key={t}
          aria-current={tab === t ? "page" : undefined}
          className={tab === t ? "nav active" : "nav"}
          onClick={() => (t === "Employees" ? onAdmin() : setTab(t))}
        >
          {t === "Service Tickets" ? ticketLabel : t}
        </button>
      ))}
    </nav>
  );
  return (
    <div className={desktop ? "shell operations" : "employee-app"}>
      {desktop && (
        <aside className="sidebar">
          <div className="brand">
            T
            <span>
              Telite CRM<small>COMPANY OPERATIONS</small>
            </span>
          </div>
          {nav}
          <div className="sidebar-foot">
            <button className="nav" onClick={() => void run(onLogout)}>
              Sign out
            </button>
          </div>
        </aside>
      )}
      <main className={desktop ? "content" : "mobile-content"}>
        <header className="shift-status">
          <div>
            <small>{profile.tenant.name}</small>
            <b>{profile.user.display_name}</b>
            <p>
              {shift
                ? `${shift.work_mode} · ${shift.open ? "Punched in" : "Not punched in"} · ${new Date(shift.scheduled_start).toLocaleTimeString(undefined, { timeZone: config?.timezone })}`
                : "Work workspace"}
            </p>
            <small>{message}</small>
          </div>
        </header>
        {(error || configError) && (
          <div role="alert" className="error">
            {error || configError}
          </div>
        )}
        {busy && (
          <>
            <p role="status">Working…</p>
            <Skeleton label="Loading workspace…" />
          </>
        )}
        <BusyContext.Provider value={busy}>
          <fieldset disabled={busy || !online} className="workflow-body">
            {tab === "Dashboard" && admin && (
              <Dashboard {...{ profile, run }} onNavigate={setTab} />
            )}
            {tab === "Setup" && admin && <Setup {...{ run }} />}
            {tab === "Attendance" &&
              (profile.features.attendance_gps ? (
                <Attendance {...{ profile, run, locate }} />
              ) : (
                <p>Attendance is disabled for your company.</p>
              ))}
            {tab === "Service Tickets" &&
              (profile.features.field_service_tickets &&
              ["COMPANY_ADMIN", "DISPATCHER", "ENGINEER"].includes(
                profile.user.role,
              ) ? (
                <Tickets {...{ profile, run, locate }} />
              ) : (
                <p>Service tickets are unavailable for this role or company.</p>
              ))}
            {tab === "Leads (CRM)" &&
              (profile.features.sales_crm &&
              ["COMPANY_ADMIN", "SALES"].includes(profile.user.role) ? (
                <Leads {...{ profile, run, locate }} />
              ) : (
                <p>CRM is unavailable for this role or company.</p>
              ))}
            {tab === "Reports Center" && admin && <ReportsCenter run={run} />}
            {tab === "Expenses" && <Expenses {...{ profile, run }} />}
            {tab === "Over-Duty" && <OverDuty {...{ profile, run }} />}
            {tab === "Team Approvals" && (
              <TeamApprovals {...{ profile, run }} />
            )}
            {tab === "Industry Settings" && canManage && (
              <IndustrySettings run={run} />
            )}
            {tab === "WhatsApp Reports" && canManage && (
              <WhatsAppSettings run={run} />
            )}
            {tab === "Event Logs" && canManage && <EventLogs run={run} />}
            {tab === "Help & Directory" && <HelpDirectory run={run} />}
            {tab === "Profile" && (
              <>
                <section className="panel form-panel">
                  <h2>Profile</h2>
                  <p>
                    {profile.user.display_name} · {profile.user.email}
                  </p>
                  <p>{profile.user.role.replaceAll("_", " ")}</p>
                  <button onClick={() => void run(onLogout)}>Sign out</button>
                  <button
                    className="secondary"
                    onClick={() =>
                      void run(async () => {
                        await post("/me/location-consent", {
                          granted: false,
                          policy_version: "foreground-2026-11",
                        });
                      })
                    }
                  >
                    Revoke location consent
                  </button>
                </section>
                <form
                  className="panel form-panel"
                  onSubmit={(e) => {
                    const f = form(e);
                    void run(async () => {
                      await post("/me/deletion-requests", {
                        password: f.password,
                      });
                      window.alert(
                        "Deletion request received. Sessions have been revoked. Your administrator will review retained company records and ownership transfer.",
                      );
                      await onLogout();
                    });
                  }}
                >
                  <h2>Account & data deletion request</h2>
                  <p>
                    Request removal of your account and personal data. Your
                    company must review legitimate record retention and transfer
                    assigned work. This action submits a request and revokes
                    current sessions; it does not claim that erasure is
                    complete.
                  </p>
                  <Field
                    label="Confirm your password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                  <label className="check">
                    <input type="checkbox" required />I want to request account
                    and personal data deletion.
                  </label>
                  <button>Request account & data deletion</button>
                </form>
                <NotificationSettings />
                <section className="panel form-panel">
                  <h2>Work notifications</h2>
                  {alerts.map((a) => (
                    <article key={a.id} className="work-card">
                      <b>{a.title}</b>
                      <p>{a.body}</p>
                    </article>
                  ))}
                  {!alerts.length && <p>No notifications.</p>}
                </section>
              </>
            )}
          </fieldset>
        </BusyContext.Provider>
      </main>
      {!desktop && nav}
      {modal}
      <IssueReporter
        profile={profile}
        route={"/workspace/" + tab.toLowerCase().replace(/[^a-z0-9]+/g, "-")}
      />
    </div>
  );
}
