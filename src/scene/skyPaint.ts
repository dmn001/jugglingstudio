/**
 * The skies' pixels, worked out from each one's colours and sun. Plain arithmetic with no
 * three.js and no DOM, so a worker can paint a sky (see sky.worker.ts) while the page goes on.
 *
 * Every pixel is worked out from the direction it looks in rather than from its place in
 * the image, so the left and right edges of the picture meet without a seam: the clouds are
 * noise on a flat cloud layer overhead, seen through each direction, which also squeezes
 * them together towards the horizon the way real clouds recede.
 *
 * The sky is brightest and warmest around the sun, and the clouds are lit from its side.
 */

import { finish, sliceUsed, type Build } from "./buildSteps";

/** The skies there are: the lawn's daytime one, a low sun over the sea, and the hour after it. */
export type SkyKind = "day" | "sunset" | "dusk";

/** One sky's colours, authored in sRGB as stored in the canvas, and where its sun is. */
type Sky = {
  /** The direction of the sun, of unit length. */
  sun: { x: number; y: number; z: number };
  /** The picture's width in pixels; it is half as tall. */
  width: number;
  zenith: number[];
  midSky: number[];
  horizon: number[];
  below: number[];
  sunGlow: number[];
  cloudLit: number[];
  cloudShade: number[];
  /**
   * How far the sun's colour washes along the horizon either side of it: none by day, when
   * the glow is a halo round the sun, and broad at sunset, when half the horizon is lit by it.
   */
  horizonGlow: number;
  /** Layers of sunset cloud, streaks high up and heaped banks low down, in place of fair-weather clumps. */
  layered?: true;
};

function direction(x: number, y: number, z: number): Sky["sun"] {
  const length = Math.hypot(x, y, z);
  return { x: x / length, y: y / length, z: z / length };
}

export const SKIES: Record<SkyKind, Sky> = {
  // Where the sunlight comes from by day: the stage's key light sits at (-3, 7, 4). Half as
  // fine again as a 2048-wide sky each way, so the clouds' edges stay crisp on a large screen.
  "day": {
    sun: direction(-3, 7, 4),
    width: 3072,
    zenith: [0.19, 0.41, 0.76],
    midSky: [0.40, 0.61, 0.87],
    horizon: [0.74, 0.83, 0.91],
    below: [0.72, 0.78, 0.80],
    sunGlow: [1.0, 0.97, 0.88],
    cloudLit: [1.0, 0.99, 0.97],
    cloudShade: [0.70, 0.74, 0.81],
    horizonGlow: 0,
  },
  // A low sun over the sea, behind the juggler and a little to one side (see the beach's key
  // light): blue overhead still, going through pink to orange round the sun.
  "sunset": {
    sun: direction(-4.5, 0.7, -8.8),
    width: 3072,
    zenith: [0.10, 0.17, 0.42],
    midSky: [0.42, 0.36, 0.60],
    horizon: [0.92, 0.55, 0.47],
    below: [0.60, 0.42, 0.36],
    sunGlow: [1.0, 0.68, 0.30],
    cloudLit: [1.0, 0.52, 0.30],
    cloudShade: [0.33, 0.24, 0.42],
    horizonGlow: 0.8,
    layered: true,
  },
  // The hour after: the sun just under the horizon in the same quarter, a band of orange
  // left where it went down and deep blue everywhere else.
  "dusk": {
    sun: direction(-4.5, -0.9, -8.8),
    width: 2048,
    zenith: [0.04, 0.07, 0.20],
    midSky: [0.12, 0.17, 0.36],
    horizon: [0.36, 0.33, 0.48],
    below: [0.05, 0.06, 0.10],
    sunGlow: [0.98, 0.56, 0.30],
    cloudLit: [0.62, 0.42, 0.46],
    cloudShade: [0.10, 0.12, 0.24],
    horizonGlow: 1.0,
  },
};

/** As three's MathUtils.smoothstep: 0 below `min`, 1 above `max`, a smooth S between. */
function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

