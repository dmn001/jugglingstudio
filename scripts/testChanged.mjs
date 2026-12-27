/**
 * Runs only the tests that a change can affect: `npm run test:changed` for everything changed since the
 * last commit, or `npm run test:changed -- <commit>` for everything changed since that one. It is for
 * checking as you go. `npm test` runs the whole suite, and is what to run before a commit.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
const since = process.argv[2] ?? "HEAD";
const changed = [...new Set([
  ...git("-c", "core.quotepath=off", "diff", "--name-only", "--relative", since, "--"),
  ...git("-c", "core.quotepath=off", "ls-files", "--others", "--exclude-standard"),
])];

/** What every test depends on. */
const all = changed.filter(file => /^(package(-lock)?\.json|tsconfig.*\.json|vitest\.config\.ts)$/.test(file));

// Vitest follows imports. A test that reads a file from the disk is found by the file's path, or the folder
// it is in, being written in it: "public/jugglinglab/clips/" finds every test that opens a baked clip.
const tests = fs.readdirSync("tests").filter(file => file.endsWith(".ts")).map(file => `tests/${file}`);
const text = new Map(tests.map(file => [file, fs.readFileSync(file, "utf8")]));
const places = new Set(changed.flatMap(file => {
  const folder = file.slice(0, file.lastIndexOf("/") + 1);
  return folder.split("/").length > 2 && !file.endsWith(".ts") ? [file, folder] : [file];
}));
const readers = tests.filter(test => [...places].some(place => text.get(test).includes(place)));

const files = [...new Set([...changed.filter(file => /\.(ts|mjs|js|json)$/.test(file) && fs.existsSync(file)), ...readers])];
if (!all.length && !files.length) {
  console.log("Nothing has changed that a test depends on.");
  process.exit(0);
}
console.log(all.length ? `Running every test, since ${all.join(", ")} changed.` : `${changed.length} files changed; running the tests that depend on them.`);
const { status } = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", ...(all.length ? ["run"] : ["related", "--run", "--passWithNoTests", ...files])], { stdio: "inherit" });
process.exit(status ?? 1);
