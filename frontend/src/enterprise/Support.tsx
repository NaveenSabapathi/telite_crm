import { appVersion, platform } from "../native/runtime";
import { useEffect, useState } from "react";
import { Field } from "../components/Field";
import { get, post } from "../features/client";
import {
  Dialog,
  Select,
  TextArea,
  Empty,
  uploadEvidence,
  useEnterprise,
  dateTime,
  type Run,
} from "./shared";
import { ImageAttachment, type Photo } from "./Evidence";
import packageInfo from "../../package.json";
export function IssueReporter({
  route,
  profile,
}: {
  route: string;
  profile: any;
}) {
  const [processing, setProcessing] = useState(false);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [receipt, setReceipt] = useState(""),
    [photo, setPhoto] = useState<Photo | null>(null);
  return (
    <>
      <button
        type="button"
        className="issue-fab"
        onClick={() => {
          setOpen(true);
          setError("");
          setReceipt("");
          setPhoto(null);
          setProcessing(false);
        }}
      >
        Report an issue
      </button>
      {open && (
        <Dialog
          title="Report issue to Telite team"
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          {receipt ? (
            <>
              <p role="status" className="success">
                Issue {receipt} saved. Your diagnostic email is queued for the
                development team.
              </p>
              <button onClick={() => setOpen(false)}>Done</button>
            </>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                setBusy(true);
                setError("");
                try {
                  const screenshot_media_id = photo
                    ? await uploadEvidence(
                        "SUPPORT",
                        photo.image,
                        photo.captured_at,
                      )
                    : null;
                  const issue = await post("/support/issues", {
                    category: form.get("category"),
                    description: form.get("description"),
                    route: route.slice(0, 500),
                    app_version: await appVersion(),
                    platform,
                    screenshot_media_id,
                    contact_number: form.get("contact") || null,
                  });
                  setReceipt(issue.id);
                  setPhoto(null);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <fieldset disabled={busy} className="workflow-body">
                <p>
                  Screen: <b>{route}</b> · Version {packageInfo.version} ·{" "}
                  {platform}
                </p>
                <p>
                  Your company, account, timestamp and screen details will
                  accompany this report. Avoid passwords and customer
                  information in the description or screenshot.
                </p>
                <Select label="Issue category" name="category">
                  <option value="BUG">Bug</option>
                  <option value="UI">UI glitch</option>
                  <option value="GPS_CAMERA">GPS / Camera</option>
                  <option value="FEATURE">Feature request</option>
                </Select>
                <TextArea
                  label="Describe the issue"
                  name="description"
                  minLength={10}
                  maxLength={8000}
                  required
                  rows={5}
                />
                <ImageAttachment
                  label="Optional screenshot"
                  onBusyChange={setProcessing}
                  onChange={setPhoto}
                />
                <Field
                  label="Optional contact number"
                  type="tel"
                  name="contact"
                  maxLength={40}
                />
                <small>
                  {profile.tenant.name} · {profile.user.display_name}
                </small>
                <button disabled={processing}>
                  {busy ? "Saving report…" : "Send issue report"}
                </button>
              </fieldset>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}
export function HelpDirectory({ run }: { run: Run }) {
  const [data, setData] = useState<any>(null),
    [contact, setContact] = useState<any>(null),
    [messages, setMessages] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const { config } = useEnterprise();
  useEffect(() => {
    void run(async () => setData(await get("/help")));
  }, []);
  async function conversation(person: any) {
    setContact(person);
    setMessages([]);
    setError("");
    setBusy(true);
    try {
      setMessages((await get(`/messages?peer_id=${person.id}`)).data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h2>Help & team directory</h2>
      <p>Reach your administrator, HR team or reporting supervisor.</p>
      <div className="directory-grid">
        {data?.contacts.map((person: any) => {
          const phone = String(person.phone || "").replace(/[^+\d]/g, "");
          const whatsapp = phone.replace(/\D/g, "");
          return (
            <article className="panel form-panel" key={person.id}>
              <div className="avatar">{person.display_name.slice(0, 1)}</div>
              <h3>{person.display_name}</h3>
              <p>{person.department || person.role.replaceAll("_", " ")}</p>
              <a href={`mailto:${person.email}`}>{person.email}</a>
              <div className="actions">
                {phone && (
                  <a className="button secondary" href={`tel:${phone}`}>
                    Call
                  </a>
                )}
                {whatsapp && (
                  <a
                    className="button secondary"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={`https://wa.me/${whatsapp}`}
                  >
                    WhatsApp
                  </a>
                )}
                <button
                  className="secondary"
                  onClick={() => void conversation(person)}
                >
                  Message
                </button>
              </div>
              {!phone && <small>Phone number has not been provided.</small>}
            </article>
          );
        })}
      </div>
      {data && !data.contacts.length && (
        <Empty>
          No directory contacts are configured. Contact your company
          administrator.
        </Empty>
      )}
      <section className="panel form-panel">
        <h3>Company SOPs & FAQs</h3>
        {data?.content?.length ? (
          data.content.map((entry: any, i: number) => (
            <details key={i}>
              <summary>
                {entry.title || entry.question || `Company guidance ${i + 1}`}
              </summary>
              <p className="preserve-lines">
                {entry.body || entry.answer || Object.values(entry).join("\n")}
              </p>
            </details>
          ))
        ) : (
          <Empty>
            Your administrator has not published company guidance yet.
          </Empty>
        )}
      </section>
      {contact && (
        <Dialog
          title={`Message ${contact.display_name}`}
          onClose={() => setContact(null)}
        >
          <div className="conversation">
            {[...messages].reverse().map((m) => (
              <article className="message-bubble" key={m.id}>
                <b>
                  {m.sender_id === contact.id ? contact.display_name : "You"}
                </b>
                <p className="preserve-lines">{m.body}</p>
                <small>{dateTime(m.created_at, config?.timezone)}</small>
              </article>
            ))}
            {!messages.length && !busy && (
              <Empty>No messages in this conversation.</Empty>
            )}
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const data = new FormData(form);
              setBusy(true);
              setError("");
              try {
                await post("/messages", {
                  recipient_id: contact.id,
                  body: data.get("body"),
                });
                form.reset();
                setMessages(
                  (await get(`/messages?peer_id=${contact.id}`)).data,
                );
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <TextArea
              label="Message text"
              name="body"
              maxLength={2000}
              required
              rows={3}
            />
            <div className="actions">
              <button disabled={busy}>Send message</button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void conversation(contact)}
              >
                Refresh conversation
              </button>
            </div>
          </form>
          {busy && <p role="status">Loading…</p>}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}
