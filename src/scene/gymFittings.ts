import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Build } from "./buildSteps";
import { seededRandom } from "./parkLife";
import { Pieces, placed } from "./pieces";
import { billboards } from "./rooftopProps";

/*
 * What makes the gym a used sports hall rather than a bare one: its lamps, the sun through its
 * windows, the shine of its floor, and the kit fixed to its walls and left lying about. All in
 * the hall's own space, before the hall is turned and moved into place (see createSportsHall).
 */

export interface GymHall { width: number; length: number; height: number }

const HALF_W = 14;
const HALF_L = 19;
const LAMP_ROWS = [-8, -2.7, 2.7, 8];
const LAMPS_ALONG = [-15.4, -11, -6.6, -2.2, 2.2, 6.6, 11, 15.4];
const LAMP_Y = 11.3;
/** The high windows of each end wall: the middles of them across it, and their size, frame and bars as painted (see gymWindowCanvas). */
export const GYM_WINDOWS = { across: [-9.6, -4.8, 0, 4.8, 9.6], y: 9.2, wide: 3.6, tall: 2.8 };

const WOOD = 0xb98a54, WOOD_DARK = 0x8d6337, STEEL = 0x59626b, DARK = 0x23282e, MAT_BLUE = 0x1c4f94;

// --- Light ---

/**
 * The hall seen in its varnish: the floor's shine, worked out from the hall's own shape. Each
 * point looks up along the mirrored line of sight, finds which wall or the roof it meets, and
 * takes the colour there - windows, lamps, padding, bleachers - softer the further off it is,
 * and stronger the lower the view, as varnish shines. It stands in for the plain sheen the
 * surroundings would give, and takes no second drawing of the hall.
 */
export function shineLikeVarnish<T extends THREE.MeshStandardMaterial>(material: T): T {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vHall;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vec3 shineWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vHall = vec3(6.5 - shineWorld.z, shineWorld.y, shineWorld.x - 5.5);`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vHall;
        float shineHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
        float shineNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(shineHash(i), shineHash(i + vec2(1.0, 0.0)), f.x), mix(shineHash(i + vec2(0.0, 1.0)), shineHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        // 1 within half of the middle, falling to 0 over the blur.
        float shineBand(float at, float half_, float blur) { return 1.0 - smoothstep(half_ - blur, half_ + blur, abs(at)); }
        vec3 hallSeen(vec3 from, vec3 d) {
          float side = ((d.x > 0.0 ? 1.0 : -1.0) * ${HALF_W}.0 - from.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x);
          float end = ((d.z > 0.0 ? 1.0 : -1.0) * ${HALF_L}.0 - from.z) / (abs(d.z) < 1e-4 ? 1e-4 : d.z);
          float roof = (${LAMP_Y} - from.y) / max(d.y, 1e-4);
          float t = min(min(side, end), roof);
          vec3 h = from + d * t;
          float blur = 0.075 + t * 0.024;
          if (roof <= min(side, end)) {
            float lamps = 0.0;
            float along = h.z - 4.4 * clamp(floor(h.z / 4.4), -4.0, 3.0) - 2.2;
            lamps += shineBand(h.x + 8.0, 0.35, blur) + shineBand(h.x + 2.7, 0.35, blur) + shineBand(h.x - 2.7, 0.35, blur) + shineBand(h.x - 8.0, 0.35, blur);
            return vec3(0.2, 0.21, 0.23) + vec3(1.0, 0.97, 0.9) * lamps * shineBand(along, 0.8, blur) * 1.85;
          }
          vec3 wall = mix(vec3(0.045, 0.06, 0.085), vec3(0.42, 0.42, 0.41), smoothstep(2.9 - blur, 2.9 + blur, h.y));
          wall *= 1.0 - 0.35 * smoothstep(7.0, 12.0, h.y);
          if (end < side) {
            float pane = h.x - 4.8 * clamp(floor(h.x / 4.8 + 0.5), -2.0, 2.0);
            float window_ = shineBand(pane, 1.8, blur) * shineBand(h.y - ${GYM_WINDOWS.y}, ${GYM_WINDOWS.tall / 2}, blur);
            wall = mix(wall, vec3(0.02, 0.07, 0.2), shineBand(h.x, 5.2, blur) * (1.0 - smoothstep(2.25 - blur, 2.25 + blur, h.y)));
            return wall + vec3(1.5, 1.6, 1.7) * window_ * (h.z < 0.0 ? 1.25 : 0.7);
          }
          return mix(wall, vec3(0.03, 0.065, 0.14), shineBand(h.z, 11.0, blur) * (1.0 - smoothstep(1.9 - blur, 1.9 + blur, h.y)));
        }`)
      .replace("#include <opaque_fragment>", `
        vec3 shineEye = vec3(6.5 - cameraPosition.z, cameraPosition.y, cameraPosition.x - 5.5);
        vec3 shineLook = normalize(vHall - shineEye);
        if (shineLook.y < 0.0) {
          float worn = shineNoise(vHall.xz * 0.55) * 0.6 + shineNoise(vHall.xz * 2.3) * 0.4;
          vec3 bounce = vec3(shineLook.x, -shineLook.y, shineLook.z);
          // Boards never lie quite flat, so what they show wavers a little from one to the next.
          bounce.xz += (vec2(shineNoise(vHall.xz * vec2(9.0, 1.3)), shineNoise(vHall.zx * vec2(1.1, 7.0))) - 0.5) * 0.022;
          float facing = 1.0 - clamp(-shineLook.y, 0.0, 1.0);
          // Years of games have dulled it, most out in the court where the feet go.
          float walked = (1.0 - smoothstep(6.0, 11.0, abs(vHall.x))) * (1.0 - smoothstep(12.0, 17.0, abs(vHall.z)));
          float shine = (0.04 + 0.6 * pow(facing, 4.0)) * mix(0.64, 1.0, worn) * mix(1.0, 0.82, walked);
          outgoingLight -= reflectedLight.indirectSpecular;
          outgoingLight = mix(outgoingLight, hallSeen(vec3(vHall.x, 0.0, vHall.z), normalize(bounce)), clamp(shine, 0.0, 0.55));
        }
        #include <opaque_fragment>`);
  };
  return material;
}

