import { expect, test } from "../browser-fixtures";

const lab = "**/data/bounder-fleet-evidence.v1.json";
const fault = "continuity-lease-expiry";
for (const view of ["3D", "text"]) {
  const url = `/simulator.html?resilience=${fault}${view === "text" ? "&webgl=off" : ""}`;
  test.describe(view, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      if (view === "text") await page.setViewportSize({ width: 390, height: 844 });
    });

    for (const override of [false, true]) {
      test(`a delayed fault link ${override ? "retains the visitor's selection" : "never borrows a permission on failure"}`, async ({ page }) => {
        test.setTimeout(90_000);
        const gate = Promise.withResolvers();
        await page.route(lab, async (route) => {
          await gate.promise;
          return override ? route.continue() : route.fulfill({ status: 503 });
        });
        const code = page.locator(".decision-code");
        const choose = page.getByRole("button", { name: "Civilian buffer" });
        try {
          await page.goto(url, { waitUntil: "domcontentloaded" });
          await expect(code).toHaveText("fault_pending", { timeout: 25_000 });
          await expect(page.locator(".status-phase")).toHaveText("Loading fault evidence");
          await expect(page.locator("[data-action=play]")).toBeDisabled();
          await expect(page.locator("[data-scene-announcer]")).toContainText("Waiting for the recorded");
          await expect(page.locator("[data-scenario][aria-pressed=true]")).toHaveCount(0);
          if (override) await choose.click();
        } finally {
          gate.resolve();
        }
        if (override) {
          await expect(page.locator(".simulator-stage")).toHaveAttribute("data-fleet-ready", "true");
          await expect(page.locator("#fault-replay")).not.toHaveAttribute("open", /.*/);
        } else {
          await expect(code).toHaveText("fault_unavailable");
          await expect(page.locator("[data-scene-explanation]")).toContainText("No replay is available");
          await expect(page.locator("[data-receipt=subject]")).toHaveText("Unavailable");
          await expect(page.locator(".rule-stack li.is-pass")).toHaveCount(0);
          expect(new URL(page.url()).searchParams.get("resilience")).toBe(fault);
          await choose.focus();
          await page.keyboard.press("Enter");
        }
        await expect(code).toHaveText("civilian_proximity");
        expect(new URL(page.url()).searchParams.has("resilience")).toBe(false);
        if (view === "3D") await expect(page.locator("[data-action=play]")).toBeEnabled();
      });
    }

    test("fault replay shows laboratory events without attributing them to the pilot", async ({ page }) => {
      await page.goto(url);
      const status = page.locator('[data-resilience="checkpoint-status"]');
      const code = page.locator('[data-resilience="checkpoint-code"]');
      await expect(page.locator(".decision-code")).toHaveText("ready", { timeout: 20_000 });
      await expect(status).toHaveText("Ready");
      await expect(page.locator(".fleet-node")).toHaveCount(100);
      await expect(page.locator(".rule-stack li.is-pass")).toHaveCount(0);
      await expect(page.locator(".adapter-output")).toHaveText("Not recorded in timeline");
      await expect(page.locator('[data-receipt="subject"]')).toHaveText("bounder-echo · Fleet laboratory");
      await page.locator("[data-resilience-action=step]").click();
      await expect(code).toHaveText("policy_active");
      await page.locator("[data-resilience-scrubber]").fill("1350");
      await expect(code).toHaveText("continuity_lease_expired");
      await expect(page.locator(".adapter-output")).toHaveText("Not recorded in timeline");
      await expect(page.locator("[data-scene-explanation]")).toContainText("Not recorded in timeline");
      await expect(page.locator(".fleet-node.is-affected, .fleet-node[aria-label*='affected by selected fault']")).toHaveCount(0);
      await page.locator("[data-resilience-action=reset]").click();
      await expect(status).toHaveText("Ready");
      await expect(code).toHaveText("None");
    });
  });
}

test("the guided tour follows the laboratory counts if the pilot is unavailable", async ({ page }) => {
  await page.route("**/data/bounder-staging-pilot.v1.json", (route) => route.fulfill({ status: 503 }));
  await page.goto("/simulator.html?tour=1&step=fleet-projection");
  await expect(page.locator("[data-tour=proof]")).toContainText("16 Guardians", { timeout: 20_000 });
  await expect(page.locator("[data-tour=proof]")).toContainText("Recorded Fleet laboratory");
  await expect(page.locator(".fleet-node")).toHaveCount(16);
  await expect(page.locator("[data-fleet-source]")).toContainText("pilot unavailable");
});

test("an ordinary receipt draws and idles while Fleet remains pending", async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const gate = Promise.withResolvers();
  await page.route(lab, async (route) => { await gate.promise; await route.continue(); });
  const stage = page.locator(".simulator-stage");
  try {
    await page.goto("/simulator.html?scenario=civilian", { waitUntil: "domcontentloaded" });
    await expect(stage).toHaveAttribute("data-receipts-ready", "true", { timeout: 25_000 });
    await expect(stage).toHaveAttribute("data-render-frames", /^[1-9]\d*$/, { timeout: 25_000 });
    await expect(stage).toHaveAttribute("data-animation-state", "idle");
    await expect(page.locator("[data-action=play]")).toBeEnabled();
    await expect(page.locator("[data-action=fleet]")).toBeDisabled();
    await expect(page.locator(".decision-code")).toHaveText("civilian_proximity");
  } finally {
    gate.resolve();
  }
  await expect(stage).toHaveAttribute("data-fleet-ready", "true");
  await expect(page.locator("[data-action=fleet]")).toBeEnabled();
});

test("a text link fetches no 3D scene or Three.js modules", async ({ page }) => {
  const requests = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.includes("/vendor/three/") || path.endsWith("/simulator/controller.js")) requests.push(path);
  });
  await page.goto("/simulator.html?webgl=off&scenario=civilian");
  await expect(page.locator(".decision-code")).toHaveText("civilian_proximity");
  expect(requests).toEqual([]);
});

test("an unknown fault survives Fleet toggles and renderer recovery until a scenario is chosen", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/simulator.html?resilience=unknown");
  const code = page.locator(".decision-code");
  await expect(code).toHaveText("fault_unavailable", { timeout: 25_000 });
  await page.locator("[data-action=fleet]").click();
  const parameters = new URL(page.url()).searchParams;
  expect(parameters.get("resilience")).toBe("unknown");
  expect(parameters.has("scenario")).toBe(false);
  const canvas = page.locator(".simulator-stage canvas");
  await canvas.dispatchEvent("webglcontextlost");
  await expect(code).toHaveText("renderer_unavailable");
  await canvas.dispatchEvent("webglcontextrestored");
  await expect(code).toHaveText("fault_unavailable");
  await expect(page.locator("[data-action=play]")).toBeDisabled();
  await page.locator('[data-scenario="civilian"]').click();
  await expect(code).toHaveText("civilian_proximity");
  expect(new URL(page.url()).searchParams.has("resilience")).toBe(false);
});
