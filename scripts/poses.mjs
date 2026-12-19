// Pose check, optional and not part of npm test: renders a small set of moments across the
// throw styles and props, records where every part of the juggler and every prop is, and
// compares that with the baseline in tests/poses/. It answers "did this change move anything
// it was not meant to?" - useful after touching shared arm or throw code. The baseline is a
// record of how things looked, not a spec: when a change is meant, record a new one.
//
//   npm run poses            check the current code against the baseline
//   npm run poses:update     record a new baseline (after a change you meant to make)
//   add -- --only=club-534   to run only the scenarios whose name contains that text
//   add -- --jobs=4          to set how many scenarios render at once (default: cores - 1, up to 8)
//
// A check writes test-results/poses/report.html: every frame that moved, the baseline and
// current screenshots side by side, and which parts moved by how much. The baseline's
// screenshots are in tests/poses/index.html.
//
// Every capture is repeatable: the app's own frame loop is held, and the script steps the
// renderer itself at a fixed 60 frames a second from beat 0 to each moment. The poses are
// compared as numbers, so a different graphics card does not matter; the screenshots are
// only for looking at.
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baselineDir = join(root, "tests", "poses");
const baselineFile = join(baselineDir, "baseline.json");
const outDir = join(root, "test-results", "poses");

/** A part has moved when it is this far from the baseline, in millimetres or degrees. */
const POSITION_TOLERANCE_MM = 2;
const ROTATION_TOLERANCE_DEG = 1;

// ---- Scenarios ------------------------------------------------------------------------
// A dozen or so, enough to show when a change reaches throw styles it was not meant to.
// Each one loads a pattern, sets the prop and style and a camera view, then captures
// `frames` moments `every` beats apart from beat `from`, after the pattern has settled.
// The view only affects the screenshots; the poses are the same from any camera.
const scenarios = [
  { name: "ball-3-front", pattern: "3", prop: "ball", style: "standard", view: "front", from: 8, every: 1 / 3, frames: 6 },
  { name: "ball-534-backcross-back", pattern: "534", prop: "ball", style: "backcross", view: "back", from: 9, every: 0.75, frames: 8 },
  { name: "ball-441-shoulder-side", pattern: "441", prop: "ball", style: "backcross", view: "side", from: 9, every: 0.75, frames: 8 },
  { name: "club-3-front", pattern: "3", prop: "club", style: "standard", view: "front", from: 8, every: 1 / 3, frames: 6 },
  { name: "club-3-side", pattern: "3", prop: "club", style: "standard", view: "side", from: 8, every: 1 / 3, frames: 6 },
  { name: "club-3-flats-front", pattern: "3", prop: "club", spins: "0", style: "standard", view: "front", from: 8, every: 0.5, frames: 4 },
  { name: "club-645-front", pattern: "645", prop: "club", style: "standard", view: "front", from: 9, every: 0.75, frames: 8 },
  { name: "club-3-overhead-side", pattern: "3", prop: "club", style: "overhead", view: "side", from: 8, every: 1 / 3, frames: 6 },
  { name: "club-534-backcross-back", pattern: "534", prop: "club", style: "backcross", view: "back", from: 9, every: 0.75, frames: 8 },
  { name: "club-441-shoulder-side", pattern: "441", prop: "club", style: "backcross", view: "side", from: 9, every: 0.75, frames: 8 },
  { name: "ring-3-front", pattern: "3", prop: "ring", style: "standard", view: "front", from: 8, every: 0.5, frames: 4 },
  { name: "club-3up-360-front", pattern: "3b-3up-360", prop: "club", style: "standard", view: "front", from: 4.5, every: 0.75, frames: 8 },
];

// ---- Browser side ---------------------------------------------------------------------
// Runs in the page before the app loads: keeps the app's own frame loop (main.ts's
// animate) from ever running, so the juggler only moves when the script steps it and
// every capture starts from the same state. Other animation frames, such as resizing the
// canvas, still run.
function holdAppFrameLoop() {
  const request = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => (callback.name === "animate" ? 0 : request(callback));
}

