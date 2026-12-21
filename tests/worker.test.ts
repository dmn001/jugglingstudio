import { afterEach, describe, expect, it, vi } from "vitest";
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
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Sends one request while KV refuses the first `refusals` writes to the shared daily count. */
  async function postWhileKvRefuses(refusals: number) {
    vi.useFakeTimers();
    const env = makeEnv();
    const put = env.RATE_LIMIT.put;
    let refused = 0;
    env.RATE_LIMIT.put = async (key, value) => {
      if (key.startsWith("global:") && refused < refusals) {
        // Another visitor's request got in first.
        if (refused++ === 0) env.store.set(key, "5");
        throw new Error("KV PUT failed: 429 Too Many Requests");
      }
      await put(key, value);
    };
    const pending = worker.fetch(post(JSON.stringify({ prompt: "3 balls" })), env);
    await vi.runAllTimersAsync();
    const count = (prefix: string) => [...env.store].find(([key]) => key.startsWith(prefix))?.[1];
    return { env, response: await pending, count };
  }

  it("counts on from the other request when two write the shared count at once", async () => {
    const { response, count } = await postWhileKvRefuses(1);
    expect(response.status).toBe(200);
    expect(count("global:")).toBe("6");
    expect(count("ip:")).toBe("1");
  });

  it("refuses with a readable message, uncharged, when a request cannot be counted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { env, response, count } = await postWhileKvRefuses(Infinity);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("try again") });
    expect(count("ip:")).toBeUndefined();
    expect(env.AI.run).not.toHaveBeenCalled();
  });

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
