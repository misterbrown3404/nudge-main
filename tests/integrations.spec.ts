import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("integration directory categorizes tools and supports search and empty states", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/integrations/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Your tools.*Your kind of proof/);
  await expect(page.locator(".integration-card")).toHaveCount(15);
  for (const [category, count] of [["Coding", 6], ["Gym", 5], ["Learning", 4]] as const) {
    await page.getByRole("button", { name: new RegExp(`^${category}`) }).click();
    await expect(page.locator(".integration-card")).toHaveCount(count);
  }
  await page.getByRole("button", { name: /^All tools/ }).click();
  await page.getByRole("searchbox", { name: "Search integrations" }).fill("TODOIST");
  await expect(page.locator(".integration-card")).toHaveCount(1);
  await expect(page.locator(".integration-card h3")).toHaveText("Todoist");
  await page.getByRole("searchbox").fill("a missing tool");
  await expect(page.getByText("No tools match that search.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Show all tools" }).click();
  await page.getByRole("checkbox", { name: "My saved preferences" }).check();
  await expect(page.getByText("No saved preferences match this view.", { exact: false })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Todoist preferences save, restore, and remove without claiming an account connection", async ({ page }) => {
  await page.goto("/integrations/");
  const trigger = page.getByRole("button", { name: "Set up Todoist" });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /Add friend confirmation/ })).toBeChecked();
  await dialog.getByLabel("Use this for").selectOption("coding");
  await dialog.getByLabel("Project or label to track").fill("#build & learn");
  await dialog.getByLabel("Completed tasks per scheduled day").fill("5");
  await dialog.getByRole("button", { name: "Save my preferences" }).click();
  await expect(dialog.getByRole("status")).toContainText("No account has been connected");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(page.locator(".integration-card").filter({ has: page.getByRole("heading", { name: "Todoist", exact: true }) })).toContainText("Settings saved");
  await page.reload();
  await page.getByRole("button", { name: "Edit Todoist preferences" }).click();
  await expect(dialog.getByLabel("Use this for")).toHaveValue("coding");
  await expect(dialog.getByLabel("Project or label to track")).toHaveValue("#build & learn");
  await expect(dialog.getByLabel("Completed tasks per scheduled day")).toHaveValue("5");
  await dialog.getByRole("button", { name: "Remove saved preferences" }).click();
  await expect(dialog.getByRole("status")).toContainText("No external account was changed");
  await page.keyboard.press("Escape");
  await expect(page.locator(".preference-saved")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Edit Todoist preferences" })).toHaveCount(0);
});

test("provider access requirements distinguish native, research, and enterprise options", async ({ page }) => {
  await page.goto("/integrations/");
  const dialog = page.getByRole("dialog");
  for (const name of ["Apple HealthKit", "Health Connect", "LeetCode", "Duolingo"]) {
    const trigger = page.getByRole("button", { name: `Details for ${name}`, exact: true });
    await trigger.click();
    await expect(dialog.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Save my preferences" })).toHaveCount(0);
    await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
    await dialog.getByRole("button", { name: "Got it" }).click();
    await expect(trigger).toBeFocused();
  }
  await page.getByRole("button", { name: "Configure HackerRank for Work" }).click();
  await expect(dialog).toContainText("eligible HackerRank for Work organization");
  await expect(dialog).toContainText("not a feed of everyday community practice");
});

test("blocked storage preserves configuration and reports save failure", async ({ page }) => {
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("Storage blocked"); }; });
  await page.goto("/integrations/");
  await page.getByRole("button", { name: "Set up Todoist" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project or label to track").fill("Keep my draft");
  await dialog.getByRole("button", { name: "Save my preferences" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Your changes are still here");
  await expect(dialog.getByLabel("Project or label to track")).toHaveValue("Keep my draft");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".preference-saved")).toHaveCount(0);
});

test("integration layouts and settings drawer fit narrow mobile and desktop screens", async ({ page }) => {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/integrations/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: `test-results/integrations-${width}.png`, fullPage: true, animations: "disabled" });
    }
    await page.getByRole("button", { name: "Set up Todoist" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await dialog.getByRole("button", { name: "Save my preferences" }).click();
    await expect(dialog.getByRole("status")).toContainText("saved on this device");
    if (width === 390) await page.screenshot({ path: "test-results/integrations-settings-mobile.png", animations: "disabled" });
    await page.keyboard.press("Escape");
  }
});

test("integrations and open settings pass automated accessibility checks", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/integrations/");
    await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {}))));
    let results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.getByRole("button", { name: "Set up Todoist" }).click();
    await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {}))));
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations).toEqual([]);
  }
});

test("integration motion respects reduced motion and landing navigation opens the directory", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Integrations" }).click();
  await expect(page).toHaveURL(/\/integrations\/$/);
  const animationNames = await page.locator(".map-node, .integration-card").evaluateAll(elements => elements.map(element => getComputedStyle(element).animationName));
  expect(animationNames.every(name => name === "none")).toBe(true);
});
