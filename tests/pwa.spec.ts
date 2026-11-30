import { expect, test } from "@playwright/test";

test("PWA metadata, icons, app shell and offline fallback are available", async ({ page, request }) => {
  const manifestResponse = await request.get("/manifest.webmanifest");
  expect(manifestResponse.ok()).toBeTruthy();
  const manifest = await manifestResponse.json();
  expect(manifest.name).toContain("Nudge");
  expect(manifest.start_url).toBe("/dashboard/");
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(["192x192", "512x512"]);

  for (const size of [192, 512]) {
    const icon = await request.get(`/icons/nudge-${size}.png`);
    expect(icon.ok()).toBeTruthy();
    expect(icon.headers()["content-type"]).toContain("image/png");
  }

  const worker = await request.get("/sw.js");
  expect(worker.ok()).toBeTruthy();
  expect(await worker.text()).toContain('url.pathname.startsWith("/api/")');
  expect(await worker.text()).toContain('url.pathname.startsWith("/admin/")');

  await page.goto("/dashboard/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect(page.getByText("YOUR ACCOUNTABILITY DASHBOARD")).toBeVisible();
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByText("YOUR ACCOUNTABILITY DASHBOARD")).toBeVisible();

  const apiResult = await page.evaluate(async () => {
    try {
      const response = await fetch("/api/private-check/");
      return `response:${response.status}`;
    } catch {
      return "network-failure";
    }
  });
  expect(apiResult).toBe("network-failure");

  const adminPage = await page.context().newPage();
  await expect(adminPage.goto("/admin/")).rejects.toThrow();
  await page.context().setOffline(false);
  await adminPage.route("**/api/admin/overview", route => route.fulfill({ status: 401, json: { error: "Please sign in to continue." } }));
  await adminPage.goto("/admin/");
  await expect(adminPage.getByRole("heading", { name: "Sign in to Nudge Admin" })).toBeVisible();
  await adminPage.close();

  await page.goto("/offline.html");
  await expect(page.getByRole("heading", { name: "Your next step can wait for a connection." })).toBeVisible();
  await expect(page.getByText(/Nothing submitted offline is marked received or verified/)).toBeVisible();
});
