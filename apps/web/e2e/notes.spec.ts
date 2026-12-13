import { test, expect } from '@playwright/test';
import { createWorkspace, gotoApp, registerViaUI } from './helpers';

test.describe('Notes Feature', () => {
    test('can create a note and it persists', async ({ page }) => {
        await registerViaUI(page, 'note');
        await createWorkspace(page, `Notas WS ${Date.now()}`);
        await gotoApp(page, 'notes');

        await page.getByRole('button', { name: /Nueva Nota/ }).first().click();
        const content = `Nota E2E ${Date.now()}`;
        const editor = page.locator('textarea').last();
        await expect(editor).toBeVisible({ timeout: 10000 });
        await editor.fill(content);
        // Autosave is debounced.
        await page.waitForTimeout(1500);

        await page.reload();
        await page.waitForLoadState('networkidle').catch(() => {});
        await expect(
            page.locator('textarea').filter({ hasText: content }).or(page.getByText(content)).first(),
        ).toBeVisible({ timeout: 15000 });
    });
});
