import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { loadImportedClip } from "../src/simulation/importedMotion";

const id = "106579a1647b709c";
const compressed = readFileSync(`public/jugglinglab/clips/${id}.json.gz`);
afterEach(() => vi.unstubAllGlobals());

it.each([false, true])("loads a clip when the browser has already decompressed it: %s", async decoded => {
  const data = decoded ? gunzipSync(compressed) : compressed;
  const response = new Response(new Blob([Uint8Array.from(data)]), {
    headers: decoded ? { "Content-Encoding": "gzip" } : {},
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  const clip = await loadImportedClip(id);
  expect(clip.props).toHaveLength(3);
  expect(clip.duration).toBeCloseTo(1.5067);
});
