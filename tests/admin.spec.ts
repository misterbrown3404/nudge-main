import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const overview = {
  admin: { id: "moderator-1", name: "Admin Reviewer", email: "moderator@example.test" },
  counts: { users: 42, goals: 18, active_goals: 11, check_ins: 105, pending_reviews: 4, active_shares: 8, open_reports: 2 },
};

test("admin routes require an explicitly granted role", async ({ page }) => {
  await page.route("**/api/admin/overview", route => route.fulfill({ status: 403, json: { error: "Administrator access is required." } }));
  await page.goto("/admin/");
  await expect(page.getByRole("heading", { name: "Administrator access required" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Use another admin account" })).toHaveAttribute("href", "/admin/login/");
});

test("dedicated admin login authenticates and checks the admin role before entry", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "requires the authenticated local build");
  let requestedLogin: Record<string, string> = {};
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "POST" && pathname === "/api/auth/login") {
      requestedLogin = JSON.parse(request.postData() || "{}");
      await route.fulfill({ json: { next: "/admin/" } });
    } else if (request.method() === "GET" && pathname === "/api/admin/overview") {
      await route.fulfill({ json: overview });
    } else {
      await route.fulfill({ status: 404, json: { error: "Unexpected admin login request." } });
    }
  });
  await page.goto("/admin/login/");
  await expect(page.getByRole("heading", { name: "Administrator sign-in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign up" })).toHaveCount(0);
  await page.getByLabel("Email address").fill("moderator@example.test");
  await page.locator("#admin-password").fill("private-test-password");
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
  await expect(page.getByRole("heading", { name: "Website overview" })).toBeVisible();
  expect(requestedLogin).toMatchObject({ email: "moderator@example.test", password: "private-test-password", next: "/admin/" });
  expect(await page.locator("body").innerText()).not.toContain("private-test-password");
});

test("dedicated admin login clears a signed-in non-admin session", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "requires the authenticated local build");
  let didLogout = false;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "POST" && pathname === "/api/auth/login") {
      await route.fulfill({ json: { next: "/admin/" } });
    } else if (request.method() === "GET" && pathname === "/api/admin/overview") {
      await route.fulfill({ status: 403, json: { error: "Administrator access is required." } });
    } else if (request.method() === "POST" && pathname === "/api/auth/logout") {
      didLogout = true;
      await route.fulfill({ json: { ok: true } });
    } else {
      await route.fulfill({ status: 404, json: { error: "Unexpected admin login request." } });
    }
  });
  await page.goto("/admin/login/");
  await page.getByLabel("Email address").fill("member@example.test");
  await page.locator("#admin-password").fill("private-test-password");
  await page.getByRole("button", { name: "Sign in to admin" }).click();
  await expect(page.locator(".admin-login-error")).toContainText("does not have administrator access");
  expect(didLogout).toBe(true);
  await expect(page).toHaveURL(/\/admin\/login\/$/);
});

test("overview links to searchable account, goal, and moderation workspaces", async ({ page }) => {
  await page.route("**/api/admin/overview", route => route.fulfill({ json: overview }));
  await page.goto("/admin/");
  await expect(page.getByRole("heading", { name: "Website overview" })).toBeVisible();
  await expect(page.locator(".admin-metric").filter({ hasText: "Registered users" })).toContainText("42");
  await expect(page.getByRole("link", { name: "Open users" })).toHaveAttribute("href", "/admin/users/");
  await expect(page.getByRole("link", { name: "Open goals" })).toHaveAttribute("href", "/admin/goals/");
  await expect(page.getByRole("link", { name: "Review reports" })).toHaveAttribute("href", "/admin/reports/");
  await expect(page.getByText(/passwords and private evidence are not displayed/i)).toBeVisible();
  await expect(page.getByText("moderator@example.test")).toBeVisible();
});

test("user directory exposes account basics but never credentials", async ({ page }) => {
  await page.route("**/api/admin/overview", route => route.fulfill({ json: overview }));
  await page.route("**/api/admin/users**", route => route.fulfill({ json: { users: [{ id: "u1", name: "Amina Yusuf", email: "amina@example.test", email_verified: 1, created_at: "2026-11-28T10:00:00.000Z", goal_memberships: 3, is_admin: 0 }] } }));
  await page.goto("/admin/users/");
  await expect(page.getByRole("heading", { name: "User accounts" })).toBeVisible();
  await expect(page.getByText("amina@example.test")).toBeVisible();
  await expect(page.getByText("Member")).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain("password_hash");
  await page.getByRole("searchbox", { name: "Search users by name or email" }).fill("amina");
  await expect(page.getByRole("searchbox")).toHaveValue("amina");
});

