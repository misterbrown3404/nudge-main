import { expect, test } from "@playwright/test";
import sharp from "sharp";
import AxeBuilder from "@axe-core/playwright";
import type { CheckIn } from "../src/lib/account";

test("authorized check-in flow previews private photos and resubmits a correction", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");

  const user = {
    id: "alice-id",
    name: "Alice",
    email: "alice@example.com",
    emailVerified: true,
    bio: "",
    timezone: "Africa/Lagos",
    interests: ["coding"],
    goalTitle: "Build a steady coding habit",
    onboardingComplete: true,
    hasAvatar: false,
  };
  const goalId = "goal-id";
  const checkInId = "check-in-id";
  const submittedAt = "2026-11-26T12:00:00.000Z";
  const checkIn = {
    id: checkInId,
    goal_id: goalId,
    occurrence_id: "occurrence-id",
    user_id: user.id,
    user_name: user.name,
    reviewer_id: "reviewer-id",
    note: "The updated test output is needed.",
    state: "correction_requested" as const,
    dispute_status: "none" as const,
    submitted_at: submittedAt,
    disputes: [],
    submissions: [{
      version: 1,
      note: "I added the test but need to show its result.",
      submitted_at: submittedAt,
      evidenceIds: [],
      reviews: [{
        decision: "correction_requested" as const,
        reason: "Please include the test result.",
        reviewed_at: submittedAt,
        reviewer_name: "Bob",
      }],
    }],
  };
  let latestCheckIn: CheckIn = checkIn;
  let reviewerRemoved = false;
  let replacementReviewerId = "";
  const postedRequest: { body?: Buffer; contentType?: string } = {};
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: { r: 194, g: 245, b: 120 } } }).png().toBuffer();

  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") {
      await route.fulfill({ json: { user } });
      return;
    }
    if (request.method() === "GET" && pathname === "/api/goals") {
      await route.fulfill({ json: { goals: [{
        id: goalId,
        title: "Build a steady coding habit",
        category: "coding",
        description: "Ship one small feature at a time.",
        timezone: user.timezone,
        status: "active",
        created_at: submittedAt,
        user_role: "owner",
        confirmed: 0,
        schedule: { weekdays: [1, 3, 5], dueTime: "20:00", timezone: user.timezone, startDate: "2026-11-26", endDate: null },
      }] } });
      return;
    }
    if (request.method() === "GET" && pathname === "/api/review-inbox") {
      await route.fulfill({ json: { checkIns: [] } });
      return;
    }
    if (request.method() === "GET" && pathname === `/api/goals/${goalId}`) {
      await route.fulfill({ json: { goal: {
        id: goalId,
        owner_id: user.id,
        title: "Build a steady coding habit",
        category: "coding",
        description: "Ship one small feature at a time.",
        timezone: user.timezone,
        status: "active",
        created_at: submittedAt,
        user_role: "owner",
        confirmed: 0,
        ownerName: user.name,
        members: [
          { id: user.id, name: user.name, role: "owner" },
          ...(reviewerRemoved ? [] : [{ id: "reviewer-id", name: "Bob", role: "reviewer" as const }]),
          { id: "replacement-reviewer-id", name: "Carol", role: "reviewer" },
        ],
        checkIns: [latestCheckIn],
        invitations: [],
        schedule: { weekdays: [1, 3, 5], dueTime: "20:00", timezone: user.timezone, startDate: "2026-11-26", endDate: null },
        todaySchedule: { state: "correction_requested", occurrenceId: "occurrence-id", localDate: "2026-11-26" },
      } } });
      return;
    }
    if (request.method() === "DELETE" && pathname === `/api/goals/${goalId}/reviewers/reviewer-id`) {
      replacementReviewerId = JSON.parse(request.postData() || "{}").replacementReviewerId;
      reviewerRemoved = true;
      latestCheckIn = { ...latestCheckIn, reviewer_id: "replacement-reviewer-id" };
      await route.fulfill({ json: { ok: true, reassignedCheckIns: 1 } });
      return;
    }
    if (request.method() === "POST" && pathname === `/api/check-ins/${checkInId}/resubmissions`) {
      postedRequest.contentType = request.headers()["content-type"] || "";
      postedRequest.body = (await request.postDataBuffer()) || undefined;
      latestCheckIn = {
        ...latestCheckIn,
        note: "Updated evidence includes the passing test result.",
        state: "submitted",
        submitted_at: new Date().toISOString(),
        submissions: [...latestCheckIn.submissions, {
          version: 2,
          note: "Updated evidence includes the passing test result.",
          submitted_at: new Date().toISOString(),
          evidenceIds: [],
          reviews: [],
        }],
      };
      await route.fulfill({ status: 201, json: { receipt: true, submissionVersion: 2 } });
      return;
    }
    await route.fulfill({ status: 404, json: { error: "Unexpected test API request." } });
  });

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/today/");
  await expect(page.locator(".account-detail").getByRole("heading", { name: "Build a steady coding habit" })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const progressLink = page.getByRole("link", { name: "View progress history" });
  await progressLink.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#progress-history")).toBeFocused();
  await expect(page.getByText("Please include the test result.")).toBeVisible();
  const bobReviewerRow = page.locator(".reviewer-row").filter({ has: page.locator("#reviewer-replacement-reviewer-id") });
  await page.locator("#reviewer-replacement-reviewer-id").selectOption("replacement-reviewer-id");
  page.on("dialog", dialog => dialog.accept());
  await bobReviewerRow.getByRole("button", { name: "Remove" }).click();
  await expect(page.locator(".account-notice")).toContainText("1 open check-in was moved to Carol");
  await expect(page.locator(".reviewer-row")).toHaveCount(1);
  expect(replacementReviewerId).toBe("replacement-reviewer-id");
  await page.getByRole("button", { name: "Revise and resubmit" }).click();
  await expect(page.getByLabel("Update your progress")).toHaveValue("I added the test but need to show its result.");
  await expect(page.getByLabel("Update your progress")).toBeFocused();
  const accessibility = await new AxeBuilder({ page }).include(".account-detail").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(accessibility.violations).toEqual([]);

  const fileInput = page.getByLabel(/Attach photos/);
  const files = Array.from({ length: 4 }, (_, index) => ({ name: `proof-${index}.png`, mimeType: "image/png", buffer: png }));
  await fileInput.setInputFiles(files);
  await expect(page.locator(".evidence-upload .auth-field-error")).toContainText("Choose no more than three images.");
  await fileInput.setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(".evidence-file")).toContainText("proof.png");

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  }
  await page.getByLabel("Update your progress").fill("Updated evidence includes the passing test result.");
  await page.getByRole("button", { name: "Resubmit for review" }).click();
  await expect(page.locator(".account-notice")).toContainText("Correction submitted. Waiting for review.");
  await expect(page.getByText("Submission 2")).toBeVisible();
  await expect(page.getByText("Updated evidence includes the passing test result.").first()).toBeVisible();
  expect(postedRequest.contentType).toContain("multipart/form-data");
  expect(postedRequest.body?.toString("utf8")).toContain("Updated evidence includes the passing test result.");
  expect(postedRequest.body?.toString("utf8")).toContain("proof.png");
});
