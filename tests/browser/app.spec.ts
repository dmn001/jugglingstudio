import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";

let pageErrors: string[];

test.beforeEach(async ({ context }) => {
  pageErrors = [];
  context.on("weberror", error => pageErrors.push(error.error().message));
  // Never the real AI.
  await context.route("**/api/**", route => route.fulfill({ status: 404, json: {} }));
});

test.afterEach(() => expect(pageErrors).toEqual([]));

async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expectFramesToAdvance(page);
}

async function expectFramesToAdvance(page: Page): Promise<void> {
  const beat = await page.locator("#beat").textContent();
  await expect(page.locator("#beat")).not.toHaveText(beat!);
}

/** Types a script and saves it, answering the box that asks for its name. */
async function saveNewRoutine(page: Page, name: string, script: string): Promise<void> {
  await page.locator("#routine-select").selectOption("");
  await page.locator("#routine-editor").fill(script);
  await page.locator("#save-routine").click();
  await page.locator("#rename-input").fill(name);
  await page.locator("#rename-confirm").click();
}

const storedNames = (page: Page) => page.evaluate(() =>
  Object.keys(JSON.parse(localStorage.getItem("juggling.routines") ?? "{}")).sort());

test("saves a routine, reloads it and plays it", async ({ page }) => {
  await openApp(page);
  await saveNewRoutine(page, "Browser test", "3 balls");
  await expect(page.locator("#message")).toHaveText('Routine "Browser test" saved.');
  await page.reload();
  await expect(page.locator("#routine-select")).toHaveValue("Browser test");
  await expect(page.locator("#routine-editor")).toHaveValue("3 balls");

  await page.locator("#play-routine").click();
  await expect(page.locator("#routine-message")).toContainText("Playing routine");
  await expectFramesToAdvance(page);
});

test("keeps a saved routine whose name a built-in one has taken", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => localStorage.setItem("juggling.routines", JSON.stringify({ "9 club": { name: "9 club", script: "3 balls\n531" } })));
  await page.reload();
  await expectFramesToAdvance(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("juggling.routines")!)["9 club copy"]?.script)).toBe("3 balls\n531");
  expect(await storedNames(page)).toEqual(["9 club copy"]);
});

test("opens a built-in routine from the front, and leaves the view alone otherwise", async ({ page }) => {
  await openApp(page);
  const pressed = (view: string) => expect(page.locator(`[data-camera="${view}"]`)).toHaveAttribute("aria-pressed", "true");
  const press = (view: string) => page.locator(`[data-camera="${view}"]`).dispatchEvent("click");
  await saveNewRoutine(page, "Browser test", "3 balls");
  await press("side");
  await page.locator("#routine-select").selectOption("5 club");
  await pressed("front");

  // A view picked for it is kept when it is played, and by a routine of one's own.
  await press("side");
  await page.locator("#play-routine").click();
  await expect(page.locator("#routine-message")).toContainText("Playing routine");
  await pressed("side");
  await page.locator("#routine-select").selectOption("Browser test");
  await pressed("side");
});

test("exports a routine as a video", async ({ page }) => {
  test.skip(Boolean(process.env.CI), "Takes minutes without a graphics card, so it runs on a PC only.");
  await openApp(page);
  await page.locator("#routine-editor").fill("3 balls");
  // Smaller than the app offers, to be quick.
  await page.locator("#export-resolution").evaluate((select: HTMLSelectElement) => {
    select.add(new Option("test", "320", true, true));
  });
  const downloading = page.waitForEvent("download");
  await page.locator("#export-video").evaluate((button: HTMLButtonElement) => button.click());
  const file = await readFile(await (await downloading).path());
  await expect(page.locator("#message")).toContainText(/^Exported \d+ frames - 320x180/);
  const frames = Number((await page.locator("#message").textContent())!.match(/\d+/)![0]);

  const video = await new Input({ formats: ALL_FORMATS, source: new BufferSource(file) }).getPrimaryVideoTrack();
  expect(video).not.toBeNull();
  expect((await video!.computePacketStats()).packetCount).toBe(frames);
  expect(await video!.computeDuration()).toBeCloseTo(frames / 60, 1);
  await expectStageToPlay(page);
});

/** After an export the stage is parked at the start, ready to play. */
async function expectStageToPlay(page: Page): Promise<void> {
  await page.locator("#play-routine").evaluate((button: HTMLButtonElement) => button.click());
  await expectFramesToAdvance(page);
}

test("keeps the routines that two open tabs save", async ({ context }) => {
  const first = await context.newPage(), second = await context.newPage();
  await openApp(first);
  await second.goto("/");
  await saveNewRoutine(first, "From the first", "3 balls\n3");
  await saveNewRoutine(second, "From the second", "3 balls\n441");
  await saveNewRoutine(first, "First again", "3 balls\n531");
  expect(await storedNames(first)).toEqual(["First again", "From the first", "From the second"]);
  await expect(second.locator('#routine-select option[value="First again"]')).toBeAttached();
});

