import {
  assertSafePublicUrl,
  type ToolCallRequest,
  type ToolDefinition,
  type ToolDriver,
  type ToolExecutionContext,
  type ToolExecutionResult,
  type ToolPreview,
} from "@zzz/shared";
import { NodeSmtpTransport } from "./smtp.js";
import {
  SendEmailArgsSchema,
  SendTelegramArgsSchema,
  SendWebhookArgsSchema,
  type EmailTransport,
  type MessagingChannelStatus,
  type MessagingDriverOptions,
  type ResolvedMessagingConfig,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_WEBHOOK_RESPONSE_BYTES = 16_384;
const DEFAULT_TELEGRAM_API_BASE = "https://api.telegram.org";
const PREVIEW_PAYLOAD_MAX_CHARS = 600;

const MESSAGING_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "send_telegram",
    driver: "messaging",
    description:
      "Send a message via the configured Telegram Bot API to a chat ID (or the default configured chat).",
    defaultRisk: "HIGH",
    mutating: true,
    supportsPreview: true,
    inputSchema: {
      type: "object",
      properties: {
        chatId: {
          type: "string",
          description: "Target Telegram chat ID. Optional if a default chat ID is configured.",
        },
        text: {
          type: "string",
          description: "Full message text to send (max 4096 characters).",
        },
        parseMode: {
          type: "string",
          enum: ["HTML", "MarkdownV2", "Markdown"],
          description: "Optional Telegram formatting mode.",
        },
        disableWebPagePreview: {
          type: "boolean",
          description: "Disable link previews for links in the message.",
        },
        disableNotification: {
          type: "boolean",
          description: "Send message silently without notification sound.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "send_webhook",
    driver: "messaging",
    description:
      "Send a JSON HTTP POST/PUT request to a public webhook URL (private and loopback hosts are blocked).",
    defaultRisk: "HIGH",
    mutating: true,
    supportsPreview: true,
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public HTTP/HTTPS webhook endpoint URL.",
        },
        payload: {
          type: "object",
          description: "JSON payload to send in the request body.",
        },
        method: {
          type: "string",
          enum: ["POST", "PUT"],
          default: "POST",
          description: "HTTP method to use (defaults to POST).",
        },
        headers: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Optional custom HTTP headers.",
        },
      },
      required: ["url", "payload"],
      additionalProperties: false,
    },
  },
  {
    name: "send_email",
    driver: "messaging",
    description: "Send a plain-text email via the configured SMTP server.",
    defaultRisk: "HIGH",
    mutating: true,
    supportsPreview: true,
    inputSchema: {
      type: "object",
      properties: {
        to: {
          oneOf: [
            { type: "string", format: "email" },
            { type: "array", items: { type: "string", format: "email" }, minItems: 1 },
          ],
          description: "Recipient email address or list of recipient addresses.",
        },
        subject: {
          type: "string",
          description: "Plain-text email subject line.",
        },
        body: {
          type: "string",
          description: "Plain-text email message body.",
        },
        from: {
          type: "string",
          format: "email",
          description: "Optional sender email address (defaults to configured SMTP sender).",
        },
        replyTo: {
          type: "string",
          format: "email",
          description: "Optional Reply-To email address.",
        },
      },
      required: ["to", "subject", "body"],
      additionalProperties: false,
    },
  },
];

function redactSecret(text: string, secret?: string): string {
  if (!secret) return text;
  return text.split(secret).join("[REDACTED]");
}

function summarizePayload(payload: unknown): { serialized: string; summary: string; bytes: number } {
  const serialized = JSON.stringify(payload);
  if (serialized === undefined) {
    throw new Error("Webhook payload is not JSON-serializable");
  }
  const bytes = Buffer.byteLength(serialized, "utf8");
  const summary =
    serialized.length > PREVIEW_PAYLOAD_MAX_CHARS
      ? `${serialized.slice(0, PREVIEW_PAYLOAD_MAX_CHARS)}...[truncated ${serialized.length - PREVIEW_PAYLOAD_MAX_CHARS} chars]`
      : serialized;
  return { serialized, summary, bytes };
}

function createTimeoutSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason ?? new Error("Operation aborted"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return text;
  }
  return `${text.slice(0, maxBytes)}...[truncated]`;
}

