import { useEffect, useState } from "react";
import { Field } from "../components/Field";
import { get, post, put } from "./client";
import { FieldTeamMap } from "../enterprise/Maps";
import {
  useEnterprise,
  number,
  human,
  download,
  Empty,
} from "../enterprise/shared";

function Bars({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; value: number }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="panel chart-panel">
      <h3>{title}</h3>
      {rows.length ? (
        <div className="bar-chart" role="img" aria-label={title}>
          {rows.map((row, i) => (
            <div
              className="chart-row"
              key={row.label + i}
              title={`${row.label}: ${number(row.value)}`}
            >
              <span>{row.label}</span>
              <div className="bar-track">
                <div
                  style={{ width: `${(100 * Math.max(0, row.value)) / max}%` }}
                />
              </div>
              <b>{number(row.value)}</b>
            </div>
          ))}
        </div>
      ) : (
        <Empty>No activity in this period.</Empty>
      )}
    </section>
  );
}
export function Dashboard({ profile, run, onNavigate }: any) {
  const { config } = useEnterprise();
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [updated, setUpdated] = useState(""),
    [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7)),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const result = await get("/dashboard/executive");
        if (active) {
          setData(result);
          setUpdated(new Date().toLocaleTimeString());
          setError("");
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        pending = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 45000);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, []);
  const pending = data
    ? Object.values(data.pending_approvals).reduce<number>(
        (sum, value) => sum + Number(value),
        0,
      )
    : 0;
  async function monthly(format: string) {
    const r = await post("/reports", { month });
    await download(
      `/reports/${r.id}/download?format=${format}`,
      `telite-${month}.${format}`,
    );
  }
  return (
    <>
      <div className="section-heading">
        <div>
          <div className="eyebrow">EXECUTIVE OVERVIEW</div>
          <h2>Today's operations</h2>
          <p>
            {data?.date || "Loading today’s activity…"} ·{" "}
            {config?.timezone || "Company time"}
          </p>
        </div>
        <span className="live-indicator">
          {updated
            ? `Updated ${updated} · refreshes every 45s`
            : "Loading live data"}
        </span>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}{" "}
          <button
            type="button"
            className="secondary"
            onClick={() =>
              void run(async () => {
                setData(await get("/dashboard/executive"));
                setError("");
              })
            }
          >
            Retry dashboard
          </button>
        </p>
      )}
      <div className="kpi-grid">
        {[
          ["Present", data?.attendance?.present, "People checked in"],
          [
            "Late arrivals",
            data?.attendance?.late,
            "After the configured grace period",
          ],
          [
            "Absent",
            data?.attendance?.absent,
            "Scheduled shifts that have ended",
          ],
          [
            "Approved OD",
            data?.attendance?.overduty_hours,
            "Hours approved for today",
          ],
          ["Open tickets", data?.tickets?.open, "Active service work"],
          ["Pending approvals", data ? pending : null, "Across the company"],
        ].map(([label, value, note], i) => (
          <article className={"kpi-card accent-" + i} key={String(label)}>
            <span>{label}</span>
            <strong>{value == null ? "—" : number(value)}</strong>
            <small>{note}</small>
          </article>
        ))}
      </div>
      <div className="dashboard-grid">
        <Bars
          title="Attendance trend · last 30 days"
          rows={(data?.attendance_trend || []).map((row: any) => ({
            label: row.shift_date,
            value: Number(row.present),
          }))}
        />
        <section className="panel chart-panel">
          <h3>Ticket SLA · this month</h3>
          <div className="sla-gauge">
            <strong>
              {data?.tickets?.completed
                ? `${Math.round((100 * data.tickets.sla_met) / data.tickets.completed)}%`
                : "—"}
            </strong>
            <span>Completed within SLA</span>
          </div>
          <p>
            {number(data?.tickets?.sla_met)} on time /{" "}
            {number(data?.tickets?.completed)} completed
          </p>
          <button
            className="secondary"
            onClick={() => onNavigate?.("Service Tickets")}
          >
            View service work
          </button>
        </section>
        <Bars
          title="CRM funnel"
          rows={(data?.crm_funnel || []).map((row: any) => ({
            label: human(row.stage),
            value: Number(row.count),
          }))}
        />
        <Bars
          title="Expense summary · this month"
          rows={(data?.expenses || []).map((row: any) => ({
            label: `${human(row.status)} · ${row.currency}`,
            value: Number(row.requested),
          }))}
        />
      </div>
      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <h3>Pending approvals</h3>
          {data &&
            Object.entries(data.pending_approvals).map(([name, count]) => (
              <div className="approval-count" key={name}>
                <span>{human(name)}</span>
                <strong>{number(count)}</strong>
              </div>
            ))}
          <button onClick={() => onNavigate?.("Team Approvals")}>
            Open team approvals
          </button>
        </section>
        <section className="panel chart-panel">
          <h3>Field team · latest check-ins</h3>
          <p>
            Accepted locations from the last 24 hours. Timestamps show how
            recent each check-in is.
          </p>
          <FieldTeamMap rows={data?.field_team || []} zone={config?.timezone} />
        </section>
      </div>
      <section className="panel form-panel">
        <h2>Monthly reports</h2>
        <p>
          Your existing cross-module report and month-end email subscriptions.
        </p>
        <Field
          label="Report month"
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          required
        />
        <div className="actions">
          <button
            disabled={!month}
            onClick={() => void run(() => monthly("csv"))}
          >
            Download monthly CSV
          </button>
          <button
            disabled={!month}
            onClick={() => void run(() => monthly("pdf"))}
          >
            Download monthly PDF
          </button>
          <button
            className="secondary"
            onClick={() => onNavigate?.("Reports Center")}
          >
            Attendance reports · week / month / year
          </button>
        </div>
        {profile.features.monthly_email_reports && (
          <div className="actions">
            <button
              onClick={() =>
                void run(async () => {
                  await post("/reports/test-email", { month });
                  setNotice(
                    "Report queued to your verified administrator email.",
                  );
                })
              }
            >
              Email report now
            </button>
            <button
              className="secondary"
              onClick={() =>
                void run(async () => {
                  await put("/report-settings", { email_enabled: true });
                  setNotice("Month-end email subscription enabled.");
                })
              }
            >
              Subscribe to month-end email
            </button>
            <button
              className="secondary"
              onClick={() =>
                void run(async () => {
                  await put("/report-settings", { email_enabled: false });
                  setNotice("Month-end email subscription disabled.");
                })
              }
            >
              Unsubscribe
            </button>
          </div>
        )}
        {notice && (
          <p role="status" className="success">
            {notice}
          </p>
        )}
      </section>
    </>
  );
}
