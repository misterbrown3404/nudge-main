import { expect, test } from "@playwright/test";

test("member reviews and edits an AI roadmap before creating the goal", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "planner-id", name: "Ari", email: "ari@example.com", emailVerified: true, bio: "", timezone: "Africa/Lagos",
    interests: ["coding"], goalTitle: "Build a portfolio", onboardingComplete: true, hasAvatar: false,
  };
  const goalId = "planned-goal";
  let goals: any[] = [];
  let generatedInput: any;
  let createdBody: any;
  const goal = () => ({
    id: goalId, owner_id: user.id, title: "Build a portfolio", category: "coding", description: "Ship one page.",
    timezone: user.timezone, status: "active", created_at: "2026-11-30T12:00:00.000Z", user_role: "owner", confirmed: 0,
    ownerName: user.name, leaderboardOptIn: false, members: [{ id: user.id, name: user.name, role: "owner" }],
    checkIns: [], milestones: (createdBody?.milestones || []).map((title: string, index: number) => ({ id: `m-${index}`, title, position: index + 1, status: "planned" })),
    invitations: [], scheduleVersions: [], schedule: null, todaySchedule: null,
  });
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/goals") return route.fulfill({ json: { goals } });
    if (request.method() === "GET" && pathname === "/api/review-inbox") return route.fulfill({ json: { checkIns: [] } });
    if (request.method() === "GET" && pathname === `/api/goals/${goalId}`) return route.fulfill({ json: { goal: goal() } });
    if (request.method() === "POST" && pathname === "/api/plans/generate") {
      generatedInput = JSON.parse(request.postData() || "{}");
      return route.fulfill({ json: { plan: { milestones: ["Read a short lesson", "Build one page", "Ask a friend to review it"] } } });
    }
    if (request.method() === "POST" && pathname === "/api/goals") {
      createdBody = JSON.parse(request.postData() || "{}");
      goals = [goal()];
      return route.fulfill({ status: 201, json: { goal: goal() } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected request in this test." } });
  });

  await page.goto("/dashboard/");
  await page.getByRole("button", { name: "Create goal" }).click();
  await page.getByLabel("Goal name").fill("Build a portfolio");
  await page.getByLabel("What can you finish in your first session?").fill("Ship one page.");
  await page.getByRole("button", { name: "Draft milestones with AI" }).click();
  await expect(page.getByRole("group", { name: "Plan draft · edit before saving" })).toBeVisible();
  expect(generatedInput).toEqual({ goal: "Build a portfolio", category: "coding", firstAction: "Ship one page." });
  await page.getByRole("textbox", { name: "Milestone 1" }).fill("Read the portfolio brief");
  await expect(page.getByLabel("Add this edited plan when I create the goal")).not.toBeChecked();
  await page.getByLabel("Add this edited plan when I create the goal").check();
  await page.getByLabel("Monday").check();
  await page.getByLabel("Schedule end date").fill("2026-12-30");
  const created = page.waitForResponse(response => new URL(response.url()).pathname.replace(/\/+$/, "") === "/api/goals" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Create active goal" }).click();
  expect((await created).status()).toBe(201);
  expect(createdBody.milestones).toEqual(["Read the portfolio brief", "Build one page", "Ask a friend to review it"]);
  await expect(page.getByText("Goal and weekly schedule created.")).toBeVisible();
  await expect(page.locator(".milestone-list")).toContainText("Read the portfolio brief");
});
