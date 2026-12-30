"use client";

import Link from "next/link";
import {
  Globe,
  MessageSquare,
  Moon,
  Plus,
  Plug,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type {
  DriverCategory,
  HealthResponse,
  SessionRecord,
  TaskStatus,
} from "@/lib/client-types";
import { useTheme } from "./ThemeProvider";

interface SidebarProps {
  sessions: SessionRecord[];
  activeSessionId: string | null;
  loadingSessions: boolean;
  health: HealthResponse | null;
  onSelectSession: (id: string) => void;
  onNewTask: () => void;
  onDeleteSession: (id: string) => void;
  onCloseMobile?: () => void;
}

const DRIVER_META: Array<{
  category: DriverCategory;
  label: string;
  icon: typeof Search;
}> = [
  { category: "search", label: "Search", icon: Search },
  { category: "browser", label: "Browser", icon: Globe },
  { category: "messaging", label: "Comms", icon: MessageSquare },
  { category: "mcp", label: "MCP", icon: Plug },
];

function statusDotClass(status: TaskStatus): string {
  switch (status) {
    case "running":
      return "bg-emerald-500";
    case "awaiting_approval":
      return "bg-amber-500";
    case "failed":
      return "bg-red-500";
    case "completed":
      return "bg-muted-foreground";
    default:
      return "bg-border-strong";
  }
}

export function Sidebar({
  sessions,
  activeSessionId,
  loadingSessions,
  health,
  onSelectSession,
  onNewTask,
  onDeleteSession,
  onCloseMobile,
}: SidebarProps) {
  const { theme, toggleTheme } = useTheme();

  return (
    <aside className="flex h-full w-full flex-col bg-surface text-foreground">
      {/* Brand header: 3-Zero concept */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-7 items-center gap-1 rounded-md border border-border-strong bg-background px-2 font-mono text-xs font-semibold tracking-widest text-foreground"
            aria-label="ZeroZeroZero"
          >
            <span>0</span>
            <span className="text-muted-foreground">0</span>
            <span>0</span>
          </div>
          <div className="leading-tight">
            <div className="text-xs font-semibold tracking-tight text-foreground">
              ZeroZeroZero
            </div>
            <div className="font-mono text-[10px] text-muted-foreground">
              Input / Guard / Action
            </div>
          </div>
        </div>
        {onCloseMobile ? (
          <button
            type="button"
            onClick={onCloseMobile}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted-foreground hover:border-border hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {/* Primary action */}
      <div className="border-b border-border p-3">
        <button
          type="button"
          onClick={() => {
            onNewTask();
            onCloseMobile?.();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-3 py-2 text-xs font-medium text-accent-foreground transition-opacity hover:opacity-90 active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Plus className="h-3.5 w-3.5" />
          New Task
        </button>
      </div>

      {/* Session history */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5">
        <div className="mb-1.5 flex items-center justify-between px-2">
          <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Sessions
          </span>
          <span className="font-mono text-[10px] text-subtle-foreground">
            {sessions.length}
          </span>
        </div>

        {loadingSessions ? (
          <div className="space-y-1.5 px-2 py-1">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-8 animate-pulse rounded-md bg-border/60"
              />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="px-2 py-6 text-xs text-muted-foreground">
            No sessions yet. Enter a prompt to start a task.
          </div>
        ) : (
          <ul className="space-y-0.5">
            {sessions.map((session) => {
              const active = session.id === activeSessionId;
              return (
                <li key={session.id} className="group flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(session.id);
                      onCloseMobile?.();
                    }}
                    className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                      active
                        ? "bg-background font-medium text-foreground ring-1 ring-border"
                        : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(session.status)}`}
                      title={session.status}
                    />
                    <span className="truncate">{session.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSession(session.id);
                    }}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-subtle-foreground opacity-0 transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent group-hover:opacity-100"
                    title="Delete session"
                    aria-label={`Delete session ${session.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Live Driver Health */}
      <div className="border-t border-border px-3 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Drivers
          </span>
          <span className="font-mono text-[10px] text-subtle-foreground">
            {health ? (health.db.ok ? "DB OK" : "DB ERR") : "..."}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {DRIVER_META.map(({ category, label, icon: Icon }) => {
            const info = health?.drivers?.[category];
            const available = Boolean(info?.available);
            const toolCount = info?.toolCount ?? 0;
            return (
              <div
                key={category}
                title={
                  info?.error
                    ? `${label}: ${info.error}`
                    : `${label}: ${available ? "ready" : "offline"} (${toolCount} tools)`
                }
                className="flex items-center justify-between rounded-md border border-border bg-background px-2 py-1.5 text-[11px]"
              >
                <span className="flex items-center gap-1.5 truncate text-foreground">
                  <Icon className="h-3 w-3 shrink-0 text-muted-foreground" />
                  <span className="truncate">{label}</span>
                </span>
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    !health
                      ? "bg-border-strong"
                      : available
                        ? "bg-emerald-500"
                        : "bg-red-500"
                  }`}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Footer: Settings + Theme toggle */}
      <div className="flex items-center justify-between border-t border-border px-3 py-2.5">
        <Link
          href="/settings"
          onClick={onCloseMobile}
          className="inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Settings className="h-3.5 w-3.5" />
          Settings
        </Link>
        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
          title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          aria-label="Toggle color theme"
        >
          {theme === "dark" ? (
            <Sun className="h-3.5 w-3.5" />
          ) : (
            <Moon className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </aside>
  );
}
