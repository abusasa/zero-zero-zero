import { NextResponse } from "next/server";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rt = getRuntime();
    let dbOk = false;
    try {
      rt.db.getSettings();
      dbOk = true;
    } catch {
      dbOk = false;
    }

    const drivers = await rt.getDriverHealth();

    return NextResponse.json({
      ok: dbOk,
      timestamp: new Date().toISOString(),
      db: {
        ok: dbOk,
      },
      drivers,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        timestamp: new Date().toISOString(),
        error: err instanceof Error ? err.message : "Health check failed",
      },
      { status: 500 },
    );
  }
}
