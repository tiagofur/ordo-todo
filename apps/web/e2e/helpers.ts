import { randomBytes } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

/**
 * Random password for throwaway e2e users, generated per run so no
 * credential literal lives in the repo (secret scanners flag those).
 * Meets the register rules: 8+ chars, lower, upper, digit and symbol.
 */
export function generateTestPassword(): string {
    return `${randomBytes(12).toString('base64url')}-aA1!`;
}

/** Password shared by the users this worker registers and then logs in with. */
export const PASSWORD = generateTestPassword();

/** Unique, valid username (frontend caps it at 20 chars: ^[a-z0-9_-]+$). */
export function uniqueUsername(prefix: string): string {
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    return `${prefix}${suffix}`.slice(0, 20);
}

/**
 * Close any onboarding/what's-new tour that is covering the page. New
 * accounts get a welcome tour, page tours and an AI tour (one at a time,
 * mutex), so retry a few times.
 */
export async function dismissTours(page: Page): Promise<void> {
    for (let i = 0; i < 6; i++) {
        const skip = page.getByRole('button', { name: /^(Saltar|Skip|Pular)$/ }).first();
        const aiTour = page.getByRole('dialog').filter({ hasText: /Paso \d+ de \d+|Step \d+ of \d+/ });
        if (await skip.isVisible().catch(() => false)) {
            await skip.click();
        } else if (await aiTour.isVisible().catch(() => false)) {
            await page.keyboard.press('Escape');
        } else {
            // The AI tour opens ~2s after the previous one closes.
            await page.waitForTimeout(i === 0 ? 2500 : 500);
            if (
                !(await skip.isVisible().catch(() => false)) &&
                !(await aiTour.isVisible().catch(() => false))
            ) {
                return;
            }
        }
        await page.waitForTimeout(400);
    }
}

/** Register a fresh user through the Spanish UI and land on the dashboard. */
export async function registerViaUI(page: Page, prefix: string) {
    const username = uniqueUsername(prefix);
    const email = `${username}@example.com`;
    await page.goto('/es/register');
    await page.waitForLoadState('networkidle');
    await page.locator('#name').fill('Prueba Tester');
    await page.getByPlaceholder('usuario123').fill(username);
    // Username availability check is debounced.
    await page.waitForTimeout(1000);
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#confirmPassword').fill(PASSWORD);
    await page.getByRole('button', { name: 'Crear Cuenta' }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 30000 });
    await dismissTours(page);
    return { username, email, password: PASSWORD };
}

/** Navigate to an app page and clear any first-visit tour on it. */
export async function gotoApp(page: Page, path: string): Promise<void> {
    await page.goto(`/es/${path}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await dismissTours(page);
}

/** Create a workspace from /workspaces and return its name. */
export async function createWorkspace(page: Page, name: string): Promise<void> {
    await gotoApp(page, 'workspaces');
    await page.getByRole('button', { name: 'Crear Workspace' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.locator('#name').fill(name);
    await dialog.getByRole('button', { name: 'Crear Workspace' }).click();
    await expect(dialog).toBeHidden({ timeout: 15000 });
}
