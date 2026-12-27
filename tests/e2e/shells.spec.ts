import { expect, test } from "@playwright/test";

test("enforces Ops authentication and renders distinct Ops and Customer shells", async ({ page }) => {
  // 1. Unauthenticated access to /ops must show sign-in gate, NOT dashboard data
  await page.goto("/ops");
  await expect(page.getByText("Dellivery NDR Desk")).toBeVisible();
  await expect(page.locator('input[type="email"]')).toBeVisible();

  // Direct navigation to protected sub-route must still show sign-in gate with Back to Home link
  await page.goto("/ops/ndr");
  await expect(page.locator('input[type="email"]')).toBeVisible();
  await expect(page.getByRole("link", { name: /Back to Home/i })).toBeVisible();

  // 2. Valid Ops sign-in via real backend /api/v1/ops/auth/login grants access
  await page.locator('input[type="email"]').fill("lead@dellivery.in");
  const roleSelect = page.locator("select").first();
  if (await roleSelect.isVisible().catch(() => false)) {
    await roleSelect.selectOption("admin");
  }
  await page.getByRole("button", { name: /sign in|enter|continue/i }).click();

  // 3. Authenticated Ops shell renders
  await expect(page.getByText(/Overview|Total NDR|Dashboard|NDR Shipments/i).first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.locator('input[type="email"]')).toHaveCount(0);

  // 4. Logout cleanly redirects back to homepage (/)
  await page.getByRole("button", { name: /Sign out/i }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(/Start Live Demo Chat/i)).toBeVisible();

  // 5. Customer shell is distinct and enforces token validation + STOP notice
  await page.goto("/chat/sample-token-123");
  await expect(page.getByText(/expired|invalid/i).first()).toBeVisible();
  await expect(page.getByText("STOP").first()).toBeVisible();
  await expect(page.getByText("Dellivery NDR Desk")).toHaveCount(0);
});
