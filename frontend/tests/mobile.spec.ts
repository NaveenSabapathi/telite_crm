import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
test.use({
  extraHTTPHeaders: {
    Origin: process.env.E2E_BASE_URL || "http://localhost:5173",
  },
});
test("privacy and external deletion help are public and mobile accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/privacy");
  await expect(
    page.getByRole("heading", {
      name: "Telite CRM Privacy Policy",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/does not request background location/),
  ).toBeVisible();
  await page.getByRole("link", { name: "Account deletion help" }).click();
  await expect(
    page.getByRole("heading", {
      name: "Request account and data deletion",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "contact@telitesystems.com", exact: true }),
  ).toHaveAttribute("href", /^mailto:/);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("notification disclosure can be declined and deletion revokes the employee session", async ({
  page,
}) => {
  const backend = path.resolve("../backend");
  execFileSync(
    process.env.E2E_PYTHON || "python",
    [path.join(backend, "tests/browser_enterprise_seed.py")],
    { env: { ...process.env, PYTHONPATH: backend } },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Company", exact: true }).click();
  await page
    .getByLabel("Company slug", { exact: true })
    .first()
    .fill("alpha-company");
  await page.getByLabel("Email address").fill("engineer@example.com");
  await page
    .getByLabel("Password", { exact: true })
    .fill("Operations-Test-Password-42");
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await page
    .getByRole("button", { name: "Enable attendance reminders", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Attendance notifications",
    exact: true,
  });
  await expect(dialog).toContainText("operating system");
  await dialog.getByRole("button", { name: "Not now", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page
    .getByLabel("Confirm your password", { exact: true })
    .fill("Operations-Test-Password-42");
  await page
    .getByRole("checkbox", {
      name: "I want to request account and personal data deletion.",
    })
    .check();
  const received = page.waitForEvent("dialog").then(async (d) => {
    const message = d.message();
    await d.accept();
    return message;
  });
  await page
    .getByRole("button", {
      name: "Request account & data deletion",
      exact: true,
    })
    .click();
  expect(await received).toContain("Sessions have been revoked");
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toBeVisible();
});
