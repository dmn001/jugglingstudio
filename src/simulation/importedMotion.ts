import * as THREE from "three";
import { addNestedJugglers, clipFor } from "./nestedJugglers";

export interface ImportedEntry {
  id: string; name: string; collection: string; sourceFile: string; sourceRow: number;
  notation: string; animationPrefs: string | null; status: "ready" | "error";
  jugglers?: number; props?: number; basePattern?: string | null; bounce?: boolean; error?: string;
}
export interface ImportedCatalogue { version: number; engine: string; sampleRate: number; entries: ImportedEntry[] }
export interface ImportedClip {
  id: string;
  version: number; duration: number; times: number[]; nextPaths: number[];
  jugglers: number[][]; hands: number[][];
  props: { type: string; mod: string | null; positions: number[]; owners: number[] }[];
  /**
   * Jugglers who juggle smaller ones (see nestJugglers): how big each performer is, the `first` one
   * added, and any `supporter` who holds the feet of someone standing on his shoulders.
   */
  nested?: { first: number; scales: number[]; supporter?: number };
}
export interface MotionFrame {
  roots: { position: THREE.Vector3; yaw: number }[];
  hands: THREE.Vector3[];
  props: { position: THREE.Vector3; owner: number }[];
}

/** Patterns made to be looked at from above, whose front view is therefore the overhead one:
 * The Big Picture, London at Eye Level (a wheel lying flat), Bee-hive Yourself, Saturn Day Night Fever, Flock Around the Clock,
 * Tentacle Difficulties, Buffering, Musical Chairs, Black Hole, Flash Mob, the maths ones that are drawn on the ground,
 * and the physics and games ones that are. */
export const SEEN_FROM_ABOVE: ReadonlySet<string> = new Set([
  "36e764be81b37ce7", "3db7456e6689def6", "eabb6642acaf1cac", "6b284f7e63b899ac", "41ccc4d6f263d1b4", "a9dede2b90974f11",
  "42765de86354b1b0", "1601eec104ca7328", "5112ea68c0a62aad", "0f49d78d181fadca", "2125be980edaade8", "6553c3f21b137fd3",
  "1150ec1afcbc7ef8", "9e022d88249b39ab", "5cf4aed253b231be",
  "48cca5a940250281", "c8947623c0b4f14f",
  "2c510eeb11308591", "66cff613fe08c7a0", "1a5787ac75abf915", "bc18e29bb31c0e7f",
  "1ef09227a7d8440f", "4046aae0ba87847f", "7544498a0a63d011",
  "b5cc612a3e8fc0bf", "211eedec28d444df", "22cbd1525928cf1c", "7533ea28c1fc39f8",
  "c40b7b2c7edbf3b4", "ca9ade2211710f42", "6d3926a4daa7d2b2", "e5c7e531738d0b40",
]);

/** Patterns whose people go under the ground on purpose, out of sight, and so are not raised to stand on it: Whack-a-Mole. */
const BELOW_GROUND: ReadonlySet<string> = new Set(["ab586582f05e948f"]);

/** How far from the middle the camera looks, in metres, in patterns whose people come from out of the picture: Flash Mob. */
export const FRAMED_WITHIN: ReadonlyMap<string, number> = new Map([["c8947623c0b4f14f", 12]]);

/** Reject malformed files before they can allocate geometry or produce NaN poses. */
export function validateImportedClip(value: unknown): asserts value is ImportedClip {
  const c = value as ImportedClip;
  if (!c || c.version !== 1 || !Number.isFinite(c.duration) || c.duration <= 0 || c.duration > 3600 ||
      !Array.isArray(c.times) || c.times.length < 2 || c.times.length > 1_000_000 ||
      c.times[0] !== 0 || Math.abs(c.times.at(-1)! - c.duration) > 1e-7 ||
      c.times.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= c.times[i - 1]))) {
    throw new Error("Invalid Juggling Lab motion timeline.");
  }
  const n = c.times.length;
  const numeric = (a: unknown, length: number): a is number[] =>
    Array.isArray(a) && a.length === length && a.every(Number.isFinite);
  if (!Array.isArray(c.jugglers) || !c.jugglers.length || c.jugglers.length > 1000 ||
      !c.jugglers.every(a => numeric(a, n * 4)) || !Array.isArray(c.hands) ||
      c.hands.length !== c.jugglers.length * 2 || !c.hands.every(a => numeric(a, n * 3)) ||
      !Array.isArray(c.props) || c.props.length > 10000 || !c.props.every(p =>
        p && ["ball", "ring", "square", "image"].includes(p.type) &&
        (p.mod === null || typeof p.mod === "string") && numeric(p.positions, n * 3) &&
        numeric(p.owners, n) && p.owners.every(o => Number.isInteger(o) && o >= -1 && o < c.hands.length)) ||
      !numeric(c.nextPaths, c.props.length) || new Set(c.nextPaths).size !== c.props.length ||
      c.nextPaths.some(p => !Number.isInteger(p) || p < 0 || p >= c.props.length)) {
    throw new Error("Invalid Juggling Lab motion tracks.");
  }
}

