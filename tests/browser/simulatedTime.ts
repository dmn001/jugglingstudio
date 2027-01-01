import type { Page } from "@playwright/test";

/**
 * Lets a page play at 60 frames a second of simulated time, as fast as it can, for as long as its root
 * element has `data-fast`. Call it before the page is opened.
 */
export async function playInSimulatedTime(page: Page): Promise<void> {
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
}
