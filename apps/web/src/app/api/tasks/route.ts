import { NextResponse } from "next/server";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as {
      prompt?: unknown;
      sessionId?: unknown;
    } | null;

    if (!body || typeof body.prompt !== "string" || body.prompt.trim().length === 0) {
      return NextResponse.json(
        { error: "prompt is required and must be a non-empty string" },
        { status: 400 },
      );
    }

    const prompt = body.prompt.trim();
    const sessionId =
      typeof body.sessionId === "string" && body.sessionId.trim().length > 0
        ? body.sessionId.trim()
        : undefined;

    const rt = getRuntime();
    const orchestrator = rt.getOrchestrator();
    const result = await orchestrator.startTask({ prompt, sessionId });

    return NextResponse.json(
      {
        taskId: result.taskId,
        sessionId: result.sessionId,
      },
      { status: 201 },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to start task" },
      { status: 500 },
    );
  }
}
