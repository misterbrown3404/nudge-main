import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("coding goal activity sync reports commits without confirming achievement", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");

  const goalId = "coding-goal-1";
  const createdAt = "2026-11-28T12:00:00.000Z";
  const user = { id: "member-1", name: "Amina Yusuf", email: "amina@example.test", emailVerified: true, bio: "", timezone: "Africa/Lagos", interests: ["coding"], goalTitle: "Ship a portfolio feature", onboardingComplete: true, hasAvatar: false };
  const goal = {
    id: goalId, title: "Ship a portfolio feature", category: "coding", description: "Finish a small section and share the result.", timezone: user.timezone, status: "active", created_at: createdAt,
    user_role: "owner", confirmed: 0, ownerName: user.name, github_repository_name: "amina/portfolio", verification_method: "github_activity",
    members: [{ id: user.id, name: user.name, role: "owner" }], checkIns: [], milestones: [], invitations: [], schedule: null, scheduleVersions: [], todaySchedule: null,
  };
  let reconciliationStatus = 200;
  let requestBody: { since?: string; until?: string; repositoryId?: string } = {};
  let calls = 0;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/goals") return route.fulfill({ json: { goals: [{ ...goal }] } });
    if (request.method() === "GET" && pathname === "/api/review-inbox") return route.fulfill({ json: { checkIns: [] } });
    if (request.method() === "GET" && pathname === `/api/goals/${goalId}`) return route.fulfill({ json: { goal } });
    if (request.method() === "GET" && pathname === "/api/integrations/github/config") return route.fulfill({ json: { available: true } });
    if (request.method() === "GET" && pathname === "/api/integrations/github") return route.fulfill({ json: { connection: { status: "connected", login: "amina" } } });
    if (request.method() === "GET" && pathname === "/api/integrations/github/repositories") return route.fulfill({ json: { repositories: [{ id: "7", fullName: "amina/portfolio", private: true }] } });
    if (request.method() === "POST" && pathname === `/api/goals/${goalId}/github/reconcile`) {
      requestBody = request.postDataJSON() as typeof requestBody;
      calls += 1;
      if (reconciliationStatus !== 200) return route.fulfill({ status: reconciliationStatus, json: { error: "GitHub activity is temporarily unavailable." } });
      await route.fulfill({ json: { provider: "github", repository: "amina/portfolio", since: requestBody.since, until: requestBody.until, qualifyingCommits: 3, verifiedAchievement: false } });
      return;
    }
    return route.fulfill({ status: 404, json: { error: `Unexpected API request: ${request.method()} ${pathname}` } });
  });

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/today/");
  const panel = page.getByRole("region", { name: "GitHub activity" });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/last rolling seven days/i)).toBeVisible();
  await panel.getByRole("button", { name: "Sync last 7 days" }).click();
  await expect(panel.getByRole("status")).toContainText("3 commits found");
  await expect(panel.getByText(/does not verify an achievement/i)).toBeVisible();
  expect(requestBody.repositoryId).toBeUndefined();
  expect(Date.parse(requestBody.until || "") - Date.parse(requestBody.since || "")).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 * 1000 - 1000);
  expect(Date.parse(requestBody.until || "") - Date.parse(requestBody.since || "")).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000 + 1000);
  const accessibility = await new AxeBuilder({ page }).include(".github-activity-sync").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(accessibility.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);

  reconciliationStatus = 503;
  await panel.getByRole("button", { name: "Sync last 7 days" }).click();
  await expect(panel.getByRole("alert")).toContainText("temporarily unavailable");
  expect(calls).toBe(2);
});
