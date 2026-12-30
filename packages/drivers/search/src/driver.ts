import { z } from "zod";
import {
  assertSafePublicUrl,
  type DriverCategory,
  type ToolCallRequest,
  type ToolDefinition,
  type ToolDriver,
  type ToolExecutionContext,
  type ToolExecutionResult,
} from "@zzz/shared";
import { htmlToMarkdown } from "./html.js";
import {
  queryDuckDuckGo,
  querySearxng,
  queryTavily,
  type SearchProviderName,
  type SearchResultItem,
} from "./providers.js";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (compatible; ZeroZeroZero/0.1; +https://github.com/zero-zero-zero)";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;

const WebSearchArgsSchema = z.object({
  query: z.string().trim().min(1, "Search query must not be empty"),
  maxResults: z.number().int().min(1).max(20).default(8),
  provider: z.enum(["searxng", "duckduckgo", "tavily"]).optional(),
  language: z.string().trim().min(2).max(16).optional(),
});

const FetchPageArgsSchema = z.object({
  url: z.string().trim().min(1, "URL must not be empty"),
  maxChars: z.number().int().min(200).max(50_000).default(16_000),
});

export interface SearchDriverConfig {
  provider?: SearchProviderName;
  searxngUrl?: string;
  tavilyApiKey?: string;
  allowedDomains?: string[];
  blockedDomains?: string[];
  requestTimeoutMs?: number;
  maxHtmlBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  fetchFn?: typeof fetch;
}

interface InternalSearchConfig {
  provider: SearchProviderName;
  searxngUrl: string;
  tavilyApiKey?: string;
  allowedDomains: string[];
  blockedDomains: string[];
  requestTimeoutMs: number;
  maxHtmlBytes: number;
  maxRedirects: number;
  userAgent: string;
  fetchFn: typeof fetch;
}

function createLinkedAbortController(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): { controller: AbortController; cleanup: () => void } {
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

  const cleanup = (): void => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  };

  return { controller, cleanup };
}

