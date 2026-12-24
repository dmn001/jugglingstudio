// Compiles the built-in routines for the site, so that picking one starts it at once. Run by the
// build (vite.config.ts), never by hand. The work is shared between processes, and kept until the
// routines or the code they are built by change.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..");
const kept = join(tmpdir(), "jvg-ready-routines");
const routines = () => readFileSync(join(root, "src", "routines.json"), "utf8");

/** Every act ready-made: `{ id, catchWidthCm, key, data }`. */
export async function readyRoutines() {
  const hash = createHash("sha256");
  const sources = ["src/core", "src/simulation"].flatMap(folder =>
    readdirSync(join(root, folder)).sort().map(name => `${folder}/${name}`));
  for (const file of [...sources, "src/routines.json", "scripts/readyRoutines.mjs"]) {
    hash.update(file).update(readFileSync(join(root, file)));
  }
  const file = join(kept, `${hash.digest("hex")}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));

  const shares = Math.max(1, Math.min(8, cpus().length - 1));
  const made = (await Promise.all(Array.from({ length: shares }, (_, share) => makeShare(share, shares)))).flat();
  rmSync(kept, { recursive: true, force: true });
  mkdirSync(kept, { recursive: true });
  writeFileSync(file, JSON.stringify(made));
  return made;
}

function makeShare(share, shares) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), String(share), String(shares)], {
      cwd: root, stdio: ["ignore", "pipe", "inherit"],
    });
    const output = [];
    child.stdout.on("data", chunk => output.push(chunk));
    child.on("error", fail);
    child.on("close", code => {
      if (code === 0) done(JSON.parse(Buffer.concat(output).toString("utf8")));
      else fail(new Error("A built-in routine could not be compiled."));
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [share, shares] = process.argv.slice(2).map(Number);
  const { runnerImport } = await import("vite");
  const { module } = await runnerImport(join(root, "src", "core", "readyRoutine.ts"), { root, configFile: false, logLevel: "error" });
  const made = [];
  for (const [index, { id, script, prop }] of module.actsToMake(routines()).entries()) {
    if (index % shares === share) made.push({ id, ...await module.makeReadyRoutine(script, prop) });
  }
  process.stdout.write(JSON.stringify(made));
}
