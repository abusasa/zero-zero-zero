import { NextResponse } from "next/server";
import { SecretKeyNameSchema, type AppSettings } from "@zzz/shared";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { db } = getRuntime();
    return NextResponse.json({
      settings: db.getSettings(),
      configuredSecrets: db.listConfiguredSecretKeys(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load settings" },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as {
      settings?: Partial<AppSettings>;
      secrets?: Record<string, unknown>;
      deleteSecrets?: unknown[];
    } | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON payload" },
        { status: 400 },
      );
    }

    const rt = getRuntime();
    const { db } = rt;

    let updatedSettings = db.getSettings();
    if (body.settings && typeof body.settings === "object") {
      updatedSettings = db.saveSettings(body.settings);
    }

    if (Array.isArray(body.deleteSecrets)) {
      for (const rawKey of body.deleteSecrets) {
        const parsedKey = SecretKeyNameSchema.safeParse(rawKey);
        if (parsedKey.success) {
          db.deleteSecret(parsedKey.data);
        }
      }
    }

    if (body.secrets && typeof body.secrets === "object") {
      for (const [rawKey, rawValue] of Object.entries(body.secrets)) {
        const parsedKey = SecretKeyNameSchema.safeParse(rawKey);
        if (!parsedKey.success) {
          return NextResponse.json(
            { error: `Unknown secret key: ${rawKey}` },
            { status: 400 },
          );
        }
        if (typeof rawValue === "string" && rawValue.trim().length > 0) {
          db.setSecret(parsedKey.data, rawValue.trim());
        }
      }
    }

    await rt.reloadDrivers();

    return NextResponse.json({
      settings: updatedSettings,
      configuredSecrets: db.listConfiguredSecretKeys(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save settings" },
      { status: 400 },
    );
  }
}
