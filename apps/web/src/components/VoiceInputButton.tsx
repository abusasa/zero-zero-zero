"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface VoiceInputButtonProps {
  sttProvider: "browser" | "openai" | "custom";
  disabled?: boolean;
  onTranscript: (text: string) => void;
  onError?: (message: string) => void;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function VoiceInputButton({
  sttProvider,
  disabled,
  onTranscript,
  onError,
}: VoiceInputButtonProps) {
  const [mode, setMode] = useState<"idle" | "listening" | "recording" | "transcribing">("idle");
  const [elapsedSec, setElapsedSec] = useState(0);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setElapsedSec(0);
  }, []);

  useEffect(() => {
    return () => {
      stopTimer();
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    };
  }, [stopTimer]);

  const startTimer = useCallback(() => {
    stopTimer();
    setElapsedSec(0);
    timerRef.current = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  }, [stopTimer]);

  const startWhisperRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      onError?.("Microphone capture is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) {
          chunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = async () => {
        stopTimer();
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, {
          type: mimeType || "audio/webm",
        });
        chunksRef.current = [];

        if (blob.size === 0) {
          setMode("idle");
          return;
        }

        setMode("transcribing");
        try {
          const formData = new FormData();
          formData.append("audio", blob, "voice-input.webm");
          const res = await fetch("/api/stt", {
            method: "POST",
            body: formData,
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) {
            onError?.(data.error || "Voice transcription failed.");
          } else if (data.text) {
            onTranscript(data.text);
          }
        } catch (err) {
          onError?.(
            err instanceof Error ? err.message : "Failed to reach /api/stt",
          );
        } finally {
          setMode("idle");
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setMode("recording");
      startTimer();
    } catch {
      onError?.("Microphone access was denied.");
      setMode("idle");
    }
  }, [onError, onTranscript, startTimer, stopTimer]);

  const startBrowserDictation = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      void startWhisperRecording();
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = navigator.language || "en-US";

      recognition.onresult = (event) => {
        const parts: string[] = [];
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res?.isFinal && res[0]?.transcript) {
            parts.push(res[0].transcript.trim());
          }
        }
        if (parts.length > 0) {
          onTranscript(parts.join(" "));
        }
      };

      recognition.onerror = (event) => {
        stopTimer();
        setMode("idle");
        if (event.error === "not-allowed") {
          onError?.("Microphone permission denied.");
        } else if (event.error !== "no-speech" && event.error !== "aborted") {
          // Fall back to server Whisper recording if Web Speech fails
          void startWhisperRecording();
        }
      };

      recognition.onend = () => {
        stopTimer();
        setMode("idle");
      };

      recognitionRef.current = recognition;
      recognition.start();
      setMode("listening");
      startTimer();
    } catch {
      void startWhisperRecording();
    }
  }, [onError, onTranscript, startTimer, startWhisperRecording, stopTimer]);

  const handleToggle = () => {
    if (mode === "transcribing") return;

    if (mode === "listening") {
      recognitionRef.current?.stop();
      stopTimer();
      setMode("idle");
      return;
    }

    if (mode === "recording") {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    if (sttProvider === "browser" && getSpeechRecognitionCtor()) {
      startBrowserDictation();
    } else {
      void startWhisperRecording();
    }
  };

  const active = mode === "listening" || mode === "recording";

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={disabled || mode === "transcribing"}
      className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${
        active
          ? "border-red-500/60 bg-red-500/10 text-red-500 hover:bg-red-500/15"
          : "border-border bg-background text-muted-foreground hover:border-border-strong hover:text-foreground"
      }`}
      title={
        mode === "transcribing"
          ? "Transcribing audio..."
          : active
            ? "Stop voice input"
            : sttProvider === "browser"
              ? "Voice input (Web Speech / Whisper fallback)"
              : "Voice input (Whisper STT)"
      }
      aria-label={active ? "Stop voice input" : "Start voice input"}
    >
      {mode === "transcribing" ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span className="hidden font-mono sm:inline">STT...</span>
        </>
      ) : active ? (
        <>
          <Square className="h-3 w-3 fill-current" />
          <span className="font-mono text-[11px]">{elapsedSec}s</span>
        </>
      ) : (
        <Mic className="h-3.5 w-3.5" />
      )}
    </button>
  );
}