/** A surface of soft light or shade: triangles with their own colour and strength at each corner. */
class SoftSurface {
  private readonly position: number[] = [];
  private readonly colour: number[] = [];

  /** A sheet over `across` x `down` cells, each corner placed and given its strength by `at` (0..1 each way). */
  sheet(across: number, down: number, hex: number, at: (u: number, v: number) => [number, number, number, number]): void {
    const tint = new THREE.Color(hex);
    for (let i = 0; i < across; i++) for (let j = 0; j < down; j++) {
      const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]];
      for (const [a, b] of corners) {
        const [x, y, z, strength] = at(a / across, b / down);
        this.position.push(x, y, z);
        this.colour.push(tint.r, tint.g, tint.b, strength);
      }
    }
  }

  mesh(additive: boolean): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colour, 4));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      // In front of the painted lines on the floor, which go up to four steps (see lineMaterial).
      polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10,
    }));
    mesh.userData.skipAo = true;
    return mesh;
  }
}

/** Shade gathering towards a wall's top, foot and ends, away from the lamps. `end` walls face along z. */
export function wallShade(hall: GymHall, end: boolean, side: number): THREE.Mesh {
  const shade = new SoftSurface();
  const length = end ? hall.width : hall.length;
  const out = side * ((end ? hall.length : hall.width) / 2 - 0.012);
  shade.sheet(16, 12, 0x0b0f16, (u, v) => {
    const along = (u - 0.5) * length, y = v * hall.height;
    const corner = Math.abs(u - 0.5) * 2;
    const dark = 0.5 * THREE.MathUtils.smoothstep(v, 0.52, 1) + 0.3 * corner ** 5 + 0.14 * (1 - THREE.MathUtils.smoothstep(v, 0, 0.3));
    return end ? [along, y, out, Math.min(0.62, dark)] : [out, y, along, Math.min(0.62, dark)];
  });
  return shade.mesh(false);
}

/** The lamps: rows of high-bay fittings hung from the trusses, each with its glow. */
export function createGymLamps(): THREE.Group {
  const group = new THREE.Group();
  const cases = new Pieces(), lenses = new Pieces();
  const halos = billboards(LAMP_ROWS.length * LAMPS_ALONG.length);
  let index = 0;
  for (const x of LAMP_ROWS) for (const z of LAMPS_ALONG) {
    cases.box(x, LAMP_Y + 0.12, z, 0.78, 0.13, 1.66, 0x7d868f);
    cases.box(x, LAMP_Y + 0.22, z, 0.2, 0.1, 1.2, 0x5b646d);
    for (const end of [-0.7, 0.7]) cases.bar([x, LAMP_Y + 0.2, z + end], [x, 12.45, z + end], 0.012, 0x4a525a, 4);
    for (const half of [-0.19, 0.19]) lenses.box(x + half, LAMP_Y + 0.045, z, 0.31, 0.03, 1.5, 0xfffaf0);
    halos.set(index++, new THREE.Vector3(x, LAMP_Y - 0.05, z), 2.7, 0xfff0d8, 0.2);
  }
  const casing = cases.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }));
  casing.castShadow = false;
  const lens = lenses.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }));
  lens.castShadow = lens.receiveShadow = false;
  group.add(casing, lens, halos.mesh);
  return group;
}

/** A window with the width of its frame and half that of its bars, and the columns standing before them. */
const WINDOW = { ...GYM_WINDOWS, frameX: 0.155, frameY: 0.22, bar: 0.06 };
const COLUMNS = [-12, -6, 6, 12];
const COLUMN_WIDTH = 0.38;

/**
 * The sun through the windows of the -z end: the shape of each one's panes thrown on the floor, and
 * on the side wall where it gets that far, with faint shafts down to them. `sun` is how far the
 * light carries across and along the hall for each metre it falls: the way of the light that
 * casts the hall's shadows, so the two always agree. The wall's share is apart, to go when the
 * wall is cut away.
 */
