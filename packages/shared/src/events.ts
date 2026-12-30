import { z } from "zod";
import { GuardianVerdictSchema } from "./models.js";
import {
  BrowserFrameSchema,
  ToolCallRequestSchema,
  ToolExecutionResultSchema,
  ToolPreviewSchema,
} from "./tools.js";

export const TaskStatusSchema = z.enum([
  "idle",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const StepStatusSchema = z.enum([
  "planned",
  "auditing",
  "awaiting_approval",
  "approved",
  "rejected",
  "running",
  "completed",
  "blocked",
  "failed",
]);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const ApprovalRequestSchema = z.object({
  approvalId: z.string().min(1),
  taskId: z.string().min(1),
  stepId: z.string().min(1),
  toolCall: ToolCallRequestSchema,
  verdict: GuardianVerdictSchema,
  preview: ToolPreviewSchema.optional(),
  createdAt: z.string(),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const ApprovalResolutionSchema = z.object({
  approvalId: z.string().min(1),
  action: z.enum(["approve", "edit", "reject"]),
  editedArgs: z.record(z.unknown()).optional(),
  userNote: z.string().optional(),
});
export type ApprovalResolution = z.infer<typeof ApprovalResolutionSchema>;

export const SSEEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("task_started"),
    taskId: z.string(),
    sessionId: z.string(),
    prompt: z.string(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("worker_thought"),
    taskId: z.string(),
    stepIndex: z.number().int(),
    thought: z.string(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("step_planned"),
    taskId: z.string(),
    stepId: z.string(),
    stepIndex: z.number().int(),
    toolCall: ToolCallRequestSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("guardian_verdict"),
    taskId: z.string(),
    stepId: z.string(),
    stepIndex: z.number().int(),
    verdict: GuardianVerdictSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("approval_required"),
    taskId: z.string(),
    approval: ApprovalRequestSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("approval_resolved"),
    taskId: z.string(),
    resolution: ApprovalResolutionSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("step_started"),
    taskId: z.string(),
    stepId: z.string(),
    stepIndex: z.number().int(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("step_completed"),
    taskId: z.string(),
    stepId: z.string(),
    stepIndex: z.number().int(),
    result: ToolExecutionResultSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("browser_frame"),
    taskId: z.string(),
    frame: BrowserFrameSchema,
  }),
  z.object({
    type: z.literal("task_completed"),
    taskId: z.string(),
    finalAnswer: z.string(),
    totalSteps: z.number().int(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("task_failed"),
    taskId: z.string(),
    error: z.string(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("task_cancelled"),
    taskId: z.string(),
    reason: z.string().optional(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal("heartbeat"),
    timestamp: z.string(),
  }),
]);
export type SSEEvent = z.infer<typeof SSEEventSchema>;
