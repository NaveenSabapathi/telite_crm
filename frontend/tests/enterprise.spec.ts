import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: [
      ...(process.env.E2E_CHROMIUM_ARGS
        ? JSON.parse(process.env.E2E_CHROMIUM_ARGS)
        : []),
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});
function seed(photo = false) {
  const backend = path.resolve("../backend");
  return JSON.parse(
    execFileSync(
      process.env.E2E_PYTHON || "python",
      [
        path.join(backend, "tests/browser_enterprise_seed.py"),
        ...(photo ? ["photo"] : []),
      ],
      { env: { ...process.env, PYTHONPATH: backend }, encoding: "utf8" },
    ),
  );
}
async function login(page: any, email = "owner@example.com") {
  await page.goto("/");
  await page.getByRole("button", { name: "Company", exact: true }).click();
  await page
    .getByLabel("Company slug", { exact: true })
    .first()
    .fill("alpha-company");
  await page.getByLabel("Email address").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill(
      email === "owner@example.com"
        ? "Tenant-Test-Password-42"
        : "Operations-Test-Password-42",
    );
  await page.getByRole("button", { name: "Sign in securely" }).click();
}
async function operations(page: any) {
  await page
    .getByRole("button", { name: "Operations dashboard", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Today's operations", exact: true }),
  ).toBeVisible();
}
const image = () => ({
  name: "receipt.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKUlEQVR4nO3NMQEAAAjDMMC/52ECvlRA00nqs3m9AwAAAAAAAAAAgMMWx/EDPS4YA2MAAAAASUVORK5CYII=",
    "base64",
  ),
});

