import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { writeFile } from "node:fs/promises";

const profiles = [
  { name: "small-phone", width: 320, height: 568 },
  { name: "android", width: 360, height: 640 },
  { name: "iphone-size", width: 390, height: 844 },
  { name: "large-phone", width: 430, height: 932 },
  { name: "landscape", width: 844, height: 390 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "larger-text", width: 390, height: 844, largeText: true },
];

async function settleMotion(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {}))));
}

for (const profile of profiles) {
  test(`touch layouts and dialogs: ${profile.name}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width: profile.width, height: profile.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      for (const path of ["/", "/integrations/"]) {
        await page.goto(path);
        if (profile.largeText) await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await settleMotion(page);
        const layout = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          smallTargets: [...document.querySelectorAll<HTMLElement>("a, button, summary, input, select")].map(element => element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type) ? element.closest("label") || element : element).filter(element => {
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (rect.width < 43.9 || rect.height < 43.9) && !element.closest("[aria-hidden='true']");
          }).map(element => (element.getAttribute("aria-label") || element.textContent || "input").trim().slice(0, 70)),
        }));
        // Mobile browsers can expand innerWidth to fit overflow. Compare to the configured device width.
        expect(layout.scrollWidth, JSON.stringify({ profile, path, ...layout })).toBeLessThanOrEqual(profile.width + 1);
        expect(layout.smallTargets).toEqual([]);
        await page.screenshot({ path: testInfo.outputPath(`${path === "/" ? "landing" : "integrations"}.png`), animations: "disabled" });
        if (path === "/") {
          const toggle = page.getByRole("button", { name: "Open navigation" });
          await toggle.tap();
          await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link").first().focus();
          await page.keyboard.press("Escape");
          await expect(toggle).toBeFocused();
          await expect(page.getByRole("navigation", { name: "Mobile navigation" })).not.toBeVisible();
          await expect(page.getByRole("tablist")).toHaveAttribute("aria-orientation", "horizontal");
          const trigger = page.getByRole("button", { name: "Make your first move" }).first();
          await trigger.tap();
          const dialog = page.getByRole("dialog");
          await dialog.getByLabel("Something you want to follow through on").fill("A small step I can keep showing up for");
          await dialog.getByRole("button", { name: "Save my starting point" }).scrollIntoViewIfNeeded();
          await expect(dialog.getByRole("button", { name: "Close goal starter" })).toBeInViewport({ ratio: 1 });
          await dialog.getByRole("button", { name: "Save my starting point" }).tap();
          await expect(dialog.getByRole("heading", { name: /A small start/ })).toBeFocused();
          await expect(dialog.getByRole("status")).toContainText("saved on this device");
          await dialog.getByRole("button", { name: "Download my goal card" }).scrollIntoViewIfNeeded();
          await expect(dialog.getByRole("button", { name: "Close goal starter" })).toBeInViewport({ ratio: 1 });
          await dialog.getByRole("button", { name: "Close goal starter" }).tap();
          await expect(trigger).toBeFocused();
        } else {
          await expect(page.getByRole("heading", { name: "Available and planned" })).toBeVisible();
          await expect(page.locator(".integration-card")).toHaveCount(2);
          await expect(page.getByRole("button", { name: /Configure|Set up/ })).toHaveCount(0);
          const codingFilter = page.getByRole("button", { name: /^Coding/ });
          await codingFilter.tap();
          await expect(page.locator(".integration-card")).toHaveCount(2);
          const gymFilter = page.getByRole("button", { name: /^Gym/ });
          await gymFilter.tap();
          await expect(page.locator(".integration-card")).toHaveCount(1);
          await page.getByRole("button", { name: /^All tools/ }).tap();
          await page.getByRole("link", { name: "Choose for a coding goal" }).scrollIntoViewIfNeeded();
          await expect(page.getByRole("link", { name: "Choose for a coding goal" })).toBeVisible();
          await page.screenshot({ path: testInfo.outputPath("integrations-catalog.png"), animations: "disabled" });
        }
        expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
      }
      expect(errors).toEqual([]);
    } finally { await context.close(); }
  });
}

test("mobile navigation dismisses from its toggle and outside, and resets after resizing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.mouse.click(8, 350);
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).not.toBeVisible();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByRole("tablist")).toHaveAttribute("aria-orientation", "vertical");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Open navigation" })).toHaveAttribute("aria-expanded", "false");
});

test("goal starter validates blank names, keeps keyboard focus, and fits a short screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 360 });
  await page.goto("/");
  await page.getByRole("button", { name: "Make your first move" }).first().click();
  const dialog = page.getByRole("dialog");
  const name = dialog.getByLabel("Something you want to follow through on");
  await name.fill("   ");
  await dialog.getByRole("button", { name: "Save my starting point" }).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByRole("alert")).toContainText("Give your goal a name");
  await settleMotion(page);
  const results = await new AxeBuilder({ page }).include(".starter-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(results.violations).toEqual([]);
  await name.fill("Read and explain one chapter");
  await dialog.getByRole("button", { name: "Save my starting point" }).click();
  await expect(dialog.getByRole("heading", { name: /A small start/ })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Download my goal card" })).toBeFocused();
  await dialog.getByRole("button", { name: "Edit my draft" }).click();
  await expect(dialog.getByRole("heading", { name: /What's your|What’s your/ })).toBeFocused();
  await expect(name).toHaveValue("Read and explain one chapter");
  await expect(dialog.getByRole("button", { name: "Close goal starter" })).toBeInViewport({ ratio: 1 });
});

test("mobile interactions work under slower CPU and network; motion can be disabled", async ({ browser }, testInfo) => {
  test.setTimeout(60000);
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  try {
    await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await session.send("Network.enable");
    await session.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200 * 1024, uploadThroughput: 90 * 1024 });
    await page.goto("/");
    await page.getByRole("button", { name: "Make your first move" }).first().tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Something you want to follow through on").fill("Keep taking the next small step");
    await dialog.getByRole("button", { name: "Save my starting point" }).tap();
    await expect(dialog.getByRole("status")).toContainText("saved on this device");
    const metrics = await page.evaluate(() => ({
      paints: performance.getEntriesByType("paint").map(entry => ({ name: entry.name, startTime: Math.round(entry.startTime) })),
      localAssetBytes: performance.getEntriesByType("resource").reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0),
      thirdPartyRequests: performance.getEntriesByType("resource").filter(entry => new URL(entry.name).origin !== location.origin).map(entry => entry.name),
      infiniteAnimations: document.getAnimations().filter(animation => animation.effect?.getTiming().iterations === Infinity).length,
    }));
    await writeFile(testInfo.outputPath("throttled-metrics.json"), JSON.stringify(metrics, null, 2));
    expect(metrics.thirdPartyRequests).toEqual([]);
    expect(metrics.infiniteAnimations).toBe(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const styles = await page.locator(".hero-copy, .product-card, .hero-note, .starter-dialog").evaluateAll(elements => elements.map(element => ({ animation: getComputedStyle(element).animationName, transition: getComputedStyle(element).transitionDuration })));
    expect(styles.every(style => style.animation === "none" && style.transition === "0s")).toBe(true);
  } finally { await context.close(); }
});
