import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("page renders without browser errors or broken internal navigation", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Less someday.*More day one/);
  const missingTargets = await page.locator('a[href^="#"]').evaluateAll(links => links.filter(link => !document.getElementById(link.getAttribute("href")!.slice(1))).map(link => link.getAttribute("href")));
  expect(missingTargets).toEqual([]);
  expect(errors).toEqual([]);
});

test("category preview supports clicks and keyboard navigation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: /^Gym/ }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Become a regular. For real.");
  await expect(page.getByRole("tabpanel")).toContainText("3 days a week");
  await page.getByRole("tab", { name: /^Gym/ }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: /^Learning/ })).toBeFocused();
  await expect(page.getByRole("tabpanel")).toContainText("Learn the thing you keep saving.");
  await page.getByRole("tab", { name: /^Learning/ }).press("Home");
  await expect(page.getByRole("tabpanel")).toContainText("Finally ship that side project.");
});

test("goal starter saves a device draft, restores it, and downloads an escaped card", async ({ page }) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Make your first move" }).first();
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Pick your lane").selectOption("learning");
  await dialog.getByLabel("Something you want to follow through on").fill("Read <every> day & learn");
  await dialog.getByLabel("Who would you bring along?").selectOption("private");
  await dialog.getByRole("button", { name: "Save my starting point" }).click();
  await expect(dialog.getByRole("status")).toContainText("Nothing has been published");
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download my goal card" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("my-nudge-day-one.svg");
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks).toString()).toContain("&lt;every&gt;");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await page.reload();
  await page.getByRole("button", { name: "Make your first move" }).first().click();
  await expect(dialog.getByLabel("Something you want to follow through on")).toHaveValue("Read <every> day & learn");
  await expect(dialog.getByLabel("Who would you bring along?")).toHaveValue("private");
});

test("storage failure preserves the draft and reports the error", async ({ page }) => {
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("Storage blocked"); }; });
  await page.goto("/");
  await page.getByRole("button", { name: "Make your first move" }).first().click();
  await page.getByLabel("Something you want to follow through on").fill("Build a useful app");
  await page.getByRole("button", { name: "Save my starting point" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Your text is still here");
  await expect(page.getByLabel("Something you want to follow through on")).toHaveValue("Build a useful app");
  await expect(page.getByRole("button", { name: "Download my goal card" })).toHaveCount(0);
});

test("mobile layouts fit and navigation works at narrow widths", async ({ page }) => {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.locator(".hero").evaluate(async element => { await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {}))); });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (overflow) console.log(await page.locator("body *").evaluateAll(elements => elements.map(element => ({ tag: element.tagName, className: typeof element.className === "string" ? element.className : "", right: Math.round(element.getBoundingClientRect().right), width: Math.round(element.getBoundingClientRect().width) })).filter(element => element.right > innerWidth + 1).slice(0, 20)));
    expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    if (width === 390) {
      await page.screenshot({ path: "test-results/nudge-mobile.png", fullPage: true });
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "Find your goal" }).click();
      await expect(page.getByRole("button", { name: "Open navigation" })).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByRole("heading", { name: /What’s your/ })).toBeInViewport();
    }
    if (width === 1440) await page.screenshot({ path: "test-results/nudge-desktop.png", fullPage: true });
  }
});

test("FAQ works and reduced motion removes entry animations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByText("Does everything get posted publicly?", { exact: true }).click();
  await expect(page.locator("details[open]")).toContainText("Raw evidence can stay private");
  expect(await page.locator(".product-card").evaluate(element => getComputedStyle(element).animationName)).toBe("none");
});

test("desktop and mobile have no automated WCAG A/AA violations", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(result.violations.map(violation => ({ id: violation.id, nodes: violation.nodes.map(node => node.target) }))).toEqual([]);
  }
});
