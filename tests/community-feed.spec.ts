import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const memberId = "4a333b1b-64c1-46b9-afdd-790872057b43";
const firstShareId = "6f970756-6595-4b6a-865e-047d7edc4cc4";
const secondShareId = "b976835c-98d1-482d-b236-34f39ddf5679";
const firstItem = {
  id: firstShareId, milestoneTitle: "Finish the first lesson", goalTitle: "Learn web accessibility",
  category: "learning", memberName: "Maya", sharedAt: "2026-11-29T12:00:00.000Z", sharerId: memberId,
};
const secondItem = {
  id: secondShareId, milestoneTitle: "Complete a practice set", goalTitle: "Learn web accessibility",
  category: "learning", memberName: "Maya", sharedAt: "2026-11-28T12:00:00.000Z", sharerId: memberId,
};

test("community feed paginates, reports, and hides a member’s updates", async ({ page }) => {
  let reports = 0;
  let blocked = false;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/public/community" && request.method() === "GET") {
      const cursor = url.searchParams.get("cursor");
      if (blocked) return route.fulfill({ json: { items: [], nextCursor: null } });
      return route.fulfill({ json: cursor ? { items: [secondItem], nextCursor: null } : { items: [firstItem], nextCursor: "next-page" } });
    }
    if (url.pathname === `/api/public/milestones/${firstShareId}/report` && request.method() === "POST") {
      reports += 1;
      return route.fulfill({ status: 201, json: { ok: true } });
    }
    if (url.pathname === `/api/users/blocks/${memberId}` && request.method() === "POST") {
      blocked = true;
      return route.fulfill({ json: { ok: true, blocked: true } });
    }
    if (url.pathname === `/api/users/blocks/${memberId}` && request.method() === "DELETE") {
      blocked = false;
      return route.fulfill({ json: { ok: true, blocked: false } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });

  await page.setViewportSize({ width: 320, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/community/");
  await expect(page.getByRole("heading", { name: "Finish the first lesson" })).toBeVisible();
  await new AxeBuilder({ page }).analyze().then(results => expect(results.violations).toEqual([]));

  await page.getByRole("button", { name: "Report", exact: true }).first().click();
  await page.getByLabel("What should moderators review?").fill("This milestone needs a moderation review.");
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByRole("status").getByText("Thanks. Nudge moderators will review this milestone.")).toBeVisible();
  expect(reports).toBe(1);

  await page.getByRole("button", { name: "Show more milestones" }).click();
  await expect(page.getByRole("heading", { name: "Complete a practice set" })).toBeVisible();
  await page.getByRole("button", { name: "Hide member" }).first().click();
  await page.getByRole("button", { name: "Hide updates" }).first().click();
  await expect(page.getByRole("status").getByText("Updates shared by Maya are hidden for you.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Finish the first lesson" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Complete a practice set" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo hide" }).click();
  await expect(page.getByRole("heading", { name: "Finish the first lesson" })).toBeVisible();
});

test("community feed has clear empty and recoverable error states", async ({ page }) => {
  let failed = true;
  await page.route("**/api/public/community**", async route => {
    if (failed) return route.fulfill({ status: 503, json: { error: "Community is temporarily unavailable." } });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.goto("/community/");
  await expect(page.getByRole("heading", { name: "Community didn’t load" })).toBeVisible();
  failed = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "It’s quiet here for now." })).toBeVisible();
});

test("signed-in community feed uses the app sidebar and highlights Feed", async ({ page }) => {
  const user = {
    id: "member-1", name: "Amina", email: "amina@example.test", emailVerified: true, bio: "", timezone: "Africa/Lagos",
    interests: ["learning"], goalTitle: "Learn consistently", onboardingComplete: true, hasAvatar: false,
  };
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (pathname === "/api/public/community") return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/community/");
  const sidebar = page.locator(".app-sidebar");
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Feed" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.locator(".app-sidebar")).toBeHidden();
  await expect(page.locator(".app-mobile-nav")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
