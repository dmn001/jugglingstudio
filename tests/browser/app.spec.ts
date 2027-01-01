import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { ALL_FORMATS, BufferSource, Input } from "mediabunny";
import { OWN_PATTERN_HEADINGS, UNGROUPED } from "../../src/core/ownPatternGroups";
import { isTrickLine } from "../../src/core/routineWords";
import { playInSimulatedTime } from "./simulatedTime";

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

test("lights no camera button once the camera is moved by hand", async ({ page }) => {
  await openApp(page);
  const lit = () => page.locator('[data-camera][aria-pressed="true"]').evaluateAll(buttons => buttons.map(button => (button as HTMLElement).dataset.camera));
  const press = (view: string) => page.locator(`[data-camera="${view}"]`).dispatchEvent("click");
  const { x, y, width, height } = (await page.locator("#stage canvas").first().boundingBox())!;
  const middle = { x: x + width / 2, y: y + height / 2 };
  const drag = async (by: number) => {
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x + by, middle.y, { steps: 4 });
    await page.mouse.up();
  };
  await press("front");
  await expect.poll(lit).toEqual(["front"]);
  // A click is not a move.
  await drag(0);
  await expectFramesToAdvance(page);
  expect(await lit()).toEqual(["front"]);
  await drag(120);
  await expect.poll(lit).toEqual([]);
  await press("front");
  await expect.poll(lit).toEqual(["front"]);
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.wheel(0, 300);
  await expect.poll(lit).toEqual([]);

  // Back to Side after a drag is the same side as before; pressed again, it is the other one.
  const side = () => page.evaluate(() => Math.sign((window as unknown as { __jugglingStudio: { renderer: { camera: { position: { x: number } } } } }).__jugglingStudio.renderer.camera.position.x));
  await press("side");
  const first = await side();
  await drag(60);
  await expect.poll(lit).toEqual([]);
  await press("side");
  expect(await side()).toBe(first);
  await expect.poll(lit).toEqual(["side"]);
  await press("side");
  expect(await side()).toBe(-first);

  // Orbit goes on orbiting after a drag, so it stays lit.
  await press("orbit");
  await drag(60);
  await expectFramesToAdvance(page);
  expect(await lit()).toEqual(["orbit"]);
});

test("offers the conference audience only in the conference room", async ({ page }) => {
  // The smallest one, which is the lightest to draw.
  await page.addInitScript(() => localStorage.setItem("juggling.crowdDensity", "low"));
  await openApp(page);
  await page.locator('details[data-section="display"]').evaluate(section => { (section as HTMLDetailsElement).open = true; });
  await expect(page.locator("#location")).toBeVisible();
  await expect(page.locator("#crowd-density")).toBeHidden();
  await expect(page.locator('label[for="crowd-density"]')).toBeHidden();
  await page.locator("#location").selectOption("conference-room");
  await expect(page.locator("#crowd-density")).toBeVisible();
  await expect(page.locator('label[for="crowd-density"]')).toBeVisible();
  await page.locator("#location").selectOption("studio");
  await expect(page.locator("#crowd-density")).toBeHidden();
});

test("marks each trick on the routine timeline, and a drag catches on them", async ({ page }) => {
  await openApp(page);
  await page.locator("#routine-select").selectOption("5 club");
  await expect(page.locator("#routine-message")).toContainText("ready at the start");
  const beat = () => page.evaluate(() => (window as unknown as { __jugglingStudio: { clock: { beat: number } } }).__jugglingStudio.clock.beat);
  const ticks = page.locator("#routine-ticks i");
  const lines = (await page.locator("#routine-editor").inputValue()).split("\n");
  // One for every line that is juggled, not the place it opens in.
  await expect(ticks).toHaveCount(lines.filter(isTrickLine).length);
  expect(await ticks.count()).toBeLessThan(lines.length);

  await page.locator("#routine-timeline").scrollIntoViewIfNeeded();
  const bar = (await page.locator("#routine-timeline").boundingBox())!;
  const middle = bar.y + bar.height / 2;
  const at = async (index: number) => { const box = (await ticks.nth(index).boundingBox())!; return box.x + box.width / 2; };
  const third = await at(3);
  await page.mouse.move(bar.x + 8, middle);
  await page.mouse.down();
  await page.mouse.move(third - 1.5, middle, { steps: 6 });
  const starts = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#routine-ticks i")].map(mark => parseFloat(mark.style.left) / 100 * Number(document.querySelector<HTMLInputElement>("#routine-timeline")!.max)));
  expect(await beat()).toBeCloseTo(starts[3], 2);
  await expect(page.locator("#routine-tick-name")).toBeVisible();
  // Between two ticks it goes where it is put.
  await page.mouse.move((await at(4) + await at(5)) / 2, middle, { steps: 6 });
  const between = await beat();
  expect(between).toBeGreaterThan(starts[4] + 0.5);
  expect(between).toBeLessThan(starts[5] - 0.5);
  await page.mouse.up();
  // The arrow keys can still step off a tick.
  await page.locator("#routine-timeline").press("ArrowRight");
  expect(await beat()).toBeGreaterThan(between);
});

