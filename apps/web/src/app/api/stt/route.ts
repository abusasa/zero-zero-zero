import { NextResponse } from "next/server";
import { getRuntime } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB Whisper limit

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const audio = formData.get("audio") ?? formData.get("file");

    if (!audio || !(audio instanceof Blob)) {
      return NextResponse.json(
        { error: "Missing audio file in multipart form data (field: audio)" },
        { status: 400 },
      );
    }

    if (audio.size === 0) {
      return NextResponse.json(
        { error: "Audio recording is empty" },
        { status: 400 },
      );
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: "Audio file exceeds 25 MB limit" },
        { status: 413 },
      );
    }

    const { db } = getRuntime();
    const settings = db.getSettings();
    const apiKey = db.getSecret("STT_API_KEY") ?? db.getSecret("OPENAI_API_KEY");

    if (settings.sttProvider !== "custom" && !apiKey) {
      return NextResponse.json(
        {
          error:
            "Whisper STT requires STT_API_KEY or OPENAI_API_KEY in Settings, or switch to a local custom STT endpoint.",
        },
        { status: 400 },
      );
    }

    const baseUrl = (settings.sttBaseUrl || "https://api.openai.com/v1").replace(
      /\/+$/,
      "",
    );
    const endpoint = baseUrl.endsWith("/audio/transcriptions")
      ? baseUrl
      : `${baseUrl}/audio/transcriptions`;

    const filename =
      audio instanceof File && audio.name ? audio.name : "recording.webm";

    const upstreamForm = new FormData();
    upstreamForm.append("file", audio, filename);
    upstreamForm.append("model", settings.sttModel || "whisper-1");
    upstreamForm.append("response_format", "json");

    const language = formData.get("language");
    if (typeof language === "string" && language.trim().length > 0) {
      upstreamForm.append("language", language.trim());
    }

    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: upstreamForm,
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        return NextResponse.json(
          {
            error: `STT provider returned HTTP ${response.status}${
              errorText ? `: ${errorText.slice(0, 200)}` : ""
            }`,
          },
          { status: 502 },
        );
      }

      const data = (await response.json()) as { text?: unknown };
      const text = typeof data.text === "string" ? data.text.trim() : "";
      return NextResponse.json({ text });
    } finally {
      clearTimeout(timeout);
    }
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "STT transcription timed out"
        : err instanceof Error
          ? err.message
          : "STT transcription failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
