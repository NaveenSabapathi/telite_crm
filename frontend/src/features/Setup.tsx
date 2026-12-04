import { useEffect, useState } from "react";
import { GeofenceMap, type Fence } from "../enterprise/Maps";
import { RosterManager } from "../enterprise/Organization";
import { allUsers } from "../enterprise/shared";
import { Field } from "../components/Field";
import { get, post, patch, form } from "./client";
export function Setup({ run }: any) {
  const [data, setData] = useState<any>({ branches: [], shifts: [] }),
    [users, setUsers] = useState<any[]>([]);
  async function load() {
    setData(await get("/workforce/settings"));
    setUsers(await allUsers());
  }
  useEffect(() => {
    void run(load);
  }, []);
  return (
    <>
      <h2>Office geofences & shifts</h2>
      <p>
        Set branch boundaries on the map, configure weekly offs, then assign
        fixed or rotational schedules.
      </p>
      {[...data.branches, null].map((branch: any, index: number) => (
        <BranchForm
          key={String(branch?.id || index) + ":" + branch?.version}
          branch={branch}
          initial={data.branches[0]}
          run={run}
          reload={load}
        />
      ))}
      {[...data.shifts, null].map((s: any, i: number) => (
        <form
          className="panel form-panel"
          key={"s" + i + ":" + s?.version}
          onSubmit={(e) => {
            const f = form(e);
            void run(async () => {
              const body = {
                ...f,
                end_day_offset: Number(f.end_day_offset),
                grace_minutes: Number(f.grace_minutes),
                weekdays: String(f.weekdays).split(",").map(Number),
              };
              if (s) await patch("/shifts/" + s.id, body, s.version);
              else await post("/shifts", body);
              await load();
            });
          }}
        >
          <h3>{s ? s.name : "Add shift"}</h3>
          <Field
            label="Shift name"
            name="name"
            defaultValue={s?.name}
            required
          />
          <Field
            label="Shift start"
            name="start_local"
            type="time"
            defaultValue={s?.start_local || "09:30"}
            required
          />
          <Field
            label="Shift end"
            name="end_local"
            type="time"
            defaultValue={s?.end_local || "18:30"}
            required
          />
          <label className="field">
            End day
            <select name="end_day_offset" defaultValue={s?.end_day_offset || 0}>
              <option value="0">Same day</option>
              <option value="1">Following day</option>
            </select>
          </label>
          <Field
            label="Grace period minutes"
            name="grace_minutes"
            type="number"
            min={0}
            max={120}
            defaultValue={s?.grace_minutes ?? 15}
          />
          <Weekdays initial={s?.weekdays || [1, 2, 3, 4, 5, 6]} />
          <button>{s ? "Save shift" : "Add shift"}</button>
        </form>
      ))}
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          const f = form(e),
            user = users.find((u) => u.id === f.user_id);
          void run(async () => {
            await patch(
              `/users/${user.id}/schedule`,
              {
                branch_id: f.branch_id,
                shift_id: f.shift_id,
                reason: f.reason,
              },
              user.version,
            );
            await load();
          });
        }}
      >
        <h3>Employee branch & shift</h3>
        <label className="field">
          Employee
          <select name="user_id" required>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.display_name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Branch
          <select name="branch_id" required>
            {data.branches.map((b: any) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Shift
          <select name="shift_id" required>
            {data.shifts.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <Field
          label="Schedule change reason"
          name="reason"
          minLength={5}
          required
        />
        <button>Save employee schedule</button>
      </form>
      <RosterManager run={run} />
    </>
  );
}

function BranchForm({ branch, initial, run, reload }: any) {
  const [fence, setFence] = useState<Fence>({
    lat: Number(branch?.lat ?? initial?.lat ?? 0),
    lng: Number(branch?.lng ?? initial?.lng ?? 0),
    radius_m: Number(branch?.radius_m ?? 150),
  });
  const [positioned, setPositioned] = useState(Boolean(branch));
  return (
    <form
      className="panel form-panel"
      onSubmit={(e) => {
        const f = form(e);
        void run(async () => {
          const body = { name: f.name, address: f.address, ...fence };
          if (branch)
            await patch("/branches/" + branch.id, body, branch.version);
          else await post("/branches", body);
          await reload();
        });
      }}
    >
      <h3>{branch ? branch.name : "Add branch"}</h3>
      <Field
        label="Branch name"
        name="name"
        defaultValue={branch?.name}
        maxLength={150}
        required
      />
      <Field
        label="Office address"
        name="address"
        defaultValue={branch?.address}
        maxLength={1000}
        required
      />
      <GeofenceMap
        value={fence}
        onChange={(value) => {
          setFence(value);
          setPositioned(true);
        }}
      />
      {!positioned && <p>Select the location before saving this new branch.</p>}
      <button
        disabled={!positioned || fence.radius_m < 50 || fence.radius_m > 2000}
      >
        {branch ? "Save branch" : "Add branch"}
      </button>
    </form>
  );
}
function Weekdays({ initial }: { initial: number[] }) {
  const [days, setDays] = useState(initial);
  return (
    <fieldset className="weekday-picker">
      <legend>Working weekdays · unchecked days are weekly offs</legend>
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, index) => (
        <label className="check" key={day}>
          <input
            type="checkbox"
            checked={days.includes(index + 1)}
            onChange={(e) =>
              setDays(
                e.target.checked
                  ? [...days, index + 1].sort()
                  : days.filter((d) => d !== index + 1),
              )
            }
          />
          {day}
        </label>
      ))}
      <input name="weekdays" value={days.join(",")} readOnly type="hidden" />
      {!days.length && <p role="alert">Choose at least one working day.</p>}
    </fieldset>
  );
}
