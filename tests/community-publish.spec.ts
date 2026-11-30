import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("member explicitly adds and removes a confirmed milestone from Community", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "community-owner-id", name: "Maya", email: "maya@example.test", emailVerified: true, bio: "",
    timezone: "Africa/Lagos", interests: ["learning"], goalTitle: "Learn web accessibility", onboardingComplete: true, hasAvatar: false,
  };
  const goal = {
    id: "community-goal-id", owner_id: user.id, title: "Learn web accessibility", category: "learning" as const,
    description: "Study one chapter at a time.", timezone: user.timezone, status: "active" as const,
    created_at: "2026-11-29T12:00:00.000Z", user_role: "owner" as const, confirmed: 1,
    verification_method: "friend_review" as const, github_repository_name: null,
    ownerName: user.name, members: [{ id: user.id, name: user.name, role: "owner" as const }], checkIns: [],
    milestones: [{ id: "community-milestone-id", title: "Finish the first lesson", position: 1, created_at: "2026-11-29T12:00:00.000Z", status: "completed" as const }],
    scheduleVersions: [], invitations: [], schedule: null, todaySchedule: null,
  };
  let shareExists = false;
  let feedPublished = false;

  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/goals") return route.fulfill({ json: { goals: [goal] } });
    if (path === "/api/review-inbox") return route.fulfill({ json: { checkIns: [] } });
    if (path === "/api/integrations/github/config") return route.fulfill({ json: { available: false } });
    if (path === "/api/integrations/github") return route.fulfill({ json: { connection: null } });
    if (path === `/api/goals/${goal.id}`) return route.fulfill({ json: { goal } });
    if (path === `/api/goals/${goal.id}/milestones/community-milestone-id/share` && request.method() === "GET") {
      return route.fulfill({ json: { share: shareExists ? { id: "community-share-id", feedPublished } : null } });
    }
    if (path === `/api/goals/${goal.id}/milestones/community-milestone-id/share` && request.method() === "POST") {
      shareExists = true;
      feedPublished = false;
      return route.fulfill({ status: 201, json: { url: "http://127.0.0.1:3000/share/?token=sample-token", feedPublished } });
    }
    if (path === `/api/goals/${goal.id}/milestones/community-milestone-id/community` && request.method() === "POST") {
      feedPublished = true;
      return route.fulfill({ json: { ok: true, published: true } });
    }
    if (path === `/api/goals/${goal.id}/milestones/community-milestone-id/community` && request.method() === "DELETE") {
      feedPublished = false;
      return route.fulfill({ json: { ok: true, published: false } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/today/");
  await expect(page.locator(".account-detail").getByRole("heading", { name: goal.title })).toBeVisible();
  await page.getByRole("button", { name: "Preview share card" }).click();
  await expect(page.getByText("This is separate from your private evidence and the share link.")).toBeVisible();
  await new AxeBuilder({ page }).include(".milestone-share-preview").analyze().then(results => expect(results.violations).toEqual([]));
  await page.getByRole("button", { name: "Create share link" }).click();
  await expect(page.getByRole("button", { name: "Share to Community" })).toBeVisible();
  await page.getByRole("button", { name: "Share to Community" }).click();
  await expect(page.getByRole("status").getByText("Shared to Community. Your profile name, goal, and milestone are public; evidence stays private.")).toBeVisible();
  await page.getByRole("button", { name: "Remove from Community" }).click();
  await expect(page.getByRole("status").getByText("Removed from Community. The public link remains active.")).toBeVisible();
});
