import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("reviewer enables and disables private push reminders on this device", async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_AUTH_ENABLED !== "true", "Requires the authenticated local-export build.");
  const user = {
    id: "reviewer-id", name: "Rae", email: "rae@example.com", emailVerified: true, bio: "", timezone: "Africa/Lagos",
    interests: ["learning"], goalTitle: "Study consistently", onboardingComplete: true, hasAvatar: false,
  };
  await page.addInitScript(() => {
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/browser-test",
      toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/browser-test", keys: { p256dh: "p".repeat(65), auth: "a".repeat(22) } }),
      unsubscribe: async () => true,
    };
    const pushManager = { getSubscription: async () => null, subscribe: async () => subscription };
    const registration = { pushManager };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve(registration), getRegistration: async () => registration, register: async () => registration } });
    Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
    Object.defineProperty(window, "Notification", { configurable: true, value: class NotificationMock { static permission = "default"; static requestPermission = async () => "granted"; } });
  });
  const received: Array<{ method: string; body: string }> = [];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/\/+$/, "");
    if (request.method() === "GET" && pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (request.method() === "GET" && pathname === "/api/goals") return route.fulfill({ json: { goals: [] } });
    if (request.method() === "GET" && pathname === "/api/review-inbox") return route.fulfill({ json: { checkIns: [] } });
    if (request.method() === "GET" && pathname === "/api/integrations/github/config") return route.fulfill({ json: { available: false } });
    if (request.method() === "GET" && pathname === "/api/integrations/github") return route.fulfill({ json: { connection: null } });
    if (request.method() === "GET" && pathname === "/api/notifications/push") return route.fulfill({ json: { enabled: true, publicKey: "BEl62iUYgUivxIkv69yViEuiBIa40iUopHCmU2f9dm8" } });
    if (request.method() === "POST" && pathname === "/api/notifications/push-test") {
      received.push({ method: request.method(), body: request.postData() || "" });
      return route.fulfill({ json: { ok: true } });
    }
    if (["POST", "DELETE"].includes(request.method()) && pathname === "/api/notifications/push-subscriptions") {
      received.push({ method: request.method(), body: request.postData() || "" });
      return route.fulfill({ status: request.method() === "POST" ? 201 : 200, json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected request in this test." } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard/");
  const settings = page.locator(".push-reminder-settings");
  await expect(settings.getByRole("heading", { name: "Reviewer reminders" })).toBeVisible();
  await settings.getByRole("button", { name: "Enable on this device" }).click();
  await expect(settings.getByRole("status")).toContainText("enabled on this device");
  expect(received).toHaveLength(1);
  expect(JSON.parse(received[0].body).subscription.endpoint).toContain("fcm.googleapis.com");
  await settings.getByRole("button", { name: "Send test notification" }).click();
  await expect(settings.getByRole("status")).toContainText("Test notification sent");
  expect(received).toHaveLength(2);
  expect(JSON.parse(received[1].body).endpoint).toContain("fcm.googleapis.com");
  await settings.getByRole("button", { name: "Disable on this device" }).click();
  await expect(settings.getByRole("status")).toContainText("disabled on this device");
  expect(received).toHaveLength(3);
  expect(received[2].method).toBe("DELETE");
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await settings.evaluate(element => element.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
  const accessibility = await new AxeBuilder({ page }).include(".push-reminder-settings").analyze();
  expect(accessibility.violations).toEqual([]);
});