test("hovers and clicks a line to jump and play, while leaving an edited script for editing", async ({ page }) => {
  await openApp(page);
  type Studio = { __jugglingStudio: { clock: { beat: number; playing: boolean }; renderer: { schedule: { ballCount: number } } } };
  const state = () => page.evaluate(() => { const { clock, renderer } = (window as unknown as Studio).__jugglingStudio; return { beat: clock.beat, playing: clock.playing, props: renderer.schedule.ballCount }; });
  const lineRow = (line: number) => page.locator("#routine-highlighter > div").nth(line);
  const linePoint = async (line: number) => {
    await page.locator("#routine-editor").scrollIntoViewIfNeeded();
    const box = (await lineRow(line).boundingBox())!;
    return { x: box.x + 20, y: box.y + box.height / 2 };
  };

  await saveNewRoutine(page, "Browser test", "studio\n3 balls\n531\n3");
  await page.locator("#play-routine").click();
  await expect.poll(async () => (await state()).playing).toBe(true);
  await page.locator("#play-pause").click();
  await expect.poll(async () => (await state()).playing).toBe(false);

  // Hovering a line highlights it, and clicking jumps there and starts playing.
  const line2 = await linePoint(2);
  await page.mouse.move(line2.x, line2.y);
  await expect(lineRow(2)).toHaveClass(/is-hovered/);
  await page.mouse.click(line2.x, line2.y);
  await expect.poll(async () => (await state()).playing).toBe(true);
  expect((await state()).beat).toBeGreaterThan(2);

  // A multi-act routine jumps across acts when a line in another act is clicked.
  await page.locator("#routine-editor").fill("studio\n3 balls\n531\n4 balls\n4\n3 balls\n3");
  await page.locator("#play-routine").click();
  await expect.poll(async () => { const { playing, props } = await state(); return playing && props; }).toBe(3);
  const line4 = await linePoint(4);
  await page.mouse.click(line4.x, line4.y);
  await expect.poll(async () => { const { playing, props } = await state(); return playing && props; }).toBe(4);

  // Once the script is edited without rebuilding, hovering does not light lines and clicking only edits.
  await page.locator("#routine-editor").fill("studio\n3 balls\n531\n4 balls\n4\n3 balls\n3\n531");
  await expect.poll(async () => (await state()).playing).toBe(false);
  const stopped = (await state()).beat;
  const editedLine2 = await linePoint(2);
  await page.mouse.move(editedLine2.x, editedLine2.y);
  await expect(lineRow(2)).not.toHaveClass(/is-hovered/);
  await page.mouse.click(editedLine2.x, editedLine2.y);
  await page.waitForTimeout(300);
  expect(await state()).toMatchObject({ beat: stopped, playing: false });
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

test("zooms out an orbiting camera far enough to keep an 8-up 360 in frame", async ({ page }) => {
  await playInSimulatedTime(page);
  await page.goto("/");
  await page.waitForFunction(() => "__jugglingStudio" in window);
  await page.locator("#routine-select").selectOption("");
  await page.locator("#routine-editor").fill("club\n8\ncamera orbit\n8 up 360 conference room\ncamera wide smooth\n8");
  const result = await page.evaluate(async () => {
    const { renderer, clock } = (window as unknown as { __jugglingStudio: {
      renderer: {
        drawFrame?: () => void;
        onCollision?: (a: number, b: number) => void;
        balls: import("three").Object3D[];
        camera: import("three").Camera;
        controls: { target: import("three").Vector3 };
        getCameraView: () => string;
      };
      clock: { beat: number; playing: boolean };
    } }).__jugglingStudio;
    const wait = () => new Promise(done => setTimeout(done, 20));
    const message = document.querySelector("#routine-message")!;
    document.querySelector<HTMLButtonElement>("#play-routine")!.click();
    while (!clock.playing || !/Playing/.test(message.textContent!)) await wait();
    let fault: string | undefined;
    let maxOrbitDist = 0;
    const orbitAzimuths: number[] = [];
    const orig = renderer.onCollision;
    renderer.onCollision = (a, b) => { fault ??= `collision ${a},${b} at beat ${clock.beat.toFixed(2)}`; orig?.(a, b); };
    renderer.drawFrame = () => {
      if (!clock.playing || clock.beat < 0.5) return;
      renderer.camera.updateMatrixWorld();
      const offset = renderer.camera.position.clone().sub(renderer.controls.target);
      if (renderer.getCameraView() === "orbit") {
        maxOrbitDist = Math.max(maxOrbitDist, offset.length());
        orbitAzimuths.push(Math.atan2(offset.x, offset.z));
      }
      renderer.balls.forEach((ball, id) => {
        if (!ball.visible) return;
        const { x, y } = ball.position.clone().project(renderer.camera);
        if (Math.max(Math.abs(x), Math.abs(y)) > 1) {
          fault ??= `prop ${id} left the picture at beat ${clock.beat.toFixed(2)} (x=${x.toFixed(2)}, y=${y.toFixed(2)})`;
        }
      });
    };
    document.documentElement.dataset.fast = "yes";
    while (clock.playing && fault === undefined) await wait();
    delete document.documentElement.dataset.fast;
    delete renderer.drawFrame;
    renderer.onCollision = orig;
    const orbitTurned = orbitAzimuths.length > 2
      ? Math.abs(orbitAzimuths[orbitAzimuths.length - 1] - orbitAzimuths[0])
      : 0;
    return { fault, maxOrbitDist, orbitTurned };
  });
  expect(result.fault).toBeUndefined();
  expect(result.maxOrbitDist).toBeGreaterThan(11);
  expect(result.orbitTurned).toBeGreaterThan(0.1);
});

test("films from the side a turn line's camera names, once the juggler has turned", async ({ page }) => {
  await playInSimulatedTime(page);
  await page.goto("/");
  await page.waitForFunction(() => "__jugglingStudio" in window);
  await page.locator("#routine-select").selectOption("");
  await page.locator("#routine-editor").fill([
    "3 clubs", "3", "360, camera three-quarter left", "3", "180, camera three-quarter right", "3", "360, camera front", "3", "3 up 180, camera behind left", "3",
  ].join("\n"));
  const angles = await page.evaluate(async () => {
    const { renderer, clock } = (window as unknown as { __jugglingStudio: {
      renderer: {
        drawFrame?: () => void;
        camera: import("three").Camera;
        controls: { target: import("three").Vector3 };
        juggler: { group: import("three").Object3D };
      };
      clock: { beat: number; playing: boolean };
    } }).__jugglingStudio;
    const wait = () => new Promise(done => setTimeout(done, 20));
    const message = document.querySelector("#routine-message")!;
    document.querySelector<HTMLButtonElement>("#play-routine")!.click();
    while (!clock.playing || !/Playing/.test(message.textContent!)) await wait();
    // The camera's side of the juggler, in degrees to the right of the way they face, on every frame they stand still.
    const seen: number[] = [];
    let facing = renderer.juggler.group.rotation.y;
    renderer.drawFrame = () => {
      if (!clock.playing) return;
      const still = Math.abs(renderer.juggler.group.rotation.y - facing) < 1e-6;
      facing = renderer.juggler.group.rotation.y;
      const { x, z } = renderer.camera.position.clone().sub(renderer.controls.target);
      const side = Math.round((Math.atan2(x, z) - facing) * 180 / Math.PI);
      if (still) seen.push(((side + 180) % 360 + 360) % 360 - 180);
    };
    document.documentElement.dataset.fast = "yes";
    while (clock.playing) await wait();
    delete document.documentElement.dataset.fast;
    delete renderer.drawFrame;
    // Each side held for half a second or more, in order.
    const held: number[] = [];
    for (let i = 30; i < seen.length; i++) {
      if (seen.slice(i - 30, i).every(side => side === seen[i]) && held.at(-1) !== seen[i]) held.push(seen[i]);
    }
    return held;
  });
  expect(angles).toEqual([0, -40, 40, 0, -145]);
});

test("opens and shares a built-in routine by a short link", async ({ page }) => {
  // What the clipboard would be given.
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async text => { document.documentElement.dataset.copied = text; };
  });
  const copied = () => page.evaluate(() => document.documentElement.dataset.copied);
  await page.goto("/");
  await expectFramesToAdvance(page);
  await page.locator("#routine-select").selectOption("");
  await page.locator("#routine-editor").fill("3 balls\n441");
  await page.goto("/?routine=7-club-world-tour");
  await expect(page.locator("#routine-message")).toHaveText('Playing "7 club world tour" from the link.');
  await expect(page.locator("#routine-select")).toHaveValue("7 club world tour");
  await expect(page.locator("#routine-editor")).toHaveValue(/^lawn\n7 club\n/);
  await expectFramesToAdvance(page);
  await expect(page).toHaveURL(/\/\?routine=7-club-world-tour$/);
  await expect(page).toHaveTitle("7 club world tour | Juggling Studio");

  await page.locator("#routine-share").dispatchEvent("click");
  await expect.poll(copied).toMatch(/\/\?routine=7-club-world-tour$/);
  // A setting that was changed, or a script that was, needs the whole link.
  await page.locator("#movement").evaluate((select: HTMLSelectElement) => {
    select.value = "stroll";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator("#routine-share").dispatchEvent("click");
  await expect.poll(copied).toMatch(/#r=lawn~7_club~.*&movement=stroll/);

  // Opening the link kept the visitor's own draft.
  await page.goto("/");
  await expect(page.locator("#routine-editor")).toHaveValue("3 balls\n441");

  await page.goto("/?routine=no-such-routine");
  await expect(page.locator("#routine-message")).toContainText("is not on the site");
  await expectFramesToAdvance(page);
});

test("opens The Big Picture from overhead, and other patterns from the front", async ({ page }) => {
  // How steeply the camera looks down: 1 is straight down, 0 is level.
  const steepness = () => page.evaluate(() => {
    const { camera, controls } = (window as unknown as { __jugglingStudio: { renderer: {
      camera: import("three").PerspectiveCamera; controls: { target: import("three").Vector3 } } } }).__jugglingStudio.renderer;
    return camera.position.clone().sub(controls.target).normalize().y;
  });
  await page.goto("/?jlab=36e764be81b37ce7");
  await expect(page.locator("#routine-phase")).toHaveText("The Big Picture · 100 performers");
  await expect.poll(steepness).toBeGreaterThan(0.99);
  await page.keyboard.press("3");
  await expect.poll(steepness).toBeLessThan(0.5);
  await page.goto("/?jlab=69555934d32c71b7");
  await expect(page.locator("#routine-phase")).toHaveText("Pyramid Scheme · 12 performers");
  // A link from before patterns went by name opens the same one, and turns into the new kind.
  await expect(page).toHaveURL(/\/\?jlab=pyramid-scheme&/);
  await expect.poll(steepness).toBeLessThan(0.5);
});

test("looks straight ahead in a group pattern's POV, through the eyes of the juggler clicked on", async ({ page }) => {
  await page.goto("/?jlab=group-project");
  await expect(page.locator("#routine-phase")).toHaveText("Group Project · 5 performers");
  /** Whose rig POV has, how many degrees it looks to the side of their body, and where their chest is on the page. */
  const look = (who: number) => page.evaluate(who => {
    const { renderer } = (window as unknown as { __jugglingStudio: { renderer: {
      camera: import("three").PerspectiveCamera; renderer: import("three").WebGLRenderer;
      imported: import("../../src/scene/ImportedPerformance").ImportedPerformance } } }).__jugglingStudio;
    const { camera, imported } = renderer, body = imported.viewer.group;
    const ahead = camera.position.clone().set(0, 0, 1).applyQuaternion(body.quaternion);
    const facing = camera.getWorldDirection(camera.position.clone()).setY(0);
    const chest = imported.jugglers[who].group.getWorldPosition(camera.position.clone());
    chest.y += 1.2;
    chest.project(camera);
    const canvas = renderer.renderer.domElement.getBoundingClientRect();
    return { viewed: imported.jugglers.indexOf(imported.viewer), aside: facing.angleTo(ahead) * 180 / Math.PI,
      x: canvas.left + (chest.x + 1) / 2 * canvas.width, y: canvas.top + (1 - chest.y) / 2 * canvas.height };
  }, who);
  await page.keyboard.press("7");
  await expect.poll(async () => (await look(0)).aside).toBeLessThan(1);
  await page.keyboard.press("1");
  await expect.poll(async () => (await look(0)).aside).toBeGreaterThan(1);
  const { x, y } = await look(2);
  await page.mouse.click(x, y);
  await expect.poll(async () => (await look(2)).viewed).toBe(2);
  await page.keyboard.press("7");
  await expect.poll(async () => (await look(2)).aside).toBeLessThan(1);
});

test("groups the app's own patterns under headings that Next and Previous step over", async ({ page }) => {
  await page.goto("/");
  await page.locator("#jlab-library > summary").click();
  const list = page.locator("#jlab-pattern");
  await page.locator("#jlab-collection").selectOption("Dave's Remastered Collection");
  await expect(list.locator("option").first()).toHaveText("- - - Landmarks - - -");
  const headings = list.locator("option.separator");
  await expect(headings).toHaveText(OWN_PATTERN_HEADINGS.filter(heading => heading !== UNGROUPED).map(heading => `- - - ${heading} - - -`));
  expect(await headings.evaluateAll(all => all.every(option => (option as HTMLOptionElement).disabled))).toBe(true);
  const chosen = () => list.evaluate((select: HTMLSelectElement) => select.selectedOptions[0].text.split(" · ")[0]);
  await list.selectOption({ label: "The Leaning Tower of Pizzas" });
  await page.locator("#jlab-next").click();
  await expect.poll(chosen).toBe("A Piece of Cake");
  await page.locator("#jlab-prev").click();
  await expect.poll(chosen).toBe("The Leaning Tower of Pizzas");
  // A search keeps only the headings that still have something under them.
  await page.locator("#jlab-search").fill("stairway");
  await expect(headings).toHaveText(["- - - Towers and stacks - - -"]);
});

test("names a pattern in its link and in the page's title, until another is played", async ({ page }) => {
  await page.goto("/?jlab=herding-cats");
  await expect(page).toHaveTitle("Herding Cats | Juggling Studio");
  await expect(page).toHaveURL(/\/\?jlab=herding-cats&location=\w+$/);
  await page.locator("#pattern-form button[type=submit]").evaluate((button: HTMLButtonElement) => button.click());
  await expect(page).toHaveTitle(/^Juggling Studio - /);
  await expect(page).toHaveURL(/\?pattern=/);
});

test("keeps the location in a Juggling Lab pattern's link", async ({ page }) => {
  await page.goto("/?jlab=7dfa7a76a39d2629&location=beach");
  await expect(page.locator("#location")).toHaveValue("beach");
  await expect(page.locator("#jlab-pattern")).toHaveValue("7dfa7a76a39d2629");
  // The address follows the stage a moment later, which is when it used to lose the location.
  await page.locator("#location").evaluate((select: HTMLSelectElement) => {
    select.value = "rooftop";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page).toHaveURL(/\/\?jlab=7dfa7a76a39d2629&location=rooftop$/);
  await page.reload();
  await expect(page.locator("#location")).toHaveValue("rooftop");
});

test("tells a phone that is too slow, once for a pattern", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 800 }, isMobile: true, hasTouch: true });
  await context.route("**/api/**", route => route.fulfill({ status: 404, json: {} }));
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem("juggling.phoneNoteClosed", "1");
    localStorage.setItem("juggling.location", "studio");
    // Ten frames a second, with the page kept busy enough not to build the other locations.
    window.requestAnimationFrame = callback => window.setTimeout(() => callback(performance.now()), 100);
    setInterval(() => window.dispatchEvent(new Event("pointerdown")), 1000);
  });
  await page.goto("/");
  const note = page.locator("#slow-phone-note");
  await expect(note).toBeVisible();
  await page.locator("#slow-phone-note-close").click();
  await expect(note).toBeHidden();
  await page.waitForTimeout(5000);
  await expect(note).toBeHidden();
  await context.close();
});

test("shows the phone note on the first visit and every fifth session after", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 800 }, isMobile: true, hasTouch: true });
  await context.route("**/api/**", route => route.fulfill({ status: 404, json: {} }));
  /** Opens the page in a tab of its own, which is a new session, and returns it with whether the note shows. */
  const visit = async () => {
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("#beat")).not.toBeEmpty();
    return { page, shown: await page.locator("#phone-note").isVisible() };
  };
  const first = await visit();
  expect(first.shown).toBe(true);
  await first.page.locator("#phone-note-close").click();
  await first.page.reload();
  await expect(first.page.locator("#phone-note")).toBeHidden();
  await first.page.close();
  const shown: boolean[] = [];
  for (let session = 1; session <= 5; session++) {
    const { page, shown: showing } = await visit();
    shown.push(showing);
    await page.close();
  }
  expect(shown).toEqual([false, false, false, false, true]);
  await context.close();
});
