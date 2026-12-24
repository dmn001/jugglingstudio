import { expect, test } from "@playwright/test";
import { playInMadeUpTime } from "./madeUpTime";
import type { Schedule, ThrowEvent } from "../../src/core/types";
import type * as Trajectory from "../../src/simulation/trajectory";

/**
 * Changes the tempo and the throw style part-way through, in the app's own loop. Clubs already in
 * the air used to speed up or slow down with the tempo, at up to 1.6 times gravity.
 */
type Change = { frame: number; id: string; value: string };
const cases: { name: string; query: string; routine?: string; changes: Change[]; tempo?: number }[] = [
  { name: "the slider goes up", query: "?prop=club&pattern=5", changes: [{ frame: 200, id: "tempo", value: "220" }], tempo: 220 },
  { name: "the slider is dragged down and back", query: "?prop=club&pattern=744",
    changes: [170, 160, 150, 140, 130, 150, 165, 200].map((value, index) => ({ frame: 200 + index * 14, id: "tempo", value: String(value) })), tempo: 200 },
  { name: "the style brings its own tempo", query: "?prop=club&pattern=5", changes: [{ frame: 200, id: "throw-style", value: "backcross" }, { frame: 520, id: "throw-style", value: "standard" }] },
  { name: "a turn is run as the tempo changes", query: "?prop=club&pattern=5", changes: [{ frame: 200, id: "tempo", value: "200" }, { frame: 215, id: "run-turn", value: "" }], tempo: 200 },
  { name: "the slider moves in a routine", query: "", routine: "5 club", changes: [{ frame: 100, id: "tempo", value: "200" }, { frame: 420, id: "tempo", value: "160" }] },
];

for (const { name, query, routine, changes, tempo } of cases) {
  test(`keeps gravity steady when ${name}`, async ({ page }) => {
    test.skip(Boolean(process.env.CI), "Too much work for GitHub's machines, so it runs on a PC only.");
    await playInMadeUpTime(page);
    await page.goto(`/${query}`);
    await page.waitForFunction(() => "__jugglingStudio" in window);
    if (routine) await page.locator("#routine-select").selectOption(routine);
    const { fault, flights, endTempo } = await page.evaluate(async ({ routine, changes }) => {
      const { renderer, clock } = (window as unknown as { __jugglingStudio: {
        renderer: { onCollision?: (a: number, b: number) => void; drawFrame?: () => void; schedule: Schedule };
        clock: { beat: number; playing: boolean; tempo: number; toggle(): void };
      } }).__jugglingStudio;
      const source = "/src/simulation/trajectory.ts";
      const { eventAtBeat, isHoldEvent, sampleThrow, throwContactBeat, throwReleaseBeat } = await import(source) as typeof Trajectory;
      const wait = () => new Promise(done => setTimeout(done, 20));
      if (routine) {
        document.querySelector<HTMLButtonElement>("#play-routine")!.click();
        while (!clock.playing || !/Playing/.test(document.querySelector("#routine-message")!.textContent!)) await wait();
      } else if (!clock.playing) clock.toggle();
      let fault: string | undefined;
      let frame = 0;
      const heights = new Map<ThrowEvent, { y: number; tempo: number }[]>();
      renderer.onCollision = (a, b) => { fault ??= `props ${a} and ${b} met at beat ${clock.beat.toFixed(2)}`; };
      renderer.drawFrame = () => {
        if (!clock.playing) return;
        frame += 1;
        for (const change of changes.filter(change => change.frame === frame)) {
          const control = document.querySelector<HTMLInputElement>(`#${change.id}`)!;
          if (change.id === "run-turn") control.click();
          else {
            control.value = change.value;
            control.dispatchEvent(new Event(change.id === "tempo" ? "input" : "change", { bubbles: true }));
          }
        }
        for (const events of renderer.schedule.eventsByBall.values()) {
          const event = eventAtBeat(events, clock.beat);
          if (!event || isHoldEvent(event) || clock.beat < throwReleaseBeat(event) || clock.beat > throwContactBeat(event)) continue;
          const seen = heights.get(event) ?? [];
          heights.set(event, seen);
          seen.push({ y: sampleThrow(event, clock.beat, 60 / clock.tempo).y, tempo: clock.tempo });
          // Three frames running; a routine's line sets its tempo a part of a frame late, so not across one.
          const [a, b, c] = seen.length > 12 ? seen.slice(-3) : [];
          if (!a || (Math.abs(a.tempo - c.tempo) > 5)) continue;
          const gravity = (2 * b.y - a.y - c.y) * 60 * 60;
          if (Math.abs(gravity - 9.81) > 0.1) fault ??= `a ${event.value} fell at ${gravity.toFixed(1)} m/s² at beat ${clock.beat.toFixed(2)}, frame ${frame}`;
        }
      };
      document.documentElement.dataset.fast = "yes";
      while (frame < 1000 && fault === undefined) await wait();
      delete document.documentElement.dataset.fast;
      return { fault, flights: heights.size, endTempo: clock.tempo };
    }, { routine, changes });
    expect(fault).toBeUndefined();
    expect(flights).toBeGreaterThan(30);
    if (tempo !== undefined) expect(endTempo).toBe(tempo);
  });
}
