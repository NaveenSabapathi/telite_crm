import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
function seed() {
  const backend = path.resolve("../backend");
  execFileSync(
    process.env.E2E_PYTHON || "python",
    [path.join(backend, "tests/browser_operations_seed.py")],
    { env: { ...process.env, PYTHONPATH: backend } },
  );
}
for (const failure of ["stalled", "rejected", "recoverable"] as const) {
  test(`native login remains authenticated when encrypted writes are ${failure}`, async ({
    page,
  }) => {
    seed();
    await page.addInitScript((failure) => {
      (window as any).CapacitorCustomPlatform = { name: "android" };
      (window as any).storageCalls = { writes: 0, clears: 0 };
      let saved: string | null = null;
      (window as any).Capacitor = {
        PluginHeaders: [
          {
            name: "LocalNotifications",
            methods: [
              { name: "getPending", rtype: "promise" },
              { name: "cancel", rtype: "promise" },
            ],
          },
          {
            name: "Preferences",
            methods: [
              { name: "get", rtype: "promise" },
              { name: "set", rtype: "promise" },
              { name: "remove", rtype: "promise" },
            ],
          },
          {
            name: "FrontCamera",
            methods: [{ name: "configuration", rtype: "promise" }],
          },
          {
            name: "AuthSession",
            methods: [
              { name: "hasSession", rtype: "promise" },
              { name: "getSession", rtype: "promise" },
              { name: "setSession", rtype: "promise" },
              { name: "clearSession", rtype: "promise" },
            ],
          },
          {
            name: "SecureStorage",
            methods: [
              { name: "internalGetItem", rtype: "promise" },
              { name: "internalSetItem", rtype: "promise" },
            ],
          },
          {
            name: "App",
            methods: [
              { name: "addListener", rtype: "callback" },
              { name: "removeListener", rtype: "promise" },
              { name: "getInfo", rtype: "promise" },
            ],
          },
        ],
        nativeCallback: () => "test-listener",
        nativePromise: async (plugin: string, method: string, options: any) => {
          if (method === "getPending") return { notifications: [] };
          if (plugin === "Preferences" && method === "get")
            return { value: null };
          if (method === "configuration") return { pushConfigured: false };
          if (method === "hasSession") return { present: saved !== null };
          if (method === "clearSession") {
            (window as any).storageCalls.clears++;
            if ((window as any).forceClearFailure)
              throw Error("Keystore unavailable");
            saved = null;
            return;
          }
          if (method === "getSession") return { data: saved };
          if (method === "setSession") {
            const calls = (window as any).storageCalls;
            calls.writes++;
            if (failure === "stalled") return new Promise(() => {});
            if (failure === "rejected" || calls.writes === 1)
              throw Error("KeyPermanentlyInvalidatedException");
            saved = options.data;
            return;
          }
          return {};
        },
      };
    }, failure);
    // Forward transport to the real disposable tenant API; no authentication
    // responses or business data are fabricated by the bridge fault injection.
    await page.route("https://crm.mindhootlabs.cloud/api/**", async (route) => {
      const original = new URL(route.request().url());
      const response = await route.fetch({
        url: "http://127.0.0.1:8000" + original.pathname + original.search,
      });
      await route.fulfill({
        response,
        headers: {
          ...response.headers(),
          "access-control-allow-origin": "http://localhost:5173",
        },
      });
    });
    await page.goto("/");
    await expect(
      page.getByRole("button", {
        name: "Resume existing session",
        exact: true,
      }),
    ).toHaveCount(0);
    await page
      .getByLabel("Company slug", { exact: true })
      .first()
      .fill("alpha-company");
    await page.getByLabel("Email address").fill("engineer@example.com");
    await page
      .getByLabel("Password", { exact: true })
      .fill("Operations-Test-Password-42");
    await page.getByRole("button", { name: "Sign in securely" }).click();
    await expect(
      page.getByRole("heading", { name: "Attendance", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Encrypted storage did not respond.", { exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => (window as any).storageCalls.writes), {
        timeout: 7000,
      })
      .toBe(2);
    expect(await page.evaluate(() => (window as any).storageCalls.clears)).toBe(
      1,
    );
    await page.evaluate(async () => {
      const { call, refresh } = await import("/src/api.ts");
      await refresh("tenant");
      const me = await call("/api/v1/me", {}, "tenant");
      if (me.user.email !== "engineer@example.com")
        throw Error("Memory session was lost");
    });
    await expect(
      page.getByRole("heading", { name: "Attendance", exact: true }),
    ).toBeVisible();
    const values = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(values).not.toContain("refresh_token");
    expect(values).not.toMatch(/eyJ[A-Za-z0-9_-]+\./);
    await page.evaluate(async () => {
      (window as any).forceClearFailure = true;
      const { logout } = await import("/src/api.ts");
      await logout("tenant");
    });
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Sign in securely" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Resume existing session",
        exact: true,
      }),
    ).toHaveCount(0);
  });
}
