import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  GuardianVerdictSchema,
  MCPServerConfigSchema,
  type AppSettings,
  type AuditLogRecord,
  type DriverCategory,
  type GuardianVerdict,
  type MCPServerConfig,
  type MessageRecord,
  type SecretKeyName,
  type SessionRecord,
  type StepRecord,
  type StepStatus,
  type TaskStatus,
} from "@zzz/shared";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { SCHEMA_SQL } from "./schema.js";

const DEFAULT_DEV_SECRET = "zzz-local-dev-secret-change-in-production";

export interface DatabaseOptions {
  path?: string;
  masterSecret?: string;
}

export class ZzzDatabase {
  private readonly db: DatabaseSync;
  private readonly masterSecret: string;

  constructor(options: DatabaseOptions = {}) {
    const dbPath = options.path ?? process.env.DATABASE_PATH ?? "./data/zzz.db";
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.masterSecret =
      options.masterSecret ?? process.env.APP_SECRET ?? DEFAULT_DEV_SECRET;

    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA_SQL);
  }

  close(): void {
    this.db.close();
  }

  // --- Sessions ---

  createSession(title: string, id = randomUUID()): SessionRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO sessions (id, title, status, created_at, updated_at)
         VALUES (?, ?, 'idle', ?, ?)`,
      )
      .run(id, title, now, now);
    return { id, title, status: "idle", createdAt: now, updatedAt: now };
  }

  getSession(id: string): SessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, title, status, created_at, updated_at FROM sessions WHERE id = ?`,
      )
      .get(id) as
      | {
          id: string;
          title: string;
          status: TaskStatus;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listSessions(limit = 50): SessionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, status, created_at, updated_at
         FROM sessions ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(limit) as Array<{
      id: string;
      title: string;
      status: TaskStatus;
      created_at: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  updateSessionStatus(id: string, status: TaskStatus, title?: string): void {
    const now = new Date().toISOString();
    if (title !== undefined) {
      this.db
        .prepare(
          `UPDATE sessions SET status = ?, title = ?, updated_at = ? WHERE id = ?`,
        )
        .run(status, title, now, id);
    } else {
      this.db
        .prepare(`UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?`)
        .run(status, now, id);
    }
  }

  deleteSession(id: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
  }

  // --- Messages ---

  addMessage(
    sessionId: string,
    role: "user" | "assistant" | "system",
    content: string,
    id = randomUUID(),
  ): MessageRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO messages (id, session_id, role, content, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, sessionId, role, content, now);
    this.db
      .prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`)
      .run(now, sessionId);
    return { id, sessionId, role, content, createdAt: now };
  }

  listMessages(sessionId: string): MessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, role, content, created_at
         FROM messages WHERE session_id = ? ORDER BY created_at ASC`,
      )
      .all(sessionId) as Array<{
      id: string;
      session_id: string;
      role: "user" | "assistant" | "system";
      content: string;
      created_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      role: row.role,
      content: row.content,
      createdAt: row.created_at,
    }));
  }

  // --- Steps ---

  upsertStep(step: {
    id: string;
    sessionId: string;
    taskId: string;
    stepIndex: number;
    driver: DriverCategory;
    toolName: string;
    argsJson: string;
    status: StepStatus;
    guardianVerdictJson?: string | null;
    resultJson?: string | null;
  }): StepRecord {
    const now = new Date().toISOString();
    const verdict = step.guardianVerdictJson ?? null;
    const result = step.resultJson ?? null;

    this.db
      .prepare(
        `INSERT INTO steps (
          id, session_id, task_id, step_index, driver, tool_name, args_json,
          status, guardian_verdict_json, result_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          args_json = excluded.args_json,
          status = excluded.status,
          guardian_verdict_json = COALESCE(excluded.guardian_verdict_json, steps.guardian_verdict_json),
          result_json = COALESCE(excluded.result_json, steps.result_json),
          updated_at = excluded.updated_at`,
      )
      .run(
        step.id,
        step.sessionId,
        step.taskId,
        step.stepIndex,
        step.driver,
        step.toolName,
        step.argsJson,
        step.status,
        verdict,
        result,
        now,
        now,
      );

    return {
      id: step.id,
      sessionId: step.sessionId,
      taskId: step.taskId,
      stepIndex: step.stepIndex,
      driver: step.driver,
      toolName: step.toolName,
      argsJson: step.argsJson,
      status: step.status,
      guardianVerdictJson: verdict,
      resultJson: result,
      createdAt: now,
      updatedAt: now,
    };
  }

  listSteps(sessionId: string): StepRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, task_id, step_index, driver, tool_name, args_json,
                status, guardian_verdict_json, result_json, created_at, updated_at
         FROM steps WHERE session_id = ? ORDER BY created_at ASC, step_index ASC`,
      )
      .all(sessionId) as Array<{
      id: string;
      session_id: string;
      task_id: string;
      step_index: number;
      driver: DriverCategory;
      tool_name: string;
      args_json: string;
      status: StepStatus;
      guardian_verdict_json: string | null;
      result_json: string | null;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      taskId: row.task_id,
      stepIndex: row.step_index,
      driver: row.driver,
      toolName: row.tool_name,
      argsJson: row.args_json,
      status: row.status,
      guardianVerdictJson: row.guardian_verdict_json,
      resultJson: row.result_json,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  // --- Audit Logs ---

  addAuditLog(entry: {
    id?: string;
    sessionId: string;
    taskId: string;
    stepId?: string | null;
    toolName: string;
    driver: DriverCategory;
    verdict: GuardianVerdict;
    userAction: "auto" | "approve" | "edit" | "reject" | "blocked";
  }): AuditLogRecord {
    const id = entry.id ?? randomUUID();
    const now = new Date().toISOString();
    const stepId = entry.stepId ?? null;
    this.db
      .prepare(
        `INSERT INTO audit_logs (
          id, session_id, task_id, step_id, tool_name, driver, verdict_json, user_action, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        entry.sessionId,
        entry.taskId,
        stepId,
        entry.toolName,
        entry.driver,
        JSON.stringify(entry.verdict),
        entry.userAction,
        now,
      );
    return {
      id,
      sessionId: entry.sessionId,
      taskId: entry.taskId,
      stepId,
      toolName: entry.toolName,
      driver: entry.driver,
      verdict: entry.verdict,
      userAction: entry.userAction,
      createdAt: now,
    };
  }

  listAuditLogs(limit = 100, sessionId?: string): AuditLogRecord[] {
    const rows = (
      sessionId
        ? this.db
            .prepare(
              `SELECT id, session_id, task_id, step_id, tool_name, driver, verdict_json, user_action, created_at
               FROM audit_logs WHERE session_id = ? ORDER BY created_at DESC LIMIT ?`,
            )
            .all(sessionId, limit)
        : this.db
            .prepare(
              `SELECT id, session_id, task_id, step_id, tool_name, driver, verdict_json, user_action, created_at
               FROM audit_logs ORDER BY created_at DESC LIMIT ?`,
            )
            .all(limit)
    ) as Array<{
      id: string;
      session_id: string;
      task_id: string;
      step_id: string | null;
      tool_name: string;
      driver: DriverCategory;
      verdict_json: string;
      user_action: "auto" | "approve" | "edit" | "reject" | "blocked";
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      taskId: row.task_id,
      stepId: row.step_id,
      toolName: row.tool_name,
      driver: row.driver,
      verdict: GuardianVerdictSchema.parse(JSON.parse(row.verdict_json)),
      userAction: row.user_action,
      createdAt: row.created_at,
    }));
  }

  // --- Settings ---

  getSettings(): AppSettings {
    const row = this.db
      .prepare(`SELECT value_json FROM settings WHERE key = 'app_settings'`)
      .get() as { value_json: string } | undefined;
    if (!row) return { ...DEFAULT_APP_SETTINGS };
    return AppSettingsSchema.parse(JSON.parse(row.value_json));
  }

  saveSettings(partial: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const merged = AppSettingsSchema.parse({ ...current, ...partial });
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at)
         VALUES ('app_settings', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(merged), now);
    return merged;
  }

  // --- Encrypted Secrets ---

  setSecret(key: SecretKeyName, value: string): void {
    const now = new Date().toISOString();
    const ciphertext = encryptSecret(value, this.masterSecret);
    this.db
      .prepare(
        `INSERT INTO secrets (key, ciphertext, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
      )
      .run(key, ciphertext, now);
  }

  getSecret(key: SecretKeyName): string | null {
    const row = this.db
      .prepare(`SELECT ciphertext FROM secrets WHERE key = ?`)
      .get(key) as { ciphertext: string } | undefined;
    if (row) {
      return decryptSecret(row.ciphertext, this.masterSecret);
    }
    const envValue = process.env[key];
    return envValue && envValue.trim().length > 0 ? envValue : null;
  }

  deleteSecret(key: SecretKeyName): void {
    this.db.prepare(`DELETE FROM secrets WHERE key = ?`).run(key);
  }

  listConfiguredSecretKeys(): SecretKeyName[] {
    const rows = this.db.prepare(`SELECT key FROM secrets`).all() as Array<{
      key: SecretKeyName;
    }>;
    const configured = new Set<SecretKeyName>(rows.map((r) => r.key));
    const envKeys: SecretKeyName[] = [
      "GEMINI_API_KEY",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENROUTER_API_KEY",
      "TAVILY_API_KEY",
      "STT_API_KEY",
      "SMTP_PASS",
      "TELEGRAM_BOT_TOKEN",
    ];
    for (const k of envKeys) {
      if (process.env[k] && process.env[k]!.trim().length > 0) {
        configured.add(k);
      }
    }
    return Array.from(configured);
  }

  // --- MCP Servers ---

  upsertMCPServer(config: MCPServerConfig): MCPServerConfig {
    const parsed = MCPServerConfigSchema.parse(config);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO mcp_servers (id, name, config_json, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           config_json = excluded.config_json,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`,
      )
      .run(
        parsed.id,
        parsed.name,
        JSON.stringify(parsed),
        parsed.enabled ? 1 : 0,
        now,
      );
    return parsed;
  }

  listMCPServers(): MCPServerConfig[] {
    const rows = this.db
      .prepare(`SELECT config_json FROM mcp_servers ORDER BY name ASC`)
      .all() as Array<{ config_json: string }>;
    return rows.map((row) =>
      MCPServerConfigSchema.parse(JSON.parse(row.config_json)),
    );
  }

  deleteMCPServer(id: string): void {
    this.db.prepare(`DELETE FROM mcp_servers WHERE id = ?`).run(id);
  }
}

let singletonDb: ZzzDatabase | null = null;

export function getDatabase(options?: DatabaseOptions): ZzzDatabase {
  if (!singletonDb) {
    singletonDb = new ZzzDatabase(options);
  }
  return singletonDb;
}
