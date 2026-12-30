import type {
  AppSettings,
  ApprovalRequest,
  ApprovalResolution,
  AuditLogRecord,
  BrowserFrame,
  DriverCategory,
  GuardianDecision,
  GuardianMode,
  GuardianVerdict,
  LLMProvider,
  MCPServerConfig,
  MessageRecord,
  ModelConfig,
  RiskLevel,
  SecretKeyName,
  SSEEvent,
  SessionRecord,
  StepRecord,
  StepStatus,
  TaskStatus,
  ToolCallRequest,
  ToolExecutionResult,
  ToolPreview,
} from "@zzz/shared";

export type {
  AppSettings,
  ApprovalRequest,
  ApprovalResolution,
  AuditLogRecord,
  BrowserFrame,
  DriverCategory,
  GuardianDecision,
  GuardianMode,
  GuardianVerdict,
  LLMProvider,
  MCPServerConfig,
  MessageRecord,
  ModelConfig,
  RiskLevel,
  SecretKeyName,
  SSEEvent,
  SessionRecord,
  StepRecord,
  StepStatus,
  TaskStatus,
  ToolCallRequest,
  ToolExecutionResult,
  ToolPreview,
};

export interface SessionDetailResponse {
  session: SessionRecord;
  messages: MessageRecord[];
  steps: StepRecord[];
  auditLogs: AuditLogRecord[];
}

export interface SettingsResponse {
  settings: AppSettings;
  configuredSecrets: SecretKeyName[];
}

export interface DriverHealthInfo {
  id: string;
  category: DriverCategory;
  displayName: string;
  available: boolean;
  toolCount: number;
  error?: string;
}

export interface HealthResponse {
  ok: boolean;
  timestamp: string;
  db: {
    ok: boolean;
  };
  drivers: Record<DriverCategory, DriverHealthInfo>;
}

export interface MCPPresetView {
  id: string;
  name: string;
  description?: string;
  transport: "stdio" | "sse" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  defaultRiskOverride?: RiskLevel;
}

export interface MCPResponse {
  servers: MCPServerConfig[];
  presets: MCPPresetView[];
}

export const SECRET_KEY_METADATA: Array<{
  key: SecretKeyName;
  label: string;
  category: "llm" | "search" | "voice" | "comms";
  placeholder: string;
}> = [
  { key: "GEMINI_API_KEY", label: "Google Gemini API Key", category: "llm", placeholder: "AIza..." },
  { key: "OPENAI_API_KEY", label: "OpenAI API Key", category: "llm", placeholder: "sk-..." },
  { key: "ANTHROPIC_API_KEY", label: "Anthropic API Key", category: "llm", placeholder: "sk-ant-..." },
  { key: "OPENROUTER_API_KEY", label: "OpenRouter API Key", category: "llm", placeholder: "sk-or-..." },
  { key: "TAVILY_API_KEY", label: "Tavily Search API Key", category: "search", placeholder: "tvly-..." },
  { key: "STT_API_KEY", label: "STT / Whisper API Key", category: "voice", placeholder: "sk-... (optional, falls back to OpenAI key)" },
  { key: "TELEGRAM_BOT_TOKEN", label: "Telegram Bot Token", category: "comms", placeholder: "123456:ABC-DEF..." },
  { key: "SMTP_PASS", label: "SMTP Password", category: "comms", placeholder: "App password or SMTP secret" },
];

export const PROVIDER_MODEL_SUGGESTIONS: Record<LLMProvider, string[]> = {
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  openai: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "o4-mini"],
  anthropic: ["claude-sonnet-4-20250514", "claude-3-5-haiku-latest"],
  openrouter: [
    "google/gemini-2.5-flash",
    "anthropic/claude-sonnet-4",
    "openai/gpt-4.1-mini",
    "meta-llama/llama-3.3-70b-instruct",
  ],
  ollama: ["qwen2.5:14b", "llama3.2:latest", "mistral:latest", "deepseek-r1:8b"],
};

export const PROVIDER_LABELS: Record<LLMProvider, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic",
  openrouter: "OpenRouter",
  ollama: "Ollama (Local)",
};
