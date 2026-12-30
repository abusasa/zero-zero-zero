import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { LLMProvider, ModelConfig, SecretKeyName } from "@zzz/shared";

export type LLMMessageRole = "system" | "user" | "assistant" | "tool";

export interface LLMToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LLMMessage {
  role: LLMMessageRole;
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: LLMToolCall[];
}

export interface LLMToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LLMChatRequest {
  model: ModelConfig;
  messages: LLMMessage[];
  tools?: LLMToolSpec[];
  responseFormat?: "text" | "json";
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface LLMChatUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface LLMChatResponse {
  text: string;
  toolCalls: LLMToolCall[];
  finishReason?: string;
  usage?: LLMChatUsage;
  rawProvider?: LLMProvider;
}

export interface LLMClient {
  chat(request: LLMChatRequest): Promise<LLMChatResponse>;
}

export type SecretResolver = (key: SecretKeyName) => string | null | undefined;
export type FetchLike = typeof fetch;
export type ProviderHandler = (
  request: LLMChatRequest,
  apiKey: string | null,
  fetchImpl: FetchLike,
) => Promise<LLMChatResponse>;

export interface LLMRegistryOptions {
  secretResolver?: SecretResolver;
  apiKeys?: Partial<Record<SecretKeyName, string>>;
  fetchImpl?: FetchLike;
  customProviders?: Partial<Record<LLMProvider, ProviderHandler>>;
  mockClient?: LLMClient;
  defaultTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;

export function providerToSecretKey(provider: LLMProvider): SecretKeyName | null {
  switch (provider) {
    case "gemini":
      return "GEMINI_API_KEY";
    case "openai":
      return "OPENAI_API_KEY";
    case "anthropic":
      return "ANTHROPIC_API_KEY";
    case "openrouter":
      return "OPENROUTER_API_KEY";
    case "ollama":
      return null;
  }
}

export function sanitizeSecretFromText(text: string, secret: string | null): string {
  let clean = text;
  if (secret && secret.trim().length > 0) {
    clean = clean.split(secret).join("[REDACTED]");
  }
  clean = clean
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, "Bearer [REDACTED]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(x-api-key["':\s=]+)[^\s"',}]+/gi, "$1[REDACTED]")
    .replace(/(x-goog-api-key["':\s=]+)[^\s"',}]+/gi, "$1[REDACTED]");
  return clean;
}

export function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Empty response while expecting JSON");
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    // Continue to fenced / substring extraction
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Continue to brace extraction
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    return JSON.parse(candidate);
  }

  throw new Error("Could not parse valid JSON object from model output");
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function safeParseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return { value: parsed };
    } catch {
      return { raw: trimmed };
    }
  }
  return {};
}

