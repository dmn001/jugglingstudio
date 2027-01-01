import { buildRoutineMessages, extractRoutineScript, type ChatMessage } from "./core/routinePrompt";

interface AiBinding {
  run(model: string, input: { messages: ChatMessage[]; max_tokens?: number; temperature?: number; seed?: number }): Promise<unknown>;
}

interface KvBinding {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/** Cloudflare's rate limiting binding. */
interface BurstLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface Env {
  AI?: AiBinding;
  RATE_LIMIT?: KvBinding;
  /**
   * Optional. The daily counts in KV are read and then written, so requests sent at the same
   * moment can all pass them; this stops such a burst before it reaches them.
   */
  BURST_LIMIT?: BurstLimitBinding;
  DEEPSEEK_API_KEY?: string;
}

type AiProvider = "workers-ai" | "deepseek";

const WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_MODEL = "deepseek-chat";

const MAX_PROMPT_LENGTH = 1000;
const MAX_BODY_BYTES = 16_384;
const MAX_TOKENS = 400;
const IP_DAILY_LIMIT = 20;
const GLOBAL_DAILY_LIMIT = 150;
const DAY_TTL_SECONDS = 86_400;
const COUNT_ATTEMPTS = 3;

function clientIp(request: Request): string {
  const cfIp = request.headers.get("CF-Connecting-IP")?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

async function readQuota(kv: KvBinding | undefined, ip: string): Promise<{ remaining: number; limit: number; globalRemaining: number }> {
  if (!kv) return { remaining: IP_DAILY_LIMIT, limit: IP_DAILY_LIMIT, globalRemaining: GLOBAL_DAILY_LIMIT };
  const day = todayUtcKey();
  const [ipRaw, globalRaw] = await Promise.all([
    kv.get(`ip:${day}:${ip}`),
    kv.get(`global:${day}`),
  ]);
  const ipUsed = Math.max(0, Number.parseInt(ipRaw ?? "0", 10) || 0);
  const globalUsed = Math.max(0, Number.parseInt(globalRaw ?? "0", 10) || 0);
  return {
    remaining: Math.max(0, IP_DAILY_LIMIT - ipUsed),
    limit: IP_DAILY_LIMIT,
    globalRemaining: Math.max(0, GLOBAL_DAILY_LIMIT - globalUsed),
  };
}

/**
 * Adds one to a daily count. KV takes one write a second to a key and throws on a faster one,
 * and every request writes the global count, so a refused write waits and tries again.
 */
async function addToCount(kv: KvBinding, key: string, used: number): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    try {
      await kv.put(key, String(used + 1), { expirationTtl: DAY_TTL_SECONDS });
      return used + 1;
    } catch (err) {
      if (attempt === COUNT_ATTEMPTS) throw err;
      // Spread out, so requests that met once do not meet again.
      await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 500));
      used = Math.max(used, Number.parseInt(await kv.get(key) ?? "0", 10) || 0);
    }
  }
}

