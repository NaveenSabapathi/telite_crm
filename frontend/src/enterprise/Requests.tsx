import { useEffect, useState } from "react";
import { Field } from "../components/Field";
import { get, post } from "../features/client";
import {
  useEnterprise,
  Select,
  TextArea,
  Status,
  Empty,
  dateTime,
  number,
  dateInZone,
  uploadEvidence,
  ProtectedImage,
  type Run,
} from "./shared";
import { ImageAttachment, type Photo } from "./Evidence";
function Links({
  tickets,
  leads,
  sites,
  expense = false,
}: {
  tickets: any[];
  leads: any[];
  sites: any[];
  expense?: boolean;
}) {
  return (
    <div className="form-grid">
      <Select label="Linked ticket" name="ticket_id">
        <option value="">No linked ticket</option>
        {tickets.map((r) => (
          <option key={r.id} value={r.id}>
            #{r.number} · {r.customer_name || r.reported_issue}
          </option>
        ))}
      </Select>
      {expense && (
        <Select label="Linked lead" name="lead_id">
          <option value="">No linked lead</option>
          {leads.map((r) => (
            <option key={r.id} value={r.id}>
              {r.customer_name || r.requirement}
            </option>
          ))}
        </Select>
      )}
      <Select label="Linked site" name="site_id">
        <option value="">No linked site</option>
        {sites.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} · {r.address}
          </option>
        ))}
      </Select>
    </div>
  );
}
function useLinks(profile: any, run: Run) {
  const [tickets, setTickets] = useState<any[]>([]),
    [leads, setLeads] = useState<any[]>([]),
    [sites, setSites] = useState<any[]>([]);
  useEffect(() => {
    void run(async () => {
      const tasks: Promise<void>[] = [
        get("/work-sites").then((r) => setSites(r.data)),
      ];
      if (
        profile.features.field_service_tickets &&
        ["COMPANY_ADMIN", "DISPATCHER", "ENGINEER"].includes(profile.user.role)
      )
        tasks.push(get("/tickets?limit=100").then((r) => setTickets(r.data)));
      if (
        profile.features.sales_crm &&
        ["COMPANY_ADMIN", "SALES"].includes(profile.user.role)
      )
        tasks.push(get("/leads?limit=100").then((r) => setLeads(r.data)));
      await Promise.all(tasks);
    });
  }, []);
  return { tickets, leads, sites };
}
export function Expenses({ profile, run }: any) {
  const [processing, setProcessing] = useState(false);
  const { config } = useEnterprise();
  const [rows, setRows] = useState<any[]>([]),
    [photo, setPhoto] = useState<Photo | null>(null),
    [key, setKey] = useState(0),
    [notice, setNotice] = useState(""),
    [summary, setSummary] = useState<any>(null),
    [month, setMonth] = useState(() =>
      dateInZone(config?.timezone).slice(0, 7),
    );
  const links = useLinks(profile, run);
  const load = async () => setRows((await get("/expenses")).data);
  useEffect(() => {
    void run(load);
  }, []);
  return (
    <>
      <h2>Employee expenses</h2>
      <p>Submit a claim for your reporting supervisor to review.</p>
      <form
        key={key}
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run(async () => {
            const receipt_media_id = photo
              ? await uploadEvidence("RECEIPT", photo.image, photo.captured_at)
              : null;
            await post("/expenses", {
              category: f.get("category"),
              amount: f.get("amount"),
              expense_date: f.get("expense_date"),
              notes: f.get("notes"),
              ticket_id: f.get("ticket_id") || null,
              lead_id: f.get("lead_id") || null,
              site_id: f.get("site_id") || null,
              receipt_media_id,
            });
            setPhoto(null);
            setKey((k) => k + 1);
            setNotice("Expense submitted to your reporting supervisor.");
            await load();
          });
        }}
      >
        <div className="form-grid">
          <Field
            label="Expense category"
            name="category"
            list="expense-categories"
            maxLength={80}
            required
          />
          <datalist id="expense-categories">
            {[
              "Travel",
              "Fuel",
              "Meals",
              "Accommodation",
              "Materials",
              "Other",
            ].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </datalist>
          <Field
            label={`Amount${config?.currency ? ` (${config.currency})` : ""}`}
            name="amount"
            type="number"
            min="0.01"
            max="999999999999.99"
            step="0.01"
            required
          />
          <Field
            label="Expense date"
            name="expense_date"
            type="date"
            max={dateInZone(config?.timezone)}
            defaultValue={dateInZone(config?.timezone)}
            required
          />
        </div>
        <Links {...links} expense />
        <TextArea
          label="Expense notes"
          name="notes"
          minLength={5}
          maxLength={2000}
          required
          rows={3}
        />
        <ImageAttachment
          label="Receipt photo"
          capture="environment"
          onChange={setPhoto}
          onBusyChange={setProcessing}
        />
        <button disabled={processing}>Submit expense</button>
      </form>
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      <section className="panel form-panel">
        <div className="section-heading">
          <h3>Recent claims</h3>
          <button className="secondary" onClick={() => void run(load)}>
            Refresh expenses
          </button>
        </div>
        {rows.map((r) => (
          <article className="request-card" key={r.id}>
            <div className="section-heading">
              <b>
                {r.display_name} · {r.category} · {r.currency}{" "}
                {number(r.amount)}
              </b>
              <Status value={r.status} />
            </div>
            <p>
              {r.expense_date} · {r.notes}
            </p>
            {r.approved_amount != null && (
              <p>
                Approved: {r.currency} {number(r.approved_amount)}
              </p>
            )}
            {r.decision_reason && <p>Decision: {r.decision_reason}</p>}
            {r.receipt_media_id && (
              <details>
                <summary>View receipt</summary>
                <ProtectedImage
                  id={r.receipt_media_id}
                  label="Expense receipt"
                />
              </details>
            )}
          </article>
        ))}
        {!rows.length && <Empty>No claims submitted yet.</Empty>}
        <small>Showing the latest 100 claims you can access.</small>
      </section>
      {profile.user.role === "COMPANY_ADMIN" && (
        <section className="panel form-panel">
          <h3>Monthly reimbursement summary</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () =>
                setSummary(
                  await get(`/expenses/reimbursements?month=${month}`),
                ),
              );
            }}
          >
            <Field
              label="Reimbursement month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              required
            />
            <button>Load reimbursement summary</button>
          </form>
          {summary && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Currency</th>
                    <th>Requested</th>
                    <th>Approved</th>
                    <th>Pending</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.data.map((r: any) => (
                    <tr key={r.id + r.currency}>
                      <td>{r.display_name}</td>
                      <td>{r.currency}</td>
                      <td>{number(r.requested)}</td>
                      <td>{number(r.approved)}</td>
                      <td>{r.pending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!summary.data.length && (
                <Empty>No expenses in this month.</Empty>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
export function OverDuty({ profile, run }: any) {
  const { config } = useEnterprise();
  const [rows, setRows] = useState<any[]>([]),
    [notice, setNotice] = useState("");
  const links = useLinks(profile, run);
  const load = async () => setRows((await get("/overduty")).data);
  useEffect(() => {
    void run(load);
  }, []);
  return (
    <>
      <h2>Over-duty requests</h2>
      <p>
        Submit and obtain approval within{" "}
        {config?.overduty_approval_window_days ?? 3} days of the duty date.
        Company timezone: {config?.timezone || "loading…"}.
      </p>
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          const element = e.currentTarget;
          const f = new FormData(element);
          void run(async () => {
            const starts_at = new Date(String(f.get("starts_at"))),
              ends_at = new Date(String(f.get("ends_at")));
            if (
              ends_at <= starts_at ||
              ends_at.getTime() - starts_at.getTime() > 24 * 3600000
            )
              throw Error("Duty must end after it starts, within 24 hours.");
            if (ends_at > new Date())
              throw Error("Submit OD only after the duty has ended.");
            const duty_date = dateInZone(config?.timezone, starts_at);
            await post("/overduty", {
              duty_date,
              starts_at: starts_at.toISOString(),
              ends_at: ends_at.toISOString(),
              reason: f.get("reason"),
              ticket_id: f.get("ticket_id") || null,
              site_id: f.get("site_id") || null,
            });
            element.reset();
            setNotice("OD request submitted. Your supervisor will review it.");
            await load();
          });
        }}
      >
        <p>
          Enter times in your device timezone (
          {Intl.DateTimeFormat().resolvedOptions().timeZone}). The duty date is
          calculated in your company timezone, including overnight duty.
        </p>
        <div className="form-grid">
          <Field
            label="Duty started"
            type="datetime-local"
            name="starts_at"
            required
          />
          <Field
            label="Duty ended"
            type="datetime-local"
            name="ends_at"
            required
          />
        </div>
        <Links {...links} />
        <TextArea
          label="OD reason"
          name="reason"
          minLength={5}
          maxLength={2000}
          rows={3}
          required
        />
        <button>Submit OD request</button>
      </form>
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      <section className="panel form-panel">
        <div className="section-heading">
          <h3>Recent duty requests</h3>
          <button className="secondary" onClick={() => void run(load)}>
            Refresh OD requests
          </button>
        </div>
        {rows.map((r) => (
          <article className="request-card" key={r.id}>
            <div className="section-heading">
              <b>
                {r.display_name} · {r.duty_date} ·{" "}
                {number(
                  (new Date(r.ends_at).getTime() -
                    new Date(r.starts_at).getTime()) /
                    3600000,
                )}{" "}
                hours
              </b>
              <Status value={r.status} />
            </div>
            <p>
              {dateTime(r.starts_at, config?.timezone)} –{" "}
              {dateTime(r.ends_at, config?.timezone)}
            </p>
            <p>{r.reason}</p>
            {r.decision_reason && <p>Decision: {r.decision_reason}</p>}
            {r.status === "EXPIRED" && (
              <p className="hint">
                Locked after the approval window. Only a Level 1 administrator
                can explicitly override it.
              </p>
            )}
          </article>
        ))}
        {!rows.length && <Empty>No OD requests yet.</Empty>}
        <small>Showing the latest 100 requests you can access.</small>
      </section>
    </>
  );
}
export function TeamApprovals({ profile, run }: any) {
  const { config } = useEnterprise();
  const [data, setData] = useState<any>({
      expenses: [],
      overduty_requests: [],
      leave_requests: [],
    }),
    [override, setOverride] = useState(false),
    [notice, setNotice] = useState("");
  async function load() {
    const result = await get("/team-approvals");
    let levelOne = false;
    if (profile.user.role === "COMPANY_ADMIN") {
      try {
        const org = await get("/organization");
        levelOne = org.levels.some(
          (r: any) =>
            r.id === profile.user.hierarchy_level_id && r.level_rank === 1,
        );
      } catch {
        levelOne = false;
      }
    }
    setOverride(levelOne);
    if (levelOne) {
      const all = await get("/overduty");
      result.overduty_requests.push(
        ...all.data.filter(
          (r: any) => r.status === "EXPIRED" && r.user_id !== profile.user.id,
        ),
      );
    }
    setData(result);
  }
  useEffect(() => {
    void run(load);
  }, []);
  return (
    <>
      <div className="section-heading">
        <div>
          <h2>Team Approvals</h2>
          <p>
            Review your direct reports. Eligible Level 1/2 administrators can
            handle escalations.
          </p>
        </div>
        <button className="secondary" onClick={() => void run(load)}>
          Refresh approvals
        </button>
      </div>
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      {[
        ["expenses", "Expenses"],
        ["overduty_requests", "Over-duty"],
        ["leave_requests", "Leave & permissions"],
      ].map(([kind, title]) => (
        <section key={kind} className="panel form-panel">
          <h3>
            {title} · {data[kind].length}
          </h3>
          {data[kind].map((r: any) => (
            <form
              key={r.id + ":" + r.version}
              className="request-card"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  const decision = String(f.get("decision"));
                  const path =
                    kind === "leave_requests"
                      ? `/leave-requests/${r.id}/decision`
                      : `/team-approvals/${kind === "expenses" ? "expense" : "overduty"}/${r.id}/decision`;
                  const body: any = { decision, reason: f.get("reason") };
                  if (kind !== "leave_requests") {
                    body.override_expired = f.get("override") === "on";
                    if (kind === "expenses" && decision === "PARTIAL") {
                      const amount = String(f.get("approved_amount"));
                      if (
                        !amount ||
                        Number(amount) <= 0 ||
                        Number(amount) >= Number(r.amount)
                      )
                        throw Error(
                          "A partial amount must be above zero and below the claim amount.",
                        );
                      body.approved_amount = amount;
                    }
                  }
                  await post(path, body, r.version);
                  setNotice("Decision saved and employee notified.");
                  await load();
                });
              }}
            >
              <div className="section-heading">
                <b>{r.display_name || r.user_id}</b>
                <Status value={r.status} />
              </div>
              {kind === "expenses" ? (
                <>
                  <p>
                    {r.expense_date} · {r.category} · {r.currency}{" "}
                    {number(r.amount)}
                  </p>
                  <p>{r.notes}</p>
                  {r.receipt_media_id && (
                    <details>
                      <summary>View receipt</summary>
                      <ProtectedImage
                        id={r.receipt_media_id}
                        label="Claim receipt"
                      />
                    </details>
                  )}
                </>
              ) : (
                <>
                  <p>
                    {dateTime(r.starts_at, config?.timezone)} –{" "}
                    {dateTime(r.ends_at, config?.timezone)}
                  </p>
                  <p>{r.reason}</p>
                </>
              )}
              <DecisionFields expense={kind === "expenses"} amount={r.amount} />
              {kind === "overduty_requests" && override && (
                <label className="check">
                  <input
                    name="override"
                    type="checkbox"
                    required={r.status === "EXPIRED"}
                  />
                  Level 1 override of expired approval window
                </label>
              )}
              <TextArea
                label="Decision reason"
                name="reason"
                minLength={5}
                maxLength={kind === "leave_requests" ? 500 : 1000}
                required
                rows={2}
              />
              <button>Save approval decision</button>
            </form>
          ))}
          {!data[kind].length && (
            <Empty>No requests awaiting your review.</Empty>
          )}
        </section>
      ))}
    </>
  );
}
function DecisionFields({
  expense,
  amount,
}: {
  expense: boolean;
  amount?: number;
}) {
  const [decision, setDecision] = useState("APPROVED");
  return (
    <div className="form-grid">
      <Select
        label="Approval decision"
        name="decision"
        value={decision}
        onChange={(e) => setDecision(e.target.value)}
      >
        <option value="APPROVED">Approve</option>
        <option value="REJECTED">Reject</option>
        {expense && <option value="PARTIAL">Partially approve</option>}
      </Select>
      {decision === "PARTIAL" && (
        <Field
          label="Approved amount"
          name="approved_amount"
          type="number"
          step="0.01"
          min="0.01"
          max={Number(amount) - 0.01}
          required
        />
      )}
    </div>
  );
}
