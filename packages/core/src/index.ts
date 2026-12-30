export const CORE_VERSION = "0.1.0";

export {
  LLMRegistry,
  extractJsonObject,
  providerToSecretKey,
  sanitizeSecretFromText,
  type FetchLike,
  type LLMChatRequest,
  type LLMChatResponse,
  type LLMChatUsage,
  type LLMClient,
  type LLMMessage,
  type LLMMessageRole,
  type LLMRegistryOptions,
  type LLMToolCall,
  type LLMToolSpec,
  type ProviderHandler,
  type SecretResolver,
} from "./llm.js";

export {
  PolicyEngine,
  areToolCallsNearIdentical,
  canonicalizeArgs,
  detectPromptInjection,
  extractUrlsFromArgs,
  isForcedHighRiskTool,
  maxRiskLevel,
  sanitizeUntrustedOutput,
  scanArgsForPromptInjection,
  type InjectionCategory,
  type InjectionMatch,
  type PolicyEvaluationInput,
  type PromptInjectionScanResult,
  type StepHistoryEntry,
} from "./policy.js";

export {
  GuardianAuditor,
  mergeGuardianVerdicts,
  type GuardianAuditInput,
  type GuardianAuditorOptions,
} from "./guardian.js";

export {
  Orchestrator,
  type DriverHealthInfo,
  type OrchestratorOptions,
  type StartTaskInput,
  type TaskRunResult,
  type TaskStateSnapshot,
} from "./orchestrator.js";
