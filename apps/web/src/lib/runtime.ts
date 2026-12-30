import { Orchestrator } from "@zzz/core";
import { getDatabase, type ZzzDatabase } from "@zzz/db";
import { BrowserDriver } from "@zzz/driver-browser";
import { MCPHubDriver, MCP_PRESETS } from "@zzz/driver-mcp";
import { MessagingDriver } from "@zzz/driver-messaging";
import { SearchDriver } from "@zzz/driver-search";
import type {
  ApprovalResolution,
  DriverCategory,
  MCPServerConfig,
  SSEEvent,
  ToolDriver,
} from "@zzz/shared";
import type { DriverHealthInfo, MCPPresetView } from "./client-types";

export interface RuntimeOrchestrator {
  startTask(input: {
    sessionId?: string;
    prompt: string;
  }): Promise<{ taskId: string; sessionId: string }>;
  subscribe(taskId: string, listener: (event: SSEEvent) => void): () => void;
  getBufferedEvents(taskId: string): SSEEvent[];
  resolveApproval(
    taskId: string,
    resolution: ApprovalResolution,
  ): boolean;
  cancelTask(taskId: string, reason?: string): boolean;
}

export class ZzzRuntime {
  readonly db: ZzzDatabase;
  private readonly searchDriver: SearchDriver;
  private readonly browserDriver: BrowserDriver;
  private readonly messagingDriver: MessagingDriver;
  private readonly mcpDriver: MCPHubDriver;
  private readonly orchestrator: Orchestrator;
  private readonly orchestratorAdapter: RuntimeOrchestrator;

  constructor() {
    this.db = getDatabase();
    const initialSettings = this.db.getSettings();

    this.searchDriver = new SearchDriver({
      provider: initialSettings.searchProvider,
      searxngUrl: initialSettings.searxngUrl,
      tavilyApiKey: this.db.getSecret("TAVILY_API_KEY") ?? undefined,
      allowedDomains: initialSettings.allowedDomains,
      blockedDomains: initialSettings.blockedDomains,
    });

    this.browserDriver = new BrowserDriver({
      allowedDomains: initialSettings.allowedDomains,
      blockedDomains: initialSettings.blockedDomains,
    });

    this.messagingDriver = new MessagingDriver({
      getConfig: () => {
        const s = this.db.getSettings();
        return {
          telegram: {
            botToken: this.db.getSecret("TELEGRAM_BOT_TOKEN") ?? undefined,
            defaultChatId: s.telegramDefaultChatId || undefined,
          },
          smtp: {
            host: s.smtpHost || undefined,
            port: s.smtpPort,
            user: s.smtpUser || undefined,
            pass: this.db.getSecret("SMTP_PASS") ?? undefined,
            from: s.smtpFrom || undefined,
          },
          webhook: {
            allowDomains: s.allowedDomains,
            blockDomains: s.blockedDomains,
          },
        };
      },
    });

    this.mcpDriver = new MCPHubDriver({
      getServers: () => this.db.listMCPServers(),
      allowDomains: initialSettings.allowedDomains,
      blockDomains: initialSettings.blockedDomains,
      allowPrivateConfiguredEndpoints: true,
    });

    this.orchestrator = new Orchestrator({
      db: this.db,
      drivers: this.getDrivers(),
    });

    this.orchestratorAdapter = {
      startTask: (input) => this.orchestrator.startTask(input),
      subscribe: (taskId, listener) =>
        this.orchestrator.subscribe(taskId, listener, { replay: false }),
      getBufferedEvents: (taskId) => this.orchestrator.getTaskEvents(taskId),
      resolveApproval: (taskId, resolution) => {
        const pending = this.orchestrator.getPendingApproval(taskId);
        if (!pending || pending.approvalId !== resolution.approvalId) {
          return false;
        }
        return this.orchestrator.resolveApproval(
          resolution.approvalId,
          resolution,
        );
      },
      cancelTask: (taskId, reason) =>
        this.orchestrator.cancelTask(taskId, reason),
    };
  }

  getOrchestrator(): RuntimeOrchestrator {
    return this.orchestratorAdapter;
  }

  getDrivers(): ToolDriver[] {
    return [
      this.searchDriver,
      this.browserDriver,
      this.messagingDriver,
      this.mcpDriver,
    ];
  }

  getMCPPresetList(): MCPPresetView[] {
    return MCP_PRESETS.map((preset) => ({
      id: preset.config.id,
      name: preset.name,
      description: preset.description,
      transport: preset.config.transport,
      command: preset.config.command,
      args: preset.config.args,
      env: preset.config.env,
      url: preset.config.url,
      defaultRiskOverride: preset.config.defaultRiskOverride,
    }));
  }

  async reloadDrivers(): Promise<void> {
    const settings = this.db.getSettings();
    this.searchDriver.updateConfig({
      provider: settings.searchProvider,
      searxngUrl: settings.searxngUrl,
      tavilyApiKey: this.db.getSecret("TAVILY_API_KEY") ?? undefined,
      allowedDomains: settings.allowedDomains,
      blockedDomains: settings.blockedDomains,
    });

    this.browserDriver.updateConfig({
      allowedDomains: settings.allowedDomains,
      blockedDomains: settings.blockedDomains,
    });

    await this.mcpDriver.setServers(this.db.listMCPServers());
  }

  async syncMCPServers(servers: MCPServerConfig[]): Promise<void> {
    await this.mcpDriver.setServers(servers);
  }

  async getDriverHealth(): Promise<Record<DriverCategory, DriverHealthInfo>> {
    const driverMap: Record<DriverCategory, ToolDriver> = {
      search: this.searchDriver,
      browser: this.browserDriver,
      messaging: this.messagingDriver,
      mcp: this.mcpDriver,
    };

    const categories: DriverCategory[] = [
      "search",
      "browser",
      "messaging",
      "mcp",
    ];

    const entries = await Promise.all(
      categories.map(
        async (category): Promise<[DriverCategory, DriverHealthInfo]> => {
          const driver = driverMap[category];
          try {
            const available = await driver.isAvailable();
            const tools = available ? await driver.listTools() : [];
            return [
              category,
              {
                id: driver.id,
                category: driver.category,
                displayName: driver.displayName,
                available,
                toolCount: tools.length,
              },
            ];
          } catch (err) {
            return [
              category,
              {
                id: driver.id,
                category: driver.category,
                displayName: driver.displayName,
                available: false,
                toolCount: 0,
                error:
                  err instanceof Error ? err.message : "Health check failed",
              },
            ];
          }
        },
      ),
    );

    return Object.fromEntries(entries) as Record<
      DriverCategory,
      DriverHealthInfo
    >;
  }
}

const globalForRuntime = globalThis as typeof globalThis & {
  __zzzRuntime?: ZzzRuntime;
};

export function getRuntime(): ZzzRuntime {
  if (!globalForRuntime.__zzzRuntime) {
    globalForRuntime.__zzzRuntime = new ZzzRuntime();
  }
  return globalForRuntime.__zzzRuntime;
}