export class MessagingDriver implements ToolDriver {
  readonly id: string;
  readonly category = "messaging" as const;
  readonly displayName: string;

  private readonly staticConfig: ResolvedMessagingConfig;
  private readonly getConfigFn?: MessagingDriverOptions["getConfig"];
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly injectedEmailTransport?: EmailTransport;

  constructor(options: MessagingDriverOptions = {}) {
    this.id = options.id ?? "messaging";
    this.displayName = options.displayName ?? "Messaging & Webhooks";
    this.staticConfig = {
      telegram: options.telegram,
      smtp: options.smtp,
      webhook: options.webhook,
    };
    this.getConfigFn = options.getConfig;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.injectedEmailTransport = options.emailTransport;
  }

  private async resolveConfig(): Promise<ResolvedMessagingConfig> {
    if (!this.getConfigFn) {
      return this.staticConfig;
    }
    const dynamicConfig = await this.getConfigFn();
    return {
      telegram: { ...this.staticConfig.telegram, ...dynamicConfig.telegram },
      smtp: { ...this.staticConfig.smtp, ...dynamicConfig.smtp },
      webhook: { ...this.staticConfig.webhook, ...dynamicConfig.webhook },
    };
  }

  async getChannelStatus(): Promise<MessagingChannelStatus> {
    const cfg = await this.resolveConfig();
    return {
      telegram: Boolean(cfg.telegram?.botToken?.trim()),
      webhook: true,
      email: Boolean(this.injectedEmailTransport || cfg.smtp?.host?.trim()),
    };
  }

  async isAvailable(): Promise<boolean> {
    // Webhook delivery requires no external credentials, so messaging driver is available
    return true;
  }

  async listTools(): Promise<ToolDefinition[]> {
    return MESSAGING_TOOL_DEFINITIONS.map((tool) => ({ ...tool }));
  }

  async preview(call: ToolCallRequest): Promise<ToolPreview | null> {
    const cfg = await this.resolveConfig();

    switch (call.toolName) {
      case "send_telegram": {
        const parsed = SendTelegramArgsSchema.safeParse(call.args);
        if (!parsed.success) {
          throw new Error(`Invalid send_telegram arguments: ${parsed.error.issues[0]?.message ?? "validation failed"}`);
        }
        const chatId = parsed.data.chatId ?? cfg.telegram?.defaultChatId?.trim();
        if (!chatId) {
          throw new Error("Telegram chatId is required (not provided in arguments or default settings)");
        }
        const apiBase = (cfg.telegram?.apiBaseUrl ?? DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, "");
        const details: Record<string, string> = {
          channel: "telegram",
          chatId,
          text: parsed.data.text,
        };
        if (parsed.data.parseMode) {
          details.parseMode = parsed.data.parseMode;
        }
        return {
          summary: `Send Telegram message to chat ${chatId}`,
          details,
          targetUrl: `${apiBase}/bot[REDACTED]/sendMessage`,
        };
      }

      case "send_webhook": {
        const parsed = SendWebhookArgsSchema.safeParse(call.args);
        if (!parsed.success) {
          throw new Error(`Invalid send_webhook arguments: ${parsed.error.issues[0]?.message ?? "validation failed"}`);
        }
        const safeUrl = assertSafePublicUrl(parsed.data.url, {
          allowDomains: cfg.webhook?.allowDomains,
          blockDomains: cfg.webhook?.blockDomains,
        });
        const { summary, bytes } = summarizePayload(parsed.data.payload);
        const details: Record<string, string> = {
          channel: "webhook",
          method: parsed.data.method,
          url: safeUrl.toString(),
          payloadSummary: summary,
          payloadBytes: String(bytes),
        };
        if (parsed.data.headers && Object.keys(parsed.data.headers).length > 0) {
          details.headerKeys = Object.keys(parsed.data.headers).join(", ");
        }
        return {
          summary: `Send ${parsed.data.method} webhook to ${safeUrl.host}${safeUrl.pathname}`,
          details,
          targetUrl: safeUrl.toString(),
        };
      }

      case "send_email": {
        const parsed = SendEmailArgsSchema.safeParse(call.args);
        if (!parsed.success) {
          throw new Error(`Invalid send_email arguments: ${parsed.error.issues[0]?.message ?? "validation failed"}`);
        }
        const toList = Array.isArray(parsed.data.to) ? parsed.data.to : [parsed.data.to];
        const from = parsed.data.from ?? cfg.smtp?.from?.trim() ?? cfg.smtp?.user?.trim() ?? "";
        if (!from) {
          throw new Error("Sender email address (from) is required in arguments or SMTP settings");
        }
        const details: Record<string, string> = {
          channel: "email",
          from,
          to: toList.join(", "),
          subject: parsed.data.subject,
          body: parsed.data.body,
        };
        if (parsed.data.replyTo) {
          details.replyTo = parsed.data.replyTo;
        }
        return {
          summary: `Send email to ${toList.join(", ")} with subject "${parsed.data.subject}"`,
          details,
        };
      }

      default:
        return null;
    }
  }

