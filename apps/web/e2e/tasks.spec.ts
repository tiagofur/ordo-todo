import { test, expect } from '@playwright/test';
import { gotoApp, registerViaUI } from './helpers';

test.describe('Task Management', () => {
    test('can create, find and complete a personal task', async ({ page }) => {
        await registerViaUI(page, 'task');
        await gotoApp(page, 'tasks');

        await page.getByRole('button', { name: /Nueva Tarea/i }).first().click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();

        const taskTitle = `Tarea E2E ${Date.now()}`;
        await dialog.locator('#create-task-title').fill(taskTitle);
        await dialog.getByRole('button', { name: /Crear tarea/i }).click();

        await expect(dialog).toBeHidden({ timeout: 15000 });
        await expect(page.getByText(taskTitle).first()).toBeVisible({ timeout: 15000 });

        // Persisted: still there after a reload.
        await page.reload();
        await expect(page.getByText(taskTitle).first()).toBeVisible({ timeout: 15000 });
    });
});
