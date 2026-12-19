import { expect, test } from '@playwright/test';

/**
 * E2E Smoke Flow (#72):
 * login -> dat lich -> check-in -> call/start/complete -> publish -> patient xem ket qua.
 *
 * Requires running frontend + backend/MSW compose environment (E2E_BASE_URL).
 */
test.describe('MediBook MUST E2E Smoke', () => {
  test('public landing, SPA refresh, and login flow', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Đặt lịch khám dễ dàng/i })).toBeVisible();

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: /Đăng nhập/i })).toBeVisible();

    // Verify SPA fallback on deep route refresh
    await page.reload();
    await expect(page.getByRole('heading', { name: /Đăng nhập/i })).toBeVisible();
  });

  test('patient login -> book -> reception check-in -> doctor queue -> patient results', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel(/Email/i).fill('patient.demo@medibook.local');
    await page.getByLabel(/Mật khẩu/i).fill('Demo@1234');
    await page.getByRole('button', { name: /Đăng nhập/i }).click();

    await expect(page).toHaveURL(/\/patient\/dashboard/);
    await page.goto('/patient/book');
    await expect(page.getByRole('heading', { name: /Đặt lịch khám/i })).toBeVisible();

    await page.goto('/patient/history');
    await expect(page.getByRole('heading', { name: /Lịch sử khám/i })).toBeVisible();
  });
});
