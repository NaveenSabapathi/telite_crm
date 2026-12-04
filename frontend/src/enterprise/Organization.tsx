import { useEffect, useState } from "react";
import { Field } from "../components/Field";
import { get, post, patch } from "../features/client";
import { call } from "../api";
import {
  Select,
  TextArea,
  Empty,
  allUsers,
  useEnterprise,
  Status,
  dateInZone,
  type Run,
} from "./shared";
export function Organization({
  profile,
  run,
  onChanged,
}: {
  profile: any;
  run: Run;
  onChanged?: () => Promise<void>;
}) {
  const [org, setOrg] = useState<any>({ levels: [], departments: [] }),
    [users, setUsers] = useState<any[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const { config, refresh } = useEnterprise();
  async function load() {
    try {
      const [o, u] = await Promise.all([get("/organization"), allUsers()]);
      setOrg(o);
      setUsers(u);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void run(load);
  }, []);
  return (
    <section className="panel form-panel organization">
      <h2>Organization & reporting</h2>
      <p>
        Customize five levels, reporting supervisors, departments and attendance
        photo requirements. Lower ranks report to a higher rank in the same
        company.
      </p>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : (
        <>
          {notice && (
            <p role="status" className="success">
              {notice}
            </p>
          )}
          <details>
            <summary>Hierarchy names & departments</summary>
            <div className="form-grid">
              {org.levels.map((level: any) => (
                <form
                  key={level.id + ":" + level.version}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = new FormData(e.currentTarget).get("name");
                    void run(async () => {
                      await patch(
                        `/hierarchy-levels/${level.id}`,
                        { name },
                        level.version,
                      );
                      setNotice("Hierarchy name saved.");
                      await load();
                    });
                  }}
                >
                  <Field
                    label={`Level ${level.level_rank} name`}
                    name="name"
                    defaultValue={level.name}
                    maxLength={120}
                    required
                  />
                  <button className="secondary">
                    Rename level {level.level_rank}
                  </button>
                </form>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const element = e.currentTarget;
                const name = new FormData(element).get("name");
                void run(async () => {
                  await post("/departments", { name });
                  element.reset();
                  await load();
                });
              }}
            >
              <Field
                label="New department name"
                name="name"
                maxLength={120}
                required
              />
              <button>Create department</button>
            </form>
          </details>
          <form
            className="bulk-policy"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                const r = await post("/users/attendance-photo-policy", {
                  required: f.get("policy") === "required",
                  department_id: f.get("department_id") || null,
                  hierarchy_level_id: f.get("hierarchy_level_id") || null,
                });
                setNotice(`Photo policy updated for ${r.updated} employees.`);
                await load();
                if (onChanged) await onChanged();
              });
            }}
          >
            <h3>Bulk attendance photo policy</h3>
            <div className="form-grid">
              <Select label="Policy department" name="department_id">
                <option value="">Any department</option>
                {org.departments.map((r: any) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
              <Select label="Policy hierarchy level" name="hierarchy_level_id">
                <option value="">Any level</option>
                {org.levels.map((r: any) => (
                  <option key={r.id} value={r.id}>
                    {r.level_rank} · {r.name}
                  </option>
                ))}
              </Select>
              <Select label="Attendance photo requirement" name="policy">
                <option value="required">Required at both punches</option>
                <option value="optional">Optional</option>
              </Select>
            </div>
            <p className="hint">
              Select a department, level, or both. When both are selected, only
              matching employees are changed.
            </p>
            <button>Apply photo policy</button>
          </form>
          {users.map((u) => {
            const rank =
              org.levels.find((l: any) => l.id === u.hierarchy_level_id)
                ?.level_rank || 5;
            return (
              <details key={u.id + ":" + u.version} className="employee-org">
                <summary>
                  {u.display_name} · {u.email} · Level {rank} ·{" "}
                  {u.require_attendance_photo
                    ? "Selfie required"
                    : "Selfie optional"}
                </summary>
                <EmployeeOrganization
                  user={u}
                  users={users}
                  org={org}
                  config={config}
                  run={run}
                  reload={async () => {
                    setNotice("Employee organization profile saved.");
                    await load();
                    if (onChanged) await onChanged();
                    await refresh();
                  }}
                />
              </details>
            );
          })}
          <p className="hint">
            {users.length} employees loaded. Access-role changes remain in the
            employee access table.
          </p>
        </>
      )}
    </section>
  );
}
function EmployeeOrganization({ user, users, org, config, run, reload }: any) {
  const [level, setLevel] = useState(user.hierarchy_level_id),
    [supervisor, setSupervisor] = useState(user.reporting_supervisor_id || "");
  const rank = org.levels.find((l: any) => l.id === level)?.level_rank || 5;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run(async () => {
          await patch(
            `/users/${user.id}/hierarchy`,
            {
              phone: f.get("phone") || null,
              hierarchy_level_id: level,
              reporting_supervisor_id: supervisor || null,
              department_id: f.get("department_id") || null,
              require_attendance_photo: f.get("photo") === "on",
              metadata: JSON.parse(String(f.get("metadata") || "{}")),
            },
            user.version,
          );
          await reload();
        });
      }}
    >
      <div className="form-grid">
        <Select
          label={`Hierarchy level for ${user.display_name}`}
          value={level}
          onChange={(e) => {
            setLevel(e.target.value);
            setSupervisor("");
          }}
        >
          {org.levels
            .filter(
              (l: any) => user.role === "COMPANY_ADMIN" || l.level_rank > 2,
            )
            .map((l: any) => (
              <option key={l.id} value={l.id}>
                {l.level_rank} · {l.name}
              </option>
            ))}
        </Select>
        <Select
          label={`Reporting supervisor for ${user.display_name}`}
          value={supervisor}
          onChange={(e) => setSupervisor(e.target.value)}
        >
          <option value="">No assigned supervisor</option>
          {users
            .filter(
              (u: any) =>
                u.active &&
                u.id !== user.id &&
                (org.levels.find((l: any) => l.id === u.hierarchy_level_id)
                  ?.level_rank || 5) < rank,
            )
            .map((u: any) => (
              <option key={u.id} value={u.id}>
                {u.display_name} · {u.email}
              </option>
            ))}
        </Select>
        <Select
          label={`Department for ${user.display_name}`}
          name="department_id"
          defaultValue={user.department_id || ""}
        >
          <option value="">No department</option>
          {org.departments.map((d: any) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      </div>
      <Field
        label={`Contact phone for ${user.display_name}`}
        name="phone"
        type="tel"
        pattern={"\\+?[1-9][0-9]{7,14}"}
        defaultValue={user.phone || ""}
        maxLength={16}
      />
      <label className="check">
        <input
          type="checkbox"
          name="photo"
          defaultChecked={user.require_attendance_photo}
        />
        Require a fresh photo for punch-in and punch-out
      </label>
      <CustomFieldInputs
        specs={config?.custom_fields?.users || {}}
        values={user.metadata || {}}
      />
      <button>Save organization for {user.display_name}</button>
    </form>
  );
}
export function CustomFieldInputs({
  specs,
  values,
}: {
  specs: Record<string, any>;
  values: Record<string, any>;
}) {
  const [data, setData] = useState<Record<string, any>>(() => ({
    ...Object.fromEntries(
      Object.entries(specs)
        .filter(([, s]) => s.type === "boolean")
        .map(([k]) => [k, false]),
    ),
    ...Object.fromEntries(Object.entries(values).filter(([k]) => k in specs)),
  }));
  return (
    <>
      <div className="form-grid">
        {Object.entries(specs).map(([key, spec]) =>
          spec.type === "boolean" ? (
            <label key={key} className="check">
              <input
                type="checkbox"
                checked={Boolean(data[key])}
                onChange={(e) => setData({ ...data, [key]: e.target.checked })}
              />
              {spec.label || key}
            </label>
          ) : spec.type === "select" ? (
            <Select
              key={key}
              label={spec.label || key}
              value={data[key] ?? ""}
              required={spec.required}
              onChange={(e) => setData({ ...data, [key]: e.target.value })}
            >
              <option value="">Choose a value</option>
              {spec.options.map((v: string) => (
                <option key={v}>{v}</option>
              ))}
            </Select>
          ) : (
            <Field
              key={key}
              label={spec.label || key}
              type={
                spec.type === "number"
                  ? "number"
                  : spec.type === "date"
                    ? "date"
                    : "text"
              }
              step={spec.type === "number" ? "any" : undefined}
              required={spec.required}
              maxLength={2000}
              value={data[key] ?? ""}
              onChange={(e) => {
                const value = e.target.value;
                setData({
                  ...data,
                  [key]:
                    spec.type === "number"
                      ? value === ""
                        ? null
                        : Number(value)
                      : value || null,
                });
              }}
            />
          ),
        )}
      </div>
      <input type="hidden" name="metadata" value={JSON.stringify(data)} />
    </>
  );
}
export function RosterManager({ run }: { run: Run }) {
  const [users, setUsers] = useState<any[]>([]),
    [shifts, setShifts] = useState<any[]>([]),
    [rows, setRows] = useState<any[]>([]),
    [mode, setMode] = useState("WEEKLY"),
    [segments, setSegments] = useState<(string | null)[]>([null]),
    [notice, setNotice] = useState("");
  const { config } = useEnterprise();
  async function load() {
    const [u, s, r] = await Promise.all([
      allUsers(),
      get("/shifts"),
      get("/rosters"),
    ]);
    setUsers(u);
    setShifts(s.data);
    setRows(r.data);
  }
  useEffect(() => {
    void run(load);
  }, []);
  return (
    <section className="panel form-panel">
      <h2>Shift rotations & rosters</h2>
      <p>
        Weekly, biweekly and calendar-month rotations use the ordered shifts
        below. A custom cycle defines each day and can include off days.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(async () => {
            const common = {
              user_id: f.get("user_id"),
              starts_on: f.get("starts_on"),
              ends_on: f.get("ends_on"),
            };
            if (mode === "CUSTOM")
              await post("/rosters", {
                ...common,
                cycle_days: segments.length,
                shift_ids: segments,
              });
            else {
              if (segments.some((s) => !s))
                throw Error("Choose a shift for every rotation segment.");
              await post("/rosters/rotation", {
                ...common,
                mode,
                shifts: segments,
              });
            }
            setNotice(
              "Roster saved. Overlapping dates are prevented by the server.",
            );
            await load();
          });
        }}
      >
        <div className="form-grid">
          <Select label="Roster employee" name="user_id" required>
            <option value="">Choose employee</option>
            {users
              .filter((u) => u.active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name} · {u.email}
                </option>
              ))}
          </Select>
          <Select
            label="Rotation cycle"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            {["WEEKLY", "BIWEEKLY", "MONTHLY", "CUSTOM"].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>
          <Field
            label="Roster starts on"
            name="starts_on"
            type="date"
            defaultValue={dateInZone(config?.timezone)}
            required
          />
          <Field label="Roster ends on" name="ends_on" type="date" required />
        </div>
        {mode === "CUSTOM" && (
          <Field
            label="Days in custom cycle"
            type="number"
            min={1}
            max={366}
            value={segments.length}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (n >= 1 && n <= 366)
                setSegments(
                  Array.from({ length: n }, (_, i) => segments[i] || null),
                );
            }}
          />
        )}
        <div className="form-grid">
          {segments.map((value, i) => (
            <Select
              key={i}
              label={`${mode === "CUSTOM" ? "Day" : "Segment"} ${i + 1} shift`}
              value={value || ""}
              required={mode !== "CUSTOM"}
              onChange={(e) =>
                setSegments((s) =>
                  s.map((v, index) =>
                    index === i ? e.target.value || null : v,
                  ),
                )
              }
            >
              <option value="">
                {mode === "CUSTOM" ? "Off day" : "Choose shift"}
              </option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          ))}
        </div>
        {mode !== "CUSTOM" && (
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={segments.length >= 12}
              onClick={() => setSegments([...segments, null])}
            >
              Add rotation segment
            </button>
            <button
              type="button"
              className="ghost"
              disabled={segments.length <= 1}
              onClick={() => setSegments(segments.slice(0, -1))}
            >
              Remove last segment
            </button>
          </div>
        )}
        <button>Save roster</button>
      </form>
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      <h3>Configured rosters</h3>
      {rows.map((row) => (
        <article className="request-card" key={row.id}>
          <b>
            {users.find((u) => u.id === row.user_id)?.display_name ||
              row.user_id}
          </b>
          <p>
            {row.starts_on} – {row.ends_on} · {row.cycle_days}-day pattern
          </p>
          <Status value={row.active ? "ACTIVE" : "CANCELLED"} />
          {row.active && row.starts_on > dateInZone(config?.timezone) && (
            <button
              className="ghost"
              onClick={() =>
                void run(async () => {
                  await call(
                    `/api/v1/rosters/${row.id}`,
                    {
                      method: "DELETE",
                      headers: { "If-Match": String(row.version) },
                    },
                    "tenant",
                  );
                  await load();
                })
              }
            >
              Cancel future roster
            </button>
          )}
        </article>
      ))}
      {!rows.length && (
        <Empty>
          No rotational rosters configured. Employee fixed shifts remain active.
        </Empty>
      )}
    </section>
  );
}
