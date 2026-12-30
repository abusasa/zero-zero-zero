"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type {
  DriverCategory,
  GuardianVerdict,
  RiskLevel,
  StepStatus,
  ToolExecutionResult,
} from "@/lib/client-types";

export interface TimelineStepItem {
  id: string;
  stepIndex: number;
  driver: DriverCategory;
  toolName: string;
  args: Record<string, unknown>;
  rationale?: string;
  status: StepStatus;
  verdict?: GuardianVerdict | null;
  result?: ToolExecutionResult | null;
  createdAt?: string;
}

interface StepTimelineProps {
  steps: TimelineStepItem[];
  thoughts?: Array<{ stepIndex: number; thought: string; timestamp: string }>;
}

export function riskBadgeStyle(risk: RiskLevel): React.CSSProperties {
  if (risk === "HIGH") {
    return {
      backgroundColor: "var(--risk-high-bg)",
      color: "var(--risk-high-fg)",
      borderColor: "var(--risk-high-border)",
    };
  }
  if (risk === "MEDIUM") {
    return {
      backgroundColor: "var(--risk-med-bg)",
      color: "var(--risk-med-fg)",
      borderColor: "var(--risk-med-border)",
    };
  }
  return {
    backgroundColor: "var(--risk-low-bg)",
    color: "var(--risk-low-fg)",
    borderColor: "var(--risk-low-border)",
  };
}

function StatusIcon({ status }: { status: StepStatus }) {
  switch (status) {
    case "running":
    case "auditing":
      return <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground" />;
    case "completed":
    case "approved":
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />;
    case "awaiting_approval":
      return <Clock className="h-3.5 w-3.5 text-amber-500" />;
    case "blocked":
    case "rejected":
    case "failed":
      return <XCircle className="h-3.5 w-3.5 text-red-500" />;
    default:
      return <Clock className="h-3.5 w-3.5 text-muted-foreground" />;
  }
}

export function StepTimeline({ steps, thoughts = [] }: StepTimelineProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (steps.length === 0 && thoughts.length === 0) {
    return null;
  }

  const toggle = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="my-3 border-l border-border pl-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Execution Timeline ({steps.length} {steps.length === 1 ? "step" : "steps"})
        </span>
      </div>

      <div className="divide-y divide-border rounded-md border border-border bg-surface">
        {steps.map((step) => {
          const isOpen = Boolean(expanded[step.id]);
          const matchingThought = thoughts.find(
            (t) => t.stepIndex === step.stepIndex,
          );

          return (
            <div key={step.id} className="px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggle(step.id)}
                  className="flex min-w-0 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <StatusIcon status={step.status} />
                  <span className="font-mono text-[11px] text-subtle-foreground">
                    #{String(step.stepIndex + 1).padStart(2, "0")}
                  </span>
                  <span className="font-mono font-medium text-foreground">
                    {step.toolName}
                  </span>
                  <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                    {step.driver}
                  </span>
                </button>

                <div className="flex flex-wrap items-center gap-1.5">
                  {step.verdict ? (
                    <>
                      <span
                        style={riskBadgeStyle(step.verdict.riskLevel)}
                        className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                      >
                        {step.verdict.riskLevel === "HIGH" ? (
                          <ShieldAlert className="h-3 w-3" />
                        ) : (
                          <ShieldCheck className="h-3 w-3" />
                        )}
                        {step.verdict.riskLevel}
                      </span>
                      <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {step.verdict.decision}
                      </span>
                    </>
                  ) : (
                    <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {step.status}
                    </span>
                  )}
                </div>
              </div>

              {matchingThought ? (
                <p className="mt-1.5 pl-6 text-[11px] text-muted-foreground">
                  Worker: {matchingThought.thought}
                </p>
              ) : step.rationale ? (
                <p className="mt-1.5 pl-6 text-[11px] text-muted-foreground">
                  Worker: {step.rationale}
                </p>
              ) : null}

              {step.verdict ? (
                <div className="mt-1.5 flex flex-wrap items-start gap-2 pl-6 text-[11px] text-muted-foreground">
                  <span>Guardian: {step.verdict.reason}</span>
                  {step.verdict.injectionDetected ? (
                    <span
                      style={riskBadgeStyle("HIGH")}
                      className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      Injection detected
                    </span>
                  ) : null}
                </div>
              ) : null}

              {step.result && !step.result.ok && step.result.error ? (
                <div className="mt-1.5 pl-6 font-mono text-[11px] text-red-500">
                  Error: {step.result.error}
                </div>
              ) : null}

              {isOpen ? (
                <div className="mt-2.5 space-y-2 border-t border-border pt-2.5 pl-6">
                  <div>
                    <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-subtle-foreground">
                      Arguments
                    </div>
                    <pre className="max-h-48 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-[11px] text-foreground">
                      {JSON.stringify(step.args, null, 2)}
                    </pre>
                  </div>

                  {step.result ? (
                    <div>
                      <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-subtle-foreground">
                        <span>Result ({step.result.durationMs}ms)</span>
                        {step.result.untrustedContent ? (
                          <span>Untrusted data wrapped</span>
                        ) : null}
                      </div>
                      <pre className="max-h-56 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-[11px] text-foreground">
                        {typeof step.result.output === "string"
                          ? step.result.output
                          : JSON.stringify(step.result.output, null, 2)}
                      </pre>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
