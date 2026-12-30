import { z } from "zod";
import { RiskLevelSchema, type RiskLevel } from "./models.js";

export const DriverCategorySchema = z.enum([
  "search",
  "browser",
  "messaging",
  "mcp",
]);
export type DriverCategory = z.infer<typeof DriverCategorySchema>;

export const ToolDefinitionSchema = z.object({
  name: z.string().min(1),
  driver: DriverCategorySchema,
  description: z.string().min(1),
  defaultRisk: RiskLevelSchema,
  mutating: z.boolean(),
  supportsPreview: z.boolean().default(false),
  inputSchema: z.record(z.unknown()),
});
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;

export const ToolCallRequestSchema = z.object({
  id: z.string().min(1),
  toolName: z.string().min(1),
  driver: DriverCategorySchema,
  args: z.record(z.unknown()),
  rationale: z.string().optional(),
});
export type ToolCallRequest = z.infer<typeof ToolCallRequestSchema>;

export const ToolPreviewSchema = z.object({
  summary: z.string().min(1),
  details: z.record(z.string()),
  screenshotBase64: z.string().optional(),
  targetUrl: z.string().optional(),
});
export type ToolPreview = z.infer<typeof ToolPreviewSchema>;

export const BrowserFrameSchema = z.object({
  url: z.string(),
  title: z.string().optional(),
  screenshotBase64: z.string(),
  timestamp: z.string(),
  highlightedElementIndex: z.number().int().optional(),
});
export type BrowserFrame = z.infer<typeof BrowserFrameSchema>;

export interface ToolExecutionContext {
  sessionId: string;
  taskId: string;
  stepIndex: number;
  signal?: AbortSignal;
  onScreenshot?: (frame: BrowserFrame) => void;
}

export const ToolExecutionResultSchema = z.object({
  ok: z.boolean(),
  output: z.unknown(),
  untrustedContent: z.boolean().default(false),
  sourceUrl: z.string().optional(),
  screenshotBase64: z.string().optional(),
  error: z.string().optional(),
  durationMs: z.number().nonnegative(),
});
export type ToolExecutionResult = z.infer<typeof ToolExecutionResultSchema>;

export interface ToolDriver {
  readonly id: string;
  readonly category: DriverCategory;
  readonly displayName: string;
  isAvailable(): Promise<boolean>;
  listTools(): Promise<ToolDefinition[]>;
  preview?(call: ToolCallRequest): Promise<ToolPreview | null>;
  execute(
    call: ToolCallRequest,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult>;
  dispose?(): Promise<void>;
}

export function inferRiskFromToolName(toolName: string): RiskLevel {
  const lower = toolName.toLowerCase();
  const highPatterns = [
    "send",
    "post",
    "publish",
    "submit",
    "delete",
    "remove",
    "pay",
    "purchase",
    "checkout",
    "login",
    "auth",
    "create",
    "update",
    "write",
    "webhook",
  ];
  if (highPatterns.some((p) => lower.includes(p))) {
    return "HIGH";
  }

  const mediumPatterns = ["type", "fill", "click", "select", "navigate", "scroll"];
  if (mediumPatterns.some((p) => lower.includes(p))) {
    return "MEDIUM";
  }

  return "LOW";
}