/**
 * The RGBA pixels of a `kind` sky `width` pixels wide and half as tall, top row straight up.
 * The sky's own width is its full picture; a narrower one is the same sky, coarser.
 */
export function paintSkyPixels(kind: SkyKind, width = SKIES[kind].width): Uint8ClampedArray<ArrayBuffer> {
  return finish(paintSkyInSteps(kind, width));
}

/** Paints a sky, pausing between rows. */
export function* paintSkyInSteps(kind: SkyKind, width = SKIES[kind].width): Build<Uint8ClampedArray<ArrayBuffer>> {
  const palette = SKIES[kind];
  const { sun, zenith: ZENITH, midSky: MID_SKY, horizon: HORIZON, below: BELOW, sunGlow: SUN_GLOW,
    cloudLit: CLOUD_LIT, cloudShade: CLOUD_SHADE, horizonGlow, layered } = palette;
  const height = width / 2;
  const data = new Uint8ClampedArray(width * height * 4);
  // The sun's direction along the cloud layer, for lighting the clouds from its side.
  const sunFlat = Math.hypot(sun.x, sun.z) || 1;
  const sunStepX = sun.x / sunFlat * 0.06, sunStepZ = sun.z / sunFlat * 0.06;

  // Each column's longitude, worked out once. Three's lookup is u = atan(dir.z, dir.x) / 2PI + 0.5.
  const columnCos = new Float32Array(width), columnSin = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2;
    columnCos[x] = Math.cos(longitude);
    columnSin[x] = Math.sin(longitude);
  }

  const sky = [0, 0, 0], cloud = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    if (sliceUsed()) yield "sky: rows";
    // v = asin(dir.y) / PI + 0.5, with the canvas flipped so the top row looks straight up.
    const latitude = (0.5 - (y + 0.5) / height) * Math.PI;
    const dirY = Math.sin(latitude);
    const flat = Math.cos(latitude);
    const row = y * width * 4;

    if (dirY <= 0) {
      // Under the horizon only shows past the edge of the ground: a hazy fade.
      const t = smoothstep(-dirY, 0, 0.25);
      for (let c = 0; c < 3; c++) sky[c] = HORIZON[c] + (BELOW[c] - HORIZON[c]) * t;
      for (let x = 0; x < width; x++) write(data, row + x * 4, sky);
      continue;
    }

    // Clear sky: deep blue overhead, paling through a hazy band at the horizon.
    const toMid = smoothstep(dirY, 0, 0.28), toZenith = smoothstep(dirY, 0.2, 1) * 0.85;
    const rowSky = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const base = HORIZON[c] + (MID_SKY[c] - HORIZON[c]) * toMid;
      rowSky[c] = base + (ZENITH[c] - base) * toZenith;
    }
    // Clouds near the horizon thin out and sink into the haze.
    const cloudFade = smoothstep(dirY, 0.03, 0.14);
    const haze = (1 - smoothstep(dirY, 0.02, 0.3)) * 0.6;
    // The cloud layer, seen through each direction. The small offset keeps the
    // projection finite at the horizon, where the clouds have faded out anyway.
    const scale = flat / (dirY + 0.06);
    // The sunset's wash along the horizon is strongest low down and gone by a third of the way up.
    const lowSky = horizonGlow * (1 - smoothstep(dirY, 0, 0.45));

    for (let x = 0; x < width; x++) {
      const dirX = columnCos[x] * flat, dirZ = columnSin[x] * flat;
      // Forward scattering round the sun: a broad warm brightening and a tight halo.
      const toSun = Math.max(0, dirX * sun.x + dirY * sun.y + dirZ * sun.z);
      const t2 = toSun * toSun, t4 = t2 * t2, t8 = t4 * t4, t16 = t8 * t8, t32 = t16 * t16;
      const glow = Math.min(1, t4 * t2 * 0.35 + t32 * t32 * 0.45 + t4 * lowSky);
      for (let c = 0; c < 3; c++) sky[c] = rowSky[c] + (SUN_GLOW[c] - rowSky[c]) * glow;

      let cover = 0;
      if (layered) {
        paintSunsetClouds(sky, columnCos[x], columnSin[x], latitude, scale, glow, toSun, palette);
      } else if (cloudFade > 0) {
        const px = columnCos[x] * scale, pz = columnSin[x] * scale;
        const density = cloudDensity(px, pz);
        if (density > 0.001) {
          // Thicker cloud between this point and the sun reads as shade on the far side.
          const towardSun = cloudDensity(px + sunStepX, pz + sunStepZ);
          const lit = Math.min(1, Math.max(0, 1 - towardSun * 0.55 + (density - towardSun) * 0.5));
          const edgeGlow = glow * 0.5 * (1 - density);
          for (let c = 0; c < 3; c++) {
            let v = CLOUD_SHADE[c] + (CLOUD_LIT[c] - CLOUD_SHADE[c]) * lit;
            v += (SUN_GLOW[c] - v) * edgeGlow;
            cloud[c] = v + (sky[c] - v) * haze;
          }
          cover = Math.min(1, density * cloudFade);
        }
      }
      if (cover > 0) for (let c = 0; c < 3; c++) sky[c] += (cloud[c] - sky[c]) * cover;
      write(data, row + x * 4, sky);
    }
  }
  return data;
}

