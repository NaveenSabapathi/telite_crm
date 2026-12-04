import { useEffect, useState } from "react";
import { Field } from "../components/Field";
import { get } from "../features/client";
import {
  Select,
  useEnterprise,
  allUsers,
  download,
  number,
  Empty,
  Status,
  dateInZone,
  type Run,
} from "./shared";
const metrics = [
  "present",
  "absent",
  "late",
  "early_exit",
  "worked_hours",
  "calculated_overtime_hours",
  "overduty_hours",
  "leaves",
];
const label = (key: string) =>
  ({
    present: "Present",
    absent: "Absent",
    late: "Late",
    early_exit: "Early exits",
    worked_hours: "Worked hours",
    calculated_overtime_hours: "Calculated extra hours",
    overduty_hours: "Approved OD hours",
    leaves: "Leaves",
  })[key] || key;
export function ReportsCenter({ run }: { run: Run }) {
  const { config } = useEnterprise();
  const [period, setPeriod] = useState("monthly"),
    [anchor, setAnchor] = useState(() => dateInZone(config?.timezone)),
    [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [department, setDepartment] = useState(""),
    [supervisor, setSupervisor] = useState(""),
    [level, setLevel] = useState(""),
    [employee, setEmployee] = useState(""),
    [org, setOrg] = useState<any>({ levels: [], departments: [] }),
    [users, setUsers] = useState<any[]>([]),
    [data, setData] = useState<any>(null),
    [offset, setOffset] = useState(0),
    [query, setQuery] = useState("");
  useEffect(() => {
    void run(async () => {
      setUsers(await allUsers());
      try {
        setOrg(await get("/organization"));
      } catch {
        setOrg({ levels: [], departments: [] });
      }
    });
  }, []);
  function params() {
    const p = new URLSearchParams({ period_type: period, anchor });
    if (period === "custom") {
      if (!start || !end) throw Error("Choose both custom dates.");
      if (end < start)
        throw Error("End date must be on or after the start date.");
      p.set("date_from", start);
      p.set("date_to", end);
    }
    for (const [key, value] of Object.entries({
      department_id: department,
      supervisor_id: supervisor,
      hierarchy_level_id: level,
      employee_id: employee,
    }))
      if (value) p.set(key, value);
    return p.toString();
  }
  async function preview(position = 0, fresh = false) {
    const q = fresh ? params() : query || params();
    setData(await get(`/reports/attendance?${q}&limit=100&offset=${position}`));
    setQuery(q);
    setOffset(position);
  }
  return (
    <>
      <div className="section-heading">
        <div>
          <h2>Reports Center</h2>
          <p>
            Attendance in {config?.timezone || "company time"}. Preview before
            downloading.
          </p>
        </div>
      </div>
      <form
        className="panel form-panel"
        onChange={() => setData(null)}
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => preview(0, true));
        }}
      >
        <div className="form-grid">
          <Select
            label="Period type"
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value);
              setData(null);
            }}
          >
            {["weekly", "monthly", "yearly", "custom"].map((p) => (
              <option key={p} value={p}>
                {p[0].toUpperCase() + p.slice(1)}
              </option>
            ))}
          </Select>
          {period !== "custom" ? (
            <Field
              label="Date within report period"
              type="date"
              required
              value={anchor}
              onChange={(e) => setAnchor(e.target.value)}
            />
          ) : (
            <>
              <Field
                label="Report from"
                type="date"
                required
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
              <Field
                label="Report until"
                type="date"
                min={start}
                required
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </>
          )}
          <Select
            label="Report department"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
          >
            <option value="">All departments</option>
            {org.departments.map((r: any) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
          <Select
            label="Report supervisor"
            value={supervisor}
            onChange={(e) => setSupervisor(e.target.value)}
          >
            <option value="">All supervisors</option>
            {users
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name} · {u.email}
                </option>
              ))}
          </Select>
          <Select
            label="Report hierarchy level"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          >
            <option value="">All levels</option>
            {org.levels.map((r: any) => (
              <option key={r.id} value={r.id}>
                {r.level_rank} · {r.name}
              </option>
            ))}
          </Select>
          <Select
            label="Report employee"
            value={employee}
            onChange={(e) => setEmployee(e.target.value)}
          >
            <option value="">All employees</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.display_name} · {u.email}
              </option>
            ))}
          </Select>
        </div>
        <button>Preview attendance report</button>
      </form>
      {data && (
        <section className="panel form-panel">
          <div className="section-heading">
            <div>
              <h3>
                {data.tenant} · {data.from} to {data.to}
              </h3>
              <p>
                Through {data.effective_to} · {data.total_daily_rows} daily rows
              </p>
            </div>
            <div className="actions">
              {["xlsx", "csv", "pdf"].map((format) => (
                <button
                  key={format}
                  className="secondary"
                  onClick={() =>
                    void run(() =>
                      download(
                        `/reports/attendance?${query}&format=${format}`,
                        `attendance-${data.from}-${data.to}.${format}`,
                      ),
                    )
                  }
                >
                  Download {format === "xlsx" ? "Excel" : format.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <h3>Employee summary</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  {metrics.map((key) => (
                    <th key={key}>{label(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.summary.map((row: any) => (
                  <tr key={row.employee_id}>
                    <td>
                      {row.employee}
                      <small>{row.employee_id}</small>
                    </td>
                    {metrics.map((key) => (
                      <td key={key}>{number(row[key])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.summary.length && (
            <Empty>No employees matched this period and filter.</Empty>
          )}
          <h3>Daily logs</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Date</th>
                  <th>Status</th>
                  {metrics.map((key) => (
                    <th key={key}>{label(key)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.daily.map((row: any) => (
                  <tr key={row.employee_id + row.date}>
                    <td>{row.employee}</td>
                    <td>{row.date}</td>
                    <td>
                      <Status value={row.status} />
                    </td>
                    {metrics.map((key) => (
                      <td key={key}>{number(row[key])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <button
              className="secondary"
              disabled={offset === 0}
              onClick={() => void run(() => preview(Math.max(0, offset - 100)))}
            >
              Previous daily logs
            </button>
            <span>
              {data.total_daily_rows ? offset + 1 : 0}–
              {Math.min(offset + 100, data.total_daily_rows)} of{" "}
              {data.total_daily_rows}
            </span>
            <button
              className="secondary"
              disabled={offset + 100 >= data.total_daily_rows}
              onClick={() => void run(() => preview(offset + 100))}
            >
              Next daily logs
            </button>
          </div>
          <p className="hint">{data.notes}</p>
          <p className="hint">
            Downloads include all rows matching the preview filters, not just
            this page.
          </p>
        </section>
      )}
    </>
  );
}
export function EventLogs({ run }: { run: Run }) {
  const [action, setAction] = useState(""),
    [actor, setActor] = useState(""),
    [entity, setEntity] = useState(""),
    [rows, setRows] = useState<any[]>([]),
    [users, setUsers] = useState<any[]>([]),
    [offset, setOffset] = useState(0),
    [loaded, setLoaded] = useState(false),
    [query, setQuery] = useState("");
  const { config } = useEnterprise();
  async function load(position = 0, fresh = false) {
    const p = new URLSearchParams({ action });
    if (actor) p.set("actor_id", actor);
    if (entity) p.set("entity_id", entity);
    const q = fresh ? p.toString() : query || p.toString();
    setRows((await get(`/event-logs?${q}&limit=50&offset=${position}`)).data);
    setQuery(q);
    setOffset(position);
    setLoaded(true);
  }
  useEffect(() => {
    void run(async () => {
      await load();
      setUsers(await allUsers());
    });
  }, []);
  return (
    <>
      <h2>Immutable event logs</h2>
      <p>
        Company activity, actor, entity and device metadata. Events cannot be
        edited.
      </p>
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => load(0, true));
        }}
      >
        <div className="form-grid">
          <Field
            label="Search action"
            value={action}
            maxLength={100}
            onChange={(e) => setAction(e.target.value)}
          />
          <Select
            label="Event actor"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
          >
            <option value="">All actors</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.display_name} · {u.email}
              </option>
            ))}
          </Select>
          <Field
            label="Entity UUID"
            value={entity}
            pattern="[0-9a-fA-F-]{36}"
            onChange={(e) => setEntity(e.target.value)}
          />
        </div>
        <button>Search events</button>
      </form>
      <section className="panel form-panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Actor</th>
                <th>Action / Entity</th>
                <th>IP / Device</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {new Date(r.occurred_at).toLocaleString(undefined, {
                      timeZone: config?.timezone,
                    })}
                  </td>
                  <td>
                    {users.find((u) => u.id === r.actor_id)?.display_name ||
                      r.actor_id ||
                      "System"}
                  </td>
                  <td>
                    <b>{r.action}</b>
                    <small>
                      {r.entity_type} · {r.entity_id || "—"}
                    </small>
                  </td>
                  <td>
                    {r.ip_address || "—"}
                    <details>
                      <summary>Device metadata</summary>
                      <pre>{JSON.stringify(r.device_metadata, null, 2)}</pre>
                    </details>
                  </td>
                  <td>
                    <details>
                      <summary>Event details</summary>
                      <pre>{JSON.stringify(r.details, null, 2)}</pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {loaded && !rows.length && <Empty>No matching events.</Empty>}
        <div className="pagination">
          <button
            disabled={!offset}
            className="secondary"
            onClick={() => void run(() => load(Math.max(0, offset - 50)))}
          >
            Previous events
          </button>
          <span>Page {offset / 50 + 1}</span>
          <button
            disabled={rows.length < 50}
            className="secondary"
            onClick={() => void run(() => load(offset + 50))}
          >
            Next events
          </button>
        </div>
      </section>
    </>
  );
}