export function createGymSun(sun: { across: number; along: number }): { hall: THREE.Group; wall: THREE.Mesh } {
  /** Where light through (x, y) of the end wall lands, and how far down it has come. */
  const lands = (x: number, y: number): { at: [number, number, number]; fall: number; onWall: boolean } => {
    const fall = Math.min(y, (HALF_W - 0.015 - x) / sun.across);
    return { at: [x + sun.across * fall, Math.max(0.006, y - fall), -HALF_L + sun.along * fall], fall, onWall: fall < y };
  };
  // Edges blur with the distance, as the sun is not a point.
  const blur = 0.03;
  const inside = (value: number, low: number, high: number): number =>
    THREE.MathUtils.clamp((value - low) / blur / 2 + 0.5, 0, 1) * THREE.MathUtils.clamp((high - value) / blur / 2 + 0.5, 0, 1);
  const halfX = WINDOW.wide / 2 - WINDOW.frameX, halfY = WINDOW.tall / 2 - WINDOW.frameY;
  // A column stands out from the wall, so light slanting past it is stopped a little to one side too.
  const slant = COLUMN_WIDTH * sun.across / sun.along;
  const stopped = COLUMNS.map(column => [column - COLUMN_WIDTH / 2 - slant, column + COLUMN_WIDTH / 2]);
  /** How much light comes through a point of the end wall, `x` and `y` from the middle of the window at `middle`. */
  const through = (middle: number, x: number, y: number): number => {
    let light = (inside(x, -halfX, -WINDOW.bar) + inside(x, WINDOW.bar, halfX)) * (inside(y, -halfY, -WINDOW.bar) + inside(y, WINDOW.bar, halfY));
    for (const [low, high] of stopped) light *= 1 - inside(middle + x, low, high);
    return light;
  };
  /** Lines to cut a window's light along: both sides of every edge, and no more than 15 cm apart. */
  const cuts = (half: number, edges: number[]): number[] => {
    const at = [-half, half, ...edges.flatMap(edge => [edge - blur, edge + blur])].filter(value => Math.abs(value) <= half).sort((p, q) => p - q);
    return at.flatMap((value, i) => {
      const next = at[i + 1] ?? value, steps = Math.ceil((next - value) / 0.15);
      return i === at.length - 1 ? [value] : Array.from({ length: steps }, (_, k) => value + (next - value) * k / steps);
    });
  };

  const floor: number[][] = [[], []], wall: number[][] = [[], []];
  const tint = new THREE.Color(0xffd9a0), shafts = new SoftSurface();
  const rows = cuts(halfY + blur, [-halfY, -WINDOW.bar, WINDOW.bar, halfY]);
  for (const middle of WINDOW.across) {
    const columns = cuts(halfX + blur, [-halfX, -WINDOW.bar, WINDOW.bar, halfX, ...stopped.flat().map(edge => edge - middle)]);
    for (let i = 0; i < columns.length - 1; i++) for (let j = 0; j < rows.length - 1; j++) {
      const [position, colour] = lands(middle + (columns[i] + columns[i + 1]) / 2, WINDOW.y + (rows[j] + rows[j + 1]) / 2).onWall ? wall : floor;
      for (const [a, b] of [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]]) {
        const x = columns[a], y = rows[b];
        const strength = 1.25 * through(middle, x, y);
        position.push(...lands(middle + x, WINDOW.y + y).at);
        colour.push(tint.r * strength, tint.g * strength, tint.b * strength);
      }
    }
    for (const depth of [-0.9, 0, 0.9]) {
      shafts.sheet(8, 8, 0xffe2b8, (u, v) => {
        const x = middle + (u - 0.5) * WINDOW.wide, y = WINDOW.y + depth;
        const fall = lands(x, y).fall * v;
        return [x + sun.across * fall, y - fall + 0.02, -HALF_L + 0.06 + sun.along * fall, 0.034 * Math.sin(u * Math.PI) * (1 - v) ** 0.8];
      });
    }
  }
  // Light multiplies what it falls on, so the boards, the paint and the shadows all show through it.
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor,
    // In front of the painted lines on the floor, which go up to four steps (see lineMaterial).
    polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10,
  });
  // Drawn straight to the screen (as on a phone), what is under it is already in screen values, so the
  // brightening is turned into the same: linearToOutputTexel only changes a value when it is.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <colorspace_fragment>", `
      if (linearToOutputTexel(vec4(0.5)).r > 0.6) gl_FragColor.rgb = pow(1.0 + gl_FragColor.rgb, vec3(0.3)) - 1.0;`);
  };
  const lit = ([position, colour]: number[][]): THREE.Mesh => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.skipAo = true;
    return mesh;
  };
  const beams = shafts.mesh(true);
  beams.renderOrder = 2;
  const hall = new THREE.Group();
  hall.add(lit(floor), beams);
  return { hall, wall: lit(wall) };
}

/** Marks a season of games leaves: dark rubber scuffs curving across the boards. */
export function createScuffs(): THREE.Mesh {
  const random = seededRandom(20261222), marks = new SoftSurface();
  for (let k = 0; k < 170; k++) {
    // Thickest under the hoops and round the middle, where the play turns.
    const busy = random();
    const spread = busy < 0.7 ? 4.2 : 9;
    const x = THREE.MathUtils.clamp((random() + random() - 1) * spread, -10.5, 10.5);
    const z = busy < 0.35 ? -10.5 + (random() - 0.5) * 8 : busy < 0.7 ? 10.5 + (random() - 0.5) * 8 : (random() - 0.5) * 32;
    const long = 0.12 + random() * 0.4, wide = 0.008 + random() * 0.018, turn = random() * Math.PI * 2, bend = (random() - 0.5) * 1.6;
    const strength = 0.1 + random() * 0.2;
    marks.sheet(5, 2, 0x1c1712, (u, v) => {
      const angle = turn + bend * (u - 0.5), out = (u - 0.5) * long, off = (v - 0.5) * wide;
      return [x + Math.cos(angle) * out - Math.sin(angle) * off, 0.0065, z + Math.sin(angle) * out + Math.cos(angle) * off,
        strength * Math.sin(u * Math.PI) * (1 - Math.abs(v - 0.5) * 2)];
    });
  }
  return marks.mesh(false);
}

// --- What is on the walls ---

/** A plane showing part of the signs' picture: a sheet 1 wide and 1 tall cut from `cell` of it. */
const SIGNS = { width: 1024, height: 512 };
const CELLS = {
  score: [0, 0, 640, 256],
  exit: [640, 0, 256, 128],
  clock: [896, 0, 128, 128],
  notices: [640, 128, 384, 128],
  basketball: [0, 256, 256, 256],
  badminton: [256, 256, 256, 256],
  volleyball: [512, 256, 256, 256],
  gymnastics: [768, 256, 256, 256],
} as const;

function paintSigns(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = SIGNS.width;
  canvas.height = SIGNS.height;
  const c = canvas.getContext("2d")!;
  const cell = (name: keyof typeof CELLS, paint: (w: number, h: number) => void): void => {
    const [x, y, w, h] = CELLS[name];
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    paint(w, h);
    c.restore();
  };
  const text = (words: string, x: number, y: number, size: number, colour: string, weight = "bold"): void => {
    c.font = `${weight} ${size}px Arial, sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = colour;
    c.fillText(words, x, y);
  };
  // Seven bars to a digit, as an electric scoreboard's are.
  const digit = (value: number, x: number, y: number, size: number, lit: string): void => {
    const on = ["abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abcdfg"][value];
    const w = size * 0.52, h = size, t = size * 0.12;
    const bars: Record<string, [number, number, number, number]> = {
      a: [t, 0, w - 2 * t, t], b: [w - t, t, t, h / 2 - 1.5 * t], c: [w - t, h / 2 + t / 2, t, h / 2 - 1.5 * t], d: [t, h - t, w - 2 * t, t],
      e: [0, h / 2 + t / 2, t, h / 2 - 1.5 * t], f: [0, t, t, h / 2 - 1.5 * t], g: [t, h / 2 - t / 2, w - 2 * t, t],
    };
    for (const [name, [bx, by, bw, bh]] of Object.entries(bars)) {
      c.fillStyle = on.includes(name) ? lit : "#1d2024";
      c.fillRect(x + bx, y + by, bw, bh);
    }
  };
  cell("score", (w, h) => {
    c.fillStyle = "#0d1013";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#aeb6bd";
    c.lineWidth = 8;
    c.strokeRect(4, 4, w - 8, h - 8);
    text("HOME", 110, 42, 34, "#e8ecef");
    text("GUEST", w - 110, 42, 34, "#e8ecef");
    text("PERIOD", w / 2, 176, 22, "#e8ecef");
    for (const [i, value] of [4, 8].entries()) digit(value, 46 + i * 68, 76, 104, "#ff5a2c");
    for (const [i, value] of [4, 5].entries()) digit(value, w - 174 + i * 68, 76, 104, "#ff5a2c");
    for (const [i, value] of [0, 0].entries()) digit(value, w / 2 - 88 + i * 42, 62, 66, "#ffc23a");
    for (const [i, value] of [0, 0].entries()) digit(value, w / 2 + 16 + i * 42, 62, 66, "#ffc23a");
    c.fillStyle = "#ffc23a";
    c.fillRect(w / 2 - 4, 80, 8, 8);
    c.fillRect(w / 2 - 4, 108, 8, 8);
    digit(4, w / 2 - 12, 194, 40, "#ff5a2c");
  });
  cell("exit", (w, h) => {
    c.fillStyle = "#0b8a4a";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = c.fillStyle = "#f4fff8";
    c.lineCap = c.lineJoin = "round";
    // The running figure, the doorway and the arrow of the usual sign.
    c.beginPath();
    c.arc(84, 28, 9, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = 11;
    const limb = (...points: [number, number][]): void => {
      c.beginPath();
      points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.stroke();
    };
    limb([76, 46], [68, 74]);
    c.lineWidth = 7;
    limb([76, 46], [94, 58], [106, 50]);
    limb([75, 47], [56, 50], [48, 64]);
    limb([68, 74], [88, 84], [84, 106]);
    limb([68, 74], [58, 92], [36, 96]);
    c.fillRect(116, 14, 34, 100);
    c.lineWidth = 9;
    limb([172, 64], [234, 64]);
    limb([212, 42], [234, 64], [212, 86]);
  });
  cell("clock", (w, h) => {
    c.fillStyle = "#20252a";
    c.beginPath();
    c.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#f6f7f5";
    c.beginPath();
    c.arc(w / 2, h / 2, w / 2 - 6, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = "#181b1e";
    const hand = (turn: number, from: number, to: number, width: number): void => {
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(w / 2 + Math.sin(turn) * from, h / 2 - Math.cos(turn) * from);
      c.lineTo(w / 2 + Math.sin(turn) * to, h / 2 - Math.cos(turn) * to);
      c.stroke();
    };
    for (let hour = 0; hour < 12; hour++) hand(hour / 12 * Math.PI * 2, hour % 3 ? 48 : 43, 54, hour % 3 ? 3 : 5);
    hand((4 + 20 / 60) / 12 * Math.PI * 2, -6, 28, 6);
    hand(20 / 60 * Math.PI * 2, -8, 44, 4);
  });
  cell("notices", (w, h) => {
    c.fillStyle = "#6f5133";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b08a5c";
    c.fillRect(8, 8, w - 16, h - 16);
    const random = seededRandom(41);
    const papers = ["#f5f3ea", "#ffe98c", "#bfe0f4", "#f5f3ea", "#f7c4b8", "#d3ecc4", "#f5f3ea"];
    papers.forEach((paper, i) => {
      const x = 18 + i * 51, y = 18 + random() * 20, tall = 54 + random() * 24;
      c.fillStyle = paper;
      c.fillRect(x, y, 42, tall);
      c.fillStyle = "#5b6168";
      c.fillRect(x + 6, y + 7, 30, 5);
      for (let row = 0; row < 5; row++) c.fillRect(x + 6, y + 20 + row * 7, 18 + random() * 12, 2);
    });
  });
  const banner = (name: keyof typeof CELLS, ground: string, words: string, draw: (x: number, y: number) => void): void => cell(name, (w, h) => {
    c.fillStyle = ground;
    c.fillRect(0, 0, w, h);
    c.fillStyle = "rgba(255,255,255,0.9)";
    c.fillRect(0, 10, w, 5);
    c.fillRect(0, h - 15, w, 5);
    draw(w / 2, 104);
    text(words, w / 2, 206, 33, "#ffffff");
  });
  const ball = (x: number, y: number, colour: string, seams: () => void): void => {
    c.save();
    c.beginPath();
    c.arc(x, y, 62, 0, Math.PI * 2);
    c.fillStyle = colour;
    c.fill();
    c.clip();
    c.strokeStyle = "#1b1b1b";
    c.lineWidth = 5;
    seams();
    c.restore();
  };
  const arc = (x: number, y: number, r: number, from = 0, to = Math.PI * 2): void => {
    c.beginPath();
    c.arc(x, y, r, from, to);
    c.stroke();
  };
  banner("basketball", "#9c2f24", "BASKETBALL", (x, y) => ball(x, y, "#e58331", () => {
    c.fillStyle = "#1b1b1b";
    c.fillRect(x - 2.5, y - 62, 5, 124);
    c.fillRect(x - 62, y - 2.5, 124, 5);
    arc(x - 88, y, 62);
    arc(x + 88, y, 62);
  }));
  banner("badminton", "#1f6b4a", "BADMINTON", (x, y) => {
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.moveTo(x - 14, y + 30);
    c.lineTo(x - 50, y - 58);
    c.quadraticCurveTo(x, y - 78, x + 50, y - 58);
    c.lineTo(x + 14, y + 30);
    c.fill();
    c.strokeStyle = "#1f6b4a";
    c.lineWidth = 3;
    for (const lean of [-30, -10, 10, 30]) {
      c.beginPath();
      c.moveTo(x + lean * 0.35, y + 30);
      c.lineTo(x + lean, y - 70);
      c.stroke();
    }
    c.fillStyle = "#f0d9a4";
    c.beginPath();
    c.arc(x, y + 38, 18, 0, Math.PI * 2);
    c.fill();
  });
  banner("volleyball", "#1d4f8f", "VOLLEYBALL", (x, y) => ball(x, y, "#f6f3e8", () => {
    c.strokeStyle = "#2d67b0";
    c.lineWidth = 6;
    for (const turn of [0, 1, 2]) {
      const a = turn / 3 * Math.PI * 2;
      for (const r of [58, 76, 94]) arc(x + Math.cos(a) * 62, y + Math.sin(a) * 62, r, a + Math.PI * 0.62, a + Math.PI * 1.1);
    }
  }));
  banner("gymnastics", "#5b3a86", "GYMNASTICS", (x, y) => {
    // A pair of rings on their straps.
    c.strokeStyle = "#ffffff";
    for (const side of [-34, 34]) {
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(x + side, y - 80);
      c.lineTo(x + side, y - 6);
      c.stroke();
      c.lineWidth = 10;
      arc(x + side, y + 24, 27);
    }
  });
  return canvas;
}

let signsTexture: THREE.CanvasTexture | undefined;

/** One material for every sign, lit by itself where `glow` is over nought. */
function signMaterial(glow: number, anisotropy: number): THREE.MeshStandardMaterial {
  if (!signsTexture) {
    signsTexture = new THREE.CanvasTexture(paintSigns());
    signsTexture.colorSpace = THREE.SRGBColorSpace;
    signsTexture.anisotropy = anisotropy;
  }
  return new THREE.MeshStandardMaterial({
    map: signsTexture, roughness: 0.8, transparent: false, alphaTest: 0.5,
    emissive: glow > 0 ? 0xffffff : 0x000000, emissiveMap: glow > 0 ? signsTexture : null, emissiveIntensity: glow,
  });
}

function sign(name: keyof typeof CELLS, wide: number, tall: number, material: THREE.Material, place: THREE.Matrix4): THREE.Mesh {
  const [x, y, w, h] = CELLS[name];
  const geometry = new THREE.PlaneGeometry(wide, tall), uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * w) / SIGNS.width, 1 - (y + (1 - uv.getY(i)) * h) / SIGNS.height);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.applyMatrix4(place);
  mesh.receiveShadow = true;
  return mesh;
}

