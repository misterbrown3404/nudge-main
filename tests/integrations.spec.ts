import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("integration catalog distinguishes goal setup from planned providers", async ({ page }) => {
  await page.route("**/api/integrations/github/config/", route => route.fulfill({ json: { available: false } }));
  await page.goto("/integrations/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Your tools.*Your kind of proof/);
  await expect(page.locator(".integration-card")).toHaveCount(2);
  await expect(page.getByText("GitHub App setup pending")).toBeVisible();
  await expect(page.getByText("Planned · not connected")).toBeVisible();
  await expect(page.getByRole("link", { name: "Choose for a coding goal" })).toHaveAttribute("href", "/login/?next=%2Fdashboard%2F%3FcreateGoal%3D1");
  await expect(page.getByRole("button", { name: /Configure|Set up/ })).toHaveCount(0);

  for (const [category, count] of [["Coding", 2], ["Gym", 1], ["Learning", 1]] as const) {
    await page.getByRole("button", { name: new RegExp(`^${category}`) }).click();
    await expect(page.locator(".integration-card")).toHaveCount(count);
  }
  await page.getByRole("button", { name: /^All tools/ }).click();
  await page.getByRole("searchbox", { name: "Search integrations" }).fill("TODOIST");
  await expect(page.locator(".integration-card h3")).toHaveText("Todoist");
  await page.getByRole("searchbox").fill("a missing tool");
  await expect(page.getByText("No matching tools")).toBeVisible();
  await page.getByRole("button", { name: "Show all tools" }).click();
  await expect(page.locator(".integration-card h3")).toHaveText(["Todoist", "GitHub"]);
});

test("catalog layout, logos, and accessibility hold across viewports", async ({ page }) => {
  await page.route("**/api/integrations/github/config/", route => route.fulfill({ json: { available: true } }));
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/integrations/");
    await expect(page.getByText("Available in coding-goal setup")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: `test-results/integrations-${width}.png`, fullPage: true, animations: "disabled" });
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(results.violations).toEqual([]);
    }
  }
  await expect(page.locator(".integration-card img")).toHaveCount(2);
  await expect.poll(() => page.locator(".integration-card img").evaluateAll(images => images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true);
  expect(await page.locator(".integration-card img").evaluateAll(images => images.map(image => image.getAttribute("src")))).toEqual(["/brands/todoist.svg", "/brands/github.svg"]);
});

test("catalog coding-goal link returns to goal setup after login", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "requires a local authenticated build");
  const user = {
    id: "alice-id", name: "Alice", email: "alice@example.com", emailVerified: true, bio: "",
    timezone: "Africa/Lagos", interests: ["coding"], goalTitle: "Build a coding habit",
    onboardingComplete: true, hasAvatar: false,
  };
  let requestedNext = "";
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/integrations/github/config") {
      await route.fulfill({ json: { available: false } });
    } else if (request.method() === "GET" && pathname === "/api/auth/config") {
      await route.fulfill({ json: { google: false } });
    } else if (request.method() === "POST" && pathname === "/api/auth/login") {
      requestedNext = JSON.parse(request.postData() || "{}").next;
      await route.fulfill({ json: { next: "/dashboard/?createGoal=1" } });
    } else if (request.method() === "GET" && pathname === "/api/auth/me") {
      await route.fulfill({ json: { user } });
    } else if (request.method() === "GET" && pathname === "/api/goals") {
      await route.fulfill({ json: { goals: [] } });
    } else if (request.method() === "GET" && pathname === "/api/review-inbox") {
      await route.fulfill({ json: { checkIns: [] } });
    } else if (request.method() === "GET" && pathname === "/api/integrations/github") {
      await route.fulfill({ json: { connection: null } });
    } else {
      await route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
    }
  });
  await page.goto("/integrations/");
  await page.getByRole("link", { name: "Choose for a coding goal" }).click();
  await expect(page).toHaveURL(/\/login\/\?next=/);
  await page.getByLabel("Email address").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill("long-enough-password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByLabel("Goal name")).toBeVisible();
  expect(requestedNext).toBe("/dashboard/?createGoal=1");
});

