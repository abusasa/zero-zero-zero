"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUp,
  Menu,
  PanelRightClose,
  PanelRightOpen,
  Settings,
  Shield,
  Square,
} from "lucide-react";
import type {
  AppSettings,
  ApprovalRequest,
  ApprovalResolution,
  AuditLogRecord,
  BrowserFrame,
  GuardianVerdict,
  HealthResponse,
  MessageRecord,
  SSEEvent,
  SessionDetailResponse,
  SessionRecord,
  SettingsResponse,
  StepRecord,
  TaskStatus,
  ToolExecutionResult,
} from "@/lib/client-types";
import { ApprovalCard } from "./ApprovalCard";
import { RightInspector } from "./RightInspector";
import { Sidebar } from "./Sidebar";
import { StepTimeline, type TimelineStepItem } from "./StepTimeline";
import { VoiceInputButton } from "./VoiceInputButton";

function parseStepRecord(record: StepRecord): TimelineStepItem {
  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(record.argsJson) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    args = {};
  }

  let verdict: GuardianVerdict | null = null;
  if (record.guardianVerdictJson) {
    try {
      verdict = JSON.parse(record.guardianVerdictJson) as GuardianVerdict;
    } catch {
      verdict = null;
    }
  }

  let result: ToolExecutionResult | null = null;
  if (record.resultJson) {
    try {
      result = JSON.parse(record.resultJson) as ToolExecutionResult;
    } catch {
      result = null;
    }
  }

  return {
    id: record.id,
    stepIndex: record.stepIndex,
    driver: record.driver,
    toolName: record.toolName,
    args,
    status: record.status,
    verdict,
    result,
    createdAt: record.createdAt,
  };
}

const STARTER_PROMPTS = [
  "Search the web for the latest Node.js LTS release notes and summarize breaking changes",
  "Open example.com in the browser, take a snapshot, and list visible links",
  "Draft a Telegram status message and wait for my approval before sending",
];

