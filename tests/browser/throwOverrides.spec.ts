import { expect, test, type Page } from "@playwright/test";
import { playInSimulatedTime } from "./simulatedTime";

const LINE = "645 (6 normal single, 5 backcross)";
const tiles = (page: Page) => page.locator("#throw-overrides-input");

async function run(page: Page, pattern: string): Promise<void> {
  await page.locator("#pattern").fill(pattern);
  await page.locator("#pattern").press("Enter");
  await expect(page.locator("#message")).toHaveClass(/success/);
}

async function openApp(page: Page): Promise<void> {
  await playInSimulatedTime(page);
  await page.goto("/?pattern=3&prop=club");
  const beat = await page.locator("#beat").textContent();
  await expect(page.locator("#beat")).not.toHaveText(beat!);
}

/**
 * Plays on by this many beats in simulated time and without drawing, as without a graphics card a few beats
 * take a minute. Stops early if the run ends in an error, such as a drop, and gives back what it says: the app
 * picks the props up and carries on, so the message is soon gone.
 */
const playOn = (page: Page, beats: number) => page.evaluate(async beats => {
  const { renderer, clock } = (window as unknown as { __jugglingStudio: {
    renderer: { drawFrame?: () => void }; clock: { beat: number };
  } }).__jugglingStudio;
  const until = clock.beat + beats;
  const message = document.querySelector("#message")!;
  renderer.drawFrame = () => {};
  document.documentElement.dataset.fast = "yes";
  while (clock.beat < until && !message.classList.contains("error")) await new Promise(requestAnimationFrame);
  delete document.documentElement.dataset.fast;
  delete renderer.drawFrame;
  return message.classList.contains("error") ? message.textContent : undefined;
}, beats);

/** The style of each throw in the first 20 beats of the run on the stage. */
const openingStyles = (page: Page) => page.evaluate(async () => {
  const { JugglingRenderer } = await import(/* @vite-ignore */ `${location.origin}/src/scene/JugglingRenderer.ts`);
  const stage = await new Promise<{ schedule: { events: { beat: number; style?: string }[] } }>(resolve => {
    const render = JugglingRenderer.prototype.render;
    JugglingRenderer.prototype.render = function (...args: unknown[]) {
      JugglingRenderer.prototype.render = render;
      resolve(this);
      return render.apply(this, args);
    };
  });
  return [...new Set(stage.schedule.events.filter(event => event.beat >= 2 && event.beat < 20).map(event => event.style))];
});

