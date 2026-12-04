import { useEffect, useState } from "react";
import { Field } from "../components/Field";
import { get } from "../features/client";
import { call } from "../api";
import {
  Select,
  TextArea,
  human,
  useEnterprise,
  type Run,
  type Config,
  Empty,
} from "./shared";
export function IndustrySettings({ run }: { run: Run }) {
  const { config, refresh } = useEnterprise();
  const [draft, setDraft] = useState<Config | null>(null),
    [presets, setPresets] = useState<Record<string, any>>({}),
    [notice, setNotice] = useState("");
  useEffect(() => {
    if (config) setDraft(structuredClone(config));
  }, [config]);
  useEffect(() => {
    void run(async () => setPresets(await get("/industry-presets")));
  }, []);
  if (!draft) return <p role="status">Loading company settings…</p>;
  function update(key: string, value: any) {
    setDraft((current) => (current ? { ...current, [key]: value } : null));
  }
  return (
    <>
      <h2>Industry & company settings</h2>
      <p>
        Adapt terminology, modules and custom fields without changing your
        employee access roles.
      </p>
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const {
              industry,
              labels,
              modules,
              custom_fields,
              help_content,
              overduty_approval_window_days,
              pre_shift_minutes,
              notify_supervisor,
            } = draft;
            await call(
              "/api/v1/enterprise/settings",
              {
                method: "PUT",
                headers: { "If-Match": String(draft.version) },
                body: JSON.stringify({
                  industry,
                  labels,
                  modules,
                  custom_fields,
                  help_content,
                  overduty_approval_window_days,
                  pre_shift_minutes,
                  notify_supervisor,
                }),
              },
              "tenant",
            );
            await refresh();
            setNotice(
              "Company configuration saved. Labels now apply across this workspace.",
            );
          });
        }}
      >
        <Select
          label="Industry preset"
          value={draft.industry}
          onChange={(e) => {
            const preset = presets[e.target.value];
            setDraft({
              ...draft,
              industry: e.target.value,
              labels: { ...preset.labels },
              modules: Object.fromEntries(
                preset.modules.map((key: string) => [key, true]),
              ),
            });
          }}
        >
          {Object.entries(presets).map(([key, value]) => (
            <option key={key} value={key}>
              {value.name}
            </option>
          ))}
        </Select>
        <p className="hint">
          Choosing a preset replaces unsaved labels and module selections. Your
          custom fields and company guidance are preserved.
        </p>
        <h3>Terminology</h3>
        <div className="form-grid">
          {Object.entries(draft.labels).map(([key, value]) => (
            <Field
              key={key}
              label={`${human(key)} label`}
              value={value}
              minLength={1}
              maxLength={120}
              required
              onChange={(e) =>
                update("labels", { ...draft.labels, [key]: e.target.value })
              }
            />
          ))}
        </div>
        <h3>Sector modules</h3>
        <div className="module-options">
          {Object.entries(draft.modules).map(([key, value]) => (
            <label className="check" key={key}>
              <input
                type="checkbox"
                checked={value}
                onChange={(e) =>
                  update("modules", {
                    ...draft.modules,
                    [key]: e.target.checked,
                  })
                }
              />
              {human(key)}
            </label>
          ))}
        </div>
        <p className="hint">
          Module choices configure your sector workspace. Company access
          permissions continue to control protected workflows.
        </p>
        <h3>Approval & reminder rules</h3>
        <div className="form-grid">
          <Field
            label="OD approval window (days)"
            type="number"
            min={1}
            max={15}
            required
            value={draft.overduty_approval_window_days}
            onChange={(e) =>
              update("overduty_approval_window_days", e.target.valueAsNumber)
            }
          />
          <Field
            label="Pre-shift reminder (minutes)"
            type="number"
            min={1}
            max={120}
            required
            value={draft.pre_shift_minutes}
            onChange={(e) =>
              update("pre_shift_minutes", e.target.valueAsNumber)
            }
          />
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.notify_supervisor}
            onChange={(e) => update("notify_supervisor", e.target.checked)}
          />
          Notify the reporting supervisor about missed punch-in
        </label>
        <CustomFieldsBuilder
          value={draft.custom_fields}
          onChange={(value) => update("custom_fields", value)}
        />
        <h3>Company SOPs & FAQs</h3>
        {draft.help_content.map((entry, index) => (
          <div className="request-card" key={index}>
            <Field
              label={`Guidance ${index + 1} title`}
              value={entry.title || entry.question || ""}
              required
              maxLength={200}
              onChange={(e) =>
                update(
                  "help_content",
                  draft.help_content.map((v, i) =>
                    i === index
                      ? {
                          title: e.target.value,
                          body: entry.body || entry.answer || "",
                        }
                      : v,
                  ),
                )
              }
            />
            <TextArea
              label={`Guidance ${index + 1} text`}
              rows={4}
              required
              maxLength={4000}
              value={entry.body || entry.answer || ""}
              onChange={(e) =>
                update(
                  "help_content",
                  draft.help_content.map((v, i) =>
                    i === index
                      ? {
                          title: entry.title || entry.question || "",
                          body: e.target.value,
                        }
                      : v,
                  ),
                )
              }
            />
            <button
              type="button"
              className="ghost"
              onClick={() =>
                update(
                  "help_content",
                  draft.help_content.filter((_, i) => i !== index),
                )
              }
            >
              Remove guidance {index + 1}
            </button>
          </div>
        ))}
        <button
          type="button"
          className="secondary"
          disabled={draft.help_content.length >= 50}
          onClick={() =>
            update("help_content", [
              ...draft.help_content,
              { title: "", body: "" },
            ])
          }
        >
          Add company guidance
        </button>
        <div className="actions">
          <button>Save industry configuration</button>
          <button
            type="button"
            className="secondary"
            onClick={() =>
              void run(async () => {
                await refresh();
                setNotice("Latest company settings loaded.");
              })
            }
          >
            Reload company settings
          </button>
        </div>
      </form>
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
    </>
  );
}
function CustomFieldsBuilder({
  value,
  onChange,
}: {
  value: Config["custom_fields"];
  onChange: (value: Config["custom_fields"]) => void;
}) {
  const [entity, setEntity] = useState("users"),
    [key, setKey] = useState(""),
    [error, setError] = useState("");
  function change(name: string, spec: any) {
    onChange({
      ...value,
      [entity]: { ...(value[entity] || {}), [name]: spec },
    });
  }
  return (
    <section className="custom-field-builder">
      <h3>Industry-specific custom fields</h3>
      <Select
        label="Custom-field entity"
        value={entity}
        onChange={(e) => setEntity(e.target.value)}
      >
        {["users", "tickets", "leads", "customers", "sites", "assets"].map(
          (key) => (
            <option key={key} value={key}>
              {human(key)}
            </option>
          ),
        )}
      </Select>
      {Object.entries(value[entity] || {}).map(([name, spec]) => (
        <div className="request-card" key={entity + name}>
          <b>{name}</b>
          <div className="form-grid">
            <Field
              label={`${name} field label`}
              maxLength={120}
              value={spec.label || name}
              required
              onChange={(e) => change(name, { ...spec, label: e.target.value })}
            />
            <Select
              label={`${name} field type`}
              value={spec.type}
              onChange={(e) =>
                change(name, {
                  ...spec,
                  type: e.target.value,
                  ...(e.target.value === "select"
                    ? { options: [""] }
                    : { options: undefined }),
                })
              }
            >
              {["text", "number", "boolean", "date", "select"].map((type) => (
                <option key={type}>{type}</option>
              ))}
            </Select>
          </div>
          {spec.type === "select" && (
            <Field
              label={`${name} options (comma separated)`}
              value={(spec.options || []).join(",")}
              required
              onChange={(e) =>
                change(name, { ...spec, options: e.target.value.split(",") })
              }
            />
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={Boolean(spec.required)}
              onChange={(e) =>
                change(name, { ...spec, required: e.target.checked })
              }
            />
            Required field
          </label>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              const fields = { ...value[entity] };
              delete fields[name];
              onChange({ ...value, [entity]: fields });
            }}
          >
            Remove field {name}
          </button>
        </div>
      ))}
      <div className="form-grid">
        <Field
          label="New custom-field key"
          value={key}
          maxLength={60}
          onChange={(e) => setKey(e.target.value)}
        />
        <button
          type="button"
          className="secondary"
          disabled={Object.keys(value[entity] || {}).length >= 30}
          onClick={() => {
            setError("");
            if (!/^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(key))
              return setError(
                "Use a field key with letters, numbers and underscores, starting with a letter or underscore.",
              );
            if (value[entity]?.[key])
              return setError("This field key already exists.");
            change(key, { type: "text", label: key, required: false });
            setKey("");
          }}
        >
          Add custom field
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
export function WhatsAppSettings({ run }: { run: Run }) {
  const [data, setData] = useState<any>(null),
    [result, setResult] = useState<any[]>([]),
    [jobs, setJobs] = useState<any[]>([]),
    [notice, setNotice] = useState("");
  async function load() {
    const [cfg, delivery] = await Promise.all([
      get("/whatsapp/settings"),
      get("/enterprise/delivery-jobs"),
    ]);
    setData(cfg);
    setJobs(delivery.data);
  }
  useEffect(() => {
    void run(load);
  }, []);
  const errors: Record<string, string> = {
    META_190: "The access token is invalid or expired. Save a valid token.",
    META_132001: "The approved template name or language was not found.",
    META_131030:
      "The recipient is not permitted for this WhatsApp test account.",
    META_10: "The Meta application does not have the required permission.",
    META_DELIVERY_FAILED:
      "Could not reach Meta. Check connectivity and try again.",
    WHATSAPP_TOKEN_UNREADABLE:
      "The saved token cannot be decrypted. Re-enter it using the current encryption key.",
  };
  return (
    <>
      <h2>WhatsApp daily attendance report</h2>
      <p>
        Configure a company-owned sender and approved report template. Reports
        are scheduled in company time.
      </p>
      {data && (
        <form
          key={data.version}
          className="panel form-panel"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            void run(async () => {
              const token = String(f.get("token") || "");
              await call(
                "/api/v1/whatsapp/settings",
                {
                  method: "PUT",
                  headers: { "If-Match": String(data.version) },
                  body: JSON.stringify({
                    phone_number_id: f.get("phone_number_id"),
                    ...(token ? { access_token: token } : {}),
                    recipient_admin_phones: String(f.get("recipients"))
                      .split(/[\s,;]+/)
                      .filter(Boolean),
                    daily_report_time: f.get("time"),
                    enabled: f.get("enabled") === "on",
                    template_name: f.get("template"),
                    template_language: f.get("language"),
                  }),
                },
                "tenant",
              );
              form.reset();
              setNotice("WhatsApp report settings saved.");
              await load();
            });
          }}
        >
          <div className="form-grid">
            <Field
              label="WhatsApp phone number ID"
              name="phone_number_id"
              pattern="[0-9]{1,30}"
              maxLength={30}
              defaultValue={data.phone_number_id}
            />
            <Field
              label={
                data.token_configured
                  ? "Replace access token (leave blank to keep saved token)"
                  : "WhatsApp access token"
              }
              name="token"
              type="password"
              autoComplete="new-password"
              minLength={20}
              maxLength={4096}
            />
            <Field
              label="Recipient admin phones (international digits, comma separated)"
              name="recipients"
              defaultValue={data.recipient_admin_phones.join(", ")}
              maxLength={400}
            />
            <Field
              label="Daily report time"
              name="time"
              type="time"
              required
              defaultValue={data.daily_report_time.slice(0, 5)}
            />
            <Field
              label="Approved template name"
              name="template"
              required
              pattern="[a-z][a-z0-9_]{0,100}"
              defaultValue={data.template_name}
            />
            <Field
              label="Template language code"
              name="language"
              required
              defaultValue={data.template_language}
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={data.enabled}
            />
            Enable scheduled daily report
          </label>
          <p className="hint">
            Template body parameters: company, date, total staff, present, late,
            field/site, on leave, absent, approved OD hours. Tokens are
            encrypted and never returned to this screen.
          </p>
          <button>Save WhatsApp settings</button>
        </form>
      )}
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      <section className="panel form-panel">
        <h3>Test delivery</h3>
        <p>
          Save changes first. This sends the report immediately to the saved
          recipients.
        </p>
        <button
          onClick={() =>
            void run(async () => {
              setResult([]);
              setResult(
                (
                  await call(
                    "/api/v1/whatsapp/test-report",
                    { method: "POST" },
                    "tenant",
                  )
                ).results,
              );
              await load();
            })
          }
        >
          Send Test Report Now
        </button>
        {result.map((r) => (
          <p
            key={r.phone}
            role={r.status === "FAILED" ? "alert" : "status"}
            className={r.status === "FAILED" ? "error" : "success"}
          >
            {r.phone} ·{" "}
            {r.status === "SENT"
              ? "Accepted by Meta"
              : errors[r.error] ||
                `Delivery failed (${r.error}). Check the sender, token and template in Meta Business settings.`}
          </p>
        ))}
      </section>
      <section className="panel form-panel">
        <div className="section-heading">
          <h3>Delivery event status</h3>
          <button className="secondary" onClick={() => void run(load)}>
            Refresh delivery status
          </button>
        </div>
        {jobs.map((r) => (
          <article className="request-card" key={r.id}>
            <b>{human(r.kind)}</b>
            <p>
              {r.status} · {r.attempts} failed attempts ·{" "}
              {r.last_error_code || "No error"}
            </p>
          </article>
        ))}
        {!jobs.length && <Empty>No scheduled delivery jobs yet.</Empty>}
      </section>
    </>
  );
}
