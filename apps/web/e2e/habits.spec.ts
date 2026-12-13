import { test, expect } from '@playwright/test';
import { gotoApp, registerViaUI } from './helpers';

test.describe('Habit Management', () => {
    test('can create a habit and see it listed', async ({ page }) => {
        await registerViaUI(page, 'habit');
        await gotoApp(page, 'habits');

        await page.getByRole('button', { name: /Nuevo Hábito|Crear Hábito/ }).first().click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();

        const habitName = `Beber agua ${Date.now()}`;
        await dialog.getByRole('textbox').first().fill(habitName);
        await dialog.getByRole('button', { name: /Crear Hábito|Crear/ }).last().click();

        await expect(dialog).toBeHidden({ timeout: 15000 });
        await expect(page.getByText(habitName).first()).toBeVisible({ timeout: 15000 });
        await page.reload();
        await expect(page.getByText(habitName).first()).toBeVisible({ timeout: 15000 });
    });
});
