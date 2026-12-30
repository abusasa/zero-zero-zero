import { NextResponse } from "next/server";
import { ApprovalResolutionSchema } from "@zzz/shared";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: taskId } = await context.params;
    const rawBody = await request.json().catch(() => null);
    const parsed = ApprovalResolutionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid approval resolution payload",
          details: parsed.error.flatten(),
        },
        { status: 400 },
      );
    }

    const rt = getRuntime();
    const orchestrator = rt.getOrchestrator();
    const resolved = await orchestrator.resolveApproval(taskId, parsed.data);

    if (!resolved) {
      return NextResponse.json(
        { error: "No pending approval matches this taskId and approvalId" },
        { status: 404 },
      );
    }

    return NextResponse.json({
      ok: true,
      taskId,
      approvalId: parsed.data.approvalId,
      action: parsed.data.action,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to resolve approval" },
      { status: 500 },
    );
  }
}