export async function loadImportedClip(id: string): Promise<ImportedClip> {
  if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("Invalid library pattern ID.");
  const response = await fetch(`${import.meta.env.BASE_URL}jugglinglab/clips/${clipFor(id)}.json.gz`);
  if (!response.ok || !response.body) throw new Error(`Pattern download failed (${response.status}).`);
  // Browsers decode Content-Encoding: gzip responses automatically. Other
  // static hosts serve the compressed file unchanged, so inspect its bytes.
  const bytes = await response.arrayBuffer();
  const signature = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  const decoded = signature[0] === 0x1f && signature[1] === 0x8b
    ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")))
    : new Response(bytes);
  const value: unknown = await decoded.json();
  if (value && typeof value === 'object') {
    (value as any).id = id;
  }
  validateImportedClip(value);
  return addNestedJugglers(value);
}

export function sampleImportedMotion(clip: ImportedClip, seconds: number): MotionFrame {
  if (!Number.isFinite(seconds)) throw new Error("Playback time must be finite.");
  const loop = Math.floor(seconds / clip.duration);
  const time = seconds - loop * clip.duration;
  let lo = 0, hi = clip.times.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >>> 1; if (clip.times[mid] <= time) lo = mid; else hi = mid; }
  const alpha = (time - clip.times[lo]) / (clip.times[hi] - clip.times[lo]);
  const position = (track: number[], stride = 3) => new THREE.Vector3(
    THREE.MathUtils.lerp(track[lo * stride], track[hi * stride], alpha),
    THREE.MathUtils.lerp(track[lo * stride + 1], track[hi * stride + 1], alpha),
    THREE.MathUtils.lerp(track[lo * stride + 2], track[hi * stride + 2], alpha));
  return {
    roots: clip.jugglers.map(track => {
      const a = track[lo * 4 + 3], b = track[hi * 4 + 3];
      return { position: position(track, 4), yaw: a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * alpha };
    }),
    hands: clip.hands.map(track => position(track)),
    props: clip.props.map((_, original) => {
      // Follow this physical prop through the delay symmetry; never recolour/reset at a loop seam.
      const cycle = [original]; let slot = clip.nextPaths[original];
      while (slot !== original) { cycle.push(slot); slot = clip.nextPaths[slot]; }
      const path = cycle[((loop % cycle.length) + cycle.length) % cycle.length];
      return { position: position(clip.props[path].positions), owner: clip.props[path].owners[lo] };
    }),
  };
}

export function importedPropSettings(prop: ImportedClip["props"][number], index: number) {
  const values = Object.fromEntries((prop.mod ?? "").split(";").map(s => s.split("=").map(v => v.trim().toLowerCase())));
  const diameter = Number(values.diam ?? (prop.type === "ring" ? 25 : 10)) / 100;
  const colour = values.color ?? ["red", "green", "blue", "yellow", "cyan", "magenta", "orange"][index % 7];
  return { radius: Number.isFinite(diameter) && diameter > 0 ? diameter / 2 : 0.05,
    colour: colour.startsWith("{") ? `rgb(${colour.replace(/[{}]/g, "")})` : colour };
}

/** Align the entire authored scene once; never clamp or reshape moving tracks. */
export function importedGroundLift(clip: ImportedClip, groundClearance = 0): number {
  if (BELOW_GROUND.has(clip.id)) return 0;
  let lowest = 0;
  for (const track of clip.jugglers) {
    for (let i = 1; i < track.length; i += 4) lowest = Math.min(lowest, track[i]);
  }
  clip.props.forEach((prop, index) => {
    const radius = importedPropSettings(prop, index).radius;
    for (let i = 1; i < prop.positions.length; i += 3) {
      lowest = Math.min(lowest, prop.positions[i] + groundClearance - radius);
    }
  });
  return -lowest;
}
