import {
  createContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
export const BusyContext = createContext(false);
const subscribe = (listener: () => void) => {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
};
export const useOnline = () =>
  useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
export function toast(message: string) {
  window.dispatchEvent(new CustomEvent("telite-toast", { detail: message }));
}
function Toast({ message, dismiss }: { message: string; dismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(dismiss, 6000);
    return () => clearTimeout(timer);
  }, [dismiss]);
  return (
    <div className="toast" role="status">
      <span>{message}</span>
      <button
        type="button"
        className="ghost"
        aria-label="Dismiss notification"
        onClick={dismiss}
      >
        ×
      </button>
    </div>
  );
}
export function Feedback({ children }: { children: ReactNode }) {
  const online = useOnline();
  const [messages, setMessages] = useState<{ id: string; message: string }[]>(
    [],
  );
  useEffect(() => {
    const receive = (event: Event) => {
      const message = (event as CustomEvent).detail;
      if (typeof message === "string" && message.length <= 250)
        setMessages((current) =>
          [...current, { id: crypto.randomUUID(), message }].slice(-3),
        );
    };
    window.addEventListener("telite-toast", receive);
    return () => window.removeEventListener("telite-toast", receive);
  }, []);
  return (
    <>
      {!online && (
        <div role="alert" className="connectivity-banner">
          Offline — check your internet connection
        </div>
      )}
      {children}
      <div className="toast-stack">
        {messages.map((item) => (
          <Toast
            key={item.id}
            message={item.message}
            dismiss={() =>
              setMessages((current) => current.filter((m) => m.id !== item.id))
            }
          />
        ))}
      </div>
    </>
  );
}
export function Skeleton({ label = "Loading records…" }: { label?: string }) {
  return (
    <div
      className="skeleton-card"
      role="status"
      aria-label={label}
      aria-busy="true"
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
