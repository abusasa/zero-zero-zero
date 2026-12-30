import type { MCPServerConfig } from "@zzz/shared";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: JsonRpcError;
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpInitializeResult {
  protocolVersion: string;
  capabilities: Record<string, unknown>;
  serverInfo?: {
    name: string;
    version?: string;
  };
}

export interface McpContentBlock {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
  [key: string]: unknown;
}

export interface McpToolCallResult {
  content: McpContentBlock[];
  isError?: boolean;
  structuredContent?: unknown;
}

export interface McpTransport {
  connect(signal?: AbortSignal): Promise<void>;
  request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T>;
  notify(method: string, params?: Record<string, unknown>): Promise<void>;
  isConnected(): boolean;
  dispose(): Promise<void>;
}

export interface McpServerStatus {
  id: string;
  name: string;
  transport: MCPServerConfig["transport"];
  enabled: boolean;
  connected: boolean;
  toolCount: number;
  lastError?: string;
}

export interface MCPPreset {
  id: string;
  name: string;
  description: string;
  category: string;
  docsUrl: string;
  requiredEnvVars: string[];
  config: MCPServerConfig;
}

export interface MCPHubDriverOptions {
  id?: string;
  displayName?: string;
  servers?: MCPServerConfig[];
  getServers?: () => Promise<MCPServerConfig[]> | MCPServerConfig[];
  requestTimeoutMs?: number;
  connectTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  /**
   * Allows explicitly configured user MCP endpoints on localhost/LAN while still
   * blocking cloud metadata services and untrusted redirects. Default: true.
   */
  allowPrivateConfiguredEndpoints?: boolean;
  allowDomains?: string[];
  blockDomains?: string[];
}
