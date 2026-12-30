import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import {
  LLMRegistry,
  extractJsonObject,
  sanitizeSecretFromText,
  type FetchLike,
} from "../llm.js";

test("LLMRegistry calls OpenAI-compatible endpoints (openai, openrouter, ollama) with tool calls and JSON mode", async () => {
  const captured: Array<{ url: string; init?: RequestInit }> = [];

  const mockFetch: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    captured.push({ url, init });

    if (url.includes("openrouter.ai")) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: { content: '{"ok":true,"count":2}' },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              content: "Searching now",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: {
                    name: "web_search",
                    arguments: '{"query":"node 26"}',
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const registry = new LLMRegistry({
    apiKeys: {
      OPENAI_API_KEY: "sk-test-openai-secret",
      OPENROUTER_API_KEY: "sk-or-test-secret",
    },
    fetchImpl: mockFetch,
  });

  // OpenAI with tools
  const openaiRes = await registry.chat({
    model: { provider: "openai", model: "gpt-4o-mini" },
    messages: [{ role: "user", content: "Search Node 26" }],
    tools: [
      {
        name: "web_search",
        description: "Search web",
        inputSchema: { type: "object", properties: { query: { type: "string" } } },
      },
    ],
  });
  assert.equal(openaiRes.text, "Searching now");
  assert.equal(openaiRes.toolCalls.length, 1);
  assert.equal(openaiRes.toolCalls[0]?.name, "web_search");
  assert.deepEqual(openaiRes.toolCalls[0]?.args, { query: "node 26" });

  // OpenRouter with chatJson
  const schema = z.object({ ok: z.boolean(), count: z.number() });
  const orRes = await registry.chatJson(
    {
      model: { provider: "openrouter", model: "openai/gpt-4o-mini" },
      messages: [{ role: "user", content: "Return JSON" }],
    },
    schema,
  );
  assert.deepEqual(orRes.data, { ok: true, count: 2 });

  // Ollama works without API key
  const ollamaRes = await registry.chat({
    model: { provider: "ollama", model: "llama3.2" },
    messages: [{ role: "user", content: "Hello" }],
  });
  assert.equal(ollamaRes.rawProvider, "ollama");
  assert.ok(captured[2]?.url.startsWith("http://localhost:11434/v1/chat/completions"));
});

test("LLMRegistry calls Anthropic Messages API and parses tool_use blocks", async () => {
  let receivedHeaders: Record<string, string> = {};
  let receivedBody: Record<string, unknown> = {};

  const mockFetch: FetchLike = async (_input, init) => {
    receivedHeaders = (init?.headers ?? {}) as Record<string, string>;
    receivedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "Checking page" },
          {
            type: "tool_use",
            id: "toolu_123",
            name: "fetch_page",
            input: { url: "https://example.com" },
          },
        ],
        usage: { input_tokens: 20, output_tokens: 12 },
      }),
      { status: 200 },
    );
  };

  const registry = new LLMRegistry({
    apiKeys: { ANTHROPIC_API_KEY: "ant-secret-key" },
    fetchImpl: mockFetch,
  });

  const res = await registry.chat({
    model: { provider: "anthropic", model: "claude-3-5-sonnet-latest" },
    messages: [
      { role: "system", content: "System rule" },
      { role: "user", content: "Fetch example.com" },
    ],
    tools: [
      {
        name: "fetch_page",
        description: "Fetch URL",
        inputSchema: { type: "object", properties: { url: { type: "string" } } },
      },
    ],
  });

  assert.equal(receivedHeaders["x-api-key"], "ant-secret-key");
  assert.equal(receivedBody.system, "System rule");
  assert.equal(res.text, "Checking page");
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0]?.id, "toolu_123");
  assert.deepEqual(res.toolCalls[0]?.args, { url: "https://example.com" });
});

test("LLMRegistry calls Gemini generateContent using header auth (never key in URL) and parses functionCall", async () => {
  let receivedUrl = "";
  let receivedHeaders: Record<string, string> = {};

  const mockFetch: FetchLike = async (input, init) => {
    receivedUrl = typeof input === "string" ? input : input.toString();
    receivedHeaders = (init?.headers ?? {}) as Record<string, string>;
    return new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                { text: "Using search tool" },
                {
                  functionCall: {
                    name: "web_search",
                    args: { query: "zero zero zero" },
                  },
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 8 },
      }),
      { status: 200 },
    );
  };

  const registry = new LLMRegistry({
    apiKeys: { GEMINI_API_KEY: "gem-super-secret-value" },
    fetchImpl: mockFetch,
  });

  const res = await registry.chat({
    model: { provider: "gemini", model: "gemini-2.5-flash" },
    messages: [
      { role: "system", content: "Be concise" },
      { role: "user", content: "Search ZZZ" },
    ],
    tools: [
      {
        name: "web_search",
        description: "Search web",
        inputSchema: {
          $schema: "http://json-schema.org/draft-07/schema#",
          type: "object",
          additionalProperties: false,
          properties: { query: { type: "string" } },
        },
      },
    ],
  });

  assert.ok(!receivedUrl.includes("gem-super-secret-value"));
  assert.equal(receivedHeaders["x-goog-api-key"], "gem-super-secret-value");
  assert.equal(res.text, "Using search tool");
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0]?.name, "web_search");
  assert.deepEqual(res.toolCalls[0]?.args, { query: "zero zero zero" });
});

test("LLMRegistry redacts secrets from error messages and extracts fenced JSON", async () => {
  const secret = "sk-live-secret-99999";
  const mockFetch: FetchLike = async () => {
    return new Response(`Invalid token: Bearer ${secret} key=${secret}`, {
      status: 401,
    });
  };

  const registry = new LLMRegistry({
    apiKeys: { OPENAI_API_KEY: secret },
    fetchImpl: mockFetch,
  });

  await assert.rejects(
    () =>
      registry.chat({
        model: { provider: "openai", model: "gpt-4o-mini" },
        messages: [{ role: "user", content: "hi" }],
      }),
    (err: Error) => {
      assert.ok(!err.message.includes(secret), "Error message must never contain API key");
      assert.ok(err.message.includes("[REDACTED]"));
      return true;
    },
  );

  assert.equal(
    sanitizeSecretFromText(`url?key=${secret}`, secret),
    "url?key=[REDACTED]",
  );
  assert.deepEqual(
    extractJsonObject('Here is result:\n```json\n{"decision":"ALLOW"}\n```'),
    { decision: "ALLOW" },
  );
});