test("enterprise dashboard, geofence map, reports and immutable event search", async ({
  page,
  context,
}) => {
  seed();
  await login(page);
  await operations(page);
  await expect(
    page.getByText("Present", { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Branch geofence map" }).first(),
  ).toBeVisible();
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({
    latitude: 11.3009,
    longitude: 77.7001,
    accuracy: 5,
  });
  await page
    .getByRole("button", { name: "Use current location", exact: true })
    .first()
    .click();
  const disclosure = page.getByRole("dialog", {
    name: "Location for branch setup",
    exact: true,
  });
  await expect(disclosure).toContainText("No background location");
  await disclosure
    .getByRole("button", { name: "Not now", exact: true })
    .click();
  await expect(
    page.getByLabel("Office latitude", { exact: true }).first(),
  ).toHaveValue("11.3");
  await page
    .getByRole("button", { name: "Use current location", exact: true })
    .first()
    .click();
  await disclosure
    .getByRole("button", { name: "Agree and locate branch", exact: true })
    .click();
  await expect(
    page.getByLabel("Office latitude", { exact: true }).first(),
  ).toHaveValue("11.3009");
  await page
    .getByLabel("Exact geofence radius (metres)", { exact: true })
    .first()
    .fill("240");
  await page
    .getByLabel("Office latitude", { exact: true })
    .first()
    .fill("11.301");
  await page
    .getByRole("button", { name: "Save branch", exact: true })
    .first()
    .click();
  await expect(
    page.getByLabel("Exact geofence radius (metres)", { exact: true }).first(),
  ).toHaveValue("240");
  await page
    .getByRole("button", { name: "Reports Center", exact: true })
    .click();
  for (const period of ["weekly", "monthly", "yearly"]) {
    await page.getByLabel("Period type", { exact: true }).selectOption(period);
    await page
      .getByRole("button", { name: "Preview attendance report", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Employee summary", exact: true }),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download Excel", exact: true })
      .click();
    expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  }
  await page.getByLabel("Period type", { exact: true }).selectOption("custom");
  await page
    .getByLabel("Report from", { exact: true })
    .fill(new Date().toISOString().slice(0, 10));
  await page
    .getByLabel("Report until", { exact: true })
    .fill(new Date().toISOString().slice(0, 10));
  await page
    .getByRole("button", { name: "Preview attendance report", exact: true })
    .click();
  const pdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF", exact: true }).click();
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/);
  await page.getByRole("button", { name: "Event Logs", exact: true }).click();
  await page
    .getByLabel("Search action", { exact: true })
    .fill("GEOFENCE_UPDATED");
  await page
    .getByRole("button", { name: "Search events", exact: true })
    .click();
  await expect(
    page.getByRole("cell", { name: /GEOFENCE_UPDATED/ }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("industry terminology, custom fields and company guidance persist", async ({
  page,
}) => {
  seed();
  await login(page);
  await operations(page);
  await page
    .getByRole("button", { name: "Industry Settings", exact: true })
    .click();
  await page
    .getByLabel("Industry preset", { exact: true })
    .selectOption("construction");
  await page.getByLabel("OD approval window (days)", { exact: true }).fill("5");
  await page
    .getByLabel("Custom-field entity", { exact: true })
    .selectOption("tickets");
  await page
    .getByLabel("New custom-field key", { exact: true })
    .fill("site_reference");
  await page
    .getByRole("button", { name: "Add custom field", exact: true })
    .click();
  await page
    .getByLabel("site_reference field label", { exact: true })
    .fill("Site reference");
  await page
    .getByRole("button", { name: "Save industry configuration", exact: true })
    .click();
  await expect(
    page.getByText("Company configuration saved.", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Site Issues", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Site Issues", exact: true }).click();
  await page.getByRole("button", { name: /#1 · Hardware customer/ }).click();
  await page
    .getByLabel("Site reference", { exact: true })
    .fill("SITE-ERODE-01");
  await page
    .getByRole("button", { name: "Save tickets custom fields", exact: true })
    .click();
  await expect(page.getByLabel("Site reference", { exact: true })).toHaveValue(
    "SITE-ERODE-01",
  );
  await page
    .getByRole("button", { name: "Help & Directory", exact: true })
    .click();
  await page.getByText("Attendance support", { exact: true }).click();
  await expect(
    page.getByText("Contact your reporting supervisor for punch exceptions.", {
      exact: true,
    }),
  ).toBeVisible();
});

test("mobile employee expense, OD, issue report and supervisor review", async ({
  page,
}) => {
  seed();
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "engineer@example.com");
  await page.getByRole("button", { name: "Expenses", exact: true }).click();
  await page.getByLabel("Expense category", { exact: true }).fill("Travel");
  await page.getByLabel("Amount (INR)", { exact: true }).fill("850.50");
  await page
    .getByLabel("Expense notes", { exact: true })
    .fill("Travel to the customer service site");
  await page
    .getByLabel("Receipt photo", { exact: true })
    .setInputFiles(image());
  await expect(
    page.getByAltText("Receipt photo preview", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Submit expense", exact: true })
    .click();
  await expect(
    page.getByText("Expense submitted to your reporting supervisor.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Expense saved and sent for approval.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Over-Duty", exact: true }).click();
  const yesterday = new Date();
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const date = yesterday.toISOString().slice(0, 10);
  await page.getByLabel("Duty started", { exact: true }).fill(date + "T12:00");
  await page.getByLabel("Duty ended", { exact: true }).fill(date + "T14:00");
  await page
    .getByLabel("OD reason", { exact: true })
    .fill("Extended customer site support");
  await page
    .getByRole("button", { name: "Submit OD request", exact: true })
    .click();
  await expect(
    page.getByText("OD request submitted.", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText("Over-duty request saved and sent for approval.", {
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Report an issue", exact: true })
    .click();
  await page.getByLabel("Issue category", { exact: true }).selectOption("UI");
  await page
    .getByLabel("Describe the issue", { exact: true })
    .fill("Please improve clarity of the duty date label.");
  await page
    .getByRole("button", { name: "Send issue report", exact: true })
    .click();
  await expect(page.getByRole("dialog").getByRole("status")).toContainText(
    "diagnostic email is queued",
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page
    .getByRole("button", { name: "Help & Directory", exact: true })
    .click();
  await page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "Owner", exact: true }) })
    .getByRole("button", { name: "Message", exact: true })
    .click();
  await page
    .getByLabel("Message text", { exact: true })
    .fill("Please review my travel reimbursement.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByText("Please review my travel reimbursement.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close Message Owner", exact: true })
    .click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login(page, "manager@example.com");
  await operations(page);
  await page
    .getByRole("button", { name: "Team Approvals", exact: true })
    .click();
  const expense = page
    .getByRole("heading", { name: "Expenses · 1", exact: true })
    .locator("..");
  await expense
    .getByLabel("Approval decision", { exact: true })
    .selectOption("PARTIAL");
  await expense.getByLabel("Approved amount", { exact: true }).fill("500");
  await expense
    .getByLabel("Decision reason", { exact: true })
    .fill("Fuel claim adjusted after review");
  await expense
    .getByRole("button", { name: "Save approval decision", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Expenses · 0", exact: true }),
  ).toBeVisible();
  const duty = page
    .getByRole("heading", { name: "Over-duty · 1", exact: true })
    .locator("..");
  await duty
    .getByLabel("Decision reason", { exact: true })
    .fill("Extra duty confirmed with client");
  await duty
    .getByRole("button", { name: "Save approval decision", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Over-duty · 0", exact: true }),
  ).toBeVisible();
});

test("required selfie can be cancelled and both punches capture a camera photo", async ({
  page,
  context,
}) => {
  seed(true);
  await context.grantPermissions(["geolocation", "camera"]);
  await context.setGeolocation({
    latitude: 11.3,
    longitude: 77.7,
    accuracy: 5,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "engineer@example.com");
  await page.getByRole("button", { name: "Punch in", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Attendance selfie" }),
  ).toContainText("front camera");
  await page
    .getByRole("button", { name: "Cancel attendance action", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("cancelled");
  for (const label of ["Punch in", "Punch out"]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page
      .getByRole("button", { name: "Agree and open front camera", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Capture selfie", exact: true })
      .click();
    await expect(
      page.getByAltText("Attendance selfie preview", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Use this selfie", exact: true })
      .click();
    const submitted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response
          .url()
          .endsWith(label === "Punch in" ? "/punch-in" : "/punch-out"),
    );
    await page
      .getByRole("button", { name: "Agree and continue", exact: true })
      .click();
    const response = await submitted;
    expect(response.status(), await response.text()).toBe(
      label === "Punch in" ? 201 : 200,
    );
    await expect(
      page.getByRole("button", {
        name: label === "Punch in" ? "Punch out" : "Punch in",
        exact: true,
      }),
    ).toBeVisible();
  }
  await page.getByText("View punch-in selfie", { exact: true }).first().click();
  await expect(
    page.getByAltText("Punch-in selfie", { exact: true }).first(),
  ).toBeVisible();
});

test("organization photo policy, contact details, roster and WhatsApp configuration", async ({
  page,
}) => {
  const fixture = seed();
  await login(page);
  await page
    .getByText("Hierarchy names & departments", { exact: true })
    .click();
  await page
    .getByLabel("New department name", { exact: true })
    .fill("Service operations");
  await page
    .getByRole("button", { name: "Create department", exact: true })
    .click();
  await page
    .getByLabel("Policy hierarchy level", { exact: true })
    .selectOption({ label: "5 · Field Executive / Technician / Staff" });
  await page
    .getByRole("button", { name: "Apply photo policy", exact: true })
    .click();
  await expect(
    page.getByText("Photo policy updated for 1 employees.", { exact: true }),
  ).toBeVisible();
  const employee = page.locator(".employee-org").filter({
    has: page.locator("summary").filter({ hasText: "engineer@example.com" }),
  });
  await employee.locator(":scope > summary").click();
  await expect(
    employee.getByLabel("Require a fresh photo for punch-in and punch-out", {
      exact: true,
    }),
  ).toBeChecked();
  await employee
    .getByLabel("Contact phone for Engineer", { exact: true })
    .fill("+919000000002");
  await employee
    .getByLabel("Department for Engineer", { exact: true })
    .selectOption({ label: "Service operations" });
  await employee
    .getByRole("button", {
      name: "Save organization for Engineer",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Employee organization profile saved.", { exact: true }),
  ).toBeVisible();
  await operations(page);
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await page
    .getByLabel("Roster employee", { exact: true })
    .selectOption(fixture.user_id);
  await page
    .getByLabel("Rotation cycle", { exact: true })
    .selectOption("MONTHLY");
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 1);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 10);
  await page
    .getByLabel("Roster starts on", { exact: true })
    .fill(start.toISOString().slice(0, 10));
  await page
    .getByLabel("Roster ends on", { exact: true })
    .fill(end.toISOString().slice(0, 10));
  await page
    .getByLabel("Segment 1 shift", { exact: true })
    .selectOption({ label: "Day" });
  await page.getByRole("button", { name: "Save roster", exact: true }).click();
  await expect(page.getByText("Roster saved.", { exact: false })).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel future roster", exact: true })
    .click();
  await expect(page.locator(".status-cancelled")).toBeVisible();
  await page
    .getByRole("button", { name: "WhatsApp Reports", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Send Test Report Now", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("sender phone ID");
  await page.getByLabel("Daily report time", { exact: true }).fill("19:15");
  await page
    .getByRole("button", { name: "Save WhatsApp settings", exact: true })
    .click();
  await expect(
    page.getByText("WhatsApp report settings saved.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Daily report time", { exact: true }),
  ).toHaveValue("19:15");
});

test("camera denial preserves the pending attendance action", async ({
  page,
}) => {
  seed(true);
  await login(page, "engineer@example.com");
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: () =>
        Promise.reject(
          new DOMException("Permission denied for test", "NotAllowedError"),
        ),
    });
  });
  await page.getByRole("button", { name: "Punch in", exact: true }).click();
  await page
    .getByRole("button", { name: "Agree and open front camera", exact: true })
    .click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "Camera permission was denied",
  );
  await page
    .getByRole("button", { name: "Cancel attendance action", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Punch in", exact: true }),
  ).toBeVisible();
});

test("a lost expense response is retried with the same idempotency key", async ({
  page,
}) => {
  seed();
  await login(page, "engineer@example.com");
  await page.getByRole("button", { name: "Expenses", exact: true }).click();
  const keys: string[] = [];
  let dropped = false;
  await page.route("**/api/v1/expenses", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    if (!dropped) {
      dropped = true;
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      return route.abort("connectionreset");
    }
    return route.continue();
  });
  await page.getByLabel("Expense category", { exact: true }).fill("Fuel");
  await page.getByLabel("Amount (INR)", { exact: true }).fill("250");
  await page
    .getByLabel("Expense notes", { exact: true })
    .fill("Fuel for customer travel");
  await page
    .getByRole("button", { name: "Submit expense", exact: true })
    .click();
  await expect(
    page.getByText("Expense submitted to your reporting supervisor.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  await expect(
    page
      .locator(".request-card")
      .filter({ hasText: "Fuel for customer travel" }),
  ).toHaveCount(1);
});
