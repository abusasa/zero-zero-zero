import type { SSEEvent } from "@zzz/shared";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEARTBEAT_INTERVAL_MS = 15_000;

function formatSSE(event: SSEEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: taskId } = await context.params;
  const rt = getRuntime();
  const orchestrator = rt.getOrchestrator();
  const encoder = new TextEncoder();

  let unsubscribe: (() => void) | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      const send = (event: SSEEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(formatSSE(event)));
        } catch {
          cleanup();
        }
      };

      // Initial heartbeat so client receives immediate headers & open event
      send({ type: "heartbeat", timestamp: new Date().toISOString() });

      // Replay buffered events if the task emitted before the client connected
      const buffered = orchestrator.getBufferedEvents?.(taskId) ?? [];
      for (const evt of buffered) {
        send(evt);
        if (
          evt.type === "task_completed" ||
          evt.type === "task_failed" ||
          evt.type === "task_cancelled"
        ) {
          cleanup();
          return;
        }
      }

      unsubscribe = orchestrator.subscribe(taskId, (event) => {
        send(event);
        if (
          event.type === "task_completed" ||
          event.type === "task_failed" ||
          event.type === "task_cancelled"
        ) {
          cleanup();
        }
      });

      heartbeatTimer = setInterval(() => {
        send({ type: "heartbeat", timestamp: new Date().toISOString() });
      }, HEARTBEAT_INTERVAL_MS);

      request.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
