import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
function seed() {
  const backend = path.resolve("../backend");
  return JSON.parse(
    execFileSync(
      process.env.E2E_PYTHON || "python",
      [path.join(backend, "tests/browser_enterprise_seed.py")],
      { env: { ...process.env, PYTHONPATH: backend }, encoding: "utf8" },
    ),
  );
}
async function signIn(page: any) {
  await page.goto("/");
  await page.getByRole("button", { name: "Company", exact: true }).click();
  await page
    .getByLabel("Company slug", { exact: true })
    .first()
    .fill("alpha-company");
  await page.getByLabel("Email address").fill("owner@example.com");
  await page
    .getByLabel("Password", { exact: true })
    .fill("Tenant-Test-Password-42");
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await page
    .getByRole("button", { name: "Operations dashboard", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Today's operations", exact: true }),
  ).toBeVisible();
}
test("reload silently restores dashboard, URL and current operations tab without a login flash", async ({
  page,
}) => {
  seed();
  await signIn(page);
  await page.evaluate(() =>
    history.replaceState(null, "", "/workspace?view=dashboard"),
  );
  await page.addInitScript(() => {
    (window as any).loginFlashed = false;
    new MutationObserver(() => {
      if (
        [...document.querySelectorAll("button")].some((b) =>
          b.textContent?.includes("Sign in securely"),
        )
      )
        (window as any).loginFlashed = true;
    }).observe(document, { subtree: true, childList: true });
  });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Today's operations", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
    "/workspace?view=dashboard",
  );
  expect(await page.evaluate(() => (window as any).loginFlashed)).toBe(false);
  await page
    .getByRole("button", { name: "Reports Center", exact: true })
    .click();
  await page.reload();
  await expect(page.getByLabel("Period type", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toHaveCount(0);
  const storage = await page.evaluate(() =>
    JSON.stringify({ ...localStorage, ...sessionStorage }),
  );
  expect(storage).not.toContain("access_token");
  expect(storage).not.toContain("refresh_token");
  expect(storage).not.toMatch(/eyJ[A-Za-z0-9_-]+\./);
});
test("offline startup preserves the saved session and restores it after retry", async ({
  page,
  context,
}) => {
  seed();
  await signIn(page);
  const refresh = (await context.cookies()).find(
    (c) => c.name === "tenant_refresh",
  )!;
  expect(refresh.httpOnly).toBe(true);
  expect(refresh.path).toBe("/");
  expect(refresh.expires).toBeGreaterThan(Date.now() / 1000);
  await page.route("**/api/v1/auth/refresh", (route) =>
    route.abort("internetdisconnected"),
  );
  await page.reload();
  await expect(
    page.getByRole("heading", {
      name: "Unable to restore your session",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toHaveCount(0);
  expect(
    (await context.cookies()).find((c) => c.name === "tenant_refresh")?.value,
  ).toBe(refresh.value);
  await page.unroute("**/api/v1/auth/refresh");
  await page
    .getByRole("button", { name: "Retry connection", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Today's operations", exact: true }),
  ).toBeVisible();
});
test("parallel unauthorized requests rotate once and logout stays signed out after reload", async ({
  page,
}) => {
  const fixture = seed();
  await signIn(page);
  await expect(page.getByText("Working…", { exact: true })).toHaveCount(0);
  // Privileged disposable test setup invalidates the access JWT, while the real refresh endpoint remains usable.
  const backend = path.resolve("../backend");
  const owner = JSON.parse(
    execFileSync(
      process.env.E2E_PYTHON || "python",
      [
        "-c",
        `import os,json;from sqlalchemy import create_engine,text;e=create_engine(os.environ['MIGRATION_DATABASE_URL']);c=e.connect();print(json.dumps(str(c.execute(text("SELECT id FROM app.users WHERE tenant_id=:tid AND email='owner@example.com'"),{'tid':'${fixture.tenant_id}'}).scalar_one())));c.close();e.dispose()`,
      ],
      { env: { ...process.env, PYTHONPATH: backend }, encoding: "utf8" },
    ),
  );
  execFileSync(
    process.env.E2E_PYTHON || "python",
    [
      path.join(backend, "tests/browser_expire_access.py"),
      fixture.tenant_id,
      owner,
    ],
    { env: { ...process.env, PYTHONPATH: backend } },
  );
  let rotations = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/v1/auth/refresh")) rotations++;
  });
  await page.evaluate(async () => {
    const { call } = await import("/src/api.ts");
    await Promise.all([
      call("/api/v1/me", {}, "tenant"),
      call("/api/v1/notifications", {}, "tenant"),
      call("/api/v1/attendance/status", {}, "tenant"),
    ]);
  });
  expect(rotations).toBe(1);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Company", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toBeVisible();
});

test("a stalled refresh exits the splash and can be retried without losing the cookie", async ({
  page,
  context,
}) => {
  seed();
  await signIn(page);
  const saved = (await context.cookies()).find(
    (c) => c.name === "tenant_refresh",
  )!.value;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/auth/refresh", async (route) => {
    await held;
    await route.abort().catch(() => {});
  });
  try {
    await page.reload();
    await expect(
      page.getByRole("heading", {
        name: "Unable to restore your session",
        exact: true,
      }),
    ).toBeVisible({ timeout: 6500 });
    await expect(
      page.getByRole("button", { name: "Sign in securely" }),
    ).toHaveCount(0);
    expect(
      (await context.cookies()).find((c) => c.name === "tenant_refresh")?.value,
    ).toBe(saved);
  } finally {
    release();
    await page.unroute("**/api/v1/auth/refresh");
  }
  await page
    .getByRole("button", { name: "Retry connection", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Today's operations", exact: true }),
  ).toBeVisible();
});

test("a stalled profile request cannot hold the startup splash indefinitely", async ({
  page,
}) => {
  seed();
  await signIn(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/me", async (route) => {
    await held;
    await route.abort().catch(() => {});
  });
  try {
    await page.reload();
    await expect(
      page.getByRole("heading", {
        name: "Unable to restore your session",
        exact: true,
      }),
    ).toBeVisible({ timeout: 6500 });
    await expect(
      page.getByRole("button", { name: "Sign in securely" }),
    ).toHaveCount(0);
  } finally {
    release();
    await page.unroute("**/api/v1/me");
  }
  await page
    .getByRole("button", { name: "Retry connection", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Today's operations", exact: true }),
  ).toBeVisible();
});

test("empty browser storage opens sign-in without attempting refresh or showing a restoration error", async ({
  page,
}) => {
  let refreshes = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/auth/refresh")) refreshes++;
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Sign in securely" }),
  ).toBeVisible();
  expect(refreshes).toBe(0);
  await expect(
    page.getByText("Restoring your session…", { exact: true }),
  ).toHaveCount(0);
});

for (const failure of ["empty", "corrupt", "stalled"] as const) {
  test(`Android ${failure} Keystore opens manual sign-in`, async ({ page }) => {
    await page.addInitScript((failure) => {
      (window as any).CapacitorCustomPlatform = { name: "android" };
      (window as any).clearedSession = false;
      (window as any).Capacitor = {
        PluginHeaders: [
          {
            name: "AuthSession",
            methods: [
              { name: "hasSession", rtype: "promise" },
              { name: "getSession", rtype: "promise" },
              { name: "clearSession", rtype: "promise" },
            ],
          },
          {
            name: "SecureStorage",
            methods: [{ name: "internalGetItem", rtype: "promise" }],
          },
          {
            name: "App",
            methods: [
              { name: "addListener", rtype: "callback" },
              { name: "removeListener", rtype: "promise" },
            ],
          },
        ],
        nativeCallback: () => "test-listener",
        nativePromise: async (plugin: string, method: string) => {
          if (plugin === "AuthSession" && method === "hasSession")
            return { present: failure !== "empty" };
          if (plugin === "AuthSession" && method === "clearSession") {
            (window as any).clearedSession = true;
            return;
          }
          if (method === "getSession") {
            if (failure === "stalled") return new Promise(() => {});
            throw Error("Keystore invalidated");
          }
          return {};
        },
      };
    }, failure);
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Sign in securely" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry connection" }),
    ).toHaveCount(0);
    if (failure !== "empty") {
      expect(await page.evaluate(() => (window as any).clearedSession)).toBe(
        true,
      );
      await expect(
        page.getByText("Your previous session expired. Please sign in again.", {
          exact: true,
        }),
      ).toBeVisible();
    }
  });
}