function write(data: Uint8ClampedArray, i: number, colour: number[]): void {
  data[i] = colour[0] * 255;
  data[i + 1] = colour[1] * 255;
  data[i + 2] = colour[2] * 255;
  data[i + 3] = 255;
}

/**
 * Lays a sunset's clouds over the clear `sky` in one direction, the farthest layer first: long
 * streaks high up, a broken sheet under them burning at its edges, and banks heaped up along the
 * horizon, dark against the light with bright rims.
 */
function paintSunsetClouds(
  sky: number[], cos: number, sin: number, latitude: number, scale: number, glow: number, toSun: number, palette: Sky,
): void {
  const { cloudLit, cloudShade, sunGlow } = palette;
  // How far towards the sun's side of the sky this is: its clouds are gold there, rose across from it.
  const near = toSun * toSun;
  const lay = (cover: number, light: number, gold: number) => {
    for (let c = 0; c < 3; c++) {
      let v = cloudShade[c] + (cloudLit[c] - cloudShade[c]) * light;
      v += (sunGlow[c] * 1.04 - v) * gold;
      sky[c] += (v - sky[c]) * cover;
    }
  };
  const px = cos * scale, pz = sin * scale;
  const high = smoothstep(latitude, 0.06, 0.2);
  if (high > 0) {
    // Streaks combed out along the wind.
    const along = px * 0.82 + pz * 0.57, across = pz * 0.82 - px * 0.57;
    const bend = noise(along * 0.5 + 3.1, across * 0.5) - 0.5;
    const streak = fbm(along * 0.42 + 11, (across + bend * 0.9) * 2.6, 5);
    const wisps = smoothstep(streak, 0.5, 0.74) * high * 0.62;
    if (wisps > 0) lay(wisps, 0.85, near * 0.5);
    // The broken sheet: thick and thin parts of it, crisp at the edges.
    const gather = fbm(along * 0.2 + 40.3, across * 0.34 - 8.7, 2);
    const threshold = 0.76 - gather * 0.46;
    const body = fbm(along * 0.8 + bend * 0.7, across * 1.7 - bend * 0.5, 6);
    const thick = body - threshold;
    if (thick > 0) {
      const cover = smoothstep(thick, 0, 0.1) * high * 0.96;
      // The low sun lights them from one side and through their thin edges; the middles are in
      // shade, with every billow in them showing.
      const across2 = fbm((along + 0.05) * 0.8 + bend * 0.7, (across + 0.05) * 1.7 - bend * 0.5, 5);
      const relief = (body - across2) * 5;
      const light = Math.min(1, Math.max(0, 0.95 - smoothstep(thick, 0.02, 0.2) * 0.8 + relief));
      lay(cover, light, Math.min(1, Math.max(0, (1 - smoothstep(thick, 0.02, 0.11)) * (0.15 + near * 0.75) + relief * near)));
    }
  }
  if (latitude < 0.42) {
    // Out along the horizon, on a cylinder round the viewer, so the picture's edges still meet.
    const out = 6.5 * Math.exp(latitude * 1.5);
    const heap = fbm(cos * out + 71.2, sin * out + 13.9, 6);
    const tall = 0.05 + 0.24 * smoothstep(noise(cos * 1.9 + 7.7, sin * 1.9 + 2.2), 0.34, 0.72);
    const thick = heap - 0.4 - smoothstep(latitude, 0.01, tall) * 0.34;
    if (thick > 0) {
      // Lit on their tops, and sinking into the haze towards the horizon.
      const higher = 6.5 * Math.exp((latitude + 0.012) * 1.5);
      const relief = (heap - fbm(cos * higher + 71.2, sin * higher + 13.9, 5)) * 6;
      const cover = smoothstep(thick, 0, 0.07) * (0.25 + 0.6 * smoothstep(latitude, 0.0, 0.12));
      const rim = 1 - smoothstep(thick, 0.01, 0.09);
      const lit = Math.min(1, Math.max(0, 0.22 + rim * 0.5 + relief + 0.3 * smoothstep(latitude, 0.03, 0.25)));
      lay(cover, lit, Math.min(1, rim * (0.1 + near * 0.7) + glow * 0.4));
    }
  }
}

