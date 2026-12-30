import { z } from "zod";
import {
  GuardianModeSchema,
  GuardianVerdictSchema,
  ModelConfigSchema,
  RiskLevelSchema,
} from "./models.js";
import { StepStatusSchema, TaskStatusSchema } from "./events.js";
import { DriverCategorySchema } from "./tools.js";

export const SecretKeyNameSchema = z.enum([
  "GEMINI_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENROUTER_API_KEY",
  "TAVILY_API_KEY",
  "STT_API_KEY",
  "SMTP_PASS",
  "TELEGRAM_BOT_TOKEN",
]);
export type SecretKeyName = z.infer<typeof SecretKeyNameSchema>;

export const MCPServerConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  transport: z.enum(["stdio", "sse", "http"]),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string()).optional(),
  url: z.string().url().optional(),
  enabled: z.boolean().default(true),
  defaultRiskOverride: RiskLevelSchema.optional(),
});
export type MCPServerConfig = z.infer<typeof MCPServerConfigSchema>;

export const AppSettingsSchema = z.object({
  workerModel: ModelConfigSchema.default({
    provider: "gemini",
    model: "gemini-2.5-flash",
  }),
  guardianModel: ModelConfigSchema.default({
    provider: "gemini",
    model: "gemini-2.5-flash",
  }),
  guardianMode: GuardianModeSchema.default("balanced"),
  maxStepsPerTask: z.number().int().min(1).max(50).default(15),
  allowedDomains: z.array(z.string()).default([]),
  blockedDomains: z.array(z.string()).default([]),
  searchProvider: z.enum(["searxng", "duckduckgo", "tavily"]).default("searxng"),
  searxngUrl: z.string().default("http://localhost:8080"),
  sttProvider: z.enum(["browser", "openai", "custom"]).default("browser"),
  sttBaseUrl: z.string().default("https://api.openai.com/v1"),
  sttModel: z.string().default("whisper-1"),
  telegramDefaultChatId: z.string().default(""),
  smtpHost: z.string().default(""),
  smtpPort: z.number().int().min(1).max(65535).default(587),
  smtpUser: z.string().default(""),
  smtpFrom: z.string().default(""),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = AppSettingsSchema.parse({});

export const SessionRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: TaskStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SessionRecord = z.infer<typeof SessionRecordSchema>;

export const MessageRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  content: z.string(),
  createdAt: z.string(),
});
export type MessageRecord = z.infer<typeof MessageRecordSchema>;

export const StepRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  taskId: z.string(),
  stepIndex: z.number().int(),
  driver: DriverCategorySchema,
  toolName: z.string(),
  argsJson: z.string(),
  status: StepStatusSchema,
  guardianVerdictJson: z.string().nullable(),
  resultJson: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StepRecord = z.infer<typeof StepRecordSchema>;

export const AuditLogRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  taskId: z.string(),
  stepId: z.string().nullable(),
  toolName: z.string(),
  driver: DriverCategorySchema,
  verdict: GuardianVerdictSchema,
  userAction: z.enum(["auto", "approve", "edit", "reject", "blocked"]),
  createdAt: z.string(),
});
export type AuditLogRecord = z.infer<typeof AuditLogRecordSchema>;
