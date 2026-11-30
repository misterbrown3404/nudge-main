import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("standalone goal leaderboard is navigable, consent-controlled, and member-scoped", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "owner-id", name: "Ada", email: "ada@example.com", emailVerified: true, bio: "", timezone: "Africa/Lagos",
    interests: ["coding"], goalTitle: "Ship a side project", onboardingComplete: true, hasAvatar: false,
  };
  let ownerOptIn = false;
  const goals = [
    { id: "goal-a", title: "Ship a side project", category: "coding", description: "", timezone: user.timezone, status: "active", created_at: "2026-11-30T12:00:00Z", user_role: "owner", confirmed: 3, schedule: null, verification_method: "friend_review", github_repository_name: null, leaderboardOptIn: ownerOptIn },
    { id: "goal-b", title: "Learn design", category: "learning", description: "", timezone: user.timezone, status: "active", created_at: "2026-11-29T12:00:00Z", user_role: "participant", confirmed: 0, schedule: null, verification_method: "friend_review", github_repository_name: null, leaderboardOptIn: false },
    { id: "goal-c", title: "Trainer goal", category: "gym", description: "", timezone: user.timezone, status: "active", created_at: "2026-11-28T12:00:00Z", user_role: "reviewer", confirmed: 0, schedule: null, verification_method: "friend_review", github_repository_name: null, leaderboardOptIn: false },
  ];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/goals") return route.fulfill({ json: { goals: goals.map(goal => goal.id === "goal-a" ? { ...goal, leaderboardOptIn: ownerOptIn } : goal) } });
    if (request.method() === "GET" && pathname === "/api/goals/goal-a/leaderboard") return route.fulfill({ json: { leaderboard: {
      available: true, status: "available", requiredQualifyingMembers: 2,
      entries: [
        { memberId: user.id, name: user.name, rank: 1, scorePercent: 75, confirmedOccurrences: 3, eligibleOccurrences: 4 },
        { memberId: "member-id", name: "Sam", rank: 2, scorePercent: 50, confirmedOccurrences: 2, eligibleOccurrences: 4 },
      ],
    } } });
    if (request.method() === "GET" && pathname === "/api/goals/goal-b/leaderboard") return route.fulfill({ json: { leaderboard: { available: false, status: "insufficient_eligible_members", requiredQualifyingMembers: 2, entries: [] } } });
    if (request.method() === "PUT" && pathname === "/api/goals/goal-a/leaderboard-opt-in") {
      ownerOptIn = JSON.parse(request.postData() || "{}").optIn;
      return route.fulfill({ json: { ok: true, leaderboardOptIn: ownerOptIn } });
    }
    if (request.method() === "GET" && pathname === "/api/public/community") return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404, json: { error: "Unexpected request in this test." } });
  });

  await page.goto("/leaderboard/");
  await expect(page.getByRole("heading", { name: "Goal leaderboards" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Leaderboard" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".goal-leaderboard-list")).toContainText("75%");
  const optIn = page.getByRole("checkbox", { name: "Include me in this goal’s leaderboard" });
  await expect(optIn).not.toBeChecked();
  const optInRequest = page.waitForResponse(response => new URL(response.url()).pathname.replace(/\/+$/, "") === "/api/goals/goal-a/leaderboard-opt-in" && response.request().method() === "PUT");
  await optIn.click();
  expect((await optInRequest).status()).toBe(200);
  await expect(optIn).toBeChecked();
  await page.getByLabel("Goal", { exact: true }).selectOption("goal-b");
  await expect(page.getByText(/Standings will appear when at least two opted-in goal members/)).toBeVisible();

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/community/");
  await expect(page.getByRole("link", { name: "Goal leaderboards" })).toBeVisible();
  await page.getByRole("link", { name: "Goal leaderboards" }).click();
  await expect(page.getByRole("heading", { name: "Goal leaderboards" })).toBeVisible();
  const bounds = await page.locator(".leaderboard-page").evaluate(element => element.getBoundingClientRect().right);
  expect(bounds).toBeLessThanOrEqual(320);
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});
