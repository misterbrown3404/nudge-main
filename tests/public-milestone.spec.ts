import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("signed-in viewer can hide and restore a milestone sharer", async ({ page }) => {
  let hidden = false;
  const authorId = "f4c93b1c-c137-4dbf-bcf8-d0b7d335183d";
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { user: { id: "viewer-id" } } });
    if (path === "/api/public/milestones/test-token" && request.method() === "GET") {
      return route.fulfill({ json: { milestone: { milestone_title: "Ship the first version", goal_title: "Launch a portfolio" }, sharerId: authorId, blocked: hidden } });
    }
    if (path === `/api/users/blocks/${authorId}` && request.method() === "POST") {
      hidden = true;
      return route.fulfill({ json: { ok: true, blocked: true } });
    }
    if (path === `/api/users/blocks/${authorId}` && request.method() === "DELETE") {
      hidden = false;
      return route.fulfill({ json: { ok: true, blocked: false } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/share/?token=test-token");
  await expect(page.getByRole("heading", { name: "Ship the first version" })).toBeVisible();
  await new AxeBuilder({ page }).analyze().then(results => expect(results.violations).toEqual([]));
  await page.getByRole("button", { name: "Hide milestones shared by this member" }).click();
  await page.getByRole("button", { name: "Hide member" }).click();
  await expect(page.getByRole("status").getByText("Milestones shared by this member are now hidden for you.")).toBeVisible();
  await page.getByRole("button", { name: "Undo hide" }).click();
  await expect(page.getByRole("status").getByText("You’ll see milestones shared by this member again.")).toBeVisible();
});

test("published Community item IDs open the same private-safe milestone view", async ({ page }) => {
  const shareId = "3e3a29cb-1f16-450b-b1ae-d354e405635a";
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ status: 401, json: { error: "Please sign in." } });
    if (path === `/api/public/milestones/${shareId}`) {
      return route.fulfill({ json: { milestone: { milestone_title: "Complete the practice set", goal_title: "Learn web accessibility" } } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });
  await page.goto(`/share/?shareId=${shareId}`);
  await expect(page.getByRole("heading", { name: "Complete the practice set" })).toBeVisible();
  await expect(page.getByText("Learn web accessibility")).toBeVisible();
  await expect(page.getByText("Sign in to manage which members you see.")).toBeVisible();
});