export function WorkspaceClient() {
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [steps, setSteps] = useState<TimelineStepItem[]>([]);
  const [thoughts, setThoughts] = useState<
    Array<{ stepIndex: number; thought: string; timestamp: string }>
  >([]);
  const [pendingApproval, setPendingApproval] =
    useState<ApprovalRequest | null>(null);
  const [submittingApproval, setSubmittingApproval] = useState(false);

  const [taskStatus, setTaskStatus] = useState<TaskStatus>("idle");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [prompt, setPrompt] = useState("");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [latestFrame, setLatestFrame] = useState<BrowserFrame | null>(null);

  const [inspectorTab, setInspectorTab] = useState<"browser" | "audit">("browser");
  const [showRightPane, setShowRightPane] = useState(true);
  const [mobilePane, setMobilePane] = useState<"chat" | "browser" | "audit">("chat");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const eventSourceRef = useRef<EventSource | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const closeStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }, []);

  const fetchSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/sessions");
      if (!res.ok) return;
      const data = (await res.json()) as { sessions: SessionRecord[] };
      setSessions(data.sessions ?? []);
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/health");
      if (!res.ok) return;
      const data = (await res.json()) as HealthResponse;
      setHealth(data);
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  const fetchSettings = useCallback(async () => {
    try {
      const res = await fetch("/api/settings");
      if (!res.ok) return;
      const data = (await res.json()) as SettingsResponse;
      setSettings(data.settings);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const fetchAudit = useCallback(async (sessionId?: string | null) => {
    setLoadingAudit(true);
    try {
      const qs = sessionId
        ? `?sessionId=${encodeURIComponent(sessionId)}&limit=100`
        : "?limit=100";
      const res = await fetch(`/api/audit${qs}`);
      if (!res.ok) return;
      const data = (await res.json()) as { logs: AuditLogRecord[] };
      setAuditLogs(data.logs ?? []);
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  const loadSession = useCallback(
    async (sessionId: string) => {
      closeStream();
      setActiveSessionId(sessionId);
      setActiveTaskId(null);
      setPendingApproval(null);
      setErrorBanner(null);
      setThoughts([]);

      try {
        const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
        if (!res.ok) {
          setErrorBanner("Failed to load session details.");
          return;
        }
        const data = (await res.json()) as SessionDetailResponse;
        setMessages(data.messages);
        setSteps(data.steps.map(parseStepRecord));
        setAuditLogs(data.auditLogs);
        setTaskStatus(data.session.status);
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to load session",
        );
      }
    },
    [closeStream],
  );

  useEffect(() => {
    void fetchSessions();
    void fetchHealth();
    void fetchSettings();
    void fetchAudit(null);

    const interval = setInterval(() => {
      void fetchHealth();
    }, 30_000);

    return () => {
      clearInterval(interval);
      closeStream();
    };
  }, [closeStream, fetchAudit, fetchHealth, fetchSessions, fetchSettings]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, steps.length, pendingApproval]);

  const handleNewTask = useCallback(() => {
    closeStream();
    setActiveSessionId(null);
    setActiveTaskId(null);
    setMessages([]);
    setSteps([]);
    setThoughts([]);
    setPendingApproval(null);
    setTaskStatus("idle");
    setErrorBanner(null);
    void fetchAudit(null);
  }, [closeStream, fetchAudit]);

  const handleDeleteSession = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.id !== id));
        if (activeSessionId === id) {
          handleNewTask();
        }
      }
    },
    [activeSessionId, handleNewTask],
  );

  const attachEventStream = useCallback(
    (taskId: string, sessionId: string) => {
      closeStream();
      const source = new EventSource(
        `/api/tasks/${encodeURIComponent(taskId)}/stream`,
      );
      eventSourceRef.current = source;

      const handleEvent = (raw: string) => {
        let event: SSEEvent;
        try {
          event = JSON.parse(raw) as SSEEvent;
        } catch {
          return;
        }

        switch (event.type) {
          case "task_started":
            setTaskStatus("running");
            break;

          case "worker_thought":
            setThoughts((prev) => [
              ...prev,
              {
                stepIndex: event.stepIndex,
                thought: event.thought,
                timestamp: event.timestamp,
              },
            ]);
            break;

          case "step_planned":
            setSteps((prev) => {
              const existing = prev.find((s) => s.id === event.stepId);
              if (existing) return prev;
              return [
                ...prev,
                {
                  id: event.stepId,
                  stepIndex: event.stepIndex,
                  driver: event.toolCall.driver,
                  toolName: event.toolCall.toolName,
                  args: event.toolCall.args,
                  rationale: event.toolCall.rationale,
                  status: "auditing",
                  createdAt: event.timestamp,
                },
              ];
            });
            break;

          case "guardian_verdict":
            setSteps((prev) =>
              prev.map((s) =>
                s.id === event.stepId
                  ? {
                      ...s,
                      verdict: event.verdict,
                      status:
                        event.verdict.decision === "BLOCK"
                          ? "blocked"
                          : event.verdict.decision === "REQUIRE_APPROVAL"
                            ? "awaiting_approval"
                            : s.status,
                    }
                  : s,
              ),
            );
            void fetchAudit(sessionId);
            break;

          case "approval_required":
            setTaskStatus("awaiting_approval");
            setPendingApproval(event.approval);
            setSteps((prev) =>
              prev.map((s) =>
                s.id === event.approval.stepId
                  ? { ...s, status: "awaiting_approval" }
                  : s,
              ),
            );
            break;

          case "approval_resolved":
            setPendingApproval(null);
            setTaskStatus("running");
            void fetchAudit(sessionId);
            break;

          case "step_started":
            setSteps((prev) =>
              prev.map((s) =>
                s.id === event.stepId ? { ...s, status: "running" } : s,
              ),
            );
            break;

          case "step_completed":
            setSteps((prev) =>
              prev.map((s) =>
                s.id === event.stepId
                  ? {
                      ...s,
                      status: event.result.ok ? "completed" : "failed",
                      result: event.result,
                    }
                  : s,
              ),
            );
            break;

          case "browser_frame":
            setLatestFrame(event.frame);
            break;

          case "task_completed":
            setTaskStatus("completed");
            setPendingApproval(null);
            setActiveTaskId(null);
            setMessages((prev) => [
              ...prev,
              {
                id: `assistant-${event.taskId}-${Date.now()}`,
                sessionId,
                role: "assistant",
                content: event.finalAnswer,
                createdAt: event.timestamp,
              },
            ]);
            closeStream();
            void fetchSessions();
            void fetchAudit(sessionId);
            break;

          case "task_failed":
            setTaskStatus("failed");
            setPendingApproval(null);
            setActiveTaskId(null);
            setErrorBanner(event.error);
            closeStream();
            void fetchSessions();
            void fetchAudit(sessionId);
            break;

          case "task_cancelled":
            setTaskStatus("cancelled");
            setPendingApproval(null);
            setActiveTaskId(null);
            closeStream();
            void fetchSessions();
            break;

          case "heartbeat":
            break;
        }
      };

      const eventTypes: SSEEvent["type"][] = [
        "task_started",
        "worker_thought",
        "step_planned",
        "guardian_verdict",
        "approval_required",
        "approval_resolved",
        "step_started",
        "step_completed",
        "browser_frame",
        "task_completed",
        "task_failed",
        "task_cancelled",
        "heartbeat",
      ];

      for (const type of eventTypes) {
        source.addEventListener(type, (evt) => {
          handleEvent((evt as MessageEvent<string>).data);
        });
      }

      source.onerror = () => {
        if (source.readyState === EventSource.CLOSED) {
          closeStream();
        }
      };
    },
    [closeStream, fetchAudit, fetchSessions],
  );

  const handleSubmit = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text) return;
    if (taskStatus === "running" || taskStatus === "awaiting_approval") return;

    setErrorBanner(null);
    setPrompt("");
    setTaskStatus("running");
    setPendingApproval(null);

    const optimisticUserMsg: MessageRecord = {
      id: `user-temp-${Date.now()}`,
      sessionId: activeSessionId ?? "pending",
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: text,
          sessionId: activeSessionId ?? undefined,
        }),
      });
      const data = (await res.json()) as {
        taskId?: string;
        sessionId?: string;
        error?: string;
      };
      if (!res.ok || !data.taskId || !data.sessionId) {
        setTaskStatus("failed");
        setErrorBanner(data.error || "Failed to start task");
        return;
      }

      setActiveSessionId(data.sessionId);
      setActiveTaskId(data.taskId);
      void fetchSessions();
      attachEventStream(data.taskId, data.sessionId);
    } catch (err) {
      setTaskStatus("failed");
      setErrorBanner(err instanceof Error ? err.message : "Request failed");
    }
  };

  const handleResolveApproval = async (resolution: ApprovalResolution) => {
    if (!activeTaskId) return;
    setSubmittingApproval(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/tasks/${encodeURIComponent(activeTaskId)}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(resolution),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorBanner(data.error || "Failed to submit approval");
        return;
      }
      setPendingApproval(null);
    } finally {
      setSubmittingApproval(false);
    }
  };

  const handleCancelTask = async () => {
    if (!activeTaskId) return;
    await fetch(`/api/tasks/${encodeURIComponent(activeTaskId)}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Cancelled from workspace UI" }),
    });
  };

  const isBusy = taskStatus === "running" || taskStatus === "awaiting_approval";

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground lg:flex-row">
      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="h-full w-72 max-w-[85vw] border-r border-border bg-surface">
            <Sidebar
              sessions={sessions}
              activeSessionId={activeSessionId}
              loadingSessions={loadingSessions}
              health={health}
              onSelectSession={(id) => void loadSession(id)}
              onNewTask={handleNewTask}
              onDeleteSession={(id) => void handleDeleteSession(id)}
              onCloseMobile={() => setMobileSidebarOpen(false)}
            />
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            className="flex-1 bg-black/50"
            onClick={() => setMobileSidebarOpen(false)}
          />
        </div>
      ) : null}

      {/* Desktop Left Sidebar */}
      <div className="hidden h-full w-64 shrink-0 border-r border-border lg:block">
        <Sidebar
          sessions={sessions}
          activeSessionId={activeSessionId}
          loadingSessions={loadingSessions}
          health={health}
          onSelectSession={(id) => void loadSession(id)}
          onNewTask={handleNewTask}
          onDeleteSession={(id) => void handleDeleteSession(id)}
        />
      </div>

      {/* Main Column: Mobile header + Center workspace + Right inspector */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-background px-3 lg:px-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent lg:hidden"
              aria-label="Open sidebar"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold tracking-wider text-foreground lg:hidden">
                000
              </span>
              <span className="hidden text-xs font-medium text-foreground lg:inline">
                {activeSessionId
                  ? sessions.find((s) => s.id === activeSessionId)?.title ??
                    "Active session"
                  : "New workspace session"}
              </span>
              {settings ? (
                <span className="hidden items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                  <Shield className="h-3 w-3" />
                  Guardian: {settings.guardianMode}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Mobile pane tabs */}
            <div className="inline-flex rounded-md border border-border bg-surface p-0.5 text-[11px] lg:hidden">
              {(["chat", "browser", "audit"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setMobilePane(tab);
                    if (tab === "browser" || tab === "audit") {
                      setInspectorTab(tab);
                    }
                  }}
                  className={`rounded px-2 py-0.5 capitalize ${
                    mobilePane === tab
                      ? "bg-background font-medium text-foreground"
                      : "text-muted-foreground"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {settings ? (
              <span className="hidden font-mono text-[11px] text-muted-foreground xl:inline">
                {settings.workerModel.provider}/{settings.workerModel.model}
              </span>
            ) : null}

            <Link
              href="/settings"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground lg:hidden"
              aria-label="Settings"
            >
              <Settings className="h-4 w-4" />
            </Link>

            <button
              type="button"
              onClick={() => setShowRightPane((prev) => !prev)}
              className="hidden h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent lg:inline-flex"
              title={showRightPane ? "Hide inspector pane" : "Show inspector pane"}
              aria-label="Toggle right inspector pane"
            >
              {showRightPane ? (
                <PanelRightClose className="h-4 w-4" />
              ) : (
                <PanelRightOpen className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        {/* Body Split */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Center Pane */}
          <main
            className={`flex min-w-0 flex-1 flex-col overflow-hidden ${
              mobilePane !== "chat" ? "hidden lg:flex" : "flex"
            }`}
          >
            {/* Scrollable feed */}
            <div className="flex-1 overflow-y-auto px-4 py-5 lg:px-8">
              <div className="mx-auto max-w-3xl">
                {errorBanner ? (
                  <div className="mb-4 flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-xs text-red-500">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="flex-1">{errorBanner}</span>
                    <button
                      type="button"
                      onClick={() => setErrorBanner(null)}
                      className="font-mono text-[10px] underline"
                    >
                      Dismiss
                    </button>
                  </div>
                ) : null}

                {messages.length === 0 && steps.length === 0 ? (
                  <div className="py-12">
                    <div className="mb-3 inline-flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
                      <span>000</span>
                      <span>/</span>
                      <span>Dual-Loop Worker + Guardian</span>
                    </div>
                    <h1 className="text-xl font-semibold tracking-tight text-foreground">
                      What should ZeroZeroZero execute?
                    </h1>
                    <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted-foreground">
                      Type or dictate a task. Worker AI plans actions across Search, Browser, Comms, and MCP while Guardian AI audits every tool call before execution.
                    </p>

                    <div className="mt-6 space-y-2">
                      <div className="font-mono text-[10px] font-medium uppercase tracking-wider text-subtle-foreground">
                        Example tasks
                      </div>
                      <div className="divide-y divide-border rounded-lg border border-border bg-surface">
                        {STARTER_PROMPTS.map((example) => (
                          <button
                            key={example}
                            type="button"
                            onClick={() => setPrompt(example)}
                            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs text-foreground transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <span>{example}</span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              Use
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {messages.map((msg) => (
                      <article
                        key={msg.id}
                        className={
                          msg.role === "user"
                            ? "ml-auto max-w-[85%] rounded-lg border border-border bg-surface px-3.5 py-2.5 text-sm text-foreground"
                            : "border-l-2 border-border-strong pl-3.5 text-sm leading-relaxed text-foreground"
                        }
                      >
                        <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-subtle-foreground">
                          {msg.role === "user" ? "You" : "ZeroZeroZero"}
                        </div>
                        <div className="whitespace-pre-wrap break-words">
                          {msg.content}
                        </div>
                      </article>
                    ))}

                    <StepTimeline steps={steps} thoughts={thoughts} />

                    {pendingApproval ? (
                      <ApprovalCard
                        approval={pendingApproval}
                        submitting={submittingApproval}
                        onResolve={handleResolveApproval}
                      />
                    ) : null}

                    {taskStatus === "running" && !pendingApproval ? (
                      <div className="flex items-center gap-2 py-2 font-mono text-xs text-muted-foreground">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                        <span>Worker and Guardian active...</span>
                      </div>
                    ) : null}
                  </div>
                )}

                <div ref={feedEndRef} />
              </div>
            </div>

            {/* Prompt Input Bar */}
            <div className="shrink-0 border-t border-border bg-background px-4 py-3 lg:px-8">
              <div className="mx-auto max-w-3xl">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSubmit();
                  }}
                  className="flex items-end gap-2 rounded-lg border border-border bg-surface p-2 focus-within:border-border-strong"
                >
                  <textarea
                    rows={1}
                    value={prompt}
                    disabled={isBusy}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSubmit();
                      }
                    }}
                    placeholder={
                      isBusy
                        ? "Task in progress..."
                        : "Enter a task or press mic to dictate..."
                    }
                    className="max-h-40 min-h-[36px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-foreground placeholder:text-subtle-foreground focus:outline-none disabled:opacity-60"
                  />

                  <div className="flex items-center gap-1.5">
                    <VoiceInputButton
                      sttProvider={settings?.sttProvider ?? "browser"}
                      disabled={isBusy}
                      onTranscript={(transcript) =>
                        setPrompt((prev) =>
                          prev ? `${prev.trim()} ${transcript}` : transcript,
                        )
                      }
                      onError={(msg) => setErrorBanner(msg)}
                    />

                    {isBusy ? (
                      <button
                        type="button"
                        onClick={() => void handleCancelTask()}
                        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-red-500/50 bg-red-500/10 px-3 text-xs font-medium text-red-500 transition-colors hover:bg-red-500/15 focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        Stop
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!prompt.trim()}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-accent text-accent-foreground transition-opacity hover:opacity-90 active:opacity-80 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
                        aria-label="Run task"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </form>

                <div className="mt-1.5 flex items-center justify-between px-1 font-mono text-[10px] text-subtle-foreground">
                  <span>Enter to run, Shift+Enter for newline</span>
                  <span>
                    Status: {taskStatus}
                  </span>
                </div>
              </div>
            </div>
          </main>

          {/* Right Pane (Desktop split or Mobile full pane) */}
          <div
            className={`${
              mobilePane === "chat"
                ? showRightPane
                  ? "hidden lg:block lg:w-96 xl:w-[420px]"
                  : "hidden"
                : "block w-full lg:w-96 xl:w-[420px]"
            } h-full shrink-0 border-l border-border`}
          >
            <RightInspector
              activeTab={
                mobilePane === "browser" || mobilePane === "audit"
                  ? mobilePane
                  : inspectorTab
              }
              onChangeTab={(tab) => {
                setInspectorTab(tab);
                if (mobilePane !== "chat") {
                  setMobilePane(tab);
                }
              }}
              latestFrame={latestFrame}
              auditLogs={auditLogs}
              loadingAudit={loadingAudit}
              onRefreshAudit={() => void fetchAudit(activeSessionId)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