test("coding goal creation can connect GitHub, restore a draft, and bind one repository", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "requires a local authenticated build");

  const user = {
    id: "alice-id", name: "Alice", email: "alice@example.com", emailVerified: true, bio: "",
    timezone: "Africa/Lagos", interests: ["coding"], goalTitle: "Build a coding habit",
    onboardingComplete: true, hasAvatar: false,
  };
  const goalId = "github-goal-id";
  const createdAt = "2026-11-28T10:00:00.000Z";
  let connected = false;
  let createdGoal: Record<string, unknown> | null = null;
  let submitted: Record<string, unknown> = {};

  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") {
      await route.fulfill({ json: { user } });
    } else if (request.method() === "GET" && pathname === "/api/goals") {
      await route.fulfill({ json: { goals: createdGoal ? [createdGoal] : [] } });
    } else if (request.method() === "GET" && pathname === "/api/review-inbox") {
      await route.fulfill({ json: { checkIns: [] } });
    } else if (request.method() === "GET" && pathname === "/api/integrations/github/config") {
      await route.fulfill({ json: { available: true } });
    } else if (request.method() === "GET" && pathname === "/api/integrations/github") {
      await route.fulfill({ json: { connection: connected ? { status: "connected", login: "alice" } : null } });
    } else if (request.method() === "GET" && pathname === "/api/integrations/github/repositories") {
      await route.fulfill({ json: { repositories: [{ id: "101", fullName: "alice/weekly-project", private: true, selected: false }] } });
    } else if (request.method() === "POST" && pathname === "/api/integrations/github/connect") {
      const origin = new URL(request.url()).origin;
      connected = true;
      await route.fulfill({ json: { authorizationUrl: `${origin}/dashboard/?createGoal=1&github=connected` } });
    } else if (request.method() === "POST" && pathname === "/api/goals") {
      const body = JSON.parse(request.postData() || "{}") as {
        title: string; category: string; description: string; verificationMethod: string;
        schedule: { startDate: string; endDate: string };
      };
      submitted = body;
      createdGoal = {
        id: goalId, title: body.title, category: body.category, description: body.description,
        timezone: user.timezone, status: "active", created_at: createdAt, user_role: "owner", confirmed: 0,
        verification_method: body.verificationMethod, github_repository_name: "alice/weekly-project",
        schedule: { weekdays: [1], dueTime: "20:00", timezone: user.timezone, startDate: body.schedule.startDate, endDate: body.schedule.endDate },
      };
      await route.fulfill({ status: 201, json: { goal: {
        ...createdGoal, ownerName: user.name, members: [{ id: user.id, name: user.name, role: "owner" }],
        checkIns: [], invitations: [], scheduleVersions: [], todaySchedule: null,
      } } });
    } else if (request.method() === "GET" && pathname === `/api/goals/${goalId}`) {
      await route.fulfill({ json: { goal: {
        ...createdGoal, ownerName: user.name, members: [{ id: user.id, name: user.name, role: "owner" }],
        checkIns: [], invitations: [], scheduleVersions: [], todaySchedule: null,
      } } });
    } else {
      await route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
    }
  });

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/dashboard/?createGoal=1");
  const endDate = await page.evaluate(() => {
    const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  });
  await page.getByLabel("Goal name").fill("Ship the weekly feature");
  await page.getByLabel("What counts this week?").fill("Make one small improvement.");
  await page.getByLabel("Monday").check();
  await page.getByLabel("Schedule end date").fill(endDate);
  const githubProofChoice = page.getByLabel("Link a GitHub repository");
  await githubProofChoice.focus();
  await githubProofChoice.press("Space");
  await expect(githubProofChoice).toBeChecked();
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await expect(page.getByLabel("Goal name")).toHaveValue("Ship the weekly feature");
  await expect(page.getByLabel("What counts this week?")).toHaveValue("Make one small improvement.");
  const repositoryChoice = page.getByLabel("Repository for this goal");
  await repositoryChoice.selectOption("101");
  await expect(repositoryChoice).toHaveValue("101");
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 900 });
  const results = await new AxeBuilder({ page }).include(".account-create").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(results.violations).toEqual([]);
  await page.getByRole("button", { name: "Create active goal" }).click();
  await expect(page.locator(".account-notice")).toContainText("Goal and weekly schedule created");
  expect(submitted).toMatchObject({
    title: "Ship the weekly feature",
    category: "coding",
    verificationMethod: "github_activity",
    githubRepositoryId: "101",
  });
  await expect(page.locator(".goal-proof-summary")).toContainText("GitHub repository · alice/weekly-project");
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("integration catalog respects reduced motion and landing navigation opens the directory", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Integrations" }).click();
  await expect(page).toHaveURL(/\/integrations\/$/);
  const animationNames = await page.locator(".map-node, .integration-card").evaluateAll(elements => elements.map(element => getComputedStyle(element).animationName));
  expect(animationNames.every(name => name === "none")).toBe(true);
});
