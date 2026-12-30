import {
  MCPServerConfigSchema,
  inferRiskFromToolName,
  type MCPServerConfig,
  type ToolCallRequest,
  type ToolDefinition,
  type ToolDriver,
  type ToolExecutionContext,
  type ToolExecutionResult,
  type ToolPreview,
} from "@zzz/shared";
import { McpClient } from "./client.js";
import { HttpMcpTransport } from "./http-transport.js";
import { StdioMcpTransport } from "./stdio-transport.js";
import type {
  MCPHubDriverOptions,
  McpServerStatus,
  McpToolCallResult,
  McpTransport,
} from "./types.js";

interface ManagedServer {
  config: MCPServerConfig;
  configFingerprint: string;
  client: McpClient;
  toolCount: number;
  lastError?: string;
}

interface RegisteredMcpTool {
  namespacedName: string;
  serverId: string;
  rawToolName: string;
  definition: ToolDefinition;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export function formatMcpToolName(serverId: string, rawToolName: string): string {
  return `mcp_${serverId}_${rawToolName}`;
}

function fingerprintServerConfig(config: MCPServerConfig): string {
  return JSON.stringify({
    id: config.id,
    transport: config.transport,
    command: config.command ?? null,
    args: config.args ?? null,
    env: config.env ?? null,
    url: config.url ?? null,
    defaultRiskOverride: config.defaultRiskOverride ?? null,
  });
}

function extractTextFromResult(result: McpToolCallResult): string {
  const parts: string[] = [];
  for (const block of result.content) {
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("\n");
}

export class MCPHubDriver implements ToolDriver {
  readonly id: string;
  readonly category = "mcp" as const;
  readonly displayName: string;

  private staticServers: MCPServerConfig[];
  private readonly getServersFn?: MCPHubDriverOptions["getServers"];
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl?: typeof fetch;
  private readonly allowPrivateConfiguredEndpoints: boolean;
  private readonly allowDomains?: string[];
  private readonly blockDomains?: string[];

  private readonly managedServers = new Map<string, ManagedServer>();
  private readonly toolRegistry = new Map<string, RegisteredMcpTool>();

  constructor(options: MCPHubDriverOptions = {}) {
    this.id = options.id ?? "mcp";
    this.displayName = options.displayName ?? "MCP Hub";
    this.staticServers = (options.servers ?? []).map((s) => MCPServerConfigSchema.parse(s));
    this.getServersFn = options.getServers;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl;
    this.allowPrivateConfiguredEndpoints = options.allowPrivateConfiguredEndpoints ?? true;
    this.allowDomains = options.allowDomains;
    this.blockDomains = options.blockDomains;
  }

  async getServers(): Promise<MCPServerConfig[]> {
    const raw = this.getServersFn ? await this.getServersFn() : this.staticServers;
    return raw.map((server) => MCPServerConfigSchema.parse(server));
  }

  async setServers(servers: MCPServerConfig[]): Promise<void> {
    this.staticServers = servers.map((s) => MCPServerConfigSchema.parse(s));
    await this.reconcileServers(this.staticServers);
  }

  getServerStatuses(): McpServerStatus[] {
    const statuses: McpServerStatus[] = [];
    for (const managed of this.managedServers.values()) {
      statuses.push({
        id: managed.config.id,
        name: managed.config.name,
        transport: managed.config.transport,
        enabled: managed.config.enabled,
        connected: managed.client.isConnected(),
        toolCount: managed.toolCount,
        ...(managed.lastError ? { lastError: managed.lastError } : {}),
      });
    }
    return statuses;
  }

  async isAvailable(): Promise<boolean> {
    const servers = await this.getServers();
    return servers.some((server) => server.enabled);
  }

  private createTransportForServer(config: MCPServerConfig): McpTransport {
    if (config.transport === "stdio") {
      if (!config.command?.trim()) {
        throw new Error(`MCP stdio server "${config.id}" is missing required command`);
      }
      return new StdioMcpTransport({
        command: config.command,
        args: config.args,
        env: config.env,
        requestTimeoutMs: this.requestTimeoutMs,
      });
    }

    if (!config.url?.trim()) {
      throw new Error(`MCP ${config.transport} server "${config.id}" is missing required url`);
    }

    return new HttpMcpTransport({
      url: config.url,
      transportMode: config.transport,
      requestTimeoutMs: this.requestTimeoutMs,
      fetchImpl: this.fetchImpl,
      allowConfiguredPrivate: this.allowPrivateConfiguredEndpoints,
      allowDomains: this.allowDomains,
      blockDomains: this.blockDomains,
    });
  }

  private async reconcileServers(servers: MCPServerConfig[]): Promise<MCPServerConfig[]> {
    const enabledServers = servers.filter((s) => s.enabled);
    const enabledById = new Map<string, MCPServerConfig>();
    for (const server of enabledServers) {
      enabledById.set(server.id, server);
    }

    // Dispose removed, disabled, or reconfigured servers
    const toDispose: Array<{ id: string; client: McpClient }> = [];
    for (const [id, managed] of this.managedServers.entries()) {
      const next = enabledById.get(id);
      if (!next || fingerprintServerConfig(next) !== managed.configFingerprint) {
        this.managedServers.delete(id);
        this.removeToolsForServer(id);
        toDispose.push({ id, client: managed.client });
      }
    }

    await Promise.all(
      toDispose.map(async ({ client }) => {
        try {
          await client.dispose();
        } catch {
          // Best-effort cleanup
        }
      }),
    );

    return enabledServers;
  }

  private removeToolsForServer(serverId: string): void {
    for (const [key, entry] of this.toolRegistry.entries()) {
      if (entry.serverId === serverId) {
        this.toolRegistry.delete(key);
      }
    }
  }

  private ensureManagedServer(config: MCPServerConfig): ManagedServer {
    const existing = this.managedServers.get(config.id);
    const fingerprint = fingerprintServerConfig(config);
    if (existing && existing.configFingerprint === fingerprint) {
      existing.config = config;
      return existing;
    }

    const transport = this.createTransportForServer(config);
    const client = new McpClient(transport);
    const managed: ManagedServer = {
      config,
      configFingerprint: fingerprint,
      client,
      toolCount: 0,
    };
    this.managedServers.set(config.id, managed);
    return managed;
  }

  async listTools(): Promise<ToolDefinition[]> {
    const allServers = await this.getServers();
    const enabledServers = await this.reconcileServers(allServers);
    const definitions: ToolDefinition[] = [];

    for (const server of enabledServers) {
      let managed: ManagedServer;
      try {
        managed = this.ensureManagedServer(server);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.managedServers.set(server.id, {
          config: server,
          configFingerprint: fingerprintServerConfig(server),
          client: new McpClient({
            connect: async () => {
              throw new Error(message);
            },
            request: async () => {
              throw new Error(message);
            },
            notify: async () => {},
            isConnected: () => false,
            dispose: async () => {},
          }),
          toolCount: 0,
          lastError: message,
        });
        continue;
      }

      try {
        const remoteTools = await managed.client.listTools();
        this.removeToolsForServer(server.id);
        managed.lastError = undefined;
        managed.toolCount = remoteTools.length;

        for (const remoteTool of remoteTools) {
          const namespacedName = formatMcpToolName(server.id, remoteTool.name);
          const defaultRisk = server.defaultRiskOverride ?? inferRiskFromToolName(remoteTool.name);
          const definition: ToolDefinition = {
            name: namespacedName,
            driver: "mcp",
            description: remoteTool.description
              ? `[MCP:${server.name}] ${remoteTool.description}`
              : `[MCP:${server.name}] Run tool "${remoteTool.name}"`,
            defaultRisk,
            mutating: defaultRisk !== "LOW",
            supportsPreview: true,
            inputSchema: remoteTool.inputSchema ?? { type: "object", properties: {} },
          };

          this.toolRegistry.set(namespacedName, {
            namespacedName,
            serverId: server.id,
            rawToolName: remoteTool.name,
            definition,
          });
          definitions.push(definition);
        }
      } catch (err) {
        managed.lastError = err instanceof Error ? err.message : String(err);
      }
    }

    return definitions;
  }

  private async resolveToolTarget(
    namespacedName: string,
  ): Promise<{ server: MCPServerConfig; rawToolName: string } | null> {
    const servers = await this.getServers();
    const enabledServers = await this.reconcileServers(servers);
    const byId = new Map(enabledServers.map((s) => [s.id, s]));

    const cached = this.toolRegistry.get(namespacedName);
    if (cached) {
      const server = byId.get(cached.serverId);
      if (server) {
        return { server, rawToolName: cached.rawToolName };
      }
    }

    // Fallback prefix match (longest serverId first to avoid ambiguity)
    const sorted = [...enabledServers].sort((a, b) => b.id.length - a.id.length);
    for (const server of sorted) {
      const prefix = `mcp_${server.id}_`;
      if (namespacedName.startsWith(prefix) && namespacedName.length > prefix.length) {
        return {
          server,
          rawToolName: namespacedName.slice(prefix.length),
        };
      }
    }

    return null;
  }

  async preview(call: ToolCallRequest): Promise<ToolPreview | null> {
    const resolved = await this.resolveToolTarget(call.toolName);
    if (!resolved) {
      return null;
    }

    const argsJson = JSON.stringify(call.args ?? {}, null, 2);
    const truncatedArgs =
      argsJson.length > 1000
        ? `${argsJson.slice(0, 1000)}\n...[truncated ${argsJson.length - 1000} chars]`
        : argsJson;

    const details: Record<string, string> = {
      serverId: resolved.server.id,
      serverName: resolved.server.name,
      transport: resolved.server.transport,
      toolName: resolved.rawToolName,
      arguments: truncatedArgs,
    };

    return {
      summary: `Invoke MCP tool "${resolved.rawToolName}" on server "${resolved.server.name}"`,
      details,
      ...(resolved.server.url ? { targetUrl: resolved.server.url } : {}),
    };
  }

  async execute(
    call: ToolCallRequest,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult> {
    const startedAt = Date.now();
    try {
      const resolved = await this.resolveToolTarget(call.toolName);
      if (!resolved) {
        return {
          ok: false,
          output: null,
          untrustedContent: false,
          error: `Unknown or disabled MCP tool: ${call.toolName}`,
          durationMs: Date.now() - startedAt,
        };
      }

      const managed = this.ensureManagedServer(resolved.server);
      const result = await managed.client.callTool(
        resolved.rawToolName,
        call.args ?? {},
        ctx.signal,
      );
      managed.lastError = undefined;

      const text = extractTextFromResult(result);
      const isError = Boolean(result.isError);

      return {
        ok: !isError,
        output: {
          serverId: resolved.server.id,
          toolName: resolved.rawToolName,
          text,
          content: result.content,
          ...(result.structuredContent !== undefined
            ? { structuredContent: result.structuredContent }
            : {}),
        },
        untrustedContent: true,
        ...(resolved.server.url ? { sourceUrl: resolved.server.url } : {}),
        ...(isError ? { error: text || `MCP tool "${resolved.rawToolName}" reported an error` } : {}),
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        output: null,
        untrustedContent: true,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startedAt,
      };
    }
  }

  async dispose(): Promise<void> {
    const clients = [...this.managedServers.values()].map((m) => m.client);
    this.managedServers.clear();
    this.toolRegistry.clear();

    await Promise.all(
      clients.map(async (client) => {
        try {
          await client.dispose();
        } catch {
          // Best-effort cleanup
        }
      }),
    );
  }
}

export function createMCPHubDriver(options: MCPHubDriverOptions = {}): MCPHubDriver {
  return new MCPHubDriver(options);
}
