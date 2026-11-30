import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("landing leads to signup and account pages link to login and recovery", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Get started", exact: true }).click();
  await expect(page).toHaveURL(/\/signup\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Give your goals a day one.");
  await page.getByRole("navigation", { name: "Account pages" }).getByRole("link", { name: "Log in" }).click();
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password\/$/);
  await page.getByRole("link", { name: "Back to login" }).click();
  await expect(page).toHaveURL(/\/login\/$/);
});

test("signup validates fields, supports password visibility, and previews onboarding", async ({ page }) => {
  await page.goto("/signup/");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  await page.getByRole("button", { name: "Preview onboarding" }).click();
  await expect(page.getByLabel("Choose a display name")).toBeFocused();
  await expect(page.locator("form").getByRole("alert")).toContainText("haven’t been sent");
  await page.getByLabel("Choose a display name").fill("Ada");
  await page.getByLabel("Email address").fill("not-an-email");
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByRole("button", { name: "Preview onboarding" }).click();
  await expect(page.getByLabel("Email address")).toBeFocused();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Email address").fill("ada@example.com");
  await page.getByLabel("Password", { exact: true }).fill("Example-only-phrase");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Preview onboarding" }).click();
  await expect(page).toHaveURL(/\/onboarding\/$/);
});

test("onboarding preview validates goals, supports Back/Continue, and shows a day-one summary", async ({ page }) => {
  await page.goto("/onboarding/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What do you want to show up for?");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".auth-error-summary")).toContainText("Choose at least one goal category");

  await page.locator("label.goal-choice-coding").click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".auth-error-summary")).toContainText("at least 3 characters");

  await page.getByLabel(/What could you finish/).fill("Add one project to my portfolio.");
  await page.getByRole("button", { name: "Ship my first side project" }).click();
  await expect(page.getByLabel("What’s one thing you’d love to achieve?")).toHaveValue("Ship my first side project");
  await page.getByRole("button", { name: "Continue" }).click();

  const stepTwoHeading = page.getByRole("heading", { level: 1, name: "Put a little you in your profile." });
  await expect(stepTwoHeading).toBeFocused();

  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "What do you want to show up for?" })).toBeFocused();
  await expect(page.getByLabel("What’s one thing you’d love to achieve?")).toHaveValue("Ship my first side project");
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByRole("button", { name: "Preview my day one" }).click();
  await expect(page.locator(".auth-error-summary")).toContainText("Tell us what to call you.");

  await page.getByLabel("What should we call you?").fill("Ada");
  await page.getByLabel(/A little about you/).fill("Shipping one small feature a day.");
  await page.getByRole("button", { name: "Preview my day one" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "This looks like your day one." })).toBeFocused();
  await expect(page.locator(".onboarding-summary")).toContainText("Ship my first side project");
  await expect(page.locator(".onboarding-summary")).toContainText("Coding");
  await expect(page.locator(".onboarding-summary")).toContainText("Add one project to my portfolio.");
  await page.getByRole("button", { name: "Edit my choices" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "What do you want to show up for?" })).toBeFocused();
});

test("login, recovery, and today preview never claim a session or an email was sent", async ({ page }) => {
  await page.goto("/login/");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
  await page.getByLabel("Email address").fill("ada@example.com");
  await page.getByLabel("Password", { exact: true }).fill("Example-only");
  await page.getByRole("button", { name: "Check login form" }).click();
  await expect(page.getByRole("status")).toContainText("No sign-in request was sent");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByLabel("Email address").fill("ada@example.com");
  await page.getByRole("button", { name: "Check recovery availability" }).click();
  await expect(page.getByRole("status")).toContainText("No recovery email was sent");

  await page.goto("/today/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your next chapter starts here.");
  await page.getByRole("link", { name: "Explore onboarding" }).click();
  await expect(page).toHaveURL(/\/onboarding\/$/);

  await page.goto("/dashboard/");
  await expect(page.getByText("YOUR ACCOUNTABILITY DASHBOARD")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your next chapter starts here.");
  await expect(page.getByRole("link", { name: "Explore onboarding" })).toBeVisible();
});

test("preview credentials stay out of storage and network requests", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") requests.push(request.url()); });
  await page.goto("/signup/");
  await page.getByLabel("What should we call you?").fill("Example");
  await page.getByLabel("Email address").fill("preview-only@example.com");
  await page.getByLabel("Password", { exact: true }).fill("Example-only-password");
  await page.getByRole("button", { name: "Preview onboarding" }).click();
  await expect(page).toHaveURL(/\/onboarding\/$/);
  expect(requests).toEqual([]);
  const storage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(storage).not.toContain("Example-only-password");
  expect(storage).not.toContain("preview-only@example.com");
  await page.goto("/signup/");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
});

test("account and onboarding pages fit mobile, tablet, desktop, and doubled text", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 360, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/signup/", "/login/", "/forgot-password/", "/onboarding/", "/today/"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      if ((width === 390 || width === 1440) && path !== "/today/") {
        await page.screenshot({ path: testInfo.outputPath(`${width}-${path.split("/")[1]}.png`), fullPage: true });
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signup/");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.getByLabel("What should we call you?").fill("Example");
  await page.getByLabel("Email address").fill("preview@example.com");
  await page.getByLabel("Password", { exact: true }).fill("Example-only-password");
  await page.getByRole("button", { name: "Preview onboarding" }).click();
  await expect(page).toHaveURL(/\/onboarding\/$/);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test("account and onboarding pages pass automated accessibility checks", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, action] of [
      ["/signup/", "Preview onboarding"],
      ["/login/", "Check login form"],
      ["/forgot-password/", "Check recovery availability"],
    ] as const) {
      await page.goto(path);
      await page.getByRole("button", { name: action }).click();
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(results.violations).toEqual([]);
    }
    await page.goto("/onboarding/");
    await page.getByRole("button", { name: "Continue" }).click();
    let results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations).toEqual([]);

    await page.locator("label.goal-choice-gym").click();
    await page.getByLabel("What’s one thing you’d love to achieve?").fill("Train three times a week");
    await page.getByRole("button", { name: "Continue" }).click();
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations).toEqual([]);

    await page.goto("/today/");
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations).toEqual([]);
  }
});

test("without JavaScript the form cannot accept or submit credentials", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto("/signup/");
    await expect(page.getByText("Getting the form ready. If it stays unavailable, enable JavaScript and reload.")).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeDisabled();
    await expect(page.getByLabel("Password", { exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Preview onboarding" })).toBeDisabled();
  } finally { await context.close(); }
});