// Runs in the page: steps the renderer to `target` and reads back the pose.
function stepAndRead(target) {
  const { renderer, clock } = window.__jugglingStudio;
  const secondsPerBeat = 60 / clock.tempo;
  const frameBeats = 1 / 60 / secondsPerBeat;
  // The frames on the way are worked out but not drawn, which is most of the time a frame takes.
  // drawFrame is the renderer's own method; an instance copy shadows it until deleted.
  const steps = [];
  if (window.__poseBeat === undefined) {
    window.__poseBeat = 0;
    steps.push(0);
  }
  for (let beat = window.__poseBeat; beat + frameBeats < target - 1e-9;) {
    beat += frameBeats;
    steps.push(beat);
  }
  renderer.drawFrame = () => {};
  try {
    for (const beat of steps) renderer.render(beat, secondsPerBeat);
    delete renderer.drawFrame;
    renderer.render(target, secondsPerBeat);
  } finally {
    delete renderer.drawFrame;
  }
  window.__poseBeat = target;
  clock.beat = target;

  const juggler = renderer.juggler;
  renderer.scene.updateMatrixWorld(true);
  const Vector3 = juggler.group.position.constructor;
  const Quaternion = juggler.group.quaternion.constructor;
  const position = new Vector3();
  const rotation = new Quaternion();
  const round = (value, places) => Number(value.toFixed(places));
  const placed = object => {
    object.getWorldPosition(position);
    object.getWorldQuaternion(rotation);
    return [
      round(position.x * 1000, 1), round(position.y * 1000, 1), round(position.z * 1000, 1),
      round(rotation.x, 4), round(rotation.y, 4), round(rotation.z, 4), round(rotation.w, 4),
      object.visible ? 1 : 0,
    ];
  };

  const names = new Map([[juggler.torso, "torso"], [juggler.headGroup, "head"], [juggler.pelvis, "pelvis"]]);
  for (const leg of juggler.legs) {
    const side = leg.x < 0 ? "left" : "right";
    names.set(leg.thigh, `${side} thigh`).set(leg.calf, `${side} calf`).set(leg.knee, `${side} knee`).set(leg.foot, `${side} foot`);
  }
  for (const [side, arm] of [["left", juggler.leftArm], ["right", juggler.rightArm]]) {
    names.set(arm.upper, `${side} upper arm`);
    names.set(arm.forearm, `${side} forearm`);
    names.set(arm.shoulderJoint, `${side} shoulder`);
    names.set(arm.elbowJoint, `${side} elbow`);
    names.set(arm.hand.group, `${side} hand`);
  }
  const parts = {};
  juggler.group.children.forEach((child, index) => {
    let name = names.get(child) ?? (child.name || `${child.type.toLowerCase()} ${index}`);
    if (name in parts) name = `${name} ${index}`;
    parts[name] = placed(child);
  });
  // The fingers, as turned within the hand, so a hand that moves does not flag every finger.
  const handRotation = new Quaternion();
  for (const [side, arm] of [["left", juggler.leftArm], ["right", juggler.rightArm]]) {
    arm.hand.group.getWorldQuaternion(handRotation);
    handRotation.invert();
    let index = 0;
    arm.hand.group.traverse(object => {
      if (object === arm.hand.group || !object.children.length && object.type !== "Mesh") return;
      object.getWorldQuaternion(rotation).premultiply(handRotation);
      parts[`${side} hand part ${index++}`] = [
        round(rotation.x, 4), round(rotation.y, 4), round(rotation.z, 4), round(rotation.w, 4),
      ];
    });
  }
  // A ball's spin is not something anyone sees, and it carries on from before the capture.
  const props = renderer.balls.map(object => {
    const entry = placed(object);
    if (juggler.propType === "ball") entry.splice(3, 4, 0, 0, 0, 1);
    return entry;
  });
  return { parts, props };
}

// ---- Comparing ------------------------------------------------------------------------
function rotationDegrees(a, b) {
  // The stored quaternions are rounded, so they are normalised again first: a rounded
  // quaternion's length is not quite 1, and that alone would read as a turn of a degree.
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) /
    (Math.hypot(a[0], a[1], a[2], a[3]) * Math.hypot(b[0], b[1], b[2], b[3]));
  return (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
}

function compareEntry(name, was, now, moved, largest) {
  if (!was || !now) {
    moved.push({ name, note: was ? "gone" : "new" });
    return;
  }
  if (was.length === 4) {
    const degrees = rotationDegrees(was, now);
    largest.degrees = Math.max(largest.degrees, degrees);
    if (degrees > ROTATION_TOLERANCE_DEG) moved.push({ name, degrees });
    return;
  }
  const millimetres = Math.hypot(now[0] - was[0], now[1] - was[1], now[2] - was[2]);
  const degrees = rotationDegrees(was.slice(3, 7), now.slice(3, 7));
  if (was[7] || now[7]) {
    largest.millimetres = Math.max(largest.millimetres, millimetres);
    largest.degrees = Math.max(largest.degrees, degrees);
  }
  const shown = was[7] !== now[7] ? (now[7] ? "now shown" : "now hidden") : undefined;
  if (millimetres > POSITION_TOLERANCE_MM || degrees > ROTATION_TOLERANCE_DEG || shown) {
    // A hidden part can move without anyone seeing it.
    if (!was[7] && !now[7]) return;
    moved.push({ name, millimetres, degrees, note: shown });
  }
}