test("admins can suspend and restore a member with a recorded reason", async ({ page }) => {
  await page.route("**/api/admin/overview", route => route.fulfill({ json: overview }));
  let status: "active" | "suspended" = "active";
  let receivedReason = "";
  await page.route("**/api/admin/users**", async route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { reason: string };
      receivedReason = body.reason;
      status = new URL(route.request().url()).pathname.endsWith("/suspend") ? "suspended" : "active";
      await route.fulfill({ json: { ok: true, account_status: status } });
    } else {
      await route.fulfill({ json: { users: [{ id: "member-1", name: "Amina Yusuf", email: "amina@example.test", email_verified: 1, created_at: "2026-11-28T10:00:00.000Z", goal_memberships: 3, is_admin: 0, is_self: 0, account_status: status }] } });
    }
  });
  await page.goto("/admin/users/");
  const reason = page.getByRole("textbox", { name: "Reason for suspending Amina Yusuf’s account" });
  await reason.fill("Repeated misuse of public sharing tools.");
  await page.getByRole("button", { name: "Suspend account" }).click();
  await expect(page.getByText(/Active sessions will end/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm suspension" }).click();
  await expect(page.getByRole("status")).toContainText("Amina Yusuf’s account is now suspended");
  expect(receivedReason).toBe("Repeated misuse of public sharing tools.");
  await page.getByRole("textbox", { name: "Reason for restoring Amina Yusuf’s account" }).fill("Reviewed the reports and restored access.");
  await page.getByRole("button", { name: "Restore account" }).click();
  await page.getByRole("button", { name: "Confirm restoration" }).click();
  await expect(page.getByRole("status")).toContainText("Amina Yusuf’s account is now active");
  await expect(page.getByText("Member")).toBeVisible();
});

test("admin activity view shows role, moderation, and account events", async ({ page }) => {
  await page.route("**/api/admin/overview", route => route.fulfill({ json: overview }));
  await page.route("**/api/admin/audit**", route => route.fulfill({ json: { events: [
    { id: "event-1", actor_type: "admin", actor_name: "Admin Reviewer", actor_email: "moderator@example.test", event_type: "public_report_resolved", target_type: "public_milestone_report", target_id: "report-1", summary: "Revoked a public share and resolved its report.", metadata: { action: "share_revoked", shareRevoked: true }, created_at: "2026-11-28T10:00:00.000Z" },
    { id: "event-2", actor_type: "admin", actor_name: "Admin Reviewer", actor_email: "moderator@example.test", event_type: "account_suspended", target_type: "user_account", target_id: "member-1", summary: "Suspended a user account and revoked its active sessions.", metadata: { reason: "Repeated misuse of public sharing tools." }, created_at: "2026-11-28T10:01:00.000Z" },
  ] } }));
  await page.goto("/admin/activity/");
  await expect(page.getByRole("heading", { name: "Activity log" })).toBeVisible();
  await expect(page.locator(".admin-table").getByText("Admin Reviewer").first()).toBeVisible();
  await expect(page.getByText("Revoked a public share and resolved its report.")).toBeVisible();
  await expect(page.getByText("Public Milestone Report")).toBeVisible();
  await expect(page.getByText("Account suspended")).toBeVisible();
  await expect(page.getByText("Reason: Repeated misuse of public sharing tools.")).toBeVisible();
});

test("admin navigation stays usable on mobile and passes accessibility checks", async ({ page }) => {
  await page.route("**/api/admin/overview", route => route.fulfill({ json: overview }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/admin/");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width === 390 || width === 1440) {
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(results.violations).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/admin/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to admin content" })).toBeFocused();
});

test("admin surface has no install manifest or participant service worker", async ({ browser, baseURL }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("**/api/admin/overview", route => route.fulfill({ json: overview }));
  await page.goto(`${baseURL}/admin/`);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.getRegistrations().then(items => items.length))).toBe(0);
  expect(await page.locator('link[rel="manifest"]').count()).toBe(0);
  await context.close();
});
