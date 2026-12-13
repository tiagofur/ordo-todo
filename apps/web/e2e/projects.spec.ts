import { test, expect } from '@playwright/test';
import { createWorkspace, gotoApp, registerViaUI } from './helpers';

test.describe('Project Management', () => {
    test('new user without workspace is guided to create one (no dead end)', async ({ page }) => {
        await registerViaUI(page, 'nows');
        await gotoApp(page, 'projects');
        await page.getByRole('button', { name: 'Nuevo Proyecto' }).first().click();
        const dialog = page.getByRole('dialog');
        // Dialog is translated (it used to be hard-coded English).
        await expect(dialog.getByText('No hay espacios de trabajo')).toBeVisible();
        await dialog.getByRole('button', { name: 'Crear Workspace' }).click();
        await expect(page).toHaveURL(/\/workspaces/);
    });

    test('can create a workspace and a project in it', async ({ page }) => {
        await registerViaUI(page, 'proj');
        const wsName = `WS ${Date.now()}`;
        await createWorkspace(page, wsName);

        await gotoApp(page, 'projects');
        await page.getByRole('button', { name: 'Nuevo Proyecto' }).first().click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText('Crear Proyecto').first()).toBeVisible();

        const projectName = `Proyecto ${Date.now()}`;
        await dialog.locator('#name').fill(projectName);
        // Pick the workspace when the dialog asks for one.
        const wsSelect = dialog.getByRole('combobox').first();
        if (await wsSelect.isVisible().catch(() => false)) {
            await wsSelect.click();
            await page.getByRole('option', { name: wsName }).click();
        }
        await dialog.getByRole('button', { name: 'Crear Proyecto' }).click();

        await expect(dialog).toBeHidden({ timeout: 15000 });
        await expect(page.getByText(projectName).first()).toBeVisible({ timeout: 15000 });
    });
});
