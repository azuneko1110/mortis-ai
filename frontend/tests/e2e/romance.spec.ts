import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
const api = "http://127.0.0.1:4199";
const toggle = (page: Page) =>
  page.getByRole("switch", { name: "Enable romance", exact: true });
const save = (page: Page) =>
  page.getByRole("button", { name: "Save character state", exact: true });
async function create(page: Page) {
  const c = await (
    await page.request.post(`${api}/__seed/api/v1/characters`, {
      data: { name: "Romance companion", personality: "Warm", avatar: "moon" },
    })
  ).json();
  await page.goto(`/characters/${c.id}/state`);
  await expect(toggle(page)).toBeVisible();
  return c.id as string;
}
async function stored(page: Page, id: string) {
  return (
    await page.request.get(`${api}/__seed/api/v1/characters/${id}/state`)
  ).json();
}

test("romance is off by default and its settings save with the character state", async ({
  page,
}) => {
  const id = await create(page);
  await expect(toggle(page)).not.toBeChecked();
  await expect(
    page.getByText("Saved status: Off", { exact: true }),
  ).toBeVisible();
  await toggle(page).check();
  await page.getByLabel("Romantic disposition").selectOption("OPEN");
  await page.getByLabel("Affection", { exact: true }).fill("20");
  await expect(
    page.getByText("Takes effect after saving.", { exact: true }),
  ).toBeVisible();
  await save(page).click();
  await expect(
    page.getByText("Saved status: Seems fond of you", { exact: true }),
  ).toBeVisible();
  expect((await stored(page, id)).romance).toEqual({
    enabled: true,
    disposition: "OPEN",
    affection: 20,
    status: "NONE",
  });
  await page.reload();
  await expect(toggle(page)).toBeChecked();
  await expect(page.getByLabel("Romantic disposition")).toHaveValue("OPEN");
  await toggle(page).uncheck();
  await save(page).click();
  await expect(
    page.getByText("Saved status: Off", { exact: true }),
  ).toBeVisible();
  expect((await stored(page, id)).romance).toMatchObject({
    enabled: false,
    affection: 20,
    status: "NONE",
  });
});
