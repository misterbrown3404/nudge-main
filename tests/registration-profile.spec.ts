import { expect, test } from "@playwright/test";

const user = {
  id: "new-member", name: "Ada Builds", email: "ada@example.test", emailVerified: false, bio: "", timezone: "Africa/Lagos",
  interests: [], goalTitle: "", onboardingComplete: false, hasAvatar: true,
};
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pXcAAAAASUVORK5CYII=", "base64");

test("registration saves the chosen display name and uploads the optional profile photo", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const registrations: Record<string, unknown>[] = [];
  let photoUploaded = false;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/config") return route.fulfill({ json: { google: false, recovery: false } });
    if (request.method() === "POST" && pathname === "/api/auth/register") {
      registrations.push(JSON.parse(request.postData() || "{}") as Record<string, unknown>);
      return route.fulfill({ status: 201, json: { next: "/onboarding/" } });
    }
    if (request.method() === "PUT" && pathname === "/api/profile/avatar") {
      photoUploaded = request.postDataBuffer()?.length === png.length && request.headers()["content-type"] === "image/png";
      return route.fulfill({ json: { ok: true } });
    }
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/profile/avatar") return route.fulfill({ contentType: "image/png", body: png });
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });

  await page.goto("/signup/");
  await page.getByLabel("Choose a display name").fill("Ada Builds");
  await page.getByLabel("Email address").fill("ada@example.test");
  await page.getByLabel("Password", { exact: true }).fill("Example-only-phrase");
  await page.locator('input[type="file"][accept="image/jpeg,image/png,image/webp"]').setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
  await expect(page.getByAltText("Selected profile photo preview")).toBeVisible();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\/$/);
  expect(registrations[0]?.name).toBe("Ada Builds");
  expect(photoUploaded).toBe(true);
  await page.locator("label.goal-choice-learning").click();
  await page.getByLabel(/What’s one thing you’d love to achieve/).fill("Learn consistently");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("What should we call you?")).toHaveValue("Ada Builds");
  await expect(page.getByAltText("Your profile preview")).toBeVisible();
});
