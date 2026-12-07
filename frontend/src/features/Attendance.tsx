import { useEffect, useState } from "react";
import { useSelfie } from "../enterprise/Evidence";
import {
  Empty,
  uploadEvidence,
  EvidenceDisclosure,
  useEnterprise,
  dateTime,
  number,
} from "../enterprise/shared";
import { Field } from "../components/Field";
import { get, post, form } from "./client";
export function Attendance({
  profile,
  run,
  locate,
}: {
  profile: any;
  run: (fn: () => Promise<void>) => Promise<void>;
  locate: () => Promise<any>;
}) {
  const selfie = useSelfie();
  const { config } = useEnterprise();
  const [includePhoto, setIncludePhoto] = useState(false),
    [offset, setOffset] = useState(0);
  const [status, setStatus] = useState<any>(null),
    [rows, setRows] = useState<any[]>([]),
    [leaves, setLeaves] = useState<any[]>([]);
  const load = async () => {
    const [s, a, l] = await Promise.all([
      get("/attendance/status"),
      get(`/attendance?limit=25&offset=${offset}`),
      get("/leave-requests"),
    ]);
    setStatus(s);
    setRows(a.data);
    setLeaves(l.data);
  };
  useEffect(() => {
    void run(load);
  }, [offset]);
  return (
    <>
      <section className="panel form-panel">
        <h2>Attendance</h2>
        <p>
          {status?.branch} · {status?.work_mode}
        </p>
        <p>
          Shift:{" "}
          {status
            ? new Date(status.scheduled_start).toLocaleTimeString(undefined, {
                timeZone: config?.timezone,
              })
            : "Loading…"}{" "}
          –{" "}
          {status
            ? new Date(status.scheduled_end).toLocaleTimeString(undefined, {
                timeZone: config?.timezone,
              })
            : ""}
        </p>
        <strong>
          {status?.open ? "Shift in progress" : "Ready for your shift"}
        </strong>
        <p className="hint">
          {status?.require_attendance_photo
            ? "A fresh front-camera selfie is required for both punch-in and punch-out."
            : "Attendance photo is optional for your account."}
        </p>
        {!status?.require_attendance_photo && (
          <label className="check">
            <input
              type="checkbox"
              checked={includePhoto}
              onChange={(e) => setIncludePhoto(e.target.checked)}
            />
            Include an attendance selfie
          </label>
        )}
        <div className="actions">
          <button
            disabled={!status}
            onClick={() =>
              void run(async () => {
                const photo =
                  status.require_attendance_photo || includePhoto
                    ? await selfie.capture()
                    : null;
                const location = await locate();
                const selfie_media_id = photo
                  ? await uploadEvidence(
                      status.open ? "ATTENDANCE_OUT" : "ATTENDANCE_IN",
                      photo.image,
                      photo.captured_at,
                    )
                  : null;
                if (status.open)
                  await post(
                    `/attendance/${status.open.id}/punch-out`,
                    { location, selfie_media_id },
                    status.open.version,
                  );
                else
                  await post("/attendance/punch-in", {
                    location,
                    selfie_media_id,
                    work_mode: status.work_mode,
                  });
                await load();
              })
            }
          >
            {status?.open ? "Punch out" : "Punch in"}
          </button>
        </div>
      </section>
      <section className="panel form-panel">
        <div className="section-heading">
          <h2>Recent attendance</h2>
          <button className="secondary" onClick={() => void run(load)}>
            Refresh attendance
          </button>
        </div>
        {rows.map((r) => (
          <article className="work-card" key={r.id}>
            <b>
              {r.display_name} · {r.shift_date}
            </b>
            <p>
              {r.status} ·{" "}
              {r.late_minutes > 0 ? `LATE (${r.late_minutes} min)` : "On time"}{" "}
              · {r.work_mode}
            </p>
            <p>
              {dateTime(r.punch_in, config?.timezone)} –{" "}
              {dateTime(r.punch_out, config?.timezone)}
            </p>
            <p>
              Worked: {number(r.worked_hours)} h · Early exit:{" "}
              {number(r.early_exit_minutes)} min · Calculated extra:{" "}
              {number(r.calculated_overtime_minutes)} min · Approved OD:{" "}
              {number(r.approved_overtime_minutes)} min
            </p>
            {r.selfie_media_id && (
              <EvidenceDisclosure
                id={r.selfie_media_id}
                label="Punch-in selfie"
              />
            )}
            {r.out_selfie_media_id && (
              <EvidenceDisclosure
                id={r.out_selfie_media_id}
                label="Punch-out selfie"
              />
            )}
          </article>
        ))}
        <div className="pagination">
          <button
            className="secondary"
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - 25))}
          >
            Previous attendance
          </button>
          <span>Page {offset / 25 + 1}</span>
          <button
            className="secondary"
            disabled={rows.length < 25}
            onClick={() => setOffset(offset + 25)}
          >
            Next attendance
          </button>
        </div>
        {!rows.length && (
          <Empty>
            No attendance recorded yet. Punch in when your shift begins.
          </Empty>
        )}
      </section>
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          const f = form(e);
          void run(async () => {
            await post("/leave-requests", {
              ...f,
              starts_at: new Date(String(f.starts_at)).toISOString(),
              ends_at: new Date(String(f.ends_at)).toISOString(),
            });
            await load();
          });
        }}
      >
        <h2>Leave & permission request</h2>
        <Field label="From" name="starts_at" type="datetime-local" required />
        <Field label="Until" name="ends_at" type="datetime-local" required />
        <label className="field">
          Request type
          <select name="kind">
            {["ANNUAL", "SICK", "HALF_DAY", "PERMISSION", "ON_DUTY"].map(
              (v) => (
                <option key={v}>{v}</option>
              ),
            )}
          </select>
        </label>
        <Field label="Reason" name="reason" minLength={5} required />
        <button>Submit request</button>
      </form>
      <section className="panel form-panel">
        <h2>Leave requests</h2>
        {!leaves.length && <Empty>No leave or permission requests yet.</Empty>}
        {leaves.map((l) => (
          <article className="work-card" key={l.id}>
            <b>
              {l.display_name} · {l.kind}
            </b>
            <p>
              {l.reason} · {l.status}
            </p>
            <p>
              {new Date(l.starts_at).toLocaleString()} –{" "}
              {new Date(l.ends_at).toLocaleString()}
            </p>
            {l.status === "PENDING" && l.user_id !== profile.user.id && (
              <p className="hint">
                Authorized supervisors can review this request in Team
                Approvals.
              </p>
            )}
          </article>
        ))}
      </section>
      {selfie.modal}
    </>
  );
}
