import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { readyRoutines } from "./scripts/readyRoutines.mjs";
import { buildRoutineMessages, extractRoutineScript } from "./src/core/routinePrompt";

const git = (command: string) => execSync(command, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();

/**
 * The app's version for the performance HUD: v0 and the number of commits, so every
 * commit moves it on by one (v0.31 is the 31st). Read once when the dev server starts
 * or the build runs, so restart the dev server to pick up a new commit.
 */
function appVersion(): string {
  try {
    return `v0.${git("git rev-list --count HEAD")}`;
  } catch {
    return "v0.0";
  }
}

/** The short hash of that commit, with "+" when tracked files have changed since it. */
function appCommit(): string {
  try {
    return git("git rev-parse --short HEAD") + (git("git status --porcelain --untracked-files=no") ? "+" : "");
  } catch {
    return "unknown";
  }
}

/**
 * Serves the version and commit of the running checkout to the page while the dev server is
 * up, computed on every request, so the performance HUD's version row is one page reload
 * behind a commit rather than one server restart: the defines below are fixed when the
 * server starts. A build has no dev server and keeps the baked values.
 */
function appVersionEndpoint(): Plugin {
  return {
    name: "app-version-endpoint",
    configureServer(server) {
      server.middlewares.use("/__app-version", (_request, response) => {
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Cache-Control", "no-store");
        response.end(JSON.stringify({ version: appVersion(), commit: appCommit() }));
      });
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({ version: appVersion(), commit: appCommit() }),
      });
    },
  };
}

/**
 * The licence texts the app has to carry with it, in one file for the About dialog. Read from
 * the installed packages and the repository, so an upgrade cannot leave a stale copy behind.
 */
function licenceTexts(): string {
  return [
    "THIRD_PARTY_NOTICES.md",
    "LICENSE",
    "node_modules/three/LICENSE",
    "node_modules/mediabunny/LICENSE",
    "data/jugglinglab/upstream/COPYING.txt",
    "public/audio/drums/LICENSE.txt",
  ].map(file => `===== ${file.replace("node_modules/", "")} =====\n\n${fs.readFileSync(path.resolve(file), "utf8").trim()}\n`).join("\n\n");
}

function licencesEndpoint(): Plugin {
  return {
    name: "licences-endpoint",
    configureServer(server) {
      server.middlewares.use("/licenses.txt", (_request, response) => {
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        response.end(licenceTexts());
      });
    },
    generateBundle() {
      // The Cloudflare plugin also builds the worker, which serves no files of its own.
      if (this.environment.name !== "client") return;
      this.emitFile({ type: "asset", fileName: "licenses.txt", source: licenceTexts() });
    },
  };
}

/**
 * `virtual:ready-routines`: the built-in routines compiled ahead of time, a file each, and what
 * the page needs to tell which is which. The dev server and GitHub's checks have none, and the
 * page compiles a routine itself when it is picked, as it does one of the user's own.
 */
function readyRoutineFiles(): Plugin {
  const name = "virtual:ready-routines";
  let building = false;
  return {
    name: "ready-routines",
    configResolved(config) {
      building = config.command === "build" && !process.env.CI;
    },
    resolveId(id) {
      return id === name ? `\0${name}` : undefined;
    },
    async load(id) {
      if (id !== `\0${name}`) return undefined;
      const made = building ? await readyRoutines() : [];
      return `export default ${JSON.stringify(Object.fromEntries(made.map(({ id: act, data, ...rest }) => {
        const fileName = `assets/routine-${createHash("sha256").update(data).digest("hex").slice(0, 12)}.json`;
        this.emitFile({ type: "asset", fileName, source: data });
        return [act, { ...rest, file: fileName }];
      })))}`;
    },
  };
}

/**
 * Local dev-server mirror of `/api/ai-status` and `/api/generate-routine` using
 * `DEEPSEEK_API_KEY` from `.env.local` (never committed). In production on Cloudflare
 * Workers, `src/worker.ts` handles these routes with Workers AI + optional DeepSeek secret.
 */
function localAiDevEndpoint(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), "");
  const deepseekKey = env.DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY || "";
  return {
    name: "local-ai-dev-endpoint",
    configureServer(server) {
      server.middlewares.use("/api/ai-status", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify({ workersAi: false, deepseek: Boolean(deepseekKey) }));
      });
      server.middlewares.use("/api/generate-routine", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: "Method not allowed" }));
          return;
        }
        if (!deepseekKey) {
          res.statusCode = 503;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({
            error: "No local AI key configured. Add DEEPSEEK_API_KEY to .env.local (or use Copy prompt / the Cloudflare site).",
          }));
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          void (async () => {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
                prompt?: string;
                previousScript?: string;
                compilerError?: string;
              };
              const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
              if (!prompt) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Please describe the routine you want." }));
                return;
              }
              const messages = buildRoutineMessages(prompt, body.previousScript, body.compilerError);
              const apiRes = await fetch("https://api.deepseek.com/chat/completions", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${deepseekKey}`,
                },
                body: JSON.stringify({
                  model: "deepseek-chat",
                  messages,
                  max_tokens: 400,
                  temperature: 0.15,
                }),
              });
              if (!apiRes.ok) {
                const detail = await apiRes.text().catch(() => "");
                res.statusCode = 502;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: `DeepSeek API error (${apiRes.status}): ${detail.slice(0, 160)}` }));
                return;
              }
              const data = await apiRes.json() as { choices?: Array<{ message?: { content?: string } }> };
              const raw = data.choices?.[0]?.message?.content ?? "";
              const script = extractRoutineScript(raw);
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ script, provider: "deepseek" }));
            } catch (err) {
              res.statusCode = 502;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Local AI generation failed." }));
            }
          })();
        });
      });
    },
  };
}

/**
 * Plain HTTP by default, which is how the app has always been served: `npm run dev` prints
 * http://localhost:5173/.
 *
 * `npm run dev:https` adds the SSL plugin's own untrusted certificate, which the browser
 * asks you past once. What that buys is a secure context at a *network* address too:
 * WebCodecs is only exposed in a secure context (see src/export/exportSupport.ts), so an
 * export from a second machine - the address `vite --host` prints as its own "Network" URL -
 * works over HTTPS and not over plain HTTP. It costs a browser warning and a certificate in
 * node_modules/.vite, so it is the opt-in rather than the default.
 *
 * The built file is untouched either way: whatever serves it decides its own certificate.
 */
export default defineConfig(({ command, mode }) => {
  const hasCloudflareConfig = fs.existsSync(path.resolve(process.cwd(), "cloudflare.config.ts"));
  return {
    // Keep Vite's dep-optimizer cache in the OS temp directory to avoid file-sync locks.
    cacheDir: path.join(os.tmpdir(), "jvg-vite-cache"),
    plugins: [
      ...(mode === "https" ? [basicSsl()] : []),
      ...(command === "build" && hasCloudflareConfig ? [cloudflare()] : []),
      appVersionEndpoint(),
      licencesEndpoint(),
      readyRoutineFiles(),
      ...(command === "serve" ? [localAiDevEndpoint(mode)] : []),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(appVersion()),
      __APP_COMMIT__: JSON.stringify(appCommit()),
    },
  };
});