/** A solid holder of coloured kit: every piece shares this look, so they merge into one draw. */
const kitMaterial = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 });

/** The hall's light comes in over the walls on the -1 sides, so nothing fixed to those throws a shadow into the hall. */
function litFromAcross(mesh: THREE.Mesh, side: number): THREE.Mesh {
  mesh.castShadow = side === 1;
  return mesh;
}

/**
 * What is fixed to the walls, each in its own wall's group so it goes when that wall is cut away.
 * `endWalls` and `sideWalls` are keyed by which side they stand on.
 */
export function* addWallFittings(endWalls: ReadonlyMap<number, THREE.Group>, sideWalls: ReadonlyMap<number, THREE.Group>, anisotropy: number): Build<void> {
  const plain = signMaterial(0, anisotropy), lit = signMaterial(0.9, anisotropy), scoreLit = signMaterial(1.1, anisotropy);
  const kit = kitMaterial();
  yield "gym: signs";
  for (const end of [-1, 1]) {
    const wall = endWalls.get(end)!;
    const turn = end === -1 ? 0 : Math.PI;
    // `right` runs to the right as you face the wall.
    const on = (right: number, y: number, out = 0.04): THREE.Matrix4 => placed(-end * right, y, end * (HALF_L - out), turn);
    const banners = end === -1 ? ["basketball", "badminton"] as const : ["volleyball", "gymnastics"] as const;
    wall.add(sign(banners[0], 2.1, 2.1, plain, on(-3.1, 6.1, 0.06)), sign(banners[1], 2.1, 2.1, plain, on(3.1, 6.1, 0.06)));
    wall.add(sign("clock", 0.95, 0.95, plain, on(0, 6.35, 0.1)));
    for (const door of [-9.2, 9.2]) wall.add(sign("exit", 0.72, 0.36, lit, on(door, 2.72, 0.09)));
    wall.add(sign("notices", 1.5, 0.5, plain, on(-7.05, 1.75, 0.06)));
    const pieces = new Pieces();
    for (const right of [-3.1, 3.1]) {
      pieces.at(on(right, 0));
      pieces.bar([-1.12, 7.17, 0.03], [1.12, 7.17, 0.03], 0.022, STEEL);
    }
    for (const door of [-9.2, 9.2]) {
      pieces.at(on(door, 0));
      pieces.box(0, 2.72, -0.02, 0.78, 0.42, 0.08, 0x2b3137);
      // Extinguisher on its bracket beside the door, with its sign above.
      pieces.at(on(door + (door < 0 ? 1.42 : -1.42), 0));
      pieces.add(new THREE.CylinderGeometry(0.075, 0.075, 0.44, 12).translate(0, 0.86, 0.09), 0xb3211c);
      pieces.add(new THREE.SphereGeometry(0.075, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.08, 0.09), 0xb3211c);
      pieces.box(0, 1.19, 0.09, 0.05, 0.09, 0.05, DARK);
      pieces.bar([0.02, 1.17, 0.1], [0.1, 0.82, 0.14], 0.012, DARK, 5);
      pieces.box(0, 1.55, 0, 0.17, 0.24, 0.01, 0xb3211c);
    }
    wall.add(litFromAcross(pieces.mesh(kit), end));
    yield "gym: end wall";
  }
  for (const side of [-1, 1]) {
    const wall = sideWalls.get(side)!;
    const turn = side === -1 ? Math.PI / 2 : -Math.PI / 2;
    const on = (z: number, out = 0): THREE.Matrix4 => placed(side * (HALF_W - out), 0, z, turn);
    // Climbing bars between the columns past each end of the bleachers.
    const pieces = new Pieces();
    for (const z of [-16.95, -13, 13, 16.95]) for (const half of [-0.95, 0.95]) {
      pieces.at(on(z + half, 0));
      for (const post of [-0.9, 0, 0.9]) pieces.box(post, 1.35, 0.07, 0.05, 2.7, 0.13, WOOD_DARK);
      for (let rung = 0; rung < 15; rung++) pieces.bar([-0.9, 0.18 + rung * 0.176, 0.13], [0.9, 0.18 + rung * 0.176, 0.13], 0.019, WOOD, 6);
    }
    wall.add(litFromAcross(pieces.mesh(kit), side));
    yield "gym: climbing bars";
  }
  // The scoreboard, high over the bleachers the juggler faces.
  const faced = sideWalls.get(-1)!;
  const board = new Pieces().at(placed(-HALF_W, 0, 0, Math.PI / 2));
  board.box(0, 6.2, 0.1, 4.2, 1.74, 0.2, 0x2a3036);
  faced.add(litFromAcross(board.mesh(kit), -1), sign("score", 4, 1.6, scoreLit, placed(-HALF_W + 0.22, 6.2, 0, Math.PI / 2)));
}