  async execute(
    call: ToolCallRequest,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult> {
    const startedAt = Date.now();
    try {
      const cfg = await this.resolveConfig();
      switch (call.toolName) {
        case "send_telegram":
          return await this.executeTelegram(call.args, cfg, ctx, startedAt);
        case "send_webhook":
          return await this.executeWebhook(call.args, cfg, ctx, startedAt);
        case "send_email":
          return await this.executeEmail(call.args, cfg, ctx, startedAt);
        default:
          return {
            ok: false,
            output: null,
            untrustedContent: false,
            error: `Unknown messaging tool: ${call.toolName}`,
            durationMs: Date.now() - startedAt,
          };
      }
    } catch (err) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startedAt,
      };
    }
  }

  private async executeTelegram(
    rawArgs: Record<string, unknown>,
    cfg: ResolvedMessagingConfig,
    ctx: ToolExecutionContext,
    startedAt: number,
  ): Promise<ToolExecutionResult> {
    const parsed = SendTelegramArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Validation error: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const botToken = cfg.telegram?.botToken?.trim();
    if (!botToken) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: "Telegram bot token is not configured (set TELEGRAM_BOT_TOKEN in settings)",
        durationMs: Date.now() - startedAt,
      };
    }

    const chatId = parsed.data.chatId ?? cfg.telegram?.defaultChatId?.trim();
    if (!chatId) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: "Telegram chatId is required (provide chatId or set telegramDefaultChatId)",
        durationMs: Date.now() - startedAt,
      };
    }

    const apiBase = (cfg.telegram?.apiBaseUrl ?? DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, "");
    const endpoint = `${apiBase}/bot${encodeURIComponent(botToken)}/sendMessage`;
    const bodyPayload: Record<string, unknown> = {
      chat_id: chatId,
      text: parsed.data.text,
    };
    if (parsed.data.parseMode) {
      bodyPayload.parse_mode = parsed.data.parseMode;
    }
    if (parsed.data.disableWebPagePreview !== undefined) {
      bodyPayload.disable_web_page_preview = parsed.data.disableWebPagePreview;
    }
    if (parsed.data.disableNotification !== undefined) {
      bodyPayload.disable_notification = parsed.data.disableNotification;
    }

    const { signal, cleanup } = createTimeoutSignal(this.timeoutMs, ctx.signal);
    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyPayload),
        signal,
      });

      const responseText = await readBoundedText(response, DEFAULT_MAX_WEBHOOK_RESPONSE_BYTES);
      interface TelegramApiResponse {
        ok?: boolean;
        description?: string;
        result?: { message_id?: number; date?: number; chat?: { id?: number | string } };
      }
      let json: TelegramApiResponse | null = null;
      try {
        json = JSON.parse(responseText) as TelegramApiResponse;
      } catch {
        json = null;
      }

      if (!response.ok || !json?.ok) {
        const description = json?.description ?? `HTTP ${response.status}`;
        return {
          ok: false,
          output: json,
          untrustedContent: false,
          error: redactSecret(`Telegram API error: ${description}`, botToken),
          durationMs: Date.now() - startedAt,
        };
      }

      return {
        ok: true,
        output: {
          ok: true,
          chatId: json.result?.chat?.id ?? chatId,
          messageId: json.result?.message_id ?? null,
          date: json.result?.date ?? null,
        },
        untrustedContent: false,
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: redactSecret(`Telegram request failed: ${message}`, botToken),
        durationMs: Date.now() - startedAt,
      };
    } finally {
      cleanup();
    }
  }

  private async executeWebhook(
    rawArgs: Record<string, unknown>,
    cfg: ResolvedMessagingConfig,
    ctx: ToolExecutionContext,
    startedAt: number,
  ): Promise<ToolExecutionResult> {
    const parsed = SendWebhookArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Validation error: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startedAt,
      };
    }

    let safeUrl: URL;
    try {
      safeUrl = assertSafePublicUrl(parsed.data.url, {
        allowDomains: cfg.webhook?.allowDomains,
        blockDomains: cfg.webhook?.blockDomains,
      });
    } catch (err) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startedAt,
      };
    }

    let serializedPayload: string;
    try {
      serializedPayload = summarizePayload(parsed.data.payload).serialized;
    } catch (err) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startedAt,
      };
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (parsed.data.headers) {
      for (const [key, value] of Object.entries(parsed.data.headers)) {
        const lower = key.toLowerCase();
        if (lower === "host" || lower === "content-length") {
          continue;
        }
        headers[key] = value;
      }
    }

    const timeoutMs = cfg.webhook?.timeoutMs ?? this.timeoutMs;
    const maxBytes = cfg.webhook?.maxResponseBytes ?? DEFAULT_MAX_WEBHOOK_RESPONSE_BYTES;
    const { signal, cleanup } = createTimeoutSignal(timeoutMs, ctx.signal);

    try {
      const response = await this.fetchImpl(safeUrl.toString(), {
        method: parsed.data.method,
        headers,
        body: serializedPayload,
        redirect: "manual",
        signal,
      });

      if (response.status >= 300 && response.status < 400) {
        return {
          ok: false,
          output: { status: response.status },
          untrustedContent: true,
          sourceUrl: safeUrl.toString(),
          error: `Webhook redirect (HTTP ${response.status}) blocked for SSRF protection`,
          durationMs: Date.now() - startedAt,
        };
      }

      const body = await readBoundedText(response, maxBytes);
      return {
        ok: response.ok,
        output: {
          status: response.status,
          statusText: response.statusText,
          body,
        },
        untrustedContent: true,
        sourceUrl: safeUrl.toString(),
        ...(response.ok ? {} : { error: `Webhook returned HTTP ${response.status}` }),
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        output: null,
        untrustedContent: true,
        sourceUrl: safeUrl.toString(),
        error: `Webhook request failed: ${err instanceof Error ? err.message : String(err)}`,
        durationMs: Date.now() - startedAt,
      };
    } finally {
      cleanup();
    }
  }

  private async executeEmail(
    rawArgs: Record<string, unknown>,
    cfg: ResolvedMessagingConfig,
    ctx: ToolExecutionContext,
    startedAt: number,
  ): Promise<ToolExecutionResult> {
    const parsed = SendEmailArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Validation error: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const toList = Array.isArray(parsed.data.to) ? parsed.data.to : [parsed.data.to];
    const from = parsed.data.from ?? cfg.smtp?.from?.trim() ?? cfg.smtp?.user?.trim();
    if (!from) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: "Sender email address (from) is not configured (set smtpFrom or pass from)",
        durationMs: Date.now() - startedAt,
      };
    }

    const transport =
      this.injectedEmailTransport ??
      (cfg.smtp?.host?.trim() ? new NodeSmtpTransport(cfg.smtp, this.timeoutMs) : null);

    if (!transport) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: "SMTP host is not configured (set smtpHost in settings)",
        durationMs: Date.now() - startedAt,
      };
    }

    try {
      const result = await transport.sendMail(
        {
          from,
          to: toList,
          subject: parsed.data.subject,
          body: parsed.data.body,
          replyTo: parsed.data.replyTo,
        },
        ctx.signal,
      );

      return {
        ok: true,
        output: {
          messageId: result.messageId,
          accepted: result.accepted,
          response: result.response,
          from,
          subject: parsed.data.subject,
        },
        untrustedContent: false,
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Email delivery failed: ${err instanceof Error ? err.message : String(err)}`,
        durationMs: Date.now() - startedAt,
      };
    }
  }
}

export function createMessagingDriver(options: MessagingDriverOptions = {}): MessagingDriver {
  return new MessagingDriver(options);
}