/** Fair-weather cumulus: clumps of cloud with clear blue between, 0 (none) to 1 (thick). */
function cloudDensity(x: number, z: number): number {
  // Large-scale variation in coverage, so clouds gather in some parts of the sky.
  const coverage = 0.5 + (fbm(x * 0.12 + 31.7, z * 0.12 - 12.4, 2) - 0.5) * 0.5;
  // Billowy body, slightly warped so the clumps do not look like plain noise.
  const warp = fbm(x * 0.6 + 4.1, z * 0.6 + 9.2, 2) - 0.5;
  const body = fbm(x * 0.9 + warp * 0.8, z * 0.9 - warp * 0.8, 4);
  return smoothstep(body, coverage, coverage + 0.13);
}

// A fixed permutation and gradient table, so the sky comes out the same every time.
const PERM = new Uint8Array(512);
const GRAD_X = new Float32Array(256), GRAD_Y = new Float32Array(256);
{
  let seed = 1013904223;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (let i = 0; i < 512; i++) PERM[i] = order[i & 255];
  for (let i = 0; i < 256; i++) {
    const angle = random() * Math.PI * 2;
    GRAD_X[i] = Math.cos(angle);
    GRAD_Y[i] = Math.sin(angle);
  }
}

/** Gradient noise in roughly [0, 1]. */
function noise(x: number, y: number): number {
  const fx0 = Math.floor(x), fy0 = Math.floor(y);
  const ix = fx0 & 255, iy = fy0 & 255;
  const fx = x - fx0, fy = y - fy0;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const g00 = PERM[ix + PERM[iy]], g10 = PERM[ix + 1 + PERM[iy]];
  const g01 = PERM[ix + PERM[iy + 1]], g11 = PERM[ix + 1 + PERM[iy + 1]];
  const a = GRAD_X[g00] * fx + GRAD_Y[g00] * fy;
  const b = GRAD_X[g10] * (fx - 1) + GRAD_Y[g10] * fy;
  const c = GRAD_X[g01] * fx + GRAD_Y[g01] * (fy - 1);
  const d = GRAD_X[g11] * (fx - 1) + GRAD_Y[g11] * (fy - 1);
  return 0.5 + (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 0.75;
}

function fbm(x: number, y: number, octaves: number): number {
  let sum = 0, amplitude = 0.5, total = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise(x, y) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
    x = x * 2.03 + 17.1;
    y = y * 2.03 - 5.3;
  }
  return sum / total;
}
