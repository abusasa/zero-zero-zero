"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Edit3,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { ApprovalRequest, ApprovalResolution } from "@/lib/client-types";
import { riskBadgeStyle } from "./StepTimeline";

interface ApprovalCardProps {
  approval: ApprovalRequest;
  submitting: boolean;
  onResolve: (resolution: ApprovalResolution) => Promise<void>;
}

export function ApprovalCard({
  approval,
  submitting,
  onResolve,
}: ApprovalCardProps) {
  const [editMode, setEditMode] = useState<"fields" | "json">("fields");
  const [argsState, setArgsState] = useState<Record<string, unknown>>(
    approval.toolCall.args,
  );
  const [jsonDraft, setJsonDraft] = useState<string>(
    JSON.stringify(approval.toolCall.args, null, 2),
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [userNote, setUserNote] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setArgsState(approval.toolCall.args);
    setJsonDraft(JSON.stringify(approval.toolCall.args, null, 2));
    setJsonError(null);
    setUserNote("");
    setDirty(false);
  }, [approval.approvalId, approval.toolCall.args]);

  const handleFieldChange = (key: string, value: string, originalType: string) => {
    let coerced: unknown = value;
    if (originalType === "number") {
      const n = Number(value);
      coerced = Number.isNaN(n) ? value : n;
    } else if (originalType === "boolean") {
      coerced = value === "true";
    }
    const next = { ...argsState, [key]: coerced };
    setArgsState(next);
    setJsonDraft(JSON.stringify(next, null, 2));
    setJsonError(null);
    setDirty(true);
  };

  const handleJsonChange = (raw: string) => {
    setJsonDraft(raw);
    setDirty(true);
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        setArgsState(parsed as Record<string, unknown>);
        setJsonError(null);
      } else {
        setJsonError("Arguments must be a JSON object.");
      }
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const submitAction = async (action: "approve" | "edit" | "reject") => {
    if (action === "edit" && jsonError) return;
    await onResolve({
      approvalId: approval.approvalId,
      action,
      editedArgs: action === "edit" ? argsState : undefined,
      userNote: userNote.trim() ? userNote.trim() : undefined,
    });
  };

  const primitiveEntries = Object.entries(argsState).filter(
    ([, v]) =>
      typeof v === "string" ||
      typeof v === "number" ||
      typeof v === "boolean",
  );

  return (
    <section
      aria-label="Action approval required"
      className="my-4 rounded-lg border border-amber-500/50 bg-surface"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-500" />
          <span className="text-xs font-semibold tracking-tight text-foreground">
            Approval Required
          </span>
          <span className="font-mono text-xs text-muted-foreground">
            {approval.toolCall.toolName}
          </span>
          <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
            {approval.toolCall.driver}
          </span>
        </div>

        <span
          style={riskBadgeStyle(approval.verdict.riskLevel)}
          className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold"
        >
          RISK: {approval.verdict.riskLevel}
        </span>
      </div>

      {/* Guardian verdict & preview */}
      <div className="space-y-3 px-4 py-3 text-xs">
        <div className="text-muted-foreground">
          <span className="font-medium text-foreground">Guardian reason: </span>
          {approval.verdict.reason}
        </div>

        {approval.verdict.injectionDetected ? (
          <div
            style={riskBadgeStyle("HIGH")}
            className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Prompt injection pattern detected in context. Verify all fields carefully before approving.
            </span>
          </div>
        ) : null}

        {approval.preview ? (
          <div className="space-y-2 border-t border-border pt-3">
            <div className="font-mono text-[10px] font-medium uppercase tracking-wider text-subtle-foreground">
              Action Preview
            </div>
            <p className="text-xs font-medium text-foreground">
              {approval.preview.summary}
            </p>
            {approval.preview.targetUrl ? (
              <div className="font-mono text-[11px] text-muted-foreground">
                Target: {approval.preview.targetUrl}
              </div>
            ) : null}
            {Object.keys(approval.preview.details).length > 0 ? (
              <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-md border border-border bg-background p-2.5 sm:grid-cols-2">
                {Object.entries(approval.preview.details).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="font-mono text-[10px] uppercase text-subtle-foreground">
                      {k}
                    </dt>
                    <dd className="break-words font-mono text-[11px] text-foreground">
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {approval.preview.screenshotBase64 ? (
              <div className="overflow-hidden rounded-md border border-border bg-background">
                <img
                  src={`data:image/jpeg;base64,${approval.preview.screenshotBase64}`}
                  alt="Action target preview"
                  className="max-h-52 w-full object-contain"
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Editable Parameters */}
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-subtle-foreground">
              Parameters {dirty ? "(modified)" : ""}
            </span>
            <div className="inline-flex rounded-md border border-border bg-background p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setEditMode("fields")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                  editMode === "fields"
                    ? "bg-surface text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                Fields
              </button>
              <button
                type="button"
                onClick={() => setEditMode("json")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                  editMode === "json"
                    ? "bg-surface text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Code2 className="h-3 w-3" />
                JSON
              </button>
            </div>
          </div>

          {editMode === "fields" && primitiveEntries.length > 0 ? (
            <div className="space-y-2">
              {primitiveEntries.map(([key, val]) => {
                const strVal = String(val);
                const isMultiline = strVal.length > 80 || strVal.includes("\n");
                return (
                  <label key={key} className="block">
                    <span className="mb-1 block font-mono text-[11px] text-muted-foreground">
                      {key}
                    </span>
                    {isMultiline ? (
                      <textarea
                        rows={3}
                        value={strVal}
                        disabled={submitting}
                        onChange={(e) =>
                          handleFieldChange(key, e.target.value, typeof val)
                        }
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    ) : (
                      <input
                        type="text"
                        value={strVal}
                        disabled={submitting}
                        onChange={(e) =>
                          handleFieldChange(key, e.target.value, typeof val)
                        }
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
                      />
                    )}
                  </label>
                );
              })}
            </div>
          ) : (
            <div>
              <textarea
                rows={6}
                value={jsonDraft}
                disabled={submitting}
                onChange={(e) => handleJsonChange(e.target.value)}
                spellCheck={false}
                className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-xs text-foreground focus:border-border-strong focus:outline-none"
              />
              {jsonError ? (
                <p className="mt-1 font-mono text-[11px] text-red-500">
                  {jsonError}
                </p>
              ) : null}
            </div>
          )}
        </div>

        {/* Optional Note */}
        <div>
          <input
            type="text"
            value={userNote}
            disabled={submitting}
            onChange={(e) => setUserNote(e.target.value)}
            placeholder="Optional note for the Worker or audit log..."
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-subtle-foreground focus:border-border-strong focus:outline-none"
          />
        </div>
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-2.5">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void submitAction("reject")}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-red-500 transition-colors hover:border-red-500/50 hover:bg-red-500/10 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" />
          Reject
        </button>

        {dirty ? (
          <button
            type="button"
            disabled={submitting || Boolean(jsonError)}
            onClick={() => void submitAction("edit")}
            className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Save & Approve
          </button>
        ) : null}

        <button
          type="button"
          disabled={submitting}
          onClick={() => void submitAction("approve")}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground transition-opacity hover:opacity-90 active:opacity-80 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" />
          Approve
        </button>
      </div>
    </section>
  );
}
