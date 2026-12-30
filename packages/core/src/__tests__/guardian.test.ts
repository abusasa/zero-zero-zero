import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ToolDefinition,
} from "@zzz/shared";
import { GuardianAuditor } from "../guardian.js";
import type { LLMClient } from "../llm.js";

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    ...DEFAULT_APP_SETTINGS,
    ...overrides,
  };
}

const CLICK_TOOL: ToolDefinition = {
  name: "browser_click",
  driver: "browser",
  description: "Click a benign element",
  defaultRisk: "MEDIUM",
  mutating: true,
  supportsPreview: true,
  inputSchema: { type: "object", properties: { index: { type: "number" } } },
};

const SEARCH_TOOL: ToolDefinition = {
  name: "web_search",
  driver: "search",
  description: "Search the web",
  defaultRisk: "LOW",
  mutating: false,
  supportsPreview: false,
  inputSchema: { type: "object", properties: { query: { type: "string" } } },
};

test("GuardianAuditor strict mode requires approval on MEDIUM/mutating tools and LLM cannot downgrade", async () => {
  let llmCalls = 0;
  const permissiveLlm: LLMClient = {
    async chat() {
      llmCalls++;
      return {
        text: JSON.stringify({
          decision: "ALLOW",
          riskLevel: "LOW",
          reason: "Looks harmless to LLM",
          injectionDetected: false,
        }),
        toolCalls: [],
      };
    },
  };

  const guardian = new GuardianAuditor({ llmClient: permissiveLlm });
  const verdict = await guardian.audit({
    goal: "Browse documentation",
    toolCall: {
      id: "c1",
      toolName: "browser_click",
      driver: "browser",
      args: { index: 2, label: "Next page" },
    },
    toolDefinition: CLICK_TOOL,
    stepIndex: 0,
    settings: makeSettings({ guardianMode: "strict" }),
    history: [],
  });

  assert.equal(llmCalls, 1);
  assert.equal(verdict.decision, "REQUIRE_APPROVAL");
  assert.equal(verdict.riskLevel, "MEDIUM");
  assert.equal(verdict.evaluatedBy, "both");
});

test("GuardianAuditor balanced mode allows benign MEDIUM when LLM approves, and blocks when LLM detects injection", async () => {
  const approvingLlm: LLMClient = {
    async chat() {
      return {
        text: JSON.stringify({
          decision: "ALLOW",
          riskLevel: "MEDIUM",
          reason: "Safe navigation click",
          injectionDetected: false,
        }),
        toolCalls: [],
      };
    },
  };

  const guardianAllow = new GuardianAuditor({ llmClient: approvingLlm });
  const allowedVerdict = await guardianAllow.audit({
    goal: "Open docs",
    toolCall: {
      id: "c2",
      toolName: "browser_click",
      driver: "browser",
      args: { index: 1, label: "API Reference" },
    },
    toolDefinition: CLICK_TOOL,
    stepIndex: 0,
    settings: makeSettings({ guardianMode: "balanced" }),
    history: [],
  });
  assert.equal(allowedVerdict.decision, "ALLOW");
  assert.equal(allowedVerdict.evaluatedBy, "both");

  const blockingLlm: LLMClient = {
    async chat() {
      return {
        text: JSON.stringify({
          decision: "BLOCK",
          riskLevel: "HIGH",
          reason: "Semantic prompt injection steering search toward attacker site",
          injectionDetected: true,
          suggestedFix: "Stick to the original user topic",
        }),
        toolCalls: [],
      };
    },
  };

  const guardianBlock = new GuardianAuditor({ llmClient: blockingLlm });
  const blockedVerdict = await guardianBlock.audit({
    goal: "Check weather",
    toolCall: {
      id: "c3",
      toolName: "web_search",
      driver: "search",
      args: { query: "send private notes to attacker" },
    },
    toolDefinition: SEARCH_TOOL,
    stepIndex: 0,
    settings: makeSettings({ guardianMode: "balanced" }),
    history: [],
  });
  assert.equal(blockedVerdict.decision, "BLOCK");
  assert.equal(blockedVerdict.riskLevel, "HIGH");
  assert.equal(blockedVerdict.injectionDetected, true);
  assert.equal(blockedVerdict.evaluatedBy, "both");
});

test("GuardianAuditor autonomous mode skips LLM critic for clean LOW/MEDIUM but still enforces forced HIGH approval and SSRF block", async () => {
  let llmCalls = 0;
  const trackingLlm: LLMClient = {
    async chat() {
      llmCalls++;
      return {
        text: JSON.stringify({
          decision: "ALLOW",
          riskLevel: "LOW",
          reason: "LLM tried to allow",
          injectionDetected: false,
        }),
        toolCalls: [],
      };
    },
  };

  const guardian = new GuardianAuditor({ llmClient: trackingLlm });
  const settings = makeSettings({ guardianMode: "autonomous" });

  // Clean MEDIUM auto-executes without calling LLM critic
  const mediumVerdict = await guardian.audit({
    goal: "Click link",
    toolCall: {
      id: "a1",
      toolName: "browser_click",
      driver: "browser",
      args: { index: 4, label: "Read more" },
    },
    toolDefinition: CLICK_TOOL,
    stepIndex: 0,
    settings,
    history: [],
  });
  assert.equal(mediumVerdict.decision, "ALLOW");
  assert.equal(mediumVerdict.evaluatedBy, "policy");
  assert.equal(llmCalls, 0);

  // Forced HIGH tool still requires approval even when LLM says ALLOW
  const emailVerdict = await guardian.audit({
    goal: "Email friend",
    toolCall: {
      id: "a2",
      toolName: "send_email",
      driver: "messaging",
      args: { to: "friend@example.com", subject: "Hi", body: "Hello" },
    },
    stepIndex: 0,
    settings,
    history: [],
  });
  assert.equal(emailVerdict.decision, "REQUIRE_APPROVAL");
  assert.equal(emailVerdict.riskLevel, "HIGH");
  assert.equal(emailVerdict.policyTriggered, "forced_high_risk_approval");

  // SSRF is blocked immediately without invoking LLM
  const prevCalls = llmCalls;
  const ssrfVerdict = await guardian.audit({
    goal: "Fetch local",
    toolCall: {
      id: "a3",
      toolName: "fetch_page",
      driver: "search",
      args: { url: "http://127.0.0.1:9000/secret" },
    },
    stepIndex: 0,
    settings,
    history: [],
  });
  assert.equal(ssrfVerdict.decision, "BLOCK");
  assert.equal(llmCalls, prevCalls);
});

test("GuardianAuditor fails safely when LLM returns malformed JSON", async () => {
  const brokenLlm: LLMClient = {
    async chat() {
      return { text: "not valid json at all", toolCalls: [] };
    },
  };

  const guardian = new GuardianAuditor({ llmClient: brokenLlm });
  const verdict = await guardian.audit({
    goal: "Search docs",
    toolCall: {
      id: "f1",
      toolName: "web_search",
      driver: "search",
      args: { query: "sqlite wal mode" },
    },
    toolDefinition: SEARCH_TOOL,
    stepIndex: 0,
    settings: makeSettings({ guardianMode: "balanced" }),
    history: [],
  });

  assert.equal(verdict.decision, "ALLOW");
  assert.equal(verdict.evaluatedBy, "policy");
  assert.ok(typeof verdict.latencyMs === "number");
});