// --- What stands on the floor ---

/** The frame each hoop hangs from: a mast slanting up to the roof, braced forward to the next truss.
 * The `braces` go with the roof when it is cut away. */
export function addHoopFrame(pieces: Pieces, braces: Pieces, end: number, boardZ: number): void {
  pieces.at(new THREE.Matrix4());
  const roof = 11.62;
  const back = end * 15, front = end * 9;
  const mast = (y: number): number => THREE.MathUtils.lerp(boardZ + end * 0.32, back, (y - 3.0) / (roof - 3.0));
  for (const x of [-0.62, 0.62]) {
    pieces.bar([x, 3.0, mast(3.0)], [x, roof, back], 0.05, STEEL, 8);
    braces.bar([x, 6.6, mast(6.6)], [x, roof, front], 0.036, STEEL, 8);
    for (const y of [3.12, 3.72]) pieces.bar([x, y, mast(y)], [x * 0.75, y, boardZ + end * 0.03], 0.028, STEEL, 6);
  }
  for (const y of [3.12, 3.72, 5.2, 6.6, 8.4, 10.2]) pieces.bar([-0.62, y, mast(y)], [0.62, y, mast(y)], 0.03, STEEL, 6);
  for (const [low, high] of [[3.72, 5.2], [5.2, 6.6], [6.6, 8.4], [8.4, 10.2]]) {
    pieces.bar([-0.62, low, mast(low)], [0.62, high, mast(high)], 0.016, STEEL, 5);
    pieces.bar([0.62, low, mast(low)], [-0.62, high, mast(high)], 0.016, STEEL, 5);
  }
  // Foam along the backboard's lower edge.
  pieces.box(0, 2.88, boardZ, 1.84, 0.07, 0.08, MAT_BLUE);
}

