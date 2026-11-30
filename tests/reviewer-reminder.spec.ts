import { expect, test } from "@playwright/test";

test("review inbox marks submissions waiting more than 24 hours", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "reviewer-id", name: "Rae", email: "rae@example.com", emailVerified: true, bio: "", timezone: "Africa/Lagos",
    interests: ["learning"], goalTitle: "Study consistently", onboardingComplete: true, hasAvatar: false,
  };
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/notifications/push") return route.fulfill({ json: { enabled: false, publicKey: "" } });
    if (request.method() === "GET" && pathname === "/api/goals") return route.fulfill({ json: { goals: [] } });
    if (request.method() === "GET" && pathname === "/api/review-inbox") return route.fulfill({ json: { checkIns: [{
      id: "waiting-check-in", goal_id: "goal-id", goal_title: "Study consistently", user_id: "member-id", user_name: "Mina",
      reviewer_id: user.id, note: "Completed the lesson and notes.", state: "submitted", dispute_status: "none",
      submitted_at: "2026-11-29T09:00:00.000Z", reviewer_assigned_at: "2026-11-29T09:00:00.000Z",
      reviewer_reminded_at: "2026-11-30T09:00:00.000Z", disputes: [], submissions: [],
    }] } });
    return route.fulfill({ status: 404, json: { error: "Unexpected request in this test." } });
  });

  await page.goto("/dashboard/");
  await expect(page.getByRole("heading", { name: "Review inbox" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("waiting more than 24 hours");
  await expect(page.getByText("reviewer delay does not affect the member’s progress or penalties")).toBeVisible();
});
