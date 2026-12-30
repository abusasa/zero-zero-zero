import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ZzzDatabase, decryptSecret, encryptSecret } from "../index.js";

describe("packages/db", () => {
  it("encrypts and decrypts secrets using AES-256-GCM", () => {
    const master = "super-secret-master-key-32-characters";
    const cipher = encryptSecret("sk-test-123456", master);
    assert.equal(cipher.includes("sk-test-123456"), false);
    assert.equal(decryptSecret(cipher, master), "sk-test-123456");
    assert.throws(() =>
      decryptSecret(cipher, "wrong-master-key-32-characters-xx"),
    );
  });

  it("persists sessions, messages, audit logs, settings, secrets, and MCP configs", () => {
    const db = new ZzzDatabase({
      path: ":memory:",
      masterSecret: "test-master-secret-for-tests-1234",
    });

    const session = db.createSession("Find RTX 4060 prices");
    assert.equal(db.listSessions().length, 1);

    db.addMessage(session.id, "user", "Find RTX 4060 prices in Almaty");
    assert.equal(db.listMessages(session.id).length, 1);

    db.addAuditLog({
      sessionId: session.id,
      taskId: "task-1",
      stepId: "step-1",
      toolName: "send_telegram",
      driver: "messaging",
      verdict: {
        decision: "REQUIRE_APPROVAL",
        riskLevel: "HIGH",
        reason: "External message requires user confirmation",
        injectionDetected: false,
        evaluatedBy: "both",
      },
      userAction: "approve",
    });
    const logs = db.listAuditLogs(10, session.id);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.verdict.riskLevel, "HIGH");

    const updated = db.saveSettings({
      guardianMode: "strict",
      maxStepsPerTask: 10,
    });
    assert.equal(updated.guardianMode, "strict");
    assert.equal(db.getSettings().maxStepsPerTask, 10);

    db.setSecret("GEMINI_API_KEY", "AIza-fake-key-test");
    assert.equal(db.getSecret("GEMINI_API_KEY"), "AIza-fake-key-test");
    assert.ok(db.listConfiguredSecretKeys().includes("GEMINI_API_KEY"));

    db.upsertMCPServer({
      id: "github",
      name: "GitHub MCP",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      enabled: true,
    });
    assert.equal(db.listMCPServers().length, 1);

    db.close();
  });
});
