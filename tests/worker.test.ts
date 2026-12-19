import { describe, expect, it, vi } from "vitest";
import worker from "../src/worker";

function makeEnv() {
  const store = new Map<string, string>();
  return {
    store,
    AI: { run: vi.fn(async () => ({ response: "ball\n3" })) },
    RATE_LIMIT: {
      get: async (key: string) => store.get(key) ?? null,
      put: async (key: string, value: string) => { store.set(key, value); },
    },
  };
}

const post = (body: string) => new Request("https://example.test/api/generate-routine", {
  method: "POST",
  headers: { "CF-Connecting-IP": "192.0.2.1" },
  body,
});

describe("AI routine worker", () => {
  it.each([
    ["malformed JSON", "{"],
    ["an empty prompt", JSON.stringify({ prompt: "  " })],
    ["an overlong prompt", JSON.stringify({ prompt: "x".repeat(1001) })],
    ["a provider that is not configured", JSON.stringify({ prompt: "3 balls", provider: "deepseek" })],
  ])("rejects %s without using the daily allowance", async (_name, body) => {
    const env = makeEnv();
    expect((await worker.fetch(post(body), env)).status).toBe(400);
    expect(env.store.size).toBe(0);
    expect(env.AI.run).not.toHaveBeenCalled();
  });

  it("uses one generation for a valid request, and refuses the one after the last", async () => {
    const env = makeEnv();
    const body = JSON.stringify({ prompt: "3 balls" });
    const first = await worker.fetch(post(body), env);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ script: "ball\n3", remaining: 19, limit: 20 });
    for (let i = 1; i < 20; i++) await worker.fetch(post(body), env);
    expect((await worker.fetch(post(body), env)).status).toBe(429);
    expect(env.AI.run).toHaveBeenCalledTimes(20);
  });

  it("stops a burst before the daily allowance or the model is touched", async () => {
    const env = { ...makeEnv(), BURST_LIMIT: { limit: async () => ({ success: false }) } };
    expect((await worker.fetch(post(JSON.stringify({ prompt: "3 balls" })), env)).status).toBe(429);
    expect(env.store.size).toBe(0);
    expect(env.AI.run).not.toHaveBeenCalled();
  });
});
