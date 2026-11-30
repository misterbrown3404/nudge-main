import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const user = {
  id: "member-1", name: "Amina", email: "amina@example.test", emailVerified: true, bio: "Learning every day",
  timezone: "Africa/Lagos", interests: ["learning"], goalTitle: "Learn consistently", onboardingComplete: true, hasAvatar: false,
};
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pXcAAAAASUVORK5CYII=", "base64");

test("Profile navigation opens editable account settings instead of onboarding", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const profileUpdates: Array<Record<string, unknown>> = [];
  let avatarUploaded = false;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "PATCH" && pathname === "/api/profile") {
      profileUpdates.push(JSON.parse(request.postData() || "{}") as Record<string, unknown>);
      return route.fulfill({ json: { ok: true } });
    }
    if (request.method() === "PUT" && pathname === "/api/profile/avatar") {
      avatarUploaded = request.headers()["content-type"] === "image/png" && request.postDataBuffer()?.length === png.length;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/profile/");
  await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What do you want to show up for?" })).toHaveCount(0);
  await expect(page.locator(".app-sidebar").getByRole("link", { name: "Profile" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Display name")).toHaveValue("Amina");
  await new AxeBuilder({ page }).analyze().then(results => expect(results.violations).toEqual([]));

  await page.getByLabel("Display name").fill("Amina Learns");
  await page.getByLabel("Bio (optional)").fill("Building a steady learning habit.");
  await page.locator("#profile-settings-photo").setInputFiles({ name: "profile.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status")).toHaveText("Your profile has been saved.");
  expect(profileUpdates[0]).toMatchObject({ name: "Amina Learns", bio: "Building a steady learning habit." });
  expect(avatarUploaded).toBe(true);
  await expect(page.locator(".app-user-chip strong")).toHaveText("Amina Learns");

  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.locator(".app-mobile-nav a[aria-current='page']")).toHaveText("Profile");
});