const CLUB_SHAPE: [number, number][] = [[0.001, 0], [0.018, 0.004], [0.018, 0.02], [0.0115, 0.03], [0.012, 0.2], [0.024, 0.28], [0.042, 0.37], [0.045, 0.42], [0.036, 0.49], [0.026, 0.515], [0.001, 0.52]];

/** A club lying down along +x, on the floor or whatever it lies on, white-handled. */
function lyingClub(pieces: Pieces, place: THREE.Matrix4, colour: number): void {
  pieces.at(place);
  pieces.add(new THREE.LatheGeometry(CLUB_SHAPE.map(([x, y]) => new THREE.Vector2(x, y)), 10).rotateZ(-Math.PI / 2 + 0.05).translate(-0.26, 0.022, 0),
    point => (point.x < 0 ? 0xeceae4 : point.x > 0.245 ? DARK : colour));
}

/** A sports bag along x, its top sagging a little, with handles and a pocket. */
function sportsBag(pieces: Pieces, place: THREE.Matrix4, colour: number, trim: number): void {
  pieces.at(place);
  const body = new RoundedBoxGeometry(0.58, 0.28, 0.28, 3, 0.1).translate(0, 0.14, 0);
  const points = body.getAttribute("position");
  for (let i = 0; i < points.count; i++) if (points.getY(i) > 0.18) points.setY(i, points.getY(i) - 0.05 * Math.cos(points.getX(i) * 4) ** 2);
  body.computeVertexNormals();
  pieces.add(body, colour);
  for (const x of [-0.17, 0.17]) pieces.add(new RoundedBoxGeometry(0.03, 0.27, 0.292, 1, 0.012).translate(x, 0.127, 0), trim);
  pieces.add(new THREE.TorusGeometry(0.17, 0.011, 5, 14, Math.PI).translate(0, 0.2, 0.09), trim);
  pieces.add(new THREE.TorusGeometry(0.17, 0.011, 5, 14, Math.PI).rotateX(1.1).translate(0, 0.2, 0.12), trim);
}

