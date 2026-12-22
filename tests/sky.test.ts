import { afterEach, expect, it, vi } from "vitest";
import { createSkyTexture } from "../src/scene/sky";

afterEach(() => vi.unstubAllGlobals());

it("lets go of a sky's texture when the full picture lands, or the soft stand-in stays on screen", async () => {
  // No worker here, so the page paints the sky itself a moment later.
  const drawn: number[] = [];
  vi.stubGlobal("ImageData", class { constructor(readonly data: Uint8ClampedArray, readonly width: number) {} });
  vi.stubGlobal("document", {
    createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ putImageData: (image: { width: number }) => drawn.push(image.width), drawImage: () => undefined }),
    }),
  });
  const texture = createSkyTexture("dusk");
  const released = vi.fn();
  texture.addEventListener("dispose", released);
  expect(drawn).toEqual([256]);
  await vi.waitFor(() => expect(drawn).toEqual([256, 2048]), { timeout: 20_000 });
  expect(released).toHaveBeenCalledOnce();
});
