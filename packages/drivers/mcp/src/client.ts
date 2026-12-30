import type {
  McpInitializeResult,
  McpToolCallResult,
  McpToolInfo,
  McpTransport,
} from "./types.js";

const MCP_PROTOCOL_VERSION = "2024-11-05";
const MAX_TOOL_LIST_PAGES = 20;

export class McpClient {
  private readonly transport: McpTransport;
  private initialized = false;
  private initPromise: Promise<McpInitializeResult> | null = null;
  private serverInfo: McpInitializeResult["serverInfo"] | undefined;

  constructor(transport: McpTransport) {
    this.transport = transport;
  }

  isConnected(): boolean {
    return this.initialized && this.transport.isConnected();
  }

  getServerInfo(): McpInitializeResult["serverInfo"] | undefined {
    return this.serverInfo;
  }

  async connect(signal?: AbortSignal): Promise<McpInitializeResult> {
    if (this.isConnected()) {
      return {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        serverInfo: this.serverInfo,
      };
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.performConnect(signal);
    try {
      return await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async performConnect(signal?: AbortSignal): Promise<McpInitializeResult> {
    await this.transport.connect(signal);
    const result = await this.transport.request<McpInitializeResult>(
      "initialize",
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: {
          name: "zero-zero-zero",
          version: "0.1.0",
        },
      },
      signal,
    );

    this.serverInfo = result?.serverInfo;
    await this.transport.notify("notifications/initialized");
    this.initialized = true;
    return result;
  }

  async listTools(signal?: AbortSignal): Promise<McpToolInfo[]> {
    if (!this.isConnected()) {
      await this.connect(signal);
    }

    const allTools: McpToolInfo[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < MAX_TOOL_LIST_PAGES; page++) {
      const response = await this.transport.request<{
        tools?: McpToolInfo[];
        nextCursor?: string;
      }>(
        "tools/list",
        cursor ? { cursor } : {},
        signal,
      );

      if (Array.isArray(response?.tools)) {
        for (const tool of response.tools) {
          if (tool && typeof tool.name === "string" && tool.name.length > 0) {
            allTools.push({
              name: tool.name,
              description: tool.description,
              inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
            });
          }
        }
      }

      if (!response?.nextCursor) {
        break;
      }
      cursor = response.nextCursor;
    }

    return allTools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpToolCallResult> {
    if (!this.isConnected()) {
      await this.connect(signal);
    }

    const result = await this.transport.request<McpToolCallResult>(
      "tools/call",
      {
        name,
        arguments: args,
      },
      signal,
    );

    return {
      content: Array.isArray(result?.content) ? result.content : [],
      isError: Boolean(result?.isError),
      structuredContent: result?.structuredContent,
    };
  }

  async dispose(): Promise<void> {
    this.initialized = false;
    this.initPromise = null;
    await this.transport.dispose();
  }
}
