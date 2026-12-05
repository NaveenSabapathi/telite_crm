// UI state only. Never put credentials or tokens in this store.
export function navigationKey(mode: string, profile: any) {
  return `telite-ui:${mode}:${profile?.tenant?.id || "platform"}:${profile?.user?.id || ""}`;
}
export function savedPage(mode: string, profile: any) {
  const saved = sessionStorage.getItem(navigationKey(mode, profile));
  if (mode === "platform") return saved === "companies" ? saved : "companies";
  return ["employees", "operations"].includes(saved || "")
    ? saved!
    : "employees";
}
