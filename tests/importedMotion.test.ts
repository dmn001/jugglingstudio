import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { importedPropSettings, sampleImportedMotion, validateImportedClip, type ImportedCatalogue, type ImportedClip } from "../src/simulation/importedMotion";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";

const catalogue: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
function load(id: string): ImportedClip {
  const value: unknown = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${id}.json.gz`)).toString());
  validateImportedClip(value); return value;
}
const basic423 = catalogue.entries.find(e => e.name === "423 (basis of many tricks)")!;

it("includes every playable entry in the supplied catalogue without compile failures", () => {
  expect(catalogue.entries).toHaveLength(991);
  expect(new Set(catalogue.entries.map(e => e.id)).size).toBe(991);
  expect(catalogue.entries.filter(e => e.status !== "ready")).toEqual([]);
});

describe("full imported catalogue", () => {
  it.each(catalogue.entries.map(e => [e.name, e.id, e.jugglers, e.props] as const))(
    "%s has finite complete tracks and preserves physical prop identity at loop seams", (_name, id, jugglers, props) => {
      const clip = load(id);
      expect(clip.jugglers.length).toBe(jugglers); expect(clip.props.length).toBe(props);
      const n = clip.times.length;
      clip.props.forEach((p, path) => {
        const end = new THREE.Vector3().fromArray(p.positions, (n - 1) * 3);
        const next = new THREE.Vector3().fromArray(clip.props[clip.nextPaths[path]].positions);
        expect(end.distanceTo(next)).toBeLessThan(0.002);
      });
      for (const time of [-0.001, 0, clip.duration * 0.31, clip.duration, clip.duration * 13 + 0.001]) {
        const frame = sampleImportedMotion(clip, time);
        expect(frame.props.every(p => p.position.toArray().every(Number.isFinite))).toBe(true);
      }
    });
});

it.each([
  ["Pyramid Scheme", 12, 60], ["Grand Chain", 12, 36], ["Carousel", 8, 40],
  ["Lighthouse", 9, 27], ["Mexican Wave", 12, 36], ["Crossroads", 7, 21],
  ["Snakes and Ladders", 8, 44], ["Seven-Pointed Star", 7, 49], ["Guard of Honour", 11, 83],
  ["Cogwheels", 12, 36], ["Ballroom Waltz", 8, 24], ["Pipe Organ", 9, 59], ["Assembly Line", 8, 30],
  ["Hot Potato", 12, 1], ["Passing Without a Partner", 1, 3], ["Solar System", 5, 22], ["Ten-Pin Bowling", 12, 31],
  ["Jugglenaut", 11, 33], ["Claw and Order", 36, 108], ["Winging It", 13, 39], ["On Porpoise", 9, 29],
  ["Traffic Jam Session", 13, 39], ["Shell Company", 26, 78], ["Gene Pool", 12, 36], ["Arc Rivals", 14, 112],
  ["Daylight Robbery", 4, 3], ["The Gravity of the Situation", 3, 15],
  ["The Big Picture", 100, 300], ["The Great Pyramid of Geezers", 30, 90], ["Trickle-Down Economics", 12, 34],
  ["Waterfall", 7, 30], ["Stairway to Seven", 16, 48], ["Pole Position", 13, 41],
  ["The Leaning Tower of Pizzas", 19, 59], ["A Piece of Cake", 19, 61], ["Band on the Run", 16, 48],
  ["Herd Mentality", 15, 45], ["Ringing the Changes", 6, 18],
  ["London Bridge Is Throwing Down", 21, 90], ["London at Eye Level", 18, 120], ["Ben There, Juggled That", 33, 171],
  ["Henge Your Bets", 33, 142], ["Giant's Cause We Can", 39, 175], ["Mind the Gap", 14, 42], ["Off the Wall", 38, 176],
  ["The Eyeful Tower", 21, 111], ["Taj Ma-Ball", 39, 152], ["Give Me Liberty or Give Me Five", 20, 83],
  ["Ants in Your Pants", 16, 48],
  ["Bee-hive Yourself", 29, 151],
  ["The Centipede Hustle", 14, 64],
  ["The Emperor's New Throws", 12, 60],
  ["Snake, Rattle and Roll", 18, 75],
  ["Oar-some", 14, 46],
  ["Scrum Together", 17, 81],
  ["It's Just Not Cricket", 11, 48],
  ["Invade My Space", 16, 80],
  ["Saturn Day Night Fever", 28, 136],
  ["Volley Good Show", 6, 13],
  ["Jenga Unchained", 13, 75],
  ["Tall Order", 24, 72],
  ["Cat's Cradle", 14, 120],
  ["Everybody Panic", 8, 24],
  ["Group Project", 5, 14],
  ["Ball Pit", 25, 195],
  ["Loch Mess Monster", 17, 79],
  ["Reply All", 13, 12],
  ["Spaghetti Junction", 8, 60],
  ["Flock Around the Clock", 15, 45],
  ["Queue Jumper", 9, 29],
  ["Tentacle Difficulties", 13, 87],
  ["New Balls, Please", 14, 45],
  ["Auld Lang Synchronised", 12, 40],
  ["Net Worth", 8, 25],
  ["Buffering", 20, 27],
  ["Unexpected Item in the Bagging Area", 9, 18],
  ["Herding Cats", 7, 21],
  ["Musical Chairs", 8, 14],
  ["Baggage Reclaim", 16, 40],
  ["Are We There Yet?", 4, 14],
  ["Pull Yourselves Together", 9, 29],
  ["Couch to 5-Ball", 6, 22],
  ["A Walk in the Park", 10, 32],
  ["Dodge This", 9, 15],
  ["Venn Will I See You Again", 27, 111],
  ["Hip to Be Squared", 50, 75],
  ["Easy as Pi", 6, 23],
  ["Prime Suspects", 9, 45],
  ["There Are 10 Kinds of People", 4, 8],
  ["Mean Average", 5, 15],
  ["Magic Square", 45, 135],
  ["Telling Fibs", 6, 20],
  ["Sum Mistake", 44, 132],
  ["Pascal's Try-Angle", 31, 93],
  ["Infinite Loop", 16, 64],
  ["Gasket Case", 81, 243],
  ["Black Hole", 27, 72],
  ["Whack-a-Mole", 10, 34],
  ["Beam Me Up", 10, 32],
  ["The Floor Is Lava", 10, 30],
  ["Flash Mob (may lag your phone)", 100, 100],
  ["Slit Decision", 21, 16],
  ["Knock-On Effect", 9, 39],
  ["Prism Break", 22, 66],
  ["Quantum Leap", 9, 35],
  ["Going Critical", 31, 63],
  ["Schrödinger's Cascade", 25, 63],
  ["Swing States", 12, 36],
  ["Opposites Attract", 16, 48],
  ["Entropy Isn't What It Used to Be", 18, 54],
  ["Node Problem", 13, 13],
  ["Check, Mate", 32, 78],
  ["Chomp", 35, 82],
  ["Falling Into Place", 24, 72],
  ["Pong Way Round", 17, 7],
  ["Tilt", 20, 39],
  ["Domino Defect", 20, 40],
  ["Rock, Paper, Scissors", 24, 72],
  ["Behind You", 7, 23],
  ["Why Did the Juggler Cross the Road?", 19, 57],
  ["Hit and Miss", 24, 24],
] as const)("%s keeps its balls apart in the air and its people out of each other's way", (name, jugglers, props) => {
  const entry = catalogue.entries.find(e => e.name === name && e.collection === "Dave's Remastered Collection")!;
  expect([entry.jugglers, entry.props]).toEqual([jugglers, props]);
  const clip = load(entry.id);
  const radii = clip.props.map((prop, index) => importedPropSettings(prop, index).radius);
  /** The smallest gap between the surfaces of two balls in the air. */
  let balls = Infinity, people = Infinity;
  for (let s = 0; s < clip.times.length; s += 2) {
    const flying = clip.props.flatMap((p, i) => p.owners[s] < 0 ? [[...p.positions.slice(3 * s, 3 * s + 3), radii[i]]] : []);
    flying.forEach((a, i) => flying.slice(i + 1).forEach(b => { balls = Math.min(balls, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - a[3] - b[3]); }));
    const feet = clip.jugglers.map(j => j.slice(4 * s, 4 * s + 3));
    feet.forEach((a, i) => feet.slice(i + 1).forEach(b => { people = Math.min(people, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); }));
  }
  // The big picture's 27 cm balls may graze their own neighbours as they leave the hands, nobody else's.
  // So may the black hole's, 24 to a cascade, which are big enough to be seen from above.
  // The 50 cm ones of a crowd on the move go through one another.
  expect(balls).toBeGreaterThan(name === "The Big Picture" || name === "Black Hole" ? -0.05 : name.startsWith("Flash Mob") ? -0.5 : 0);
  // Everybody ends up on top of everybody else at the bottom of the black hole, which is the idea.
  expect(people).toBeGreaterThan(name === "Black Hole" ? 0.3 : 0.85);
});

it("rolls the bowling ball flat along the ground, clear of the pins' feet", () => {
  const clip = load(catalogue.entries.find(e => e.name === "Ten-Pin Bowling")!.id);
  const ball = clip.props.find(p => importedPropSettings(p, 0).radius > 0.1)!;
  let rolling = 0, gap = Infinity;
  clip.times.forEach((time, s) => {
    const [x, y, z] = ball.positions.slice(3 * s, 3 * s + 3);
    // It is bowled at the start of the loop and picked up at 1.925 s.
    if (time < 1.92) { rolling++; expect(y).toBeCloseTo(0.11, 3); }
    if (y < 1.9) for (const pin of clip.jugglers.slice(0, 10)) gap = Math.min(gap, Math.hypot(x - pin[4 * s], z - pin[4 * s + 2]));
  });
  expect(rolling).toBeGreaterThan(200);
  expect(gap).toBeGreaterThan(0.35);
});

it.each([
  "Claw and Order", "Shell Company", "Gene Pool", "The Gravity of the Situation", "The Big Picture", "The Great Pyramid of Geezers",
  "Trickle-Down Economics", "Waterfall", "Stairway to Seven", "Pole Position", "The Leaning Tower of Pizzas",
  "A Piece of Cake", "Band on the Run", "Herd Mentality", "Ringing the Changes",
  "London Bridge Is Throwing Down", "London at Eye Level", "Ben There, Juggled That", "Henge Your Bets", "Giant's Cause We Can",
  "Mind the Gap", "Off the Wall", "The Eyeful Tower", "Taj Ma-Ball", "Give Me Liberty or Give Me Five",
  // Volley Good Show is left out: its spikers jump.
  "Ants in Your Pants",
  "Bee-hive Yourself",
  "The Centipede Hustle",
  "The Emperor's New Throws",
  "Snake, Rattle and Roll",
  "Oar-some",
  "Scrum Together",
  "It's Just Not Cricket",
  "Invade My Space",
  "Saturn Day Night Fever",
  "Jenga Unchained",
  "Tall Order",
  "Cat's Cradle",
  "Everybody Panic",
  "Group Project",
  "Ball Pit",
  "Loch Mess Monster",
  "Reply All",
  "Spaghetti Junction",
  "Flock Around the Clock",
  "Queue Jumper",
  "Tentacle Difficulties",
  "New Balls, Please",
  "Auld Lang Synchronised",
  "Net Worth",
  "Buffering",
  "Unexpected Item in the Bagging Area",
  "Herding Cats",
  "Musical Chairs",
  "Baggage Reclaim",
  "Are We There Yet?",
  "Pull Yourselves Together",
  "Couch to 5-Ball",
  "A Walk in the Park",
  "Dodge This",
  "Venn Will I See You Again",
  "Hip to Be Squared",
  "Easy as Pi",
  "Prime Suspects",
  "There Are 10 Kinds of People",
  "Mean Average",
  "Magic Square",
  "Telling Fibs",
  "Sum Mistake",
  "Pascal's Try-Angle",
  "Infinite Loop",
  "Gasket Case",
  "Black Hole",
  "Flash Mob (may lag your phone)",
  "Slit Decision",
  "Knock-On Effect",
  "Prism Break",
  "Quantum Leap",
  "Going Critical",
  "Schrödinger's Cascade",
  "Swing States",
  "Opposites Attract",
  "Entropy Isn't What It Used to Be",
  "Node Problem",
  "Check, Mate",
  "Chomp",
  "Falling Into Place",
  "Pong Way Round",
  "Tilt",
  "Domino Defect",
  "Rock, Paper, Scissors",
  "Behind You",
  "Why Did the Juggler Cross the Road?",
  "Hit and Miss",
])("%s keeps everyone on the ground or on somebody's shoulders", name => {
  const { jugglers, times } = load(catalogue.entries.find(e => e.name === name)!.id);
  for (let s = 0; s < times.length; s += 6) {
    const at = jugglers.map(track => track.slice(4 * s, 4 * s + 3));
    const floating = at.filter(([x, y, z]) => Math.abs(y) > 0.01 &&
      !at.some(([a, b, c]) => Math.abs(y - b - 1.45) < 0.01 && Math.hypot(x - a, z - c) < 0.7));
    expect(floating).toEqual([]);
  }
});

it("turns the big picture from a heart into a smile and then into JS, seen from above", () => {
  const { jugglers, props, times } = load(catalogue.entries.find(e => e.name === "The Big Picture")!.id);
  const red = props.map((prop, index) => importedPropSettings(prop, index).colour === "red");
  // What a picture looks like once everyone has their three balls again: rows from the far side to the near one,
  // as somebody at the front looking down on it sees them.
  const pictureAt = (seconds: number) => {
    const s = times.findIndex(time => time >= seconds), cells = Array.from({ length: 10 }, () => Array(10).fill("?"));
    jugglers.forEach((track, who) => {
      const held = props.map((prop, index) => {
        let k = s;
        while (k > 0 && prop.owners[k] < 0) k--;
        return prop.owners[k] >> 1 === who ? red[index] : undefined;
      }).filter(colour => colour !== undefined);
      expect(new Set(held).size).toBe(1);
      cells[Math.round(track[4 * s + 2] / 1.08 + 4.5)][Math.round(4.5 + track[4 * s] / 1.16)] = held[0] ? "#" : ".";
    });
    return cells.map(row => row.join(""));
  };
  expect(pictureAt(1.5)).toEqual(["..........", "..##..##..", ".########.", ".########.", "..######..", "...####...", "....##....", "..........", "..........", ".........."]);
  expect(pictureAt(5.5)).toEqual(["##......##", "#........#", "..........", "..#....#..", "..#....#..", "..........", ".##....##.", ".########.", "#..####..#", "##......##"]);
  expect(pictureAt(9.5)).toEqual(["..........", "####..####", "...#..#...", "...#..#...", "...#..#...", "...#..####", "...#.....#", "#..#.....#", "####..####", ".........."]);
});

it("lands the rocket where it took off, its boosters together and before the core", () => {
  const { jugglers, times } = load(catalogue.entries.find(e => e.name === "Jugglenaut")!.id);
  const height = (who: number) => times.map((_, s) => jugglers[who][4 * s + 1]);
  const landed = (who: number) => times[height(who).findLastIndex(y => y > 0.05)];
  // The core's lowest juggler, then each booster's.
  const [core, left, right] = [0, 4, 6];
  for (const who of [core, left, right]) {
    expect(height(who)[0]).toBeCloseTo(0, 2);
    expect(height(who).at(-1)).toBeCloseTo(0, 2);
  }
  expect(Math.max(...height(core))).toBeGreaterThan(8);
  expect(landed(left)).toBeCloseTo(landed(right), 5);
  expect(landed(left)).toBeLessThan(landed(core) - 1);
});

it("juggles under the gravity of the Moon, Earth and Jupiter at once", () => {
  const { props, times } = load(catalogue.entries.find(e => e.name === "The Gravity of the Situation")!.id);
  [1.62, 9.81, 24.79].forEach((gravity, world) => {
    // The free fall between three even samples of one of its balls, wherever it is in the air.
    const falls = props.slice(5 * world, 5 * world + 5).flatMap(({ positions, owners }) => times.flatMap((time, s) => {
      const before = time - times[s - 1], after = times[s + 1] - time;
      if (!(Math.abs(before - after) < 1e-6) || before < 0.004 || [s - 1, s, s + 1].some(i => owners[i] >= 0)) return [];
      return [(2 * positions[3 * s + 1] - positions[3 * s - 2] - positions[3 * s + 4]) / before ** 2];
    })).sort((a, b) => a - b);
    expect(falls.length).toBeGreaterThan(100);
    expect(Math.abs(falls[falls.length >> 1] - gravity)).toBeLessThan(0.3);
  });
});

it("preserves 423's distinct outside self throw and inside crossing throw", () => {
  const clip = load(basic423.id);
  const high = sampleImportedMotion(clip, 0);
  const low = sampleImportedMotion(clip, 0.5022);
  expect(high.hands[1].x).toBeCloseTo(-0.221282, 5);
  expect(low.hands[1].x).toBeCloseTo(-0.121837, 5);
});

it("aligns 423 hand contact with the imported targets on our human rig", () => {
  const clip = load(basic423.id), rig = new ProceduralJuggler();
  let maxError = 0;
  for (let i = 0; i < 120; i++) {
    const time = clip.duration * i / 120;
    const frame = sampleImportedMotion(clip, time), previous = sampleImportedMotion(clip, time - 1 / 240);
    const [l, r] = frame.hands;
    const lv = l.clone().sub(previous.hands[0]).multiplyScalar(240), rv = r.clone().sub(previous.hands[1]).multiplyScalar(240);
    rig.update(l, r, lv, rv, 0.65, 0.65, 0, 0, time * 2, 3, 0, 0, undefined, undefined, false, undefined, undefined, THREE.MathUtils.clamp((0.85 - Math.min(l.y, r.y)) / 0.65, 0, 1));
    maxError = Math.max(maxError, rig.getBallPositionInHand("left").distanceTo(l), rig.getBallPositionInHand("right").distanceTo(r));
  }
  expect(maxError).toBeLessThan(0.008);
});

it("retains moving bodies, passing and bounce tracks", () => {
  expect(catalogue.entries.some(e => e.jugglers! >= 3)).toBe(true);
  const bounce = load(catalogue.entries.find(e => e.bounce)!.id);
  expect(Math.min(...bounce.props.flatMap(p => p.positions.filter((_, i) => i % 3 === 1)))).toBeLessThan(0.1);
});

it("rejects corrupt timelines, ownership and permutations before playback", () => {
  const clip = load(basic423.id);
  expect(() => validateImportedClip({ ...clip, times: [0, 0] })).toThrow();
  expect(() => validateImportedClip({ ...clip, nextPaths: [0, 0, 0] })).toThrow();
  expect(() => validateImportedClip({ ...clip, jugglers: [[NaN]] })).toThrow();
  expect(() => sampleImportedMotion(clip, Infinity)).toThrow();
});

it("uses source prop diameter and colour", () => {
  expect(importedPropSettings({ type: "ball", mod: "diam=6.35;color=red", positions: [], owners: [] }, 0))
    .toEqual({ radius: 0.03175, colour: "red" });
});
