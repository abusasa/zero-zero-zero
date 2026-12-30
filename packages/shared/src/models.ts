import { z } from "zod";

export const LLMProviderSchema = z.enum([
  "gemini",
  "openai",
  "anthropic",
  "openrouter",
  "ollama",
]);
export type LLMProvider = z.infer<typeof LLMProviderSchema>;

export const ModelConfigSchema = z.object({
  provider: LLMProviderSchema,
  model: z.string().min(1),
  baseUrl: z.string().url().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().positive().optional(),
});
export type ModelConfig = z.infer<typeof ModelConfigSchema>;

export const GuardianModeSchema = z.enum(["strict", "balanced", "autonomous"]);
export type GuardianMode = z.infer<typeof GuardianModeSchema>;

export const RiskLevelSchema = z.enum(["LOW", "MEDIUM", "HIGH"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const GuardianDecisionSchema = z.enum([
  "ALLOW",
  "REQUIRE_APPROVAL",
  "REVISE",
  "BLOCK",
]);
export type GuardianDecision = z.infer<typeof GuardianDecisionSchema>;

export const GuardianVerdictSchema = z.object({
  decision: GuardianDecisionSchema,
  riskLevel: RiskLevelSchema,
  reason: z.string().min(1),
  injectionDetected: z.boolean().default(false),
  policyTriggered: z.string().optional(),
  suggestedFix: z.string().optional(),
  evaluatedBy: z.enum(["policy", "llm", "both"]).default("both"),
  latencyMs: z.number().nonnegative().optional(),
});
export type GuardianVerdict = z.infer<typeof GuardianVerdictSchema>;