function bottle(pieces: Pieces, place: THREE.Matrix4, colour: number): void {
  pieces.at(place);
  pieces.add(new THREE.LatheGeometry([[0.001, 0], [0.034, 0], [0.036, 0.02], [0.036, 0.09], [0.031, 0.105], [0.036, 0.12], [0.034, 0.165], [0.016, 0.19], [0.016, 0.215], [0.001, 0.216]].map(([x, y]) => new THREE.Vector2(x, y)), 12),
    point => (point.y > 0.186 ? 0x2b3036 : colour));
}

/** A jacket thrown down: a rumpled heap. */
function jacket(pieces: Pieces, place: THREE.Matrix4, colour: number, seed: number): void {
  pieces.at(place);
  const random = seededRandom(seed), phase = random() * 6;
  const cloth = new THREE.PlaneGeometry(0.62, 0.46, 14, 10).rotateX(-Math.PI / 2);
  const points = cloth.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), z = points.getZ(i);
    const edge = Math.min(1, (0.31 - Math.abs(x)) * 9) * Math.min(1, (0.23 - Math.abs(z)) * 9);
    points.setXYZ(i, x + Math.sin(z * 17 + phase) * 0.035, 0.008 + edge * (0.05 + 0.025 * Math.sin(x * 21 + phase) + 0.02 * Math.cos(z * 27 + x * 9 + phase)), z + Math.sin(x * 13 + phase) * 0.04);
  }
  cloth.computeVertexNormals();
  pieces.add(cloth, colour);
}

/** A trestle table with spare props on it. */
function propTable(pieces: Pieces, place: THREE.Matrix4): void {
  const on = (x: number, y: number, z: number, yaw = 0): THREE.Matrix4 => place.clone().multiply(placed(x, y, z, yaw));
  pieces.at(place);
  pieces.box(0, 0.73, 0, 1.7, 0.035, 0.7, 0xcfc8ba);
  for (const x of [-0.7, 0.7]) {
    for (const z of [-0.26, 0.26]) pieces.bar([x, 0, z], [x, 0.72, z], 0.015, STEEL);
    pieces.bar([x, 0.2, -0.26], [x, 0.2, 0.26], 0.012, STEEL);
  }
  [0xd6322c, 0xf0c22e, 0x2f8f4e].forEach((colour, i) => lyingClub(pieces, on(-0.5, 0.75, -0.16 + i * 0.13, 0.08 * (i - 1)), colour));
  pieces.at(on(0.12, 0.75, 0.02));
  [0xf0772b, 0x2c6fd0, 0xf0772b, 0xf6e34a].forEach((colour, i) =>
    pieces.add(new THREE.RingGeometry(0.115, 0.16, 28).rotateX(-Math.PI / 2).translate(i * 0.008, 0.006 + i * 0.006, i * 0.01), colour));
  for (const [x, z, colour] of [[0.45, 0.14, 0xd6322c], [0.53, 0.2, 0xf0c22e], [0.52, 0.09, 0x2c6fd0], [0.62, 0.15, 0x2f8f4e], [0.66, -0.12, 0xe9e6dd]] as const) {
    pieces.at(on(x, 0.75, z));
    pieces.add(new THREE.SphereGeometry(0.036, 14, 10).translate(0, 0.036, 0), colour);
  }
}

/** A cage of basketballs on wheels. */
function ballTrolley(pieces: Pieces, place: THREE.Matrix4): void {
  pieces.at(place);
  const w = 0.55, d = 0.36, low = 0.22, high = 0.98;
  for (const x of [-w, w]) for (const z of [-d, d]) {
    pieces.bar([x, 0.1, z], [x, high, z], 0.014, STEEL);
    pieces.add(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12).rotateX(Math.PI / 2).translate(x, 0.05, z), DARK);
  }
  for (const y of [low, 0.47, 0.72, high]) {
    for (const z of [-d, d]) pieces.bar([-w, y, z], [w, y, z], 0.01, STEEL, 5);
    for (const x of [-w, w]) pieces.bar([x, y, -d], [x, y, d], 0.01, STEEL, 5);
  }
  for (let k = 1; k < 6; k++) for (const z of [-d, d]) pieces.bar([-w + k * w / 3, low, z], [-w + k * w / 3, high, z], 0.006, STEEL, 4);
  const random = seededRandom(77);
  for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
    if (layer === 2 && random() < 0.35) continue;
    pieces.add(new THREE.SphereGeometry(0.12, 14, 10).translate(-0.38 + i * 0.253 + (layer % 2) * 0.02, low + 0.13 + layer * 0.23, -0.15 + j * 0.29), random() < 0.75 ? 0xc8682a : 0xe9e6dd);
  }
}

/** A unicycle leaning back against something behind it (-z), its wheel along x. */
function unicycle(pieces: Pieces, place: THREE.Matrix4, colour: number): void {
  pieces.at(place.clone().multiply(new THREE.Matrix4().makeRotationX(-0.24)));
  const r = 0.254;
  pieces.add(new THREE.TorusGeometry(r - 0.022, 0.024, 8, 30).translate(0, r, 0), DARK);
  pieces.add(new THREE.TorusGeometry(r - 0.05, 0.009, 5, 28).translate(0, r, 0), 0xb9c0c6);
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2;
    pieces.bar([0, r, k % 2 ? 0.025 : -0.025], [Math.cos(a) * (r - 0.05), r + Math.sin(a) * (r - 0.05), 0], 0.0022, 0xc9cfd4, 3);
  }
  pieces.bar([0, r, -0.075], [0, r, 0.075], 0.016, STEEL);
  for (const z of [-0.055, 0.055]) pieces.bar([0, r, z], [0, r * 2 + 0.06, z], 0.013, colour);
  pieces.box(0, r * 2 + 0.06, 0, 0.05, 0.03, 0.14, colour);
  pieces.bar([0, r * 2 + 0.06, 0], [0, 0.86, 0], 0.014, 0xb9c0c6);
  pieces.add(new RoundedBoxGeometry(0.3, 0.07, 0.13, 3, 0.032).translate(0, 0.89, 0), DARK);
  for (const s of [-1, 1]) {
    pieces.bar([0, r, s * 0.085], [s * 0.12, r - 0.04, s * 0.085], 0.009, 0xb9c0c6);
    pieces.box(s * 0.12, r - 0.04, s * 0.14, 0.09, 0.022, 0.1, DARK);
  }
}