function comparePose(was, now, largest) {
  const moved = [];
  for (const name of new Set([...Object.keys(was.parts), ...Object.keys(now.parts)])) {
    compareEntry(name, was.parts[name], now.parts[name], moved, largest);
  }
  for (let index = 0; index < Math.max(was.props.length, now.props.length); index += 1) {
    compareEntry(`prop ${index + 1}`, was.props[index], now.props[index], moved, largest);
  }
  return moved.sort((a, b) => (b.millimetres ?? 0) + (b.degrees ?? 0) - (a.millimetres ?? 0) - (a.degrees ?? 0));
}

// ---- Running --------------------------------------------------------------------------
async function launchBrowser() {
  const swiftShader = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  const attempts = [];
  if (process.env.POSE_BROWSER) attempts.push({ executablePath: process.env.POSE_BROWSER });
  if (existsSync("/opt/pw-browsers/chromium")) attempts.push({ executablePath: "/opt/pw-browsers/chromium", args: swiftShader });
  // Playwright's own Chromium, then the Chrome or Edge already installed on the machine.
  attempts.push({}, { channel: "chrome" }, { channel: "msedge" });
  for (const options of attempts) {
    try {
      return await chromium.launch(options);
    } catch {
      // Try the next browser.
    }
  }
  throw new Error("No browser to render with. Set POSE_BROWSER to a Chrome or Edge executable.");
}

async function openScenario(browser, url, scenario) {
  const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
  await context.addInitScript(holdAppFrameLoop);
  // Film pose baselines in the black-box studio for clean, high-contrast silhouettes.
  await context.addInitScript(() => localStorage.setItem("juggling.location", "studio"));
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${url}?pattern=${encodeURIComponent(scenario.pattern)}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__jugglingStudio !== undefined, undefined, { timeout: 180_000 });
  await page.waitForTimeout(1500);
  await page.evaluate(({ prop, style, spins }) => {
    const set = (selector, value) => {
      const select = document.querySelector(selector);
      if (!select || value === undefined || select.value === value) return;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    set("#prop-type", prop);
    set("#club-spin", spins ?? "auto");
    set("#throw-style", style);
    document.querySelector("#pattern-form button[type=submit]").click();
  }, scenario);
  await page.waitForTimeout(800);
  await page.evaluate(view => {
    document.querySelector(`[data-camera="${view}"]`)?.click();
    document.activeElement?.blur?.();
  }, scenario.view);
  await page.keyboard.press("h");
  await page.waitForTimeout(400);
  if (errors.length) throw new Error(`${scenario.name}: ${errors[0]}`);
  return { page, context };
}

const frameName = (scenario, index) => `${scenario.name}/${String(index).padStart(2, "0")}.jpg`;
const beatAt = (scenario, index) => Number((scenario.from + index * scenario.every).toFixed(4));

