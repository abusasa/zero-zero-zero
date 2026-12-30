"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  RefreshCw,
  Shield,
  Target,
} from "lucide-react";
import type {
  AuditLogRecord,
  BrowserFrame,
  RiskLevel,
} from "@/lib/client-types";
import { riskBadgeStyle } from "./StepTimeline";

interface RightInspectorProps {
  activeTab: "browser" | "audit";
  onChangeTab: (tab: "browser" | "audit") => void;
  latestFrame: BrowserFrame | null;
  auditLogs: AuditLogRecord[];
  loadingAudit: boolean;
  onRefreshAudit: () => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function RightInspector({
  activeTab,
  onChangeTab,
  latestFrame,
  auditLogs,
  loadingAudit,
  onRefreshAudit,
}: RightInspectorProps) {
  const [riskFilter, setRiskFilter] = useState<"ALL" | RiskLevel>("ALL");

  const filteredLogs =
    riskFilter === "ALL"
      ? auditLogs
      : auditLogs.filter((log) => log.verdict.riskLevel === riskFilter);

  return (
    <aside className="flex h-full w-full flex-col bg-surface text-foreground">
      {/* Switchable Tabs */}
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <div className="inline-flex rounded-md border border-border bg-background p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onChangeTab("browser")}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
              activeTab === "browser"
                ? "bg-surface font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Browser
          </button>
          <button
            type="button"
            onClick={() => onChangeTab("audit")}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
              activeTab === "audit"
                ? "bg-surface font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Audit
            <span className="font-mono text-[10px] text-subtle-foreground">
              {auditLogs.length}
            </span>
          </button>
        </div>

        {activeTab === "audit" ? (
          <button
            type="button"
            onClick={onRefreshAudit}
            disabled={loadingAudit}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
            title="Refresh audit log"
            aria-label="Refresh audit log"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingAudit ? "animate-spin" : ""}`}
            />
          </button>
        ) : null}
      </div>

      {/* Tab Content */}
      {activeTab === "browser" ? (
        <div className="flex flex-1 flex-col overflow-y-auto p-3">
          {latestFrame ? (
            <div className="flex flex-col gap-2.5">
              {/* URL Bar */}
              <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
                  {latestFrame.url}
                </span>
                {latestFrame.url.startsWith("http") ? (
                  <a
                    href={latestFrame.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                    title="Open URL in new tab"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : null}
              </div>

              {/* Metadata row */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="truncate font-medium text-foreground">
                  {latestFrame.title || "Active Viewport"}
                </span>
                <div className="flex items-center gap-2 font-mono text-[10px]">
                  {latestFrame.highlightedElementIndex !== undefined ? (
                    <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-amber-500">
                      <Target className="h-3 w-3" />
                      Element [{latestFrame.highlightedElementIndex}]
                    </span>
                  ) : null}
                  <span>{formatTime(latestFrame.timestamp)}</span>
                </div>
              </div>

              {/* Viewport Screenshot */}
              <div className="overflow-hidden rounded-md border border-border bg-background">
                <img
                  src={
                    latestFrame.screenshotBase64.startsWith("data:")
                      ? latestFrame.screenshotBase64
                      : `data:image/jpeg;base64,${latestFrame.screenshotBase64}`
                  }
                  alt={latestFrame.title || "Browser viewport screenshot"}
                  className="w-full object-contain"
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center rounded-md border border-dashed border-border bg-background/50 p-6 text-center">
              <Globe className="mb-2.5 h-6 w-6 text-subtle-foreground" />
              <div className="text-xs font-medium text-foreground">
                Live Browser Viewport
              </div>
              <p className="mt-1 max-w-[240px] text-[11px] leading-relaxed text-muted-foreground">
                Screenshots and highlighted interactive elements stream here automatically when the Browser driver runs.
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Filter bar */}
          <div className="flex items-center gap-1 border-b border-border px-3 py-2">
            {(["ALL", "HIGH", "MEDIUM", "LOW"] as const).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => setRiskFilter(level)}
                className={`rounded px-2 py-0.5 font-mono text-[10px] transition-colors ${
                  riskFilter === level
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted-foreground hover:bg-background hover:text-foreground"
                }`}
              >
                {level}
              </button>
            ))}
          </div>

          {/* Audit Table / List */}
          <div className="flex-1 overflow-y-auto">
            {loadingAudit && auditLogs.length === 0 ? (
              <div className="space-y-2 p-3">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-14 animate-pulse rounded-md bg-border/60"
                  />
                ))}
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <Shield className="mb-2 h-6 w-6 text-subtle-foreground" />
                <div className="text-xs font-medium text-foreground">
                  No audit entries
                </div>
                <p className="mt-1 max-w-[240px] text-[11px] text-muted-foreground">
                  Every tool call audited by Guardian AI is recorded here with risk level, verdict, and user action.
                </p>
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 border-b border-border bg-surface font-mono text-[10px] uppercase text-subtle-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Tool</th>
                    <th className="px-2 py-2 font-medium">Risk</th>
                    <th className="px-2 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 text-right font-medium">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="align-top transition-colors hover:bg-background/60"
                    >
                      <td className="px-3 py-2">
                        <div className="font-mono text-[11px] font-medium text-foreground">
                          {log.toolName}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                          {log.verdict.reason}
                        </div>
                        {log.verdict.injectionDetected ? (
                          <span
                            style={riskBadgeStyle("HIGH")}
                            className="mt-1 inline-flex items-center gap-1 rounded border px-1 py-0.5 font-mono text-[9px]"
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            Injection
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2 py-2">
                        <span
                          style={riskBadgeStyle(log.verdict.riskLevel)}
                          className="inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                        >
                          {log.verdict.riskLevel}
                        </span>
                      </td>
                      <td className="px-2 py-2 font-mono text-[10px] text-muted-foreground">
                        <div>{log.verdict.decision}</div>
                        <div className="text-subtle-foreground">
                          {log.userAction}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[10px] text-subtle-foreground">
                        {formatTime(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