/** Throws when the request cannot be counted: it must then be refused, or the daily limits stop nothing. */
async function consumeQuota(kv: KvBinding | undefined, ip: string): Promise<{
  allowed: boolean;
  remaining: number;
  limit: number;
  reason?: string;
}> {
  if (!kv) return { allowed: true, remaining: IP_DAILY_LIMIT, limit: IP_DAILY_LIMIT };
  const day = todayUtcKey();
  const ipKey = `ip:${day}:${ip}`;
  const globalKey = `global:${day}`;
  const [ipRaw, globalRaw] = await Promise.all([kv.get(ipKey), kv.get(globalKey)]);
  const ipUsed = Math.max(0, Number.parseInt(ipRaw ?? "0", 10) || 0);
  const globalUsed = Math.max(0, Number.parseInt(globalRaw ?? "0", 10) || 0);

  if (ipUsed >= IP_DAILY_LIMIT) {
    return {
      allowed: false,
      remaining: 0,
      limit: IP_DAILY_LIMIT,
      reason: `Daily limit reached (0/${IP_DAILY_LIMIT} left today). Resets at midnight UTC, or use Copy prompt.`,
    };
  }
  if (globalUsed >= GLOBAL_DAILY_LIMIT) {
    return {
      allowed: false,
      remaining: 0,
      limit: IP_DAILY_LIMIT,
      reason: "Today's free AI quota has been reached. Resets at midnight UTC, or use Copy prompt.",
    };
  }

  // The shared count first: if it cannot be written, the visitor's own allowance is untouched.
  await addToCount(kv, globalKey, globalUsed);
  const nextIp = await addToCount(kv, ipKey, ipUsed);
  return {
    allowed: true,
    remaining: Math.max(0, IP_DAILY_LIMIT - nextIp),
    limit: IP_DAILY_LIMIT,
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

async function runWorkersAi(ai: AiBinding, messages: ChatMessage[]): Promise<string> {
  const result = await ai.run(WORKERS_AI_MODEL, {
    messages,
    max_tokens: MAX_TOKENS,
    temperature: 0,
    seed: 42,
  });
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const record = result as { response?: unknown; choices?: Array<{ message?: { content?: unknown } }> };
    if (typeof record.response === "string") return record.response;
    const choiceText = record.choices?.[0]?.message?.content;
    if (typeof choiceText === "string") return choiceText;
  }
  throw new Error("Workers AI returned an unexpected response.");
}

async function runDeepSeek(apiKey: string, messages: ChatMessage[]): Promise<string> {
  const response = await fetch(DEEPSEEK_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: DEEPSEEK_MODEL,
      messages,
      max_tokens: MAX_TOKENS,
      temperature: 0.15,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`DeepSeek API error (${response.status}): ${detail.slice(0, 160)}`);
  }
  const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("DeepSeek API returned an empty response.");
  }
  return text;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/ai-status" && request.method === "GET") {
      const ip = clientIp(request);
      const quota = await readQuota(env.RATE_LIMIT, ip);
      return json({
        workersAi: Boolean(env.AI),
        deepseek: Boolean(env.DEEPSEEK_API_KEY),
        remaining: Math.min(quota.remaining, quota.globalRemaining),
        limit: quota.limit,
      });
    }

    if (url.pathname === "/api/generate-routine" && request.method === "POST") {
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin) {
        return json({ error: "Cross-origin requests are not allowed." }, 403);
      }

      const ip = clientIp(request);
      if (env.BURST_LIMIT && !(await env.BURST_LIMIT.limit({ key: ip })).success) {
        return json({ error: "Too many requests. Please wait a minute and try again." }, 429);
      }

      const contentLength = Number.parseInt(request.headers.get("Content-Length") ?? "0", 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return json({ error: "Request body is too large." }, 413);
      }

      let body: { prompt?: unknown; previousScript?: unknown; compilerError?: unknown; provider?: unknown };
      try {
        const rawBody = await request.text();
        if (rawBody.length > MAX_BODY_BYTES) {
          return json({ error: "Request body is too large." }, 413);
        }
        body = JSON.parse(rawBody) as typeof body;
      } catch {
        return json({ error: "Invalid JSON request body." }, 400);
      }

      const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
      if (!prompt) return json({ error: "Please describe the routine you want." }, 400);
      if (prompt.length > MAX_PROMPT_LENGTH) {
        return json({ error: `Prompt is too long (max ${MAX_PROMPT_LENGTH} characters).` }, 400);
      }

      const previousScript = typeof body.previousScript === "string" ? body.previousScript.slice(0, 4000) : undefined;
      const compilerError = typeof body.compilerError === "string" ? body.compilerError.slice(0, 500) : undefined;
      const requested: AiProvider = body.provider === "deepseek" ? "deepseek" : "workers-ai";
      if (requested === "deepseek" && !env.DEEPSEEK_API_KEY) {
        return json({ error: "DeepSeek API key is not configured on this server." }, 400);
      }
      if (!env.AI && !env.DEEPSEEK_API_KEY) {
        return json({ error: "No AI backend is configured on this server." }, 503);
      }

      // Only a request that will reach a model uses up the day's allowance.
      let slot: Awaited<ReturnType<typeof consumeQuota>>;
      try {
        slot = await consumeQuota(env.RATE_LIMIT, ip);
      } catch (err) {
        console.error("Could not count an AI request:", err);
        return json({ error: "The AI is busy right now. Please try again in a moment, or use Copy prompt." }, 503);
      }
      if (!slot.allowed) {
        return json({
          error: slot.reason ?? `Daily limit reached (0/${slot.limit} left today).`,
          remaining: 0,
          limit: slot.limit,
        }, 429);
      }

      const messages = buildRoutineMessages(prompt, previousScript, compilerError);
      try {
        let raw: string;
        let usedProvider: AiProvider;
        if (env.AI && requested === "workers-ai") {
          raw = await runWorkersAi(env.AI, messages);
          usedProvider = "workers-ai";
        } else {
          raw = await runDeepSeek(env.DEEPSEEK_API_KEY!, messages);
          usedProvider = "deepseek";
        }

        const script = extractRoutineScript(raw);
        if (!script) return json({ error: "The AI returned an empty script. Try rephrasing your prompt." }, 502);
        return json({ script, provider: usedProvider, remaining: slot.remaining, limit: slot.limit });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "AI generation failed.";
        return json({ error: msg }, 502);
      }
    }

    return json({ error: "Not found" }, 404);
  },
};
