import { NextResponse } from "next/server";
import { MCPServerConfigSchema } from "@zzz/shared";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rt = getRuntime();
    return NextResponse.json({
      servers: rt.db.listMCPServers(),
      presets: rt.getMCPPresetList(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list MCP servers" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.json().catch(() => null);
    const parsed = MCPServerConfigSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid MCP server configuration",
          details: parsed.error.flatten(),
        },
        { status: 400 },
      );
    }

    const rt = getRuntime();
    const server = rt.db.upsertMCPServer(parsed.data);
    const servers = rt.db.listMCPServers();
    await rt.syncMCPServers(servers);

    return NextResponse.json({ server, servers }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save MCP server" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const url = new URL(request.url);
    let id = url.searchParams.get("id");

    if (!id) {
      const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
      if (body && typeof body.id === "string") {
        id = body.id;
      }
    }

    if (!id || id.trim().length === 0) {
      return NextResponse.json(
        { error: "MCP server id is required" },
        { status: 400 },
      );
    }

    const rt = getRuntime();
    rt.db.deleteMCPServer(id.trim());
    const servers = rt.db.listMCPServers();
    await rt.syncMCPServers(servers);

    return NextResponse.json({ ok: true, id: id.trim(), servers });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete MCP server" },
      { status: 500 },
    );
  }
}
