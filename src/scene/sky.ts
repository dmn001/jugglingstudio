import * as THREE from "three";
import { finish, type Build } from "./buildSteps";
import { paintSkyInSteps, paintSkyPixels, SKIES, type SkyKind } from "./skyPaint";

export type { SkyKind } from "./skyPaint";

/**
 * The skies, painted into equirectangular textures (see skyPaint.ts for how).
 *
 * A full sky took the page the better part of a second to paint, so it is painted in a
 * worker. Until it arrives the canvas holds the same sky painted an eighth as wide, a few
 * milliseconds' work, scaled up: soft where the clouds will be crisp, and otherwise the same.
 * The canvas is full size from the start, so the full sky goes into it, and into every
 * texture drawn from it, without the texture changing size on the GPU.
 */
type SkyPicture = {
  canvas: HTMLCanvasElement;
  /** The textures drawn from the canvas while it holds the coarse sky, to refresh when the full one lands. */
  waiting: Set<THREE.CanvasTexture> | undefined;
};

// Each sky is painted once, when a location first needs it, and every renderer (the live
// view and an export's own) shares the picture.
const skyPictures = new Map<SkyKind, SkyPicture>();

/** How much narrower the stand-in sky is than the full one. */
const PREVIEW_SHRINK = 8;

export function createSkyTexture(kind: SkyKind = "day"): THREE.CanvasTexture {
  return finish(createSkyInSteps(kind));
}

/** `createSkyTexture`, pausing while the stand-in sky is painted. */
export function* createSkyInSteps(kind: SkyKind): Build<THREE.CanvasTexture> {
  const coarse = skyPictures.has(kind) ? undefined : yield* coarseSky(kind);
  // Another build may have painted it while this one was paused.
  let picture = skyPictures.get(kind);
  if (!picture) {
    picture = { canvas: coarse!, waiting: new Set() };
    skyPictures.set(kind, picture);
    paintFullSky(kind);
  }
  const texture = new THREE.CanvasTexture(picture.canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  // The left and right edges are one meridian, so sampling wraps across it. Mipmaps stay
  // off: where the edges meet, the texture coordinate jumps from 1 back to 0 inside one
  // pixel, and mipmapping read that jump as a huge minification and drew the smallest,
  // averaged mip level there - the thin line down the sky where the two edges join.
  texture.wrapS = THREE.RepeatWrapping;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  picture.waiting?.add(texture);
  return texture;
}

/** A full-size canvas holding the sky painted an eighth as wide, scaled up. */
function* coarseSky(kind: SkyKind): Build<HTMLCanvasElement> {
  const width = SKIES[kind].width;
  const small = document.createElement("canvas");
  small.width = width / PREVIEW_SHRINK;
  small.height = small.width / 2;
  small.getContext("2d")!.putImageData(new ImageData(yield* paintSkyInSteps(kind, small.width), small.width, small.height), 0, 0);
  yield "sky: stand-in";
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = width / 2;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(small, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Paints the full sky in a worker, or on this thread a moment later where there is none. */
function paintFullSky(kind: SkyKind): void {
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL("./sky.worker.ts", import.meta.url), { type: "module" });
  } catch {
    worker = undefined;
  }
  if (!worker) {
    setTimeout(() => showFullSky(kind, paintSkyPixels(kind)), 0);
    return;
  }
  worker.onmessage = (event: MessageEvent<{ kind: SkyKind; pixels: Uint8ClampedArray<ArrayBuffer> }>) => {
    worker.terminate();
    showFullSky(kind, event.data.pixels);
  };
  worker.onerror = () => {
    worker.terminate();
    showFullSky(kind, paintSkyPixels(kind));
  };
  worker.postMessage(kind);
}

function showFullSky(kind: SkyKind, pixels: Uint8ClampedArray<ArrayBuffer>): void {
  const picture = skyPictures.get(kind);
  if (!picture) return;
  const { canvas } = picture;
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0);
  for (const texture of picture.waiting ?? []) {
    // three.js turns a sky into a cube map the first time it is drawn and keeps that, whatever
    // happens to the picture: only letting go of the texture has it made again.
    texture.dispose();
    texture.needsUpdate = true;
  }
  picture.waiting = undefined;
}
