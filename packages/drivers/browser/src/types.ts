import type { BrowserFrame } from "@zzz/shared";

export interface SnapshotElement {
  index: number;
  tag: string;
  role: string;
  name: string;
  type?: string;
  placeholder?: string;
  value?: string;
  href?: string;
  disabled?: boolean;
}

export interface PageSnapshot {
  url: string;
  title: string;
  elements: SnapshotElement[];
}

export interface NavigateOptions {
  waitUntil?: "load" | "domcontentloaded" | "networkidle";
  timeoutMs?: number;
}

export interface SnapshotOptions {
  maxElements?: number;
}

export interface TypeOptions {
  clearFirst?: boolean;
  pressEnter?: boolean;
}

export interface ExtractTextOptions {
  maxChars?: number;
}

export interface BrowserBackend {
  isAvailable(): Promise<boolean>;
  getCurrentUrl(): Promise<string>;
  getTitle(): Promise<string>;
  navigate(url: string, options?: NavigateOptions): Promise<{ url: string; title: string }>;
  snapshot(options?: SnapshotOptions): Promise<PageSnapshot>;
  click(index: number): Promise<{ url: string; title: string; element?: SnapshotElement }>;
  type(
    index: number,
    text: string,
    options?: TypeOptions,
  ): Promise<{ url: string; title: string; element?: SnapshotElement }>;
  submit(index?: number): Promise<{ url: string; title: string; element?: SnapshotElement }>;
  extractText(
    options?: ExtractTextOptions,
  ): Promise<{ url: string; title: string; text: string; truncated: boolean }>;
  captureFrame(highlightedElementIndex?: number): Promise<BrowserFrame | null>;
  dispose(): Promise<void>;
}

export interface SensitiveActionCheck {
  sensitive: boolean;
  reasons: string[];
}

const SENSITIVE_KEYWORD_RULES: Array<{ label: string; pattern: RegExp }> = [
  { label: "submit", pattern: /\b(submit|send|confirm|apply|place order)\b/i },
  { label: "delete", pattern: /\b(delete|remove|destroy|erase|deactivate|close account)\b/i },
  { label: "pay", pattern: /\b(pay|payment|purchase|buy|checkout|charge|donate|transfer)\b/i },
  { label: "login", pattern: /\b(log\s?in|sign\s?in|authenticate|authorize|sign\s?up|register)\b/i },
  { label: "publish", pattern: /\b(publish|post|broadcast|share publicly|deploy)\b/i },
];

export function detectSensitiveAction(
  element: SnapshotElement | undefined,
  toolName: string,
): SensitiveActionCheck {
  const reasons = new Set<string>();

  if (toolName === "browser_submit") {
    reasons.add("submit");
  }

  if (element) {
    if (element.type?.toLowerCase() === "submit") {
      reasons.add("submit");
    }
    const inspectText = [element.name, element.placeholder, element.href, element.value]
      .filter((part): part is string => typeof part === "string" && part.length > 0)
      .join(" ");

    for (const rule of SENSITIVE_KEYWORD_RULES) {
      if (rule.pattern.test(inspectText)) {
        reasons.add(rule.label);
      }
    }
  }

  const list = Array.from(reasons);
  return {
    sensitive: list.length > 0,
    reasons: list,
  };
}

export function isPasswordField(element: SnapshotElement | undefined): boolean {
  if (!element) return false;
  if (element.type?.toLowerCase() === "password") return true;
  const label = `${element.name} ${element.placeholder ?? ""}`.toLowerCase();
  return /\b(password|passcode|passphrase|secret|cvv|pin)\b/.test(label);
}

export function formatSnapshotElement(el: SnapshotElement): string {
  const parts: string[] = [];
  const descriptor = el.role || el.tag;
  parts.push(`[${el.index}] ${descriptor}`);

  if (el.name) {
    const cleanName = el.name.replace(/\s+/g, " ").replace(/"/g, "'").trim();
    parts.push(`"${cleanName}"`);
  }

  const meta: string[] = [];
  if (el.type && el.tag === "input") {
    meta.push(`type=${el.type}`);
  }
  if (el.placeholder && el.placeholder !== el.name) {
    meta.push(`placeholder="${el.placeholder.replace(/"/g, "'")}"`);
  }
  if (el.value && el.type?.toLowerCase() !== "password") {
    const trimmedVal = el.value.length > 40 ? `${el.value.slice(0, 40)}...` : el.value;
    meta.push(`value="${trimmedVal.replace(/"/g, "'")}"`);
  }
  if (el.disabled) {
    meta.push("disabled");
  }

  if (meta.length > 0) {
    parts.push(`(${meta.join(", ")})`);
  }

  if (el.href) {
    parts.push(`-> ${el.href}`);
  }

  return parts.join(" ");
}

export function formatSnapshotText(elements: SnapshotElement[]): string {
  if (elements.length === 0) {
    return "(no visible interactive elements)";
  }
  return elements.map(formatSnapshotElement).join("\n");
}

export function isHiddenStyleString(style: string | undefined): boolean {
  if (!style) return false;
  const normalized = style.toLowerCase().replace(/\s+/g, " ");
  if (/display\s*:\s*none\b/.test(normalized)) return true;
  if (/visibility\s*:\s*(hidden|collapse)\b/.test(normalized)) return true;
  if (/opacity\s*:\s*0(?:\.0+)?(?:\s*!important)?(?:\s*;|\s*$)/.test(normalized)) return true;
  if (/font-size\s*:\s*0(?:\.0+)?(?:px|em|rem|pt|%)?(?:\s*!important)?(?:\s*;|\s*$)/.test(normalized)) {
    return true;
  }
  if (/color\s*:\s*transparent\b/.test(normalized)) return true;
  return false;
}
