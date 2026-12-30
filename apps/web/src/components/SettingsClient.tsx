"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  KeyRound,
  Loader2,
  Moon,
  Plug,
  Plus,
  Save,
  Shield,
  Sun,
  Trash2,
} from "lucide-react";
import {
  PROVIDER_LABELS,
  PROVIDER_MODEL_SUGGESTIONS,
  SECRET_KEY_METADATA,
  type AppSettings,
  type GuardianMode,
  type LLMProvider,
  type MCPPresetView,
  type MCPResponse,
  type MCPServerConfig,
  type ModelConfig,
  type RiskLevel,
  type SecretKeyName,
  type SettingsResponse,
} from "@/lib/client-types";
import { useTheme } from "./ThemeProvider";

const GUARDIAN_MODES: Array<{
  mode: GuardianMode;
  title: string;
  description: string;
}> = [
  {
    mode: "strict",
    title: "Strict",
    description:
      "Requires explicit human approval for all MEDIUM and HIGH risk actions, including clicks, form typing, and messaging.",
  },
  {
    mode: "balanced",
    title: "Balanced",
    description:
      "Auto-runs LOW and safe MEDIUM reads/navigation. Always pauses for approval on HIGH risk or mutating external actions.",
  },
  {
    mode: "autonomous",
    title: "Autonomous",
    description:
      "Auto-runs LOW and MEDIUM steps. Hard policy gates still enforce approval on destructive, financial, login, and external comms actions.",
  },
];

const PROVIDERS: LLMProvider[] = [
  "gemini",
  "openai",
  "anthropic",
  "openrouter",
  "ollama",
];

function ModelConfigEditor({
  title,
  subtitle,
  value,
  onChange,
}: {
  title: string;
  subtitle: string;
  value: ModelConfig;
  onChange: (next: ModelConfig) => void;
}) {
  const suggestions = PROVIDER_MODEL_SUGGESTIONS[value.provider];

  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
            Provider
          </span>
          <select
            value={value.provider}
            onChange={(e) => {
              const nextProvider = e.target.value as LLMProvider;
              const defaultModel = PROVIDER_MODEL_SUGGESTIONS[nextProvider][0] ?? "";
              onChange({
                ...value,
                provider: nextProvider,
                model: defaultModel,
                baseUrl:
                  nextProvider === "ollama"
                    ? value.baseUrl || "http://localhost:11434/v1"
                    : undefined,
              });
            }}
            className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs text-foreground focus:border-border-strong focus:outline-none"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_LABELS[p]}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
            Model ID
          </span>
          <input
            type="text"
            value={value.model}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
            placeholder="e.g. gemini-2.5-flash"
            className="w-full rounded-md border border-border bg-background px-2.5 py-2 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
          />
        </label>
      </div>

      {/* Quick model suggestions */}
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onChange({ ...value, model: m })}
            className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
              value.model === m
                ? "border-border-strong bg-accent text-accent-foreground"
                : "border-border bg-background text-muted-foreground hover:text-foreground"
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block sm:col-span-2">
          <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
            Custom Base URL (optional)
          </span>
          <input
            type="url"
            value={value.baseUrl ?? ""}
            onChange={(e) =>
              onChange({
                ...value,
                baseUrl: e.target.value.trim() ? e.target.value.trim() : undefined,
              })
            }
            placeholder={
              value.provider === "ollama"
                ? "http://localhost:11434/v1"
                : "Leave blank for provider default"
            }
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
          />
        </label>

        <label className="block">
          <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
            Temperature
          </span>
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={value.temperature ?? ""}
            onChange={(e) => {
              const raw = e.target.value;
              onChange({
                ...value,
                temperature: raw === "" ? undefined : Number(raw),
              });
            }}
            placeholder="0.2"
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
          />
        </label>
      </div>
    </div>
  );
}

