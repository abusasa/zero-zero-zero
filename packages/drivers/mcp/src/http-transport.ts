import { assertSafePublicUrl } from "@zzz/shared";
import type {
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
  McpTransport,
} from "./types.js";

export interface ValidateMcpUrlOptions {
  allowConfiguredPrivate?: boolean;
  allowDomains?: string[];
  blockDomains?: string[];
}

export interface HttpMcpTransportOptions {
  url: string;
  transportMode?: "http" | "sse";
  headers?: Record<string, string>;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  allowConfiguredPrivate?: boolean;
  allowDomains?: string[];
  blockDomains?: string[];
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

const ALWAYS_BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "metadata.google.internal",
  "metadata",
  "fd00:ec2::254",
]);

function isMetadataOrLinkLocalHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (ALWAYS_BLOCKED_METADATA_HOSTS.has(host)) return true;
  if (host.startsWith("169.254.")) return true;
  if (
    host.startsWith("fe8") ||
    host.startsWith("fe9") ||
    host.startsWith("fea") ||
    host.startsWith("feb")
  ) {
    return true;
  }
  return false;
}

export function validateMcpEndpointUrl(
  rawUrl: string,
  options: ValidateMcpUrlOptions = {},
): URL {
  const allowConfiguredPrivate = options.allowConfiguredPrivate ?? true;
  if (!allowConfiguredPrivate) {
    return assertSafePublicUrl(rawUrl, {
      allowDomains: options.allowDomains,
      blockDomains: options.blockDomains,
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid MCP server URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Disallowed MCP URL protocol: ${parsed.protocol}`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isMetadataOrLinkLocalHost(hostname)) {
    throw new Error(`Blocked cloud metadata or link-local host: ${hostname}`);
  }

  const blocked = options.blockDomains ?? [];
  for (const domain of blocked) {
    const normalized = domain.trim().toLowerCase();
    if (!normalized) continue;
    if (hostname === normalized || hostname.endsWith(`.${normalized}`)) {
      throw new Error(`MCP host is in blocked domains list: ${hostname}`);
    }
  }

  const allowed = options.allowDomains ?? [];
  if (allowed.length > 0) {
    const isAllowed = allowed.some((domain) => {
      const normalized = domain.trim().toLowerCase();
      return (
        normalized.length > 0 &&
        (hostname === normalized || hostname.endsWith(`.${normalized}`))
      );
    });
    if (!isAllowed) {
      throw new Error(`MCP host is not in allowed domains list: ${hostname}`);
    }
  }

  return parsed;
}

function parseSseJsonRpcResponse(
  rawBody: string,
  expectedId: number | string,
): JsonRpcResponse | null {
  const lines = rawBody.split(/\r?\n/);
  let dataLines: string[] = [];
  let fallbackResponse: JsonRpcResponse | null = null;

  const flushEvent = (): JsonRpcResponse | null => {
    if (dataLines.length === 0) return null;
    const payload = dataLines.join("\n").trim();
    dataLines = [];
    if (!payload) return null;
    try {
      const parsed = JSON.parse(payload) as JsonRpcResponse;
      if (parsed && parsed.jsonrpc === "2.0") {
        if (parsed.id === expectedId) {
          return parsed;
        }
        fallbackResponse = parsed;
      }
    } catch {
      // Ignore non-JSON SSE events (such as endpoint or ping events)
    }
    return null;
  };

  for (const line of lines) {
    if (line.trim() === "") {
      const matched = flushEvent();
      if (matched) return matched;
      continue;
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  }

  const trailing = flushEvent();
  return trailing ?? fallbackResponse;
}

function createAbortHelper(timeoutMs: number, externalSignal?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`MCP HTTP request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason ?? new Error("MCP HTTP request aborted"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    controller,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

export class HttpMcpTransport implements McpTransport {
  private readonly options: HttpMcpTransportOptions;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private endpointUrl: URL | null = null;
  private sessionId: string | null = null;
  private connected = false;
  private disposed = false;
  private nextId = 1;
  private readonly activeControllers = new Set<AbortController>();

  constructor(options: HttpMcpTransportOptions) {
    this.options = options;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  isConnected(): boolean {
    return this.connected && !this.disposed;
  }

  async connect(): Promise<void> {
    if (this.disposed) {
      throw new Error("MCP HTTP transport has been disposed");
    }
    this.endpointUrl = validateMcpEndpointUrl(this.options.url, {
      allowConfiguredPrivate: this.options.allowConfiguredPrivate ?? true,
      allowDomains: this.options.allowDomains,
      blockDomains: this.options.blockDomains,
    });
    this.connected = true;
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(this.options.headers ?? {}),
    };
    if (this.sessionId) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }
    return headers;
  }

  private captureSessionHeader(response: Response): void {
    const header = response.headers.get("mcp-session-id");
    if (header) {
      this.sessionId = header;
    }
  }

  async request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.disposed) {
      throw new Error("MCP HTTP transport has been disposed");
    }
    if (!this.endpointUrl) {
      await this.connect();
    }
    const targetUrl = this.endpointUrl;
    if (!targetUrl) {
      throw new Error("MCP HTTP endpoint URL is not initialized");
    }

    const id = this.nextId++;
    const payload: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };

    const { controller, cleanup } = createAbortHelper(this.requestTimeoutMs, signal);
    this.activeControllers.add(controller);

    try {
      const response = await this.fetchImpl(targetUrl.toString(), {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(payload),
        redirect: "manual",
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        throw new Error(
          `MCP endpoint redirect (HTTP ${response.status}) blocked for SSRF protection`,
        );
      }

      this.captureSessionHeader(response);

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      const rawBody = await response.text();

      if (!response.ok) {
        throw new Error(
          `MCP HTTP error (${response.status}): ${rawBody.slice(0, 500) || response.statusText}`,
        );
      }

      let rpcResponse: JsonRpcResponse | null = null;
      if (contentType.includes("text/event-stream")) {
        rpcResponse = parseSseJsonRpcResponse(rawBody, id);
      } else {
        try {
          rpcResponse = JSON.parse(rawBody) as JsonRpcResponse;
        } catch {
          // Some SSE-style servers omit content-type header
          rpcResponse = parseSseJsonRpcResponse(rawBody, id);
        }
      }

      if (!rpcResponse) {
        throw new Error(`Invalid or empty MCP JSON-RPC response from ${targetUrl.toString()}`);
      }

      if (rpcResponse.error) {
        throw new Error(
          `MCP JSON-RPC error (${rpcResponse.error.code}): ${rpcResponse.error.message}`,
        );
      }

      return rpcResponse.result as T;
    } finally {
      this.activeControllers.delete(controller);
      cleanup();
    }
  }

  async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    if (this.disposed) {
      throw new Error("MCP HTTP transport has been disposed");
    }
    if (!this.endpointUrl) {
      await this.connect();
    }
    const targetUrl = this.endpointUrl;
    if (!targetUrl) {
      return;
    }

    const payload: JsonRpcNotification = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    };

    const { controller, cleanup } = createAbortHelper(this.requestTimeoutMs);
    this.activeControllers.add(controller);

    try {
      const response = await this.fetchImpl(targetUrl.toString(), {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(payload),
        redirect: "manual",
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        throw new Error(
          `MCP endpoint redirect (HTTP ${response.status}) blocked for SSRF protection`,
        );
      }
      this.captureSessionHeader(response);
      // 200, 202, 204 are all valid for JSON-RPC notifications
      if (!response.ok && response.status !== 202 && response.status !== 204) {
        const body = await response.text();
        throw new Error(`MCP notification failed (HTTP ${response.status}): ${body.slice(0, 300)}`);
      }
    } finally {
      this.activeControllers.delete(controller);
      cleanup();
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.connected = false;
    this.sessionId = null;
    for (const controller of this.activeControllers) {
      controller.abort(new Error("MCP HTTP transport disposed"));
    }
    this.activeControllers.clear();
  }
}
