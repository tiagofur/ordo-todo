import { test, expect } from '@playwright/test';
import { PASSWORD, generateTestPassword, registerViaUI } from './helpers';

test('redirects to login when unauthenticated', async ({ page }) => {
    await page.goto('/es/dashboard');
    await expect(page).toHaveURL(/\/es\/login/, { timeout: 15000 });
    await expect(page.getByText('Bienvenido de nuevo')).toBeVisible({ timeout: 10000 });
});

test('login page has inputs', async ({ page }) => {
    await page.goto('/es/login');
    await expect(page.locator('form')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#email')).toBeVisible();
    await expect(page.locator('#password')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Iniciar Sesión' })).toBeVisible();
});

test('wrong password shows an error and stays on login', async ({ page }) => {
    await page.goto('/es/login');
    await page.locator('#email').fill('nobody-here@example.com');
    await page.locator('#password').fill(generateTestPassword());
    await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
    await expect(page.getByRole('alert').or(page.locator('[data-sonner-toast]')).first()).toBeVisible({ timeout: 10000 });
    await expect(page).toHaveURL(/\/login/);
});

test('register, logout and log back in', async ({ page, context }) => {
    const user = await registerViaUI(page, 'auth');

    // Session survives a reload.
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard/);

    // Log out by dropping the session cookies, then log in through the form.
    await context.clearCookies();
    await page.evaluate(() => localStorage.clear());
    await page.goto('/es/login');
    await page.locator('#email').fill(user.email);
    await page.locator('#password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 30000 });
});

test('invalid full name shows a clear, localized error', async ({ page }) => {
    const username = `nm${Date.now().toString(36)}`;
    await page.goto('/es/register');
    await page.waitForLoadState('networkidle');
    await page.locator('#name').fill('Tester2');
    await page.getByPlaceholder('usuario123').fill(username);
    await page.waitForTimeout(1000);
    await page.locator('#email').fill(`${username}@example.com`);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#confirmPassword').fill(PASSWORD);
    await page.getByRole('button', { name: 'Crear Cuenta' }).click();
    await expect(page.getByText(/nombre y apellido/i)).toBeVisible({ timeout: 10000 });
    await expect(page).toHaveURL(/\/register/);
});