test("says so when the browser will not store a routine", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await saveNewRoutine(page, "Not stored", "3 balls\n3");
  await expect(page.locator("#message")).toContainText("could not store the change");
  await expect(page.locator("#message")).toHaveClass(/error/);
});

test("does not keep an AI script that never builds", async ({ page }) => {
  await openApp(page);
  let asked = 0;
  await page.route("**/api/generate-routine", route => {
    asked += 1;
    return route.fulfill({ json: { script: "3 balls\nzzzz nonsense" } });
  });
  await expect(page.locator("#ai-routine-prompt")).toBeHidden();
  await page.getByText("AI routine prompt", { exact: true }).click();
  await page.locator("#ai-routine-prompt").fill("anything");
  await page.locator("#ai-routine-generate").evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.locator("#ai-routine-status")).toContainText("still has a mistake");
  expect(asked).toBe(3);
  expect(await page.evaluate(() => localStorage.getItem("juggling.aiRoutineCache"))).toBeNull();
});

test("carries on after a frame that fails, and says what happened", async ({ page }) => {
  await openApp(page);
  await page.locator("#beat").evaluate(beat => {
    Object.defineProperty(beat, "textContent", { configurable: true, set() { throw new Error("test failure"); } });
  });
  await expect(page.locator("#message")).toContainText("Something went wrong while drawing: test failure");
  await page.locator("#beat").evaluate(beat => { delete (beat as { textContent?: unknown }).textContent; });
  await expectFramesToAdvance(page);
});

test("shows a loading screen until the app takes over, even when the app is ready at once", async ({ page }) => {
  // Notes whether the browser had a frame to draw the loading screen in before the app replaced it.
  await page.addInitScript(() => {
    let frames: number | undefined;
    const count = () => { frames!++; requestAnimationFrame(count); };
    new MutationObserver((_changes, observer) => {
      if (frames === undefined && document.querySelector(".loading")) {
        frames = 0;
        requestAnimationFrame(count);
      }
      if (!document.querySelector(".app-shell")) return;
      observer.disconnect();
      document.documentElement.dataset.loadingShown = String(Boolean(frames));
    }).observe(document, { childList: true, subtree: true });
  });
  await openApp(page);
  await expect(page.locator("html")).toHaveAttribute("data-loading-shown", "true");
  await expect(page.locator(".loading")).toHaveCount(0);
});

test("tries again when its script is missing just after an update", async ({ page }) => {
  let asked = 0;
  // The site answers for a missing file with the page itself.
  await page.route("**/src/main.ts*", route => ++asked === 1
    ? route.fulfill({ contentType: "text/html", body: "<!doctype html>" })
    : route.continue());
  await openApp(page);
  expect(asked).toBe(2);
  expect(await page.evaluate(() => sessionStorage.getItem("juggling.loadRetries"))).toBeNull();
});

test("says so when its script stays missing", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("juggling.loadRetries", "4"));
  await page.route("**/src/main.ts*", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/");
  await expect(page.locator("#app")).toHaveText(/could not load/);
});

test("keeps running when a script that is not its own is blocked", async ({ page }) => {
  // Cloudflare adds its visitor counter to the page, and ad blockers stop it.
  const counter = "https://static.cloudflareinsights.com/beacon.min.js";
  let blocked = 0, opened = 0;
  await page.route(counter, route => { blocked++; return route.abort(); });
  page.on("request", request => { if (request.isNavigationRequest()) opened++; });
  await page.route("http://127.0.0.1:5191/", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace("</body>", `<script type="module" src="${counter}"></script></body>`) });
  });
  await openApp(page);
  // Longer than the first retry waits.
  await page.waitForTimeout(1500);
  await expectFramesToAdvance(page);
  expect(blocked).toBe(1);
  expect(opened).toBe(1);
});

test("draws each colour of line on the gym floor in front of the one below it", async ({ page }) => {
  // Where two colours cross at one depth, the lower one flickers through the upper as the camera moves.
  await page.goto("/?location=sports-hall");
  await expectFramesToAdvance(page);
  const steps = await page.evaluate(() => {
    const { renderer } = (window as unknown as { __jugglingStudio: { renderer: { environmentGroup: import("three").Group } } }).__jugglingStudio;
    const found = new Map<string, number>();
    renderer.environmentGroup.traverse(object => {
      const mesh = object as import("three").Mesh;
      const material = mesh.material as import("three").MeshStandardMaterial | undefined;
      if (!mesh.isMesh || !material?.polygonOffset || !material.isMeshStandardMaterial) return;
      mesh.geometry.computeBoundingBox();
      // Flat on the floor.
      if (mesh.geometry.boundingBox!.max.y < 0.01) found.set(material.color.getHexString(), material.polygonOffsetFactor);
    });
    return [...found.values()];
  });
  expect(steps).toHaveLength(4);
  expect(new Set(steps).size).toBe(4);
});