test("keeps throw settings when the prop, spins or movement change", async ({ page }) => {
  await openApp(page);
  await run(page, LINE);
  for (const [control, value] of [["#prop-type", "ball"], ["#prop-type", "club"], ["#club-spin", "2"], ["#movement", "adjust"]]) {
    await page.locator(control).selectOption(value);
    await expect(tiles(page), `${control} ${value}`).toHaveText(LINE);
  }
  // Importing settings reloads the pattern too.
  await page.locator("#import-tempos").setInputFiles({ name: "tempos.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator("#message")).toHaveText(/pattern|imported/);
  await expect(tiles(page)).toHaveText(LINE);
});

test("offers a column only to a throw that stays in its hand, and reads the older names in a link", async ({ page }) => {
  await page.goto("/?pattern=867+(8+outside,+7+outside)&prop=club");
  await expect(tiles(page)).toHaveText("867 (8 column, 7 reverse)");
  const paths = page.locator("#throw-popover").getByRole("group", { name: "Throw path" }).getByRole("button");
  await page.locator(".throw-tile").nth(0).click();
  await expect(paths).toHaveText(["Auto", "Normal", "Reverse", "Column"]);
  // The box can lie over the other throws.
  await page.keyboard.press("Escape");
  await page.locator(".throw-tile").nth(2).click();
  await expect(paths).toHaveText(["Auto", "Normal", "Reverse"]);
});

test("keeps throw settings through Split and Unsplit", async ({ page }) => {
  await openApp(page);
  await run(page, "744 (#2 backcross)");
  await page.locator(".throw-tile-split").click();
  await expect(tiles(page)).toHaveText("744744 (#2 backcross, #5 backcross)");
  await page.locator(".throw-tile-split").click();
  await expect(tiles(page)).toHaveText("744 (#2 backcross)");
});

test("saves every pattern of a chain, and takes up patterns saved in another tab", async ({ page, context }) => {
  await openApp(page);
  const other = await context.newPage();
  await openApp(other);
  await run(page, "5, 645");
  await page.locator("#save-pattern-btn").click();
  await expect(other.locator(".saved-pattern-load")).toHaveCount(1);
  await run(other, "744");
  await other.locator("#save-pattern-btn").click();
  const saved = await other.evaluate(() => JSON.parse(localStorage.getItem("juggling-studio-saved-patterns")!));
  expect(saved.map((entry: { pattern: string }) => entry.pattern)).toEqual(["744", "5, 645"]);
});

test("Restart plays a live throw edit from the first throw", async ({ page }) => {
  await openApp(page);
  await run(page, "3");
  await playOn(page, 8);
  await page.locator(".throw-tile").first().click();
  await page.locator("#throw-popover select").selectOption("backcross");
  await page.locator("#restart").click();
  expect(await openingStyles(page)).toEqual(["backcross"]);
});

test("an 8 of 867 sent up a column while it runs does not end in a drop", async ({ page }) => {
  await openApp(page);
  await run(page, "867");
  await playOn(page, 8);
  await page.locator(".throw-tile").first().click();
  await page.locator("#throw-popover").getByRole("button", { name: "Column" }).click();
  await expect(tiles(page)).toHaveText("867 (8 column)");
  expect(await playOn(page, 60)).toBeUndefined();
});

test("right-clicking a club after a turn opens its throw", async ({ page }) => {
  await openApp(page);
  await run(page, "5");
  await page.locator("#run-turn").click();
  await expect(page.locator("#message")).toContainText("queued");
  await playOn(page, 40);
  await page.locator("#play-pause").click();
  expect(await rightClickClub(page)).toMatch(/^Throw 5 \(#[1-5]\)$/);
});

test("right-clicking a club in a chain leaves the chain alone", async ({ page }) => {
  await openApp(page);
  await run(page, "5, 645");
  await page.locator("#play-pause").click();
  expect(await rightClickClub(page)).toBe("Throw settings work on one pattern at a time, not on a chain.");
  await expect(page.locator("#pattern")).toHaveValue("5, 645");
});

/** Feels its way over the stage until it meets a club, and says what the right click brought up. */
function rightClickClub(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const message = document.querySelector("#message")!;
    const canvas = document.querySelector("#stage canvas")!;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const popover = document.querySelector<HTMLElement>("#throw-popover")!;
    for (let y = top + 4; y < top + height; y += 6) {
      for (let x = left + 4; x < left + width; x += 6) {
        const at = { clientX: x, clientY: y, button: 2, bubbles: true, cancelable: true };
        canvas.dispatchEvent(new PointerEvent("pointerdown", at));
        canvas.dispatchEvent(new MouseEvent("contextmenu", at));
        if (!popover.hidden) return popover.querySelector("strong")!.textContent;
        if (message.textContent!.startsWith("Throw settings")) return message.textContent;
      }
    }
    return "no club found";
  });
}

test("a closed second view stops listening for window resizes", async ({ page }) => {
  await page.addInitScript(() => {
    const counted = window as unknown as { resizeListeners: number };
    counted.resizeListeners = 0;
    const { addEventListener, removeEventListener } = window;
    window.addEventListener = function (this: Window, ...args: Parameters<typeof addEventListener>) {
      if (args[0] === "resize") counted.resizeListeners += 1;
      addEventListener.apply(window, args);
    } as typeof addEventListener;
    window.removeEventListener = function (this: Window, ...args: Parameters<typeof removeEventListener>) {
      if (args[0] === "resize") counted.resizeListeners -= 1;
      removeEventListener.apply(window, args);
    } as typeof removeEventListener;
  });
  await openApp(page);
  const listeners = () => page.evaluate(() => (window as unknown as { resizeListeners: number }).resizeListeners);
  const before = await listeners();
  // The picker sits in a folded section, hence the force.
  await page.locator("#second-view").selectOption("side", { force: true });
  await expect.poll(listeners).toBe(before + 1);
  await page.locator("#second-view").selectOption("", { force: true });
  await expect.poll(listeners).toBe(before);
});