async function screenshot(page, path) {
  mkdirSync(dirname(path), { recursive: true });
  await page.waitForTimeout(60);
  await page.locator("#stage canvas").first().screenshot({ path, type: "jpeg", quality: 62 });
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

const pageStyle = `
  body { margin: 0; padding: 16px; font: 14px system-ui, sans-serif; background: #0b1520; color: #d6e3ef; }
  h1 { font-size: 20px; } h2 { font-size: 15px; margin: 28px 0 8px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
  figure { margin: 0; } img { width: 100%; display: block; border-radius: 4px; }
  figcaption { font-size: 12px; color: #8fa7bd; padding: 2px 0; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; max-width: 1100px; }
  .moved { font: 12px ui-monospace, monospace; color: #f2c38b; margin: 4px 0 18px; }
  .ok { color: #7fd99a; } .bad { color: #ff8f8f; }`;

function writeContactSheet(results) {
  const sections = results.map(({ scenario }) => `
    <h2>${escapeHtml(scenario.name)} <small>${escapeHtml(`${scenario.prop} ${scenario.pattern}, ${scenario.style}, ${scenario.view} view`)}</small></h2>
    <div class="grid">${Array.from({ length: scenario.frames }, (_, index) => `
      <figure><img loading="lazy" src="${frameName(scenario, index)}"><figcaption>beat ${beatAt(scenario, index)}</figcaption></figure>`).join("")}
    </div>`).join("");
  writeFileSync(join(baselineDir, "index.html"), `<!doctype html><meta charset="utf-8"><title>Pose baseline</title>
<style>${pageStyle}</style><h1>Pose baseline</h1>
<p>Recorded ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. <code>npm run poses</code> checks the current code against these.</p>${sections}\n`);
}

function writeReport(results) {
  const changed = results.filter(result => result.changes.length);
  const sections = results.map(({ scenario, changes }) => {
    if (!changes.length) return `<h2 class="ok">${escapeHtml(scenario.name)}: unchanged</h2>`;
    return `<h2 class="bad">${escapeHtml(scenario.name)}: ${changes.length} of ${scenario.frames} frames moved</h2>` +
      changes.map(({ index, moved }) => `
      <div class="pair">
        <figure><img src="../../tests/poses/${frameName(scenario, index)}"><figcaption>baseline, beat ${beatAt(scenario, index)}</figcaption></figure>
        <figure><img src="current/${frameName(scenario, index)}"><figcaption>now</figcaption></figure>
      </div>
      <div class="moved">${moved.slice(0, 8).map(entry => escapeHtml(
        `${entry.name}: ${[
          entry.millimetres !== undefined ? `${entry.millimetres.toFixed(1)} mm` : "",
          entry.degrees !== undefined ? `${entry.degrees.toFixed(1)}°` : "",
          entry.note ?? "",
        ].filter(Boolean).join(", ")}`)).join("<br>")}${moved.length > 8 ? `<br>… and ${moved.length - 8} more` : ""}</div>`).join("");
  }).join("");
  writeFileSync(join(outDir, "report.html"), `<!doctype html><meta charset="utf-8"><title>Pose check</title>
<style>${pageStyle}</style><h1>Pose check: ${changed.length ? `${changed.length} scenario(s) moved` : "all unchanged"}</h1>${sections}\n`);
}

async function main() {
  const update = process.argv.includes("--update");
  const only = process.argv.find(arg => arg.startsWith("--only="))?.slice(7);
  const chosen = scenarios.filter(scenario => !only || scenario.name.includes(only));
  if (!chosen.length) throw new Error(`No scenario matches "${only}".`);
  const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, "utf8")) : {};
  if (!update && !Object.keys(baseline).length) throw new Error("No baseline yet: run npm run poses:update first.");

  // No live reload: a file saved while the check runs would reload every page mid-capture.
  const server = await createServer({ root, logLevel: "error", server: { host: "127.0.0.1", port: 5190, hmr: false } });
  await server.listen();
  const url = server.resolvedUrls.local[0];
  const browser = await launchBrowser();
  if (!update) rmSync(outDir, { recursive: true, force: true });
  const jobs = Number(process.argv.find(arg => arg.startsWith("--jobs="))?.slice(7)) ||
    Math.max(1, Math.min(8, cpus().length - 1));
  const results = [];
  const started = Date.now();
  async function run(scenario) {
    const { page, context } = await openScenario(browser, url, scenario);
    const poses = [];
    const changes = [];
    const largest = { millimetres: 0, degrees: 0 };
    try {
      for (let index = 0; index < scenario.frames; index += 1) {
        const was = baseline[scenario.name]?.[index];
        const pose = await page.evaluate(stepAndRead, beatAt(scenario, index));
        if (update) {
          await screenshot(page, join(baselineDir, frameName(scenario, index)));
        } else {
          const moved = was ? comparePose(was, pose, largest) : [{ name: "frame", note: "not in the baseline" }];
          // A check only keeps screenshots of the frames that moved.
          if (moved.length) {
            await screenshot(page, join(outDir, "current", frameName(scenario, index)));
            changes.push({ index, moved });
          }
        }
        poses.push(pose);
      }
    } finally {
      await context.close();
    }
    results.push({ scenario, poses, changes });
    const status = update
      ? "recorded"
      : `${changes.length ? `${changes.length} frame(s) MOVED` : "unchanged"} (largest drift ${largest.millimetres.toFixed(2)} mm, ${largest.degrees.toFixed(2)}°)`;
    console.log(`${scenario.name.padEnd(36)} ${status}`);
  }
  try {
    // Each scenario loads the app afresh, so they can render side by side in any order.
    const queue = [...chosen];
    await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      while (queue.length) await run(queue.shift());
    }));
  } finally {
    await browser.close();
    await server.close();
  }
  results.sort((a, b) => chosen.indexOf(a.scenario) - chosen.indexOf(b.scenario));

  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  if (update) {
    const next = only ? baseline : {};
    for (const { scenario, poses } of results) next[scenario.name] = poses;
    writeFileSync(baselineFile, `${JSON.stringify(next)}\n`);
    writeContactSheet(scenarios.filter(scenario => next[scenario.name]).map(scenario => ({ scenario })));
    console.log(`\nBaseline recorded for ${results.length} scenarios in ${seconds}s. Screenshots: tests/poses/index.html`);
    return;
  }
  mkdirSync(outDir, { recursive: true });
  writeReport(results);
  const moved = results.filter(result => result.changes.length);
  console.log(moved.length
    ? `\n${moved.length} scenario(s) moved (${seconds}s). See test-results/poses/report.html`
    : `\nAll ${results.length} scenarios unchanged (${seconds}s).`);
  if (moved.length) process.exitCode = 1;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
