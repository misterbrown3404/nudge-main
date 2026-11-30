import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("members manage public shares and hidden members from Visibility settings", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "visibility-owner-id", name: "Maya", email: "maya@example.test", emailVerified: true, bio: "",
    timezone: "Africa/Lagos", interests: ["learning"], goalTitle: "Learn web accessibility", onboardingComplete: true, hasAvatar: false,
  };
  const hiddenId = "visibility-hidden-id";
  const shares = [
    { id: "share-community-id", goalId: "goal-1", milestoneId: "milestone-1", goalTitle: "Learn accessibility", milestoneTitle: "Finish chapter one", createdAt: "2026-11-29T12:00:00.000Z", communityPublished: true },
    { id: "share-link-id", goalId: "goal-1", milestoneId: "milestone-2", goalTitle: "Learn accessibility", milestoneTitle: "Build a keyboard demo", createdAt: "2026-11-28T12:00:00.000Z", communityPublished: false },
  ];
  let blocks = [{ id: hiddenId, name: "Hidden Member", blockedAt: "2026-11-29T12:00:00.000Z" }];
  let visibilityFails = false;

  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/users/visibility" && request.method() === "GET") {
      if (visibilityFails) { visibilityFails = false; return route.fulfill({ status: 503, json: { error: "Temporary service issue." } }); }
      return route.fulfill({ json: { shares, blockedMembers: blocks } });
    }
    if (path === "/api/goals/goal-1/milestones/milestone-1/community" && request.method() === "DELETE") {
      shares[0].communityPublished = false;
      return route.fulfill({ json: { ok: true, published: false } });
    }
    if (path.startsWith("/api/goals/goal-1/milestones/") && path.endsWith("/share") && request.method() === "DELETE") {
      const milestoneId = path.split("/").at(-2);
      const index = shares.findIndex(share => share.milestoneId === milestoneId);
      if (index >= 0) shares.splice(index, 1);
      return route.fulfill({ json: { ok: true } });
    }
    if (path === `/api/users/blocks/${hiddenId}` && request.method() === "DELETE") {
      blocks = [];
      return route.fulfill({ json: { ok: true, blocked: false } });
    }
    if (path === "/api/auth/logout") return route.fulfill({ json: { ok: true } });
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/settings/visibility/");
  await expect(page.getByRole("heading", { name: "Sharing and visibility" })).toBeVisible();
  await expect(page.getByText("Finish chapter one")).toBeVisible();
  await expect(page.getByText("Link active · not in Community")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Hidden Member", exact: true })).toBeVisible();
  await new AxeBuilder({ page }).include(".visibility-page").analyze().then(results => expect(results.violations).toEqual([]));

  await page.getByRole("button", { name: "Remove from Community" }).click();
  await expect(page.getByRole("status").getByText("was removed from Community")).toBeVisible();
  const linkOnlyCard = page.locator(".visibility-card").filter({ hasText: "Build a keyboard demo" });
  await linkOnlyCard.getByRole("button", { name: "Revoke public link" }).click();
  await expect(page.getByRole("group", { name: "Confirm revoking Build a keyboard demo link" })).toBeVisible();
  await page.getByRole("group", { name: "Confirm revoking Build a keyboard demo link" }).getByRole("button", { name: "Revoke public link" }).click();
  const remainingShare = page.locator(".visibility-card").filter({ hasText: "Finish chapter one" });
  await remainingShare.getByRole("button", { name: "Revoke public link" }).click();
  await page.getByRole("group", { name: "Confirm revoking Finish chapter one link" }).getByRole("button", { name: "Revoke public link" }).click();
  await expect(page.getByText("No active public links")).toBeVisible();
  await page.getByRole("button", { name: "Unhide member" }).click();
  await expect(page.getByText("No hidden members")).toBeVisible();
});

test("visibility settings can retry after a temporary load failure", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "visibility-owner-id", name: "Maya", email: "maya@example.test", emailVerified: true, bio: "",
    timezone: "Africa/Lagos", interests: [], goalTitle: "", onboardingComplete: true, hasAvatar: false,
  };
  let fail = true;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname.replace(/\/+$/, "");
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/users/visibility") {
      if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: "Temporary service issue." } }); }
      return route.fulfill({ json: { shares: [], blockedMembers: [] } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });
  await page.goto("/settings/visibility/");
  await expect(page.locator(".visibility-message.is-error")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No active public links")).toBeVisible();
  await expect(page.getByText("No hidden members")).toBeVisible();
});