export function SettingsClient() {
  const { theme, toggleTheme } = useTheme();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [configuredSecrets, setConfiguredSecrets] = useState<SecretKeyName[]>([]);
  const [secretDrafts, setSecretDrafts] = useState<Partial<Record<SecretKeyName, string>>>({});

  const [mcpServers, setMcpServers] = useState<MCPServerConfig[]>([]);
  const [mcpPresets, setMcpPresets] = useState<MCPPresetView[]>([]);

  const [allowedInput, setAllowedInput] = useState("");
  const [blockedInput, setBlockedInput] = useState("");

  const [newMcpId, setNewMcpId] = useState("");
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpTransport, setNewMcpTransport] = useState<"stdio" | "sse" | "http">("stdio");
  const [newMcpCommand, setNewMcpCommand] = useState("");
  const [newMcpArgs, setNewMcpArgs] = useState("");
  const [newMcpUrl, setNewMcpUrl] = useState("");
  const [newMcpRisk, setNewMcpRisk] = useState<"" | RiskLevel>("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [settingsRes, mcpRes] = await Promise.all([
        fetch("/api/settings"),
        fetch("/api/mcp"),
      ]);
      if (settingsRes.ok) {
        const data = (await settingsRes.json()) as SettingsResponse;
        setSettings(data.settings);
        setConfiguredSecrets(data.configuredSecrets);
      }
      if (mcpRes.ok) {
        const data = (await mcpRes.json()) as MCPResponse;
        setMcpServers(data.servers);
        setMcpPresets(data.presets);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load settings",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSettings = async () => {
    if (!settings) return;
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings }),
      });
      const data = (await res.json()) as SettingsResponse & { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error || "Failed to save settings");
        return;
      }
      setSettings(data.settings);
      setConfiguredSecrets(data.configuredSecrets);
      setStatusMessage("Settings saved and drivers reloaded.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to save settings",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSecret = async (key: SecretKeyName) => {
    const val = secretDrafts[key]?.trim();
    if (!val) return;
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secrets: { [key]: val } }),
      });
      const data = (await res.json()) as SettingsResponse & { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error || `Failed to save ${key}`);
        return;
      }
      setConfiguredSecrets(data.configuredSecrets);
      setSecretDrafts((prev) => ({ ...prev, [key]: "" }));
      setStatusMessage(`Encrypted and stored ${key}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSecret = async (key: SecretKeyName) => {
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deleteSecrets: [key] }),
      });
      const data = (await res.json()) as SettingsResponse & { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error || `Failed to delete ${key}`);
        return;
      }
      setConfiguredSecrets(data.configuredSecrets);
      setStatusMessage(`Removed ${key} from local vault.`);
    } finally {
      setSaving(false);
    }
  };

  const addDomain = (listKey: "allowedDomains" | "blockedDomains", raw: string) => {
    if (!settings) return;
    const domain = raw.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0] ?? "";
    if (!domain) return;
    if (settings[listKey].includes(domain)) return;
    setSettings({
      ...settings,
      [listKey]: [...settings[listKey], domain],
    });
  };

  const removeDomain = (listKey: "allowedDomains" | "blockedDomains", domain: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      [listKey]: settings[listKey].filter((d) => d !== domain),
    });
  };

  const saveMcpServer = async (config: MCPServerConfig) => {
    setErrorMessage(null);
    setStatusMessage(null);
    const res = await fetch("/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    });
    const data = (await res.json()) as {
      servers?: MCPServerConfig[];
      error?: string;
    };
    if (!res.ok) {
      setErrorMessage(data.error || "Failed to save MCP server");
      return;
    }
    if (data.servers) {
      setMcpServers(data.servers);
    }
    setStatusMessage(`Saved MCP server "${config.name}".`);
  };

  const deleteMcpServer = async (id: string) => {
    setErrorMessage(null);
    const res = await fetch(`/api/mcp?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const data = (await res.json()) as {
      servers?: MCPServerConfig[];
      error?: string;
    };
    if (!res.ok) {
      setErrorMessage(data.error || "Failed to remove MCP server");
      return;
    }
    if (data.servers) {
      setMcpServers(data.servers);
    }
    setStatusMessage(`Deleted MCP server "${id}".`);
  };

  const handleAddCustomMcp = async () => {
    const id = newMcpId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    const name = newMcpName.trim();
    if (!id || !name) {
      setErrorMessage("MCP server ID and name are required.");
      return;
    }
    const config: MCPServerConfig = {
      id,
      name,
      transport: newMcpTransport,
      enabled: true,
      command:
        newMcpTransport === "stdio" && newMcpCommand.trim()
          ? newMcpCommand.trim()
          : undefined,
      args:
        newMcpTransport === "stdio" && newMcpArgs.trim()
          ? newMcpArgs.trim().split(/\s+/)
          : undefined,
      url:
        newMcpTransport !== "stdio" && newMcpUrl.trim()
          ? newMcpUrl.trim()
          : undefined,
      defaultRiskOverride: newMcpRisk || undefined,
    };
    await saveMcpServer(config);
    setNewMcpId("");
    setNewMcpName("");
    setNewMcpCommand("");
    setNewMcpArgs("");
    setNewMcpUrl("");
    setNewMcpRisk("");
  };

  const handleAddPreset = async (preset: MCPPresetView) => {
    const config: MCPServerConfig = {
      id: preset.id,
      name: preset.name,
      transport: preset.transport,
      command: preset.command,
      args: preset.args,
      env: preset.env,
      url: preset.url,
      enabled: true,
      defaultRiskOverride: preset.defaultRiskOverride,
    };
    await saveMcpServer(config);
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-accent"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Workspace
            </Link>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-foreground">
                ZeroZeroZero Settings
              </h1>
              <p className="font-mono text-[10px] text-muted-foreground">
                Models, Guardian policy, encrypted vault, drivers, MCP
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              disabled={saving || !settings}
              onClick={() => void handleSaveSettings()}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground transition-opacity hover:opacity-90 active:opacity-80 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save changes
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {statusMessage ? (
          <div className="mb-5 flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-500">
            <Check className="h-4 w-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        ) : null}

        {errorMessage ? (
          <div className="mb-5 flex items-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-500">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {loading || !settings ? (
          <div className="space-y-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-lg border border-border bg-surface"
              />
            ))}
          </div>
        ) : (
          <div className="space-y-10 pb-16">
            {/* 1. Dual-Loop AI Models */}
            <section className="space-y-4">
              <div className="border-b border-border pb-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  Dual-Loop Models
                </h2>
                <p className="text-xs text-muted-foreground">
                  Assign independent LLM providers for planning (Worker AI) and security auditing (Guardian AI).
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <ModelConfigEditor
                  title="Worker AI"
                  subtitle="Plans tool steps and composes responses"
                  value={settings.workerModel}
                  onChange={(workerModel) =>
                    setSettings({ ...settings, workerModel })
                  }
                />
                <ModelConfigEditor
                  title="Guardian AI"
                  subtitle="Audits risk, detects prompt injections, enforces policies"
                  value={settings.guardianModel}
                  onChange={(guardianModel) =>
                    setSettings({ ...settings, guardianModel })
                  }
                />
              </div>
            </section>

            {/* 2. Guardian Security Policy & Domains */}
            <section className="space-y-4">
              <div className="border-b border-border pb-2">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    Guardian Policy & Domain Rules
                  </h2>
                </div>
                <p className="text-xs text-muted-foreground">
                  Deterministic code-level rules always run before any tool executes.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {GUARDIAN_MODES.map(({ mode, title, description }) => {
                  const selected = settings.guardianMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        setSettings({ ...settings, guardianMode: mode })
                      }
                      className={`rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                        selected
                          ? "border-accent bg-surface"
                          : "border-border bg-background hover:border-border-strong"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground">
                          {title}
                        </span>
                        <span
                          className={`h-2 w-2 rounded-full ${
                            selected ? "bg-emerald-500" : "bg-border-strong"
                          }`}
                        />
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                        {description}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                    Max Steps Per Task (1 - 50)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={settings.maxStepsPerTask}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        maxStepsPerTask: Math.min(
                          50,
                          Math.max(1, Number(e.target.value) || 1),
                        ),
                      })
                    }
                    className="w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                  />
                </label>

                {/* Allowed Domains */}
                <div className="space-y-2">
                  <span className="block font-mono text-[11px] text-muted-foreground">
                    Allowed Domains (empty = all public)
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={allowedInput}
                      onChange={(e) => setAllowedInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addDomain("allowedDomains", allowedInput);
                          setAllowedInput("");
                        }
                      }}
                      placeholder="github.com"
                      className="min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        addDomain("allowedDomains", allowedInput);
                        setAllowedInput("");
                      }}
                      className="rounded-md border border-border bg-surface px-2.5 text-xs text-foreground hover:border-border-strong"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {settings.allowedDomains.map((d) => (
                      <span
                        key={d}
                        className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 font-mono text-[11px]"
                      >
                        {d}
                        <button
                          type="button"
                          onClick={() => removeDomain("allowedDomains", d)}
                          className="text-muted-foreground hover:text-foreground"
                          aria-label={`Remove allowed domain ${d}`}
                        >
                          x
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                {/* Blocked Domains */}
                <div className="space-y-2">
                  <span className="block font-mono text-[11px] text-muted-foreground">
                    Blocked Domains
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={blockedInput}
                      onChange={(e) => setBlockedInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addDomain("blockedDomains", blockedInput);
                          setBlockedInput("");
                        }
                      }}
                      placeholder="example-blocked.com"
                      className="min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        addDomain("blockedDomains", blockedInput);
                        setBlockedInput("");
                      }}
                      className="rounded-md border border-border bg-surface px-2.5 text-xs text-foreground hover:border-border-strong"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {settings.blockedDomains.map((d) => (
                      <span
                        key={d}
                        className="inline-flex items-center gap-1 rounded border border-red-500/40 bg-red-500/10 px-2 py-0.5 font-mono text-[11px] text-red-500"
                      >
                        {d}
                        <button
                          type="button"
                          onClick={() => removeDomain("blockedDomains", d)}
                          className="hover:opacity-80"
                          aria-label={`Remove blocked domain ${d}`}
                        >
                          x
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 3. Encrypted API Keys Vault */}
            <section className="space-y-4">
              <div className="border-b border-border pb-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    API Keys & Secrets Vault
                  </h2>
                </div>
                <p className="text-xs text-muted-foreground">
                  Keys are encrypted at rest with AES-256-GCM in SQLite. Raw values are never sent back to the browser.
                </p>
              </div>

              <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                {SECRET_KEY_METADATA.map((item) => {
                  const isConfigured = configuredSecrets.includes(item.key);
                  const draft = secretDrafts[item.key] ?? "";
                  return (
                    <div
                      key={item.key}
                      className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 sm:w-64">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-foreground">
                            {item.label}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                              isConfigured
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                                : "border-border bg-background text-subtle-foreground"
                            }`}
                          >
                            {isConfigured ? "Configured" : "Not set"}
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-subtle-foreground">
                          {item.key}
                        </div>
                      </div>

                      <div className="flex flex-1 items-center gap-2">
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={draft}
                          onChange={(e) =>
                            setSecretDrafts((prev) => ({
                              ...prev,
                              [item.key]: e.target.value,
                            }))
                          }
                          placeholder={
                            isConfigured
                              ? "Enter new value to rotate..."
                              : item.placeholder
                          }
                          className="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={saving || !draft.trim()}
                          onClick={() => void handleSaveSecret(item.key)}
                          className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
                        >
                          Save
                        </button>
                        {isConfigured ? (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDeleteSecret(item.key)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-red-500 disabled:opacity-40"
                            title={`Clear ${item.key}`}
                            aria-label={`Clear ${item.key}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 4. Search, Voice STT, Telegram & SMTP */}
            <section className="space-y-4">
              <div className="border-b border-border pb-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  Search, Voice STT & Comms Drivers
                </h2>
                <p className="text-xs text-muted-foreground">
                  Configure endpoints and defaults for web search, speech-to-text, Telegram, and SMTP email.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                {/* Search */}
                <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Web Search
                  </h3>
                  <label className="block">
                    <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                      Search Provider
                    </span>
                    <select
                      value={settings.searchProvider}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          searchProvider: e.target.value as AppSettings["searchProvider"],
                        })
                      }
                      className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs text-foreground focus:border-border-strong focus:outline-none"
                    >
                      <option value="searxng">SearXNG (Self-hosted)</option>
                      <option value="duckduckgo">DuckDuckGo (Fallback)</option>
                      <option value="tavily">Tavily API</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                      SearXNG URL
                    </span>
                    <input
                      type="url"
                      value={settings.searxngUrl}
                      onChange={(e) =>
                        setSettings({ ...settings, searxngUrl: e.target.value })
                      }
                      placeholder="http://localhost:8080"
                      className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                    />
                  </label>
                </div>

                {/* Voice STT */}
                <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Voice Input (STT)
                  </h3>
                  <label className="block">
                    <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                      STT Provider
                    </span>
                    <select
                      value={settings.sttProvider}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          sttProvider: e.target.value as AppSettings["sttProvider"],
                        })
                      }
                      className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs text-foreground focus:border-border-strong focus:outline-none"
                    >
                      <option value="browser">Browser Web Speech API (with Whisper fallback)</option>
                      <option value="openai">OpenAI Whisper (/api/stt)</option>
                      <option value="custom">Custom Whisper-compatible server</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                        STT Base URL
                      </span>
                      <input
                        type="url"
                        value={settings.sttBaseUrl}
                        onChange={(e) =>
                          setSettings({ ...settings, sttBaseUrl: e.target.value })
                        }
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                        STT Model
                      </span>
                      <input
                        type="text"
                        value={settings.sttModel}
                        onChange={(e) =>
                          setSettings({ ...settings, sttModel: e.target.value })
                        }
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>
                  </div>
                </div>

                {/* Telegram */}
                <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Telegram Bot
                  </h3>
                  <label className="block">
                    <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                      Default Chat ID
                    </span>
                    <input
                      type="text"
                      value={settings.telegramDefaultChatId}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          telegramDefaultChatId: e.target.value,
                        })
                      }
                      placeholder="e.g. 123456789"
                      className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                    />
                  </label>
                  <p className="text-[11px] text-muted-foreground">
                    Store your bot token under TELEGRAM_BOT_TOKEN in the vault above.
                  </p>
                </div>

                {/* SMTP */}
                <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    SMTP Email
                  </h3>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="col-span-2 block">
                      <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                        SMTP Host
                      </span>
                      <input
                        type="text"
                        value={settings.smtpHost}
                        onChange={(e) =>
                          setSettings({ ...settings, smtpHost: e.target.value })
                        }
                        placeholder="smtp.gmail.com"
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                        Port
                      </span>
                      <input
                        type="number"
                        value={settings.smtpPort}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            smtpPort: Number(e.target.value) || 587,
                          })
                        }
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                        SMTP User
                      </span>
                      <input
                        type="text"
                        value={settings.smtpUser}
                        onChange={(e) =>
                          setSettings({ ...settings, smtpUser: e.target.value })
                        }
                        placeholder="you@example.com"
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                        From Address
                      </span>
                      <input
                        type="text"
                        value={settings.smtpFrom}
                        onChange={(e) =>
                          setSettings({ ...settings, smtpFrom: e.target.value })
                        }
                        placeholder="ZeroZeroZero <you@example.com>"
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </section>

            {/* 5. MCP Servers Manager */}
            <section className="space-y-4">
              <div className="border-b border-border pb-2">
                <div className="flex items-center gap-2">
                  <Plug className="h-4 w-4 text-muted-foreground" />
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    MCP Servers Hub
                  </h2>
                </div>
                <p className="text-xs text-muted-foreground">
                  Connect external Model Context Protocol servers over stdio, SSE, or HTTP. Every MCP tool is namespaced and audited by Guardian AI.
                </p>
              </div>

              {/* Configured servers */}
              <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                {mcpServers.length === 0 ? (
                  <div className="px-4 py-6 text-xs text-muted-foreground">
                    No MCP servers configured yet. Add a preset below or register a custom server.
                  </div>
                ) : (
                  mcpServers.map((server) => (
                    <div
                      key={server.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-foreground">
                            {server.name}
                          </span>
                          <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                            {server.transport}
                          </span>
                          {server.defaultRiskOverride ? (
                            <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                              risk: {server.defaultRiskOverride}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                          {server.transport === "stdio"
                            ? `${server.command ?? ""} ${(server.args ?? []).join(" ")}`
                            : server.url ?? ""}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void saveMcpServer({
                              ...server,
                              enabled: !server.enabled,
                            })
                          }
                          className={`rounded-md border px-2.5 py-1 font-mono text-[11px] ${
                            server.enabled
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                              : "border-border bg-background text-muted-foreground"
                          }`}
                        >
                          {server.enabled ? "Enabled" : "Disabled"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteMcpServer(server.id)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-red-500"
                          aria-label={`Delete MCP server ${server.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* One-click Presets */}
              {mcpPresets.length > 0 ? (
                <div className="space-y-2">
                  <div className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    One-Click MCP Presets
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {mcpPresets.map((preset) => {
                      const alreadyAdded = mcpServers.some(
                        (s) => s.id === preset.id,
                      );
                      return (
                        <div
                          key={preset.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-foreground">
                              {preset.name}
                            </div>
                            <div className="truncate font-mono text-[10px] text-muted-foreground">
                              {preset.transport}
                              {preset.description ? ` - ${preset.description}` : ""}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={alreadyAdded}
                            onClick={() => void handleAddPreset(preset)}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong disabled:opacity-50"
                          >
                            <Plus className="h-3 w-3" />
                            {alreadyAdded ? "Added" : "Add"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Add custom MCP server */}
              <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Add Custom MCP Server
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <input
                    type="text"
                    value={newMcpId}
                    onChange={(e) => setNewMcpId(e.target.value)}
                    placeholder="Server ID (e.g. github)"
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newMcpName}
                    onChange={(e) => setNewMcpName(e.target.value)}
                    placeholder="Display name"
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
                  />
                  <select
                    value={newMcpTransport}
                    onChange={(e) =>
                      setNewMcpTransport(
                        e.target.value as "stdio" | "sse" | "http",
                      )
                    }
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-border-strong focus:outline-none"
                  >
                    <option value="stdio">stdio (local command)</option>
                    <option value="http">http (JSON-RPC endpoint)</option>
                    <option value="sse">sse (Server-Sent Events)</option>
                  </select>
                </div>

                {newMcpTransport === "stdio" ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={newMcpCommand}
                      onChange={(e) => setNewMcpCommand(e.target.value)}
                      placeholder="Command (e.g. npx)"
                      className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
                    />
                    <input
                      type="text"
                      value={newMcpArgs}
                      onChange={(e) => setNewMcpArgs(e.target.value)}
                      placeholder="Args (e.g. -y @modelcontextprotocol/server-github)"
                      className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none sm:col-span-2"
                    />
                  </div>
                ) : (
                  <input
                    type="url"
                    value={newMcpUrl}
                    onChange={(e) => setNewMcpUrl(e.target.value)}
                    placeholder="Endpoint URL (e.g. http://localhost:3100/mcp)"
                    className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    value={newMcpRisk}
                    onChange={(e) =>
                      setNewMcpRisk(e.target.value as "" | RiskLevel)
                    }
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-border-strong focus:outline-none"
                  >
                    <option value="">Risk level: Auto-infer from tool name</option>
                    <option value="LOW">Force LOW risk</option>
                    <option value="MEDIUM">Force MEDIUM risk</option>
                    <option value="HIGH">Force HIGH risk (always approve)</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => void handleAddCustomMcp()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground transition-opacity hover:opacity-90"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Register server
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
