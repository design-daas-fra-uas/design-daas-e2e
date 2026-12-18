import { expect, test, type Locator, type Page } from '@playwright/test';

import { BackendApi, uniqueName } from '../support/api';
import { ROUTES, expectNoRenderError, labelFor, pageTitle } from '../support/app';
import { hasAccount, missingAccountMessage } from '../support/env';
import { en } from '../support/texts';

test.skip(!hasAccount('admin'), missingAccountMessage('admin'));

// Desktops (Java backend): a desktop joins existing desktop groups and/or new ones, chosen in one box.
// Every name starts with PREFIX and is removed again in afterAll.
const PREFIX = 'e2e-desk-';
const t = en.desktops;

const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
const submit = (page: Page) => page.getByRole('button', { name: en.submit, exact: true });
const item = (page: Page, name: string) => page.locator('.entity-list li').filter({ hasText: name });

// Types into the "Desktop groups" box and presses Enter: picks the group of that name, or
// adds it as a new one when the list has none.
async function addGroup(modal: Locator, name: string) {
  const box = modal.getByRole('combobox', { name: t.groups });
  await box.click();
  await box.fill(name);
  await box.press('Enter');
  // Clicking the title leaves the box, so its open list does not cover the Submit button.
  await modal.getByText(t.createDesktop, { exact: true }).click();
}

async function openCreate(page: Page) {
  await page.goto(ROUTES.admin.desktops);
  await page.getByRole('button', { name: t.newDesktop }).click();
  return dialog(page, t.createDesktop);
}

test.afterAll(async ({ browser }) => {
  const api = await BackendApi.open(browser);
  await api.deleteByPrefix(PREFIX);
  await api.close();
});

test.describe('desktops page', () => {
  test('is linked from the admin dashboard and counts its desktops', async ({ page }) => {
    await page.goto(ROUTES.admin.root);
    await page.locator('#dashboardAdmin').getByRole('link', { name: t.title, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${ROUTES.admin.desktops}$`));
    await expect(pageTitle(page)).toHaveText(t.title);
    // The badge shows 0 while loading: wait for the list (or its empty state) first.
    await expect(page.locator('.entity-list li').or(page.locator('.empty-state')).first()).toBeVisible();
    const heading = page.getByRole('heading', { name: new RegExp(`^${t.title} \\d+$`) });
    await expect(heading).toBeVisible();
    const count = Number((await heading.innerText()).match(/\d+$/)![0]);
    await expect(page.locator('.entity-list li')).toHaveCount(count);
    await expectNoRenderError(page);
  });

  test('the create form needs a name and a group', async ({ page }) => {
    const modal = await openCreate(page);
    await expect(modal.getByText(/must not be in use yet/)).toBeVisible();
    const name = modal.getByLabel(t.name, { exact: true });
    await name.fill(' ');
    await submit(page).click();
    // Spaces only count as empty, and a group is needed too.
    await expect(modal.getByText(t.errorName)).toBeVisible();
    await expect(modal.getByText(t.errorGroups)).toBeVisible();
    await expect(modal).toBeVisible();
  });

  test('a typed name that is not a group yet is offered as a new one', async ({ page }) => {
    const modal = await openCreate(page);
    const box = modal.getByRole('combobox', { name: t.groups });
    await box.click();
    await box.fill(`${PREFIX}offer`);
    await expect(modal.getByRole('option', { name: `Create “${PREFIX}offer”` })).toBeVisible();
    await box.press('Enter');
    await expect(modal.getByText(`${PREFIX}offer ${t.newGroupTag}`)).toBeVisible();
    await expect(modal.getByRole('button', { name: `Remove: ${PREFIX}offer ${t.newGroupTag}` })).toBeVisible();
  });

  test('an unknown desktop shows "not found"', async ({ page }) => {
    await page.goto(ROUTES.admin.desktopDetail(999_999_999));
    await expect(page.getByRole('alert')).toHaveText(t.notFound);
    await expect(page.getByRole('button', { name: t.deleteDesktop })).toHaveCount(0);
  });
});

test.describe('desktop lifecycle', () => {
  test.describe.configure({ mode: 'serial' });
  const desktop = uniqueName(PREFIX);
  const group = `${desktop}-group`;

  test('creates a desktop with a new desktop group', async ({ page }) => {
    const modal = await openCreate(page);
    // Surrounding spaces are trimmed before saving.
    await modal.getByLabel(t.name, { exact: true }).fill(`  ${desktop}  `);
    await addGroup(modal, group);
    await submit(page).click();
    await expect(modal).toBeHidden();

    await expect(item(page, desktop).locator('.entity-name')).toHaveText(desktop);
    await expect(item(page, desktop)).toContainText(`Desktop groups: ${group}`);

    // The new group is listed on the desktop groups page, with this desktop in it.
    await page.goto(ROUTES.admin.desktopGroups);
    await expect(item(page, group)).toContainText(`Desktops: ${desktop}`);
  });

  test('a name that is already a group joins that group instead of making a copy', async ({ page }) => {
    const second = `${desktop}-second`;
    const modal = await openCreate(page);
    await modal.getByLabel(t.name, { exact: true }).fill(second);
    // Upper case on purpose: the list offers the existing group and no "Create" entry.
    await addGroup(modal, group.toUpperCase());
    await expect(modal.getByText(`${group} ${t.newGroupTag}`)).toHaveCount(0);
    await expect(modal.locator('.select-chip').filter({ hasText: group })).toBeVisible();
    await submit(page).click();
    await expect(modal).toBeHidden();
    await expect(item(page, second)).toContainText(`Desktop groups: ${group}`);

    await page.goto(ROUTES.admin.desktopGroups);
    await expect(page.locator('.entity-list li').filter({ hasText: group })).toHaveCount(1);
    await expect(item(page, group)).toContainText(desktop);
    await expect(item(page, group)).toContainText(second);
  });

  test('the details page shows name, ID and groups', async ({ page }) => {
    await page.goto(ROUTES.admin.desktops);
    await page.getByRole('link', { name: labelFor(t.details, desktop) }).click();
    await expect(page).toHaveURL(/\/settings\/desktops\/\d+$/);
    await expect(pageTitle(page)).toHaveText(t.detailsTitle);
    const id = page.url().match(/(\d+)$/)![1];
    const details = page.locator('dl.detail-list');
    await expect(details.locator('dt')).toHaveText([t.name, 'ID', t.groupsTitle]);
    await expect(details.locator('dd')).toHaveText([desktop, id, group]);

    // Back leads to the list.
    await page.getByRole('link', { name: en.back, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${ROUTES.admin.desktops}$`));
  });

  test('deletes the desktop after asking; its group is kept', async ({ page }) => {
    await page.goto(ROUTES.admin.desktops);
    await page.getByRole('link', { name: labelFor(t.details, desktop) }).click();
    await page.getByRole('button', { name: t.deleteDesktop }).click();
    const confirm = dialog(page, t.deleteDesktop);
    await expect(confirm).toContainText(`Delete the desktop "${desktop}"? Its desktop groups are kept.`);
    await confirm.getByRole('button', { name: en.delete, exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`${ROUTES.admin.desktops}$`));
    await expect(item(page, desktop)).toHaveCount(0);
    await page.goto(ROUTES.admin.desktopGroups);
    // The group keeps the other desktop that joined it; the deleted one is gone from its list.
    await expect(item(page, group)).toContainText(`Desktops: ${desktop}-second`);
    await expect(item(page, group)).not.toContainText(`${desktop},`);
  });
});
