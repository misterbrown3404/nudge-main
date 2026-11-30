import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("owner invites a goal participant and each participant controls their own leaderboard choice", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const goalId = "membership-goal";
  const user = {
    id: "owner-id", name: "Ada", email: "ada@example.com", emailVerified: true, bio: "", timezone: "Africa/Lagos",
    interests: ["coding"], goalTitle: "Build a steady coding habit", onboardingComplete: true, hasAvatar: false,
  };
  let optedIn = false;
  let invitationRole = "";
  let leaderboardRequests = 0;
  const goal = () => ({
    id: goalId, owner_id: user.id, title: "Build a steady coding habit", category: "coding", description: "Ship a small feature.",
    timezone: user.timezone, status: "active", created_at: "2026-11-30T12:00:00.000Z", user_role: "owner", confirmed: 0,
    ownerName: user.name, leaderboardOptIn: optedIn,
    members: [{ id: user.id, name: user.name, role: "owner" }, { id: "reviewer-id", name: "Sam", role: "reviewer" }],
    checkIns: [], milestones: [], invitations: [], scheduleVersions: [], schedule: null, todaySchedule: null,
  });
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/goals") return route.fulfill({ json: { goals: [{ ...goal() }] } });
    if (request.method() === "GET" && pathname === `/api/goals/${goalId}`) return route.fulfill({ json: { goal: goal() } });
    if (request.method() === "GET" && pathname === "/api/review-inbox") return route.fulfill({ json: { checkIns: [] } });
    if (request.method() === "GET" && pathname === `/api/goals/${goalId}/leaderboard`) {
      leaderboardRequests += 1;
      const available = leaderboardRequests > 1;
      return route.fulfill({ json: { leaderboard: {
        available,
        status: available ? "available" : "insufficient_eligible_members",
        requiredQualifyingMembers: 2,
        entries: available ? [
          { memberId: "owner-id", name: "Ada", rank: 1, scorePercent: 75, confirmedOccurrences: 3, eligibleOccurrences: 4 },
          { memberId: "peer-id", name: "Sam", rank: 2, scorePercent: 50, confirmedOccurrences: 2, eligibleOccurrences: 4 },
        ] : [],
      } } });
    }
    if (request.method() === "PUT" && pathname === `/api/goals/${goalId}/leaderboard-opt-in`) {
      optedIn = JSON.parse(request.postData() || "{}").optIn;
      return route.fulfill({ json: { ok: true, leaderboardOptIn: optedIn } });
    }
    if (request.method() === "POST" && pathname === `/api/goals/${goalId}/invitations`) {
      invitationRole = JSON.parse(request.postData() || "{}").role;
      return route.fulfill({ status: 201, json: { invitation: { id: "invite-id", role: invitationRole, acceptanceLink: "/invite/?token=example" } } });
    }
    if (request.method() === "POST" && pathname === "/api/invitations/example/accept") {
      return route.fulfill({ json: { ok: true, goalId, role: "participant" } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected request in this test." } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Choose whether to join" })).toBeVisible();
  await expect(page.getByText(/display name and aggregate score are visible to members of this goal/)).toBeVisible();
  await expect(page.getByText(/Standings will appear when at least two/)).toBeVisible();
  const optIn = page.getByRole("checkbox", { name: "Include me in this goal’s leaderboard" });
  await expect(optIn).not.toBeChecked();
  const enabledRequest = page.waitForResponse(response => response.url().includes(`/api/goals/${goalId}/leaderboard-opt-in`) && response.request().method() === "PUT");
  await optIn.click();
  expect((await enabledRequest).status()).toBe(200);
  await expect(optIn).toBeChecked();
  await expect(page.locator(".goal-leaderboard-list")).toContainText("75%");
  await expect(page.locator(".leaderboard-opt-in").getByRole("status")).toContainText("opted in");
  const disabledRequest = page.waitForResponse(response => response.url().includes(`/api/goals/${goalId}/leaderboard-opt-in`) && response.request().method() === "PUT");
  await optIn.click();
  expect((await disabledRequest).status()).toBe(200);
  await expect(optIn).not.toBeChecked();

  await page.getByLabel("Invitation role").selectOption("participant");
  await page.getByLabel("Invite someone to this goal").fill("friend@example.com");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByText("Goal participant invitation created.")).toBeVisible();
  expect(invitationRole).toBe("participant");
  await expect(page.getByText("Goal participant invite:")).toBeVisible();

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("heading", { name: "Goal leaderboard" })).toBeVisible();
    const leaderboardBounds = await page.locator(".goal-leaderboard").evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return { left: bounds.left, right: bounds.right };
    });
    expect(leaderboardBounds.left).toBeGreaterThanOrEqual(0);
    expect(leaderboardBounds.right).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);

  await page.goto("/invite/?token=example");
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByRole("status")).toContainText("You joined this goal as a participant");
});
