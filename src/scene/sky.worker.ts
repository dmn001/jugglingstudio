/**
 * Paints a full-size sky off the main thread: the biggest of them took the page the better
 * part of a second at startup. The pixels go back to the page without a copy.
 */
import { paintSkyPixels, type SkyKind } from "./skyPaint";

self.onmessage = (event: MessageEvent<SkyKind>) => {
  const pixels = paintSkyPixels(event.data);
  (self as unknown as Worker).postMessage({ kind: event.data, pixels }, [pixels.buffer]);
};
