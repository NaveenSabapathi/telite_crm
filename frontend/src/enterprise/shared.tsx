import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type ReactNode,
  useId,
} from "react";
import { createPortal } from "react-dom";
import { get, post } from "../features/client";
import { call } from "../api";

export type Run = (fn: () => Promise<void>) => Promise<void>;
export type Config = {
  permissions?: { manage_enterprise: boolean; override_expired_od: boolean };
  industry: string;
  labels: Record<string, string>;
  modules: Record<string, boolean>;
  custom_fields: Record<
    string,
    Record<
      string,
      { type: string; label?: string; required?: boolean; options?: string[] }
    >
  >;
  help_content: Record<string, string>[];
  overduty_approval_window_days: number;
  pre_shift_minutes: number;
  notify_supervisor: boolean;
  timezone: string;
  currency: string;
  version: number;
};
const Context = createContext<{
  config: Config | null;
  refresh: () => Promise<void>;
  error: string;
}>({ config: null, refresh: async () => {}, error: "" });
export function EnterpriseProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Config | null>(null),
    [error, setError] = useState("");
  const refresh = async () => {
    const data = await get("/enterprise/settings");
    setConfig(data);
    setError("");
  };
  useEffect(() => {
    let active = true;
    get("/enterprise/settings")
      .then((data) => {
        if (active) setConfig(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <Context.Provider value={{ config, refresh, error }}>
      {children}
    </Context.Provider>
  );
}
export const useEnterprise = () => useContext(Context);
export function useTerm(key: string, fallback: string) {
  return useEnterprise().config?.labels[key] || fallback;
}
export function Select({
  label,
  children,
  ...props
}: {
  label: string;
  children: ReactNode;
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const generated = useId();
  const id = props.id || generated;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select {...props} id={id}>
        {children}
      </select>
    </div>
  );
}
export function TextArea({
  label,
  ...props
}: { label: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className="field">
      <span>{label}</span>
      <textarea {...props} />
    </label>
  );
}
export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const d = ref.current!;
    const focus = document.activeElement as HTMLElement | null;
    d.showModal();
    return () => {
      d.close();
      focus?.focus();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={id}
      className="enterprise-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={id}>{title}</h2>
        <button
          type="button"
          className="secondary"
          onClick={onClose}
          aria-label={"Close " + title}
        >
          Close
        </button>
      </div>
      {children}
    </dialog>,
    document.body,
  );
}
export const human = (value: string) =>
  value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (s) => s.toUpperCase());
export const number = (value: unknown) =>
  Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
export const dateTime = (value: string | null, zone?: string) =>
  value ? new Date(value).toLocaleString(undefined, { timeZone: zone }) : "—";
export const dateInZone = (zone = "UTC", value = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
export async function allUsers() {
  const data: any[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await get(`/users?limit=100&offset=${offset}`);
    data.push(...page.data);
    if (page.data.length < 100) return data;
  }
}
export async function download(path: string, filename: string) {
  const blob = await call("/api/v1" + path, {}, "tenant");
  if (!(blob instanceof Blob))
    throw new Error("The server did not return a downloadable file.");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export function Status({ value }: { value: string }) {
  return (
    <span className={"status-chip status-" + value.toLowerCase()}>
      {human(value)}
    </span>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}
export function ProtectedImage({ id, label }: { id: string; label: string }) {
  const [url, setURL] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true,
      objectURL = "";
    const abort = new AbortController();
    call(`/api/v1/workforce/media/${id}`, { signal: abort.signal }, "tenant")
      .then((blob) => {
        if (!(blob instanceof Blob)) throw Error("Invalid image response");
        objectURL = URL.createObjectURL(blob);
        if (active) setURL(objectURL);
        else URL.revokeObjectURL(objectURL);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
      abort.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [id]);
  return (
    <figure className="evidence-preview">
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          <img src={url} alt={label} />
        </a>
      ) : (
        <p>{error || "Loading image…"}</p>
      )}
      <figcaption>{label}</figcaption>
    </figure>
  );
}
export async function uploadEvidence(
  purpose: string,
  image: string,
  captured_at = new Date().toISOString(),
) {
  return (
    await post("/workforce/media", {
      purpose,
      image_base64: image,
      captured_at,
    })
  ).id as string;
}

export function EvidenceDisclosure({
  id,
  label,
}: {
  id: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>View {label.toLowerCase()}</summary>
      {open && <ProtectedImage id={id} label={label} />}
    </details>
  );
}
