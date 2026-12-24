import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Schedule, ThrowEvent } from "../../src/core/types";
import type { Camera, Object3D, Vector3 } from "three";
import type * as Trajectory from "../../src/simulation/trajectory";

/**
 * Plays every built-in routine to its end in the app's own loop, at 60 frames a second of made-up
 * time and with nothing drawn, so a minute takes a few seconds. The app widens the pattern and
 * changes the tempo as it goes, and props that meet only then are not seen by building a routine.
 * A prop in the air also has to keep the path it was thrown on, whatever the next line changes, and
 * to rise and fall as gravity has it, by the clock on the wall and not the beat, which speeds up;
 * the camera has to keep every prop in the picture as it goes out and back, without a jump.
 */
const names = (JSON.parse(readFileSync("src/routines.json", "utf8")) as { routines: { name: string }[] }).routines.map(({ name }) => name);
const SHARES = 12;

for (let share = 0; share < SHARES; share++) {
  test(`plays the built-in routines without a collision, a bent flight or a lost prop, part ${share + 1} of ${SHARES}`, async ({ page }) => {
    test.skip(Boolean(process.env.CI), "Too much work for GitHub's machines, so it runs on a PC only.");
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      const real = requestAnimationFrame.bind(window);
      let time = 0;
      let waiting: FrameRequestCallback[] = [];
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const callbacks = waiting;
        waiting = [];
        time += 1000 / 60;
        for (const callback of callbacks) callback(time);
      };
      window.requestAnimationFrame = callback => {
        if (!document.documentElement.dataset.fast) return real(now => callback(time = Math.max(time, now)));
        if (waiting.push(callback) === 1) channel.port2.postMessage(0);
        return 0;
      };
    });
    await page.goto("/");
    await page.waitForFunction(() => "__jugglingStudio" in window);
    for (const name of names.filter((_, index) => index % SHARES === share)) {
      await page.locator("#routine-select").selectOption(name);
      const fault = await page.evaluate(async () => {
        const { renderer, clock } = (window as unknown as { __jugglingStudio: {
          renderer: { onCollision?: (a: number, b: number) => void; drawFrame?: () => void; schedule: Schedule; balls: Object3D[]; camera: Camera; controls: { target: Vector3 } };
          clock: { beat: number; playing: boolean; tempo: number };
        } }).__jugglingStudio;
        // The page's own copy, from the dev server, with the settings the page is playing at.
        const source = "/src/simulation/trajectory.ts";
        const { eventAtBeat, isHoldEvent, sampleThrow, throwContactBeat, throwReleaseBeat } = await import(source) as typeof Trajectory;
        const wait = () => new Promise(done => setTimeout(done, 20));
        const message = document.querySelector("#routine-message")!;
        document.querySelector<HTMLButtonElement>("#play-routine")!.click();
        while (!clock.playing || !/Playing/.test(message.textContent!)) await wait();
        const { onCollision } = renderer;
        let hit: string | undefined;
        renderer.onCollision = (a, b) => { hit ??= `props ${a} and ${b} at beat ${clock.beat.toFixed(2)}`; };
        const thrown = new Map<ThrowEvent, { release: number; contact: number; path: number[]; heights: { y: number; tempo: number }[] }>();
        let distance: number | undefined;
        renderer.drawFrame = () => {
          if (!clock.playing) return;
          // The next act's own framing is set in one go, as its props change.
          if (clock.beat < 0.5) distance = undefined;
          else {
            const { camera, controls, balls } = renderer;
            const last = distance;
            distance = camera.position.distanceTo(controls.target);
            if (last !== undefined && Math.abs(distance - last) > 0.5) hit ??= `the camera jumped at beat ${clock.beat.toFixed(2)}`;
            camera.updateMatrixWorld();
            balls.forEach((ball, id) => {
              const { x, y } = ball.position.clone().project(camera);
              if (ball.visible && Math.max(Math.abs(x), Math.abs(y)) > 1) hit ??= `prop ${id} left the picture at beat ${clock.beat.toFixed(2)}`;
            });
          }
          for (const [id, events] of renderer.schedule.eventsByBall) {
            const event = eventAtBeat(events, clock.beat);
            if (!event || isHoldEvent(event)) continue;
            const release = throwReleaseBeat(event), contact = throwContactBeat(event);
            if (clock.beat < release || clock.beat > contact) continue;
            const first = thrown.get(event);
            const { release: from, contact: to } = first ?? { release, contact };
            const path = [0, 0.25, 0.5, 0.75, 1].flatMap(part =>
              sampleThrow(event, from + (to - from) * part, 60 / clock.tempo).toArray());
            const heights = first?.heights ?? [];
            heights.push({ y: sampleThrow(event, clock.beat, 60 / clock.tempo).y, tempo: clock.tempo });
            // Three frames running at one tempo, once a body throw has eased out of the hand.
            const [a, b, c] = heights.length > 12 ? heights.slice(-3) : [];
            if (a && a.tempo === c.tempo && a.tempo === b.tempo) {
              const gravity = (2 * b.y - a.y - c.y) * 60 * 60;
              if (Math.abs(gravity - 9.81) > 0.1) hit ??= `prop ${id} fell at ${gravity.toFixed(1)} m/s² at beat ${clock.beat.toFixed(2)}`;
            }
            if (first === undefined) thrown.set(event, { release, contact, path, heights });
            else if (contact !== to || path.some((value, index) => Math.abs(value - first.path[index]) > 1e-6)) {
              hit ??= `prop ${id} changed path in the air at beat ${clock.beat.toFixed(2)}`;
            }
          }
        };
        document.documentElement.dataset.fast = "yes";
        while (clock.playing && hit === undefined) await wait();
        delete document.documentElement.dataset.fast;
        delete renderer.drawFrame;
        renderer.onCollision = onCollision;
        return hit ?? (thrown.size > 0 ? undefined : "no flight was seen");
      });
      expect(fault, name).toBeUndefined();
    }
  });
}
