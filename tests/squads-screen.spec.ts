import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("Squads lists shared goals and exposes only member roles and confirmed counts", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "owner-id", name: "Ada", email: "ada@example.com", emailVerified: true, bio: "", timezone: "Africa/Lagos",
    interests: ["learning"], goalTitle: "Learn consistently", onboardingComplete: true, hasAvatar: false,
  };
  const goals = [
    { id: "solo-goal", title: "Read every day", category: "learning", description: "", timezone: user.timezone, status: "active", created_at: "2026-11-30T12:00:00Z", user_role: "owner", confirmed: 2, member_count: 1, schedule: null, verification_method: "friend_review", github_repository_name: null },
    { id: "shared-goal", title: "Build a learning habit", category: "learning", description: "Study three times each week.", timezone: user.timezone, status: "active", created_at: "2026-11-29T12:00:00Z", user_role: "owner", confirmed: 4, member_count: 3, schedule: null, verification_method: "friend_review", github_repository_name: null },
    { id: "participant-goal", title: "Practice design", category: "coding", description: "", timezone: user.timezone, status: "active", created_at: "2026-11-28T12:00:00Z", user_role: "participant", confirmed: 1, member_count: 2, schedule: null, verification_method: "friend_review", github_repository_name: null },
  ];
  const sharedDetail = (id: string) => ({
    id, owner_id: user.id, title: id === "shared-goal" ? "Build a learning habit" : "Practice design", category: "learning", description: "Study three times each week.",
    timezone: user.timezone, status: "active", created_at: "2026-11-29T12:00:00Z", user_role: id === "shared-goal" ? "owner" : "participant", confirmed: 4,
    ownerName: user.name, leaderboardOptIn: false,
    members: [
      { id: user.id, name: "Ada", role: "owner", confirmed: 4 },
      { id: "participant-id", name: "Sam", role: "participant", confirmed: 2 },
      { id: "reviewer-id", name: "Rae", role: "reviewer", confirmed: 0 },
    ],
    checkIns: [{ note: "PRIVATE EVIDENCE MUST NOT APPEAR ON THIS SCREEN" }], milestones: [], invitations: [], scheduleVersions: [], schedule: null, todaySchedule: null,
  });
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/goals") return route.fulfill({ json: { goals } });
    if (request.method() === "GET" && pathname.startsWith("/api/goals/") && pathname.split("/").length === 4) {
      const id = pathname.split("/").pop() || "";
      return route.fulfill({ json: { goal: sharedDetail(id) } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected request in this test." } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/squads/");
  await expect(page.getByRole("heading", { name: "Your squads" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Squads" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: /Read every day/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Build a learning habit/ })).toBeVisible();
  await expect(page.locator(".squad-member-progress").nth(0)).toContainText("4");
  await expect(page.getByText("Sam")).toBeVisible();
  await expect(page.locator(".squad-member-progress").nth(1)).toContainText("2");
  await expect(page.getByText("Rae")).toBeVisible();
  await expect(page.getByText("PRIVATE EVIDENCE MUST NOT APPEAR ON THIS SCREEN")).toHaveCount(0);

  await page.getByRole("button", { name: /Practice design/ }).click();
  await expect(page.getByRole("heading", { name: "Practice design" })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  const bounds = await page.locator(".squads-page").evaluate(element => element.getBoundingClientRect().right);
  expect(bounds).toBeLessThanOrEqual(320);
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});
