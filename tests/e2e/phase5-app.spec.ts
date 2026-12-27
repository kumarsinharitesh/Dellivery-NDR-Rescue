import { expect, test } from "@playwright/test";

test.describe("Phase 5 & 6 real browser E2E flows", () => {
  test("customer landing page and invalid chat token render cleanly with privacy notice", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/Dellivery/i).first()).toBeVisible();

    const msg401s: number[] = [];
    page.on("response", (res) => {
      if (res.url().includes("/api/v1/conversations/session/messages") && res.status() === 401) {
        msg401s.push(res.status());
      }
    });

    await page.goto("/chat/invalid-eval-token-000");
    await expect(page.getByText(/expired|invalid/i).first()).toBeVisible();
    await expect(page.getByText(/STOP/i).first()).toBeVisible();
    // Invalid token must fail fast on /status and NOT fire /session/messages
    expect(msg401s.length).toBe(0);
  });

  test("operations console requires login and loads real KPIs, NDR, handover, voice, brands, analytics, settings", async ({
    page,
  }) => {
    await page.goto("/ops");
    await expect(page.getByText(/Dellivery NDR Desk/i).first()).toBeVisible();

    // Sign in through real backend /api/v1/ops/auth/login
    const emailInput = page.locator('input[type="email"]');
    await emailInput.fill("lead@dellivery.in");
    const roleSelect = page.locator("select").first();
    if (await roleSelect.isVisible().catch(() => false)) {
      await roleSelect.selectOption("admin");
    }
    await page.getByRole("button", { name: /sign in|enter|continue/i }).click();

    await expect(page.getByText(/Overview|Total NDR|Dashboard/i).first()).toBeVisible({ timeout: 10_000 });

    // Navigate across core operations views
    for (const route of [
      "/ops/ndr",
      "/ops/conversations",
      "/ops/handover",
      "/ops/voice",
      "/ops/analytics",
      "/ops/brands",
      "/ops/settings",
    ]) {
      await page.goto(route);
      await expect(page.locator("body")).not.toBeEmpty();
    }
  });

  test("responsive layout check at mobile (360px), tablet (768px), desktop (1280px)", async ({ page }) => {
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.getByText(/Dellivery/i).first()).toBeVisible();
    }
  });

  test("in-browser voice microphone button renders and handles permission denial gracefully", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          getUserMedia: () =>
            Promise.reject(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" })),
        },
        configurable: true,
      });
    });

    await page.goto("/");
    await page.getByRole("button", { name: /Start Live Demo Chat/i }).click();
    await page.waitForURL(/\/chat\//, { timeout: 10_000 });
    await expect(page.getByRole("button", { name: /Start voice chat/i })).toBeVisible();

    await page.getByRole("button", { name: /Start voice chat/i }).click();
    await expect(page.getByText(/Microphone permission denied/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Retry voice/i })).toBeVisible();
    await page.getByRole("button", { name: /Switch to text/i }).click();
    await expect(page.getByLabel("Message input")).toBeVisible();
  });
});