async function readResponseWithSizeLimit(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number.parseInt(contentLengthHeader, 10);
    if (!Number.isNaN(declaredBytes) && declaredBytes > maxBytes) {
      throw new Error(
        `Response exceeds maximum allowed size (${declaredBytes} > ${maxBytes} bytes)`,
      );
    }
  }

  if (!response.body) {
    const text = await response.text();
    const byteLength = Buffer.byteLength(text, "utf8");
    if (byteLength > maxBytes) {
      throw new Error(
        `Response exceeds maximum allowed size (${byteLength} > ${maxBytes} bytes)`,
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error(
          `Response exceeds maximum allowed size (${totalBytes} > ${maxBytes} bytes)`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = Buffer.concat(chunks);
  return merged.toString("utf8");
}

function isDomainBlocked(hostname: string, blockedDomains: string[]): boolean {
  const host = hostname.toLowerCase();
  return blockedDomains.some((domain) => {
    const normalized = domain.trim().toLowerCase();
    return normalized.length > 0 && (host === normalized || host.endsWith(`.${normalized}`));
  });
}

export class SearchDriver implements ToolDriver {
  readonly id = "search";
  readonly category: DriverCategory = "search";
  readonly displayName = "Web Search & Fetch";

  private config: InternalSearchConfig;

  constructor(config?: SearchDriverConfig) {
    this.config = {
      provider: config?.provider ?? "searxng",
      searxngUrl: config?.searxngUrl ?? "http://localhost:8080",
      tavilyApiKey: config?.tavilyApiKey,
      allowedDomains: [...(config?.allowedDomains ?? [])],
      blockedDomains: [...(config?.blockedDomains ?? [])],
      requestTimeoutMs: config?.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxHtmlBytes: config?.maxHtmlBytes ?? DEFAULT_MAX_HTML_BYTES,
      maxRedirects: config?.maxRedirects ?? DEFAULT_MAX_REDIRECTS,
      userAgent: config?.userAgent ?? DEFAULT_USER_AGENT,
      fetchFn: config?.fetchFn ?? globalThis.fetch,
    };
  }

  updateConfig(patch: Partial<SearchDriverConfig>): void {
    if (patch.provider !== undefined) this.config.provider = patch.provider;
    if (patch.searxngUrl !== undefined) this.config.searxngUrl = patch.searxngUrl;
    if (patch.tavilyApiKey !== undefined) this.config.tavilyApiKey = patch.tavilyApiKey;
    if (patch.allowedDomains !== undefined) {
      this.config.allowedDomains = [...patch.allowedDomains];
    }
    if (patch.blockedDomains !== undefined) {
      this.config.blockedDomains = [...patch.blockedDomains];
    }
    if (patch.requestTimeoutMs !== undefined) {
      this.config.requestTimeoutMs = patch.requestTimeoutMs;
    }
    if (patch.maxHtmlBytes !== undefined) this.config.maxHtmlBytes = patch.maxHtmlBytes;
    if (patch.maxRedirects !== undefined) this.config.maxRedirects = patch.maxRedirects;
    if (patch.userAgent !== undefined) this.config.userAgent = patch.userAgent;
    if (patch.fetchFn !== undefined) this.config.fetchFn = patch.fetchFn;
  }

  async isAvailable(): Promise<boolean> {
    return typeof this.config.fetchFn === "function";
  }

  async listTools(): Promise<ToolDefinition[]> {
    return [
      {
        name: "web_search",
        driver: "search",
        description:
          "Search the web using SearXNG JSON API with automatic fallback to DuckDuckGo HTML/lite or Tavily API.",
        defaultRisk: "LOW",
        mutating: false,
        supportsPreview: false,
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search query text",
            },
            maxResults: {
              type: "integer",
              minimum: 1,
              maximum: 20,
              default: 8,
              description: "Maximum number of results to return",
            },
            provider: {
              type: "string",
              enum: ["searxng", "duckduckgo", "tavily"],
              description: "Optional provider override",
            },
            language: {
              type: "string",
              description: "Optional language code (e.g. en, ru)",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "fetch_page",
        driver: "search",
        description:
          "Fetch a public web page safely with SSRF checks, strip scripts/styles/hidden elements, and return readable Markdown.",
        defaultRisk: "LOW",
        mutating: false,
        supportsPreview: false,
        inputSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "Public http or https URL to fetch",
            },
            maxChars: {
              type: "integer",
              minimum: 200,
              maximum: 50000,
              default: 16000,
              description: "Maximum number of characters in returned content",
            },
          },
          required: ["url"],
        },
      },
    ];
  }

  async execute(
    call: ToolCallRequest,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult> {
    const startMs = Date.now();

    try {
      if (call.toolName === "web_search") {
        return await this.executeWebSearch(call.args, ctx, startMs);
      }
      if (call.toolName === "fetch_page") {
        return await this.executeFetchPage(call.args, ctx, startMs);
      }
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Unknown search tool: ${call.toolName}`,
        durationMs: Date.now() - startMs,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: message,
        durationMs: Date.now() - startMs,
      };
    }
  }

  private async executeWebSearch(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = WebSearchArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid web_search arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const { query, maxResults, provider: requestedProvider, language } = parsed.data;
    const primary = requestedProvider ?? this.config.provider;
    const providerOrder = this.buildProviderOrder(primary);

    const { controller, cleanup } = createLinkedAbortController(
      this.config.requestTimeoutMs,
      ctx.signal,
    );

    const errors: string[] = [];
    let results: SearchResultItem[] = [];
    let providerUsed: SearchProviderName = primary;
    let succeeded = false;

    try {
      for (const candidate of providerOrder) {
        try {
          if (candidate === "searxng") {
            results = await querySearxng(this.config.searxngUrl, {
              query,
              maxResults,
              language,
              signal: controller.signal,
              userAgent: this.config.userAgent,
              fetchFn: this.config.fetchFn,
            });
          } else if (candidate === "tavily") {
            results = await queryTavily(this.config.tavilyApiKey ?? "", {
              query,
              maxResults,
              language,
              signal: controller.signal,
              userAgent: this.config.userAgent,
              fetchFn: this.config.fetchFn,
            });
          } else {
            results = await queryDuckDuckGo({
              query,
              maxResults,
              language,
              signal: controller.signal,
              userAgent: this.config.userAgent,
              fetchFn: this.config.fetchFn,
            });
          }
          providerUsed = candidate;
          succeeded = true;
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${candidate}: ${msg}`);
        }
      }
    } finally {
      cleanup();
    }

    if (!succeeded) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `All search providers failed (${errors.join(" | ")})`,
        durationMs: Date.now() - startMs,
      };
    }

    const filteredResults = results.filter((item) => {
      try {
        const u = new URL(item.url);
        if (isDomainBlocked(u.hostname, this.config.blockedDomains)) {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    });

    return {
      ok: true,
      output: {
        query,
        providerUsed,
        fallbackUsed: providerUsed !== primary,
        fallbackErrors: errors.length > 0 ? errors : undefined,
        results: filteredResults,
      },
      untrustedContent: true,
      durationMs: Date.now() - startMs,
    };
  }

  private buildProviderOrder(primary: SearchProviderName): SearchProviderName[] {
    const hasTavily = Boolean(this.config.tavilyApiKey && this.config.tavilyApiKey.trim().length > 0);
    const order: SearchProviderName[] = [];

    const pushUnique = (name: SearchProviderName): void => {
      if (!order.includes(name)) order.push(name);
    };

    if (primary === "tavily") {
      if (hasTavily) pushUnique("tavily");
      pushUnique("searxng");
      pushUnique("duckduckgo");
    } else if (primary === "duckduckgo") {
      pushUnique("duckduckgo");
      if (hasTavily) pushUnique("tavily");
    } else {
      pushUnique("searxng");
      if (hasTavily) pushUnique("tavily");
      pushUnique("duckduckgo");
    }

    return order;
  }

  private async executeFetchPage(
    rawArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
    startMs: number,
  ): Promise<ToolExecutionResult> {
    const parsed = FetchPageArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        error: `Invalid fetch_page arguments: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        durationMs: Date.now() - startMs,
      };
    }

    const { url: initialUrl, maxChars } = parsed.data;

    let currentUrl: URL;
    try {
      currentUrl = assertSafePublicUrl(initialUrl, {
        allowDomains: this.config.allowedDomains,
        blockDomains: this.config.blockedDomains,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        sourceUrl: initialUrl,
        error: msg,
        durationMs: Date.now() - startMs,
      };
    }

    const { controller, cleanup } = createLinkedAbortController(
      this.config.requestTimeoutMs,
      ctx.signal,
    );

    try {
      let response: Response | null = null;
      let finalUrl = currentUrl.toString();

      for (let hop = 0; hop <= this.config.maxRedirects; hop += 1) {
        response = await this.config.fetchFn(finalUrl, {
          method: "GET",
          redirect: "manual",
          headers: {
            Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.1",
            "User-Agent": this.config.userAgent,
          },
          signal: controller.signal,
        });

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) {
            break;
          }
          if (hop === this.config.maxRedirects) {
            throw new Error(`Too many redirects (exceeded ${this.config.maxRedirects})`);
          }
          const resolvedRedirect = new URL(location, finalUrl).toString();
          const validatedRedirect = assertSafePublicUrl(resolvedRedirect, {
            allowDomains: this.config.allowedDomains,
            blockDomains: this.config.blockedDomains,
          });
          finalUrl = validatedRedirect.toString();
          continue;
        }
        break;
      }

      if (!response) {
        throw new Error("No response received");
      }

      if (!response.ok) {
        return {
          ok: false,
          output: null,
          untrustedContent: false,
          sourceUrl: finalUrl,
          error: `HTTP ${response.status} fetching ${finalUrl}`,
          durationMs: Date.now() - startMs,
        };
      }

      const contentType = (response.headers.get("content-type") ?? "text/html").toLowerCase();
      const rawBody = await readResponseWithSizeLimit(response, this.config.maxHtmlBytes);

      let title = "";
      let markdown = "";
      let strippedHiddenCount = 0;

      if (
        contentType.includes("text/html") ||
        contentType.includes("application/xhtml+xml")
      ) {
        const converted = htmlToMarkdown(rawBody, finalUrl);
        title = converted.title;
        markdown = converted.markdown;
        strippedHiddenCount = converted.strippedHiddenCount;
      } else if (
        contentType.includes("text/") ||
        contentType.includes("application/json") ||
        contentType.includes("application/xml")
      ) {
        markdown = rawBody.trim();
      } else {
        return {
          ok: false,
          output: null,
          untrustedContent: false,
          sourceUrl: finalUrl,
          error: `Unsupported content type: ${contentType}`,
          durationMs: Date.now() - startMs,
        };
      }

      const truncated = markdown.length > maxChars;
      const finalContent = truncated ? markdown.slice(0, maxChars) : markdown;

      return {
        ok: true,
        output: {
          url: finalUrl,
          title,
          markdown: finalContent,
          contentType,
          truncated,
          strippedHiddenCount,
        },
        untrustedContent: true,
        sourceUrl: finalUrl,
        durationMs: Date.now() - startMs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        output: null,
        untrustedContent: false,
        sourceUrl: initialUrl,
        error: msg,
        durationMs: Date.now() - startMs,
      };
    } finally {
      cleanup();
    }
  }
}

export function createSearchDriver(config?: SearchDriverConfig): SearchDriver {
  return new SearchDriver(config);
}
