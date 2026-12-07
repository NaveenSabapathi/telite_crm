import React, { useId, useState } from "react";
export function Field({
  label,
  type,
  onInvalid,
  onInput,
  id,
  ...props
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const generated = useId(),
    inputId = id || generated;
  const [visible, setVisible] = useState(false),
    [error, setError] = useState("");
  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <div className={type === "password" ? "password-control" : undefined}>
        <input
          {...props}
          id={inputId}
          type={type === "password" && visible ? "text" : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            error ? inputId + "-error" : props["aria-describedby"]
          }
          onInvalid={(e) => {
            setError(e.currentTarget.validationMessage);
            onInvalid?.(e);
          }}
          onInput={(e) => {
            setError("");
            onInput?.(e);
          }}
        />
        {type === "password" && (
          <button
            type="button"
            className="secondary password-toggle"
            aria-label={visible ? "Hide password" : "Show password"}
            aria-pressed={visible}
            aria-controls={inputId}
            onClick={() => setVisible(!visible)}
          >
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
              <circle cx="12" cy="12" r="3" />
              {visible && <path d="M3 3l18 18" />}
            </svg>
          </button>
        )}
      </div>
      {error && (
        <span className="field-error" id={inputId + "-error"} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
