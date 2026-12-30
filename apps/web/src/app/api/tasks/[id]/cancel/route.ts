import { NextResponse } from "next/server";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: taskId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { reason?: unknown };
    const reason =
      typeof body.reason === "string" && body.reason.trim().length > 0
        ? body.reason.trim()
        : "Cancelled by user";

    const rt = getRuntime();
    const orchestrator = rt.getOrchestrator();
    const cancelled = await orchestrator.cancelTask(taskId, reason);

    if (!cancelled) {
      return NextResponse.json(
        { error: "Task is not currently running" },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: true, taskId });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to cancel task" },
      { status: 500 },
    );
  }
}