test("a five-second restore timeout always allows immediate manual sign-in", async ({
  page,
}) => {
  seed();
  await signIn(page);
  let release!: () => void;
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/v1/auth/refresh", async (route) => {
    await held;
    await route.abort().catch(() => {});
  });
  try {
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Sign in again", exact: true }),
    ).toBeVisible({ timeout: 6500 });
    await expect(
      page.getByRole("button", { name: "Retry connection", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Sign in again", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Sign in securely" }),
    ).toBeVisible();
  } finally {
    release();
    await page.unroute("**/api/v1/auth/refresh");
  }
});

test("sign-in password visibility, autofill and offline feedback remain accessible", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Company", exact: true }).click();
  const password = page.getByLabel("Password", { exact: true });
  await expect(page.getByLabel("Email address")).toHaveAttribute(
    "autocomplete",
    "email",
  );
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await password.fill("visibility-check");
  await page
    .getByRole("button", { name: "Show password", exact: true })
    .click();
  await expect(password).toHaveAttribute("type", "text");
  await page
    .getByRole("button", { name: "Hide password", exact: true })
    .click();
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.locator(".field-error").first()).toBeVisible();
  await context.setOffline(true);
  await expect(
    page.getByText("Offline — check your internet connection", { exact: true }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(
    page.getByText("Offline — check your internet connection", { exact: true }),
  ).toHaveCount(0);
});