function buildAbortSignal(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`LLM request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error("LLM request aborted"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason ?? new Error("LLM request aborted"));
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}

function sanitizeSchemaForGemini(schema: unknown): unknown {
  if (!schema || typeof schema !== "object") {
    return schema;
  }
  if (Array.isArray(schema)) {
    return schema.map((item) => sanitizeSchemaForGemini(item));
  }
  const input = schema as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (
      key === "$schema" ||
      key === "additionalProperties" ||
      key === "$id" ||
      key === "default"
    ) {
      continue;
    }
    output[key] = sanitizeSchemaForGemini(value);
  }
  return output;
}

async function fetchJsonSafely(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  apiKey: string | null,
  provider: LLMProvider,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `[${provider}] network request failed: ${sanitizeSecretFromText(msg, apiKey)}`,
    );
  }

  const bodyText = await response.text();
  if (!response.ok) {
    const safeBody = sanitizeSecretFromText(bodyText.slice(0, 600), apiKey);
    throw new Error(`[${provider}] HTTP ${response.status}: ${safeBody}`);
  }

  try {
    return JSON.parse(bodyText);
  } catch {
    throw new Error(`[${provider}] returned invalid JSON response`);
  }
}

async function callOpenAICompatible(
  provider: "openai" | "openrouter" | "ollama",
  request: LLMChatRequest,
  apiKey: string | null,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<LLMChatResponse> {
  const defaultBase =
    provider === "openai"
      ? "https://api.openai.com/v1"
      : provider === "openrouter"
        ? "https://openrouter.ai/api/v1"
        : "http://localhost:11434/v1";

  const baseUrl = normalizeBaseUrl(request.model.baseUrl ?? defaultBase);
  const endpoint = `${baseUrl}/chat/completions`;

  if (provider !== "ollama" && !apiKey) {
    throw new Error(
      `Missing API key for provider "${provider}" (${providerToSecretKey(provider)})`,
    );
  }

  const messages = request.messages.map((msg) => {
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args),
          },
        })),
      };
    }
    if (msg.role === "tool") {
      return {
        role: "tool",
        tool_call_id: msg.toolCallId ?? "unknown_call_id",
        content: msg.content,
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });

  const payload: Record<string, unknown> = {
    model: request.model.model,
    messages,
  };

  if (request.model.temperature !== undefined) {
    payload.temperature = request.model.temperature;
  }
  if (request.model.maxTokens !== undefined) {
    payload.max_tokens = request.model.maxTokens;
  }

  if (request.tools && request.tools.length > 0) {
    payload.tools = request.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }));
    payload.tool_choice = "auto";
  } else if (request.responseFormat === "json") {
    payload.response_format = { type: "json_object" };
  }

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = "http://localhost:3000";
    headers["X-Title"] = "ZeroZeroZero (ZZZ)";
  }

  const { signal, cleanup } = buildAbortSignal(request.signal, timeoutMs);
  try {
    const data = (await fetchJsonSafely(
      fetchImpl,
      endpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal,
      },
      apiKey,
      provider,
    )) as {
      choices?: Array<{
        finish_reason?: string;
        message?: {
          content?: string | Array<{ type?: string; text?: string }> | null;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: unknown };
          }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const choice = data.choices?.[0];
    const message = choice?.message;
    let text = "";
    if (typeof message?.content === "string") {
      text = message.content;
    } else if (Array.isArray(message?.content)) {
      text = message.content
        .map((part) => (typeof part.text === "string" ? part.text : ""))
        .join("");
    }

    const toolCalls: LLMToolCall[] = (message?.tool_calls ?? [])
      .filter((tc) => Boolean(tc.function?.name))
      .map((tc) => ({
        id: tc.id || randomUUID(),
        name: tc.function!.name!,
        args: safeParseArgs(tc.function?.arguments),
      }));

    return {
      text: text.trim(),
      toolCalls,
      finishReason: choice?.finish_reason,
      usage: data.usage
        ? {
            inputTokens: data.usage.prompt_tokens,
            outputTokens: data.usage.completion_tokens,
          }
        : undefined,
      rawProvider: provider,
    };
  } finally {
    cleanup();
  }
}

async function callAnthropic(
  request: LLMChatRequest,
  apiKey: string | null,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<LLMChatResponse> {
  if (!apiKey) {
    throw new Error('Missing API key for provider "anthropic" (ANTHROPIC_API_KEY)');
  }

  const baseUrl = normalizeBaseUrl(
    request.model.baseUrl ?? "https://api.anthropic.com/v1",
  );
  const endpoint = `${baseUrl}/messages`;

  const systemParts: string[] = [];
  const anthropicMessages: Array<{
    role: "user" | "assistant";
    content: string | Array<Record<string, unknown>>;
  }> = [];

  for (const msg of request.messages) {
    if (msg.role === "system") {
      if (msg.content.trim()) {
        systemParts.push(msg.content);
      }
      continue;
    }

    if (msg.role === "assistant") {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content.trim()) {
        blocks.push({ type: "text", text: msg.content });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          blocks.push({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: tc.args,
          });
        }
      }
      anthropicMessages.push({
        role: "assistant",
        content: blocks.length > 0 ? blocks : msg.content,
      });
      continue;
    }

    if (msg.role === "tool") {
      const toolResultBlock: Record<string, unknown> = {
        type: "tool_result",
        tool_use_id: msg.toolCallId ?? "unknown_call_id",
        content: msg.content,
      };
      const prev = anthropicMessages[anthropicMessages.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        prev.content.push(toolResultBlock);
      } else {
        anthropicMessages.push({
          role: "user",
          content: [toolResultBlock],
        });
      }
      continue;
    }

    const prev = anthropicMessages[anthropicMessages.length - 1];
    if (prev && prev.role === "user" && Array.isArray(prev.content)) {
      prev.content.push({ type: "text", text: msg.content });
    } else {
      anthropicMessages.push({
        role: "user",
        content: msg.content,
      });
    }
  }

  const payload: Record<string, unknown> = {
    model: request.model.model,
    max_tokens: request.model.maxTokens ?? 4096,
    messages: anthropicMessages,
  };

  if (systemParts.length > 0) {
    payload.system = systemParts.join("\n\n");
  }
  if (request.model.temperature !== undefined) {
    payload.temperature = request.model.temperature;
  }
  if (request.tools && request.tools.length > 0) {
    payload.tools = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));
  }

  const { signal, cleanup } = buildAbortSignal(request.signal, timeoutMs);
  try {
    const data = (await fetchJsonSafely(
      fetchImpl,
      endpoint,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(payload),
        signal,
      },
      apiKey,
      "anthropic",
    )) as {
      stop_reason?: string;
      content?: Array<{
        type?: string;
        text?: string;
        id?: string;
        name?: string;
        input?: unknown;
      }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    const textParts: string[] = [];
    const toolCalls: LLMToolCall[] = [];

    for (const block of data.content ?? []) {
      if (block.type === "text" && typeof block.text === "string") {
        textParts.push(block.text);
      } else if (block.type === "tool_use" && block.name) {
        toolCalls.push({
          id: block.id || randomUUID(),
          name: block.name,
          args: safeParseArgs(block.input),
        });
      }
    }

    return {
      text: textParts.join("\n").trim(),
      toolCalls,
      finishReason: data.stop_reason,
      usage: data.usage
        ? {
            inputTokens: data.usage.input_tokens,
            outputTokens: data.usage.output_tokens,
          }
        : undefined,
      rawProvider: "anthropic",
    };
  } finally {
    cleanup();
  }
}

async function callGemini(
  request: LLMChatRequest,
  apiKey: string | null,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<LLMChatResponse> {
  if (!apiKey) {
    throw new Error('Missing API key for provider "gemini" (GEMINI_API_KEY)');
  }

  const baseUrl = normalizeBaseUrl(
    request.model.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta",
  );
  const endpoint = `${baseUrl}/models/${encodeURIComponent(request.model.model)}:generateContent`;

  const systemParts: string[] = [];
  const contents: Array<{
    role: "user" | "model";
    parts: Array<Record<string, unknown>>;
  }> = [];

  for (const msg of request.messages) {
    if (msg.role === "system") {
      if (msg.content.trim()) {
        systemParts.push(msg.content);
      }
      continue;
    }

    if (msg.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content.trim()) {
        parts.push({ text: msg.content });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          parts.push({
            functionCall: {
              name: tc.name,
              args: tc.args,
            },
          });
        }
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts });
      }
      continue;
    }

    if (msg.role === "tool") {
      const responsePart: Record<string, unknown> = {
        functionResponse: {
          name: msg.toolName ?? "tool",
          response: {
            content: msg.content,
          },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === "user") {
        prev.parts.push(responsePart);
      } else {
        contents.push({ role: "user", parts: [responsePart] });
      }
      continue;
    }

    const prev = contents[contents.length - 1];
    if (prev && prev.role === "user") {
      prev.parts.push({ text: msg.content });
    } else {
      contents.push({ role: "user", parts: [{ text: msg.content }] });
    }
  }

  const generationConfig: Record<string, unknown> = {};
  if (request.model.temperature !== undefined) {
    generationConfig.temperature = request.model.temperature;
  }
  if (request.model.maxTokens !== undefined) {
    generationConfig.maxOutputTokens = request.model.maxTokens;
  }
  if (request.responseFormat === "json" && (!request.tools || request.tools.length === 0)) {
    generationConfig.responseMimeType = "application/json";
  }

  const payload: Record<string, unknown> = {
    contents,
  };
  if (systemParts.length > 0) {
    payload.systemInstruction = {
      parts: [{ text: systemParts.join("\n\n") }],
    };
  }
  if (Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }
  if (request.tools && request.tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: sanitizeSchemaForGemini(tool.inputSchema),
        })),
      },
    ];
  }

  const { signal, cleanup } = buildAbortSignal(request.signal, timeoutMs);
  try {
    const data = (await fetchJsonSafely(
      fetchImpl,
      endpoint,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(payload),
        signal,
      },
      apiKey,
      "gemini",
    )) as {
      candidates?: Array<{
        finishReason?: string;
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name?: string; args?: unknown };
          }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    };

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const textParts: string[] = [];
    const toolCalls: LLMToolCall[] = [];

    for (const part of parts) {
      if (typeof part.text === "string") {
        textParts.push(part.text);
      }
      if (part.functionCall?.name) {
        toolCalls.push({
          id: randomUUID(),
          name: part.functionCall.name,
          args: safeParseArgs(part.functionCall.args),
        });
      }
    }

    return {
      text: textParts.join("\n").trim(),
      toolCalls,
      finishReason: candidate?.finishReason,
      usage: data.usageMetadata
        ? {
            inputTokens: data.usageMetadata.promptTokenCount,
            outputTokens: data.usageMetadata.candidatesTokenCount,
          }
        : undefined,
      rawProvider: "gemini",
    };
  } finally {
    cleanup();
  }
}

export class LLMRegistry implements LLMClient {
  private readonly secretResolver?: SecretResolver;
  private readonly apiKeys: Partial<Record<SecretKeyName, string>>;
  private readonly fetchImpl: FetchLike;
  private readonly customProviders: Partial<Record<LLMProvider, ProviderHandler>>;
  private readonly defaultTimeoutMs: number;
  private mockClient: LLMClient | null;

  constructor(options: LLMRegistryOptions = {}) {
    this.secretResolver = options.secretResolver;
    this.apiKeys = { ...(options.apiKeys ?? {}) };
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.customProviders = { ...(options.customProviders ?? {}) };
    this.mockClient = options.mockClient ?? null;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  setMockClient(client: LLMClient | null): void {
    this.mockClient = client;
  }

  registerProvider(provider: LLMProvider, handler: ProviderHandler): void {
    this.customProviders[provider] = handler;
  }

  resolveApiKey(provider: LLMProvider): string | null {
    const secretKey = providerToSecretKey(provider);
    if (!secretKey) return null;

    const fromResolver = this.secretResolver?.(secretKey);
    if (fromResolver && fromResolver.trim().length > 0) {
      return fromResolver.trim();
    }

    const fromMap = this.apiKeys[secretKey];
    if (fromMap && fromMap.trim().length > 0) {
      return fromMap.trim();
    }

    const fromEnv = process.env[secretKey];
    if (fromEnv && fromEnv.trim().length > 0) {
      return fromEnv.trim();
    }

    return null;
  }

  isProviderConfigured(provider: LLMProvider): boolean {
    if (this.mockClient) return true;
    if (this.customProviders[provider]) return true;
    if (provider === "ollama") return true;
    return this.resolveApiKey(provider) !== null;
  }

  async chat(request: LLMChatRequest): Promise<LLMChatResponse> {
    if (this.mockClient) {
      return this.mockClient.chat(request);
    }

    const provider = request.model.provider;
    const apiKey = this.resolveApiKey(provider);
    const customHandler = this.customProviders[provider];
    if (customHandler) {
      return customHandler(request, apiKey, this.fetchImpl);
    }

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    switch (provider) {
      case "openai":
      case "openrouter":
      case "ollama":
        return callOpenAICompatible(
          provider,
          request,
          apiKey,
          this.fetchImpl,
          timeoutMs,
        );
      case "anthropic":
        return callAnthropic(request, apiKey, this.fetchImpl, timeoutMs);
      case "gemini":
        return callGemini(request, apiKey, this.fetchImpl, timeoutMs);
    }
  }

  async chatJson<T>(
    request: LLMChatRequest,
    schema: z.ZodType<T>,
  ): Promise<{ data: T; response: LLMChatResponse }> {
    const response = await this.chat({
      ...request,
      responseFormat: "json",
    });
    const parsed = extractJsonObject(response.text);
    const data = schema.parse(parsed);
    return { data, response };
  }
}