/** A low wooden bench along x. */
function bench(pieces: Pieces, place: THREE.Matrix4, long: number): void {
  pieces.at(place);
  pieces.box(0, 0.32, 0, long, 0.04, 0.26, WOOD);
  pieces.box(0, 0.08, 0, long, 0.07, 0.09, WOOD_DARK);
  for (const x of [-long / 2 + 0.25, long / 2 - 0.25]) pieces.box(x, 0.16, 0, 0.05, 0.3, 0.3, WOOD_DARK);
}

/** Bags, benches, mats, props and the rest, along the foot of the bleachers and the walls. */
export function* createGymKit(): Build<THREE.Mesh> {
  const pieces = new Pieces();
  // Crash mats piled in one corner, the top one shifted.
  [[0, 0, MAT_BLUE], [0.05, 0.02, 0x1a4888], [-0.07, -0.04, MAT_BLUE]].forEach(([x, turn, colour], i) => {
    pieces.at(placed(12.95 + x, 0.155 + i * 0.31, 13, turn));
    pieces.add(new RoundedBoxGeometry(1.35, 0.3, 2.3, 2, 0.04), colour);
    pieces.box(0, 0, 0, 1.36, 0.045, 2.31, 0x163a6c);
  });
  // A vaulting box in the next.
  for (let tier = 0; tier < 5; tier++) pieces.at(placed(-12.85, 0.1 + tier * 0.19, -13.1)).box(0, 0, 0, 0.62 - tier * 0.035, 0.18, 1.45 - tier * 0.06, tier % 2 ? 0xc19660 : WOOD);
  pieces.at(placed(-12.85, 1.0, -13.1));
  pieces.add(new RoundedBoxGeometry(0.46, 0.14, 1.22, 3, 0.05), 0x7a4a2c);

  yield "kit: mats";
  propTable(pieces, placed(-6.98, 0, 18.35, Math.PI));
  ballTrolley(pieces, placed(6.95, 0, -18.35));
  bench(pieces, placed(-2.6, 0, -18.62), 2.6);
  bench(pieces, placed(2.4, 0, 18.62), 2.6);
  sportsBag(pieces, placed(-3.3, 0.34, -18.6, 0.1), 0x2b3138, 0xc7ccd1);
  jacket(pieces, placed(-2.2, 0.345, -18.62, 0.2), 0xa63a2b, 3);
  bottle(pieces, placed(-1.65, 0.34, -18.6), 0x4f9fd8);
  sportsBag(pieces, placed(2.9, 0, 18.1, 0.35), 0x9c2f24, 0xe5e2da);
  jacket(pieces, placed(1.7, 0.345, 18.62), 0x2f5f86, 5);
  bottle(pieces, placed(2.5, 0.34, 18.6), 0xe0e4e6);

  yield "kit: benches";
  // Along the foot of the bleachers. The front of the first step is 2.14 m from the wall.
  const front = 11.62;
  sportsBag(pieces, placed(front, 0, -9.6, Math.PI / 2 + 0.08), 0x1f4f8f, 0xdfe3e6);
  bottle(pieces, placed(front - 0.12, 0, -9.05), 0xd8dde0);
  lyingClub(pieces, placed(front - 0.02, 0, 4.6, 1.3), 0xd6322c);
  lyingClub(pieces, placed(front - 0.14, 0, 4.72, 1.52), 0xf0f0ea);
  lyingClub(pieces, placed(front + 0.08, 0, 4.7, 1.62), 0xd6322c);
  sportsBag(pieces, placed(front, 0, 5.5, Math.PI / 2 - 0.2), 0x32383f, 0xe08a2e);
  yield "kit: clubs";
  unicycle(pieces, placed(front + 0.09, 0, 8.4, -Math.PI / 2), 0xc62f2a);
  sportsBag(pieces, placed(-front, 0, -7.4, Math.PI / 2), 0x3b7a4d, 0xe5e2da);
  bottle(pieces, placed(-front + 0.05, 0, -6.95), 0x4f9fd8);
  sportsBag(pieces, placed(-front, 0, 1.9, Math.PI / 2 + 0.3), 0x7a2f56, 0xdadfe3);
  yield "kit: unicycle";
  unicycle(pieces, placed(-front - 0.09, 0, 6.6, Math.PI / 2), 0x2c6fd0);
  bottle(pieces, placed(-front + 0.05, 0, 2.5), 0xf0c22e);

  yield "kit: other side";
  // On the steps themselves, between the people.
  const step = (side: number, tier: number, z: number, yaw = 0): THREE.Matrix4 =>
    placed(side * (HALF_W - (5 - tier - 0.5) * 0.42 - 0.04), (tier + 1) * 0.38 + 0.045, z, Math.PI / 2 + yaw);
  jacket(pieces, step(1, 1, -7.3), 0x4a5560, 7);
  sportsBag(pieces, step(1, 2, 1.1), 0xb5642a, 0x2b3036);
  jacket(pieces, step(1, 0, 7.5, 0.2), 0x2f6f63, 11);
  bottle(pieces, step(1, 1, -2.3), 0x4f9fd8);
  jacket(pieces, step(-1, 1, -3.4), 0x8a3440, 13);
  sportsBag(pieces, step(-1, 2, 3.0), 0x2b3138, 0xc7ccd1);
  jacket(pieces, step(-1, 0, -9.4, 0.1), 0xd6b13c, 17);
  bottle(pieces, step(-1, 1, 4.9), 0xe0e4e6);

  const material = kitMaterial();
  material.side = THREE.DoubleSide;
  yield "kit: steps";
  return yield* pieces.meshInSteps(material);
}
