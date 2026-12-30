import { isIP } from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
]);

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIPv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (isIP(mapped) === 4) {
      return isPrivateIPv4(mapped);
    }
  }
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true;
  if (
    ip.startsWith("fe8") ||
    ip.startsWith("fe9") ||
    ip.startsWith("fea") ||
    ip.startsWith("feb")
  ) {
    return true;
  }
  return false;
}

export function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    return true;
  }

  const ipType = isIP(host);
  if (ipType === 4) return isPrivateIPv4(host);
  if (ipType === 6) return isPrivateIPv6(host);

  return false;
}

export function assertSafePublicUrl(
  rawUrl: string,
  options?: { allowDomains?: string[]; blockDomains?: string[] },
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Disallowed URL protocol: ${parsed.protocol}`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(hostname)) {
    throw new Error(`Blocked private or loopback host: ${hostname}`);
  }

  const blocked = options?.blockDomains ?? [];
  for (const domain of blocked) {
    const normalized = domain.trim().toLowerCase();
    if (!normalized) continue;
    if (hostname === normalized || hostname.endsWith(`.${normalized}`)) {
      throw new Error(`Host is in blocked domains list: ${hostname}`);
    }
  }

  const allowed = options?.allowDomains ?? [];
  if (allowed.length > 0) {
    const isAllowed = allowed.some((domain) => {
      const normalized = domain.trim().toLowerCase();
      return normalized.length > 0 && (hostname === normalized || hostname.endsWith(`.${normalized}`));
    });
    if (!isAllowed) {
      throw new Error(`Host is not in allowed domains list: ${hostname}`);
    }
  }

  return parsed;
}

export function wrapUntrustedData(
  source: string,
  content: string,
  maxChars = 16000,
): string {
  const safeSource = source.replace(/["<>]/g, "").slice(0, 200);
  const escaped = content
    .replace(/<\/untrusted_data>/gi, "[/untrusted_data]")
    .replace(/<untrusted_data/gi, "[untrusted_data");
  const truncated =
    escaped.length > maxChars
      ? `${escaped.slice(0, maxChars)}\n...[truncated ${escaped.length - maxChars} chars]`
      : escaped;
  return `<untrusted_data source="${safeSource}">\n${truncated}\n</untrusted_data>`;
}
