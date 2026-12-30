import net from "node:net";
import tls from "node:tls";
import { randomUUID } from "node:crypto";
import type { EmailMessage, EmailSendResult, EmailTransport, SmtpConfig } from "./types.js";

interface SmtpResponse {
  code: number;
  lines: string[];
  raw: string;
}

const DEFAULT_SMTP_TIMEOUT_MS = 15_000;

function sanitizeHeaderValue(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error("SMTP header value contains forbidden CR/LF or NUL characters");
  }
  return value.trim();
}

function encodeSmtpBody(body: string): string {
  const normalized = body.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  // RFC 5321 section 4.5.2 transparency: dot-stuff lines starting with "."
  const stuffed = lines.map((line) => (line.startsWith(".") ? `.${line}` : line));
  return stuffed.join("\r\n");
}

function extractDomain(email: string): string {
  const atIndex = email.lastIndexOf("@");
  if (atIndex === -1 || atIndex === email.length - 1) {
    return "localhost";
  }
  return email.slice(atIndex + 1).replace(/[^a-zA-Z0-9.-]/g, "") || "localhost";
}

function buildPlainTextMime(message: EmailMessage, messageId: string): string {
  const from = sanitizeHeaderValue(message.from);
  const toHeader = message.to.map(sanitizeHeaderValue).join(", ");
  const subject = sanitizeHeaderValue(message.subject);
  const headers: string[] = [
    `From: ${from}`,
    `To: ${toHeader}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
  ];
  if (message.replyTo) {
    headers.push(`Reply-To: ${sanitizeHeaderValue(message.replyTo)}`);
  }
  return `${headers.join("\r\n")}\r\n\r\n${encodeSmtpBody(message.body)}`;
}

class SmtpSocketSession {
  private socket: net.Socket | tls.TLSSocket;
  private buffer = "";
  private closed = false;
  private readonly timeoutMs: number;
  private pendingResolve: ((res: SmtpResponse) => void) | null = null;
  private pendingReject: ((err: Error) => void) | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private collectedLines: string[] = [];

  constructor(socket: net.Socket | tls.TLSSocket, timeoutMs: number) {
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    this.attachListeners(socket);
  }

  private readonly onData = (chunk: Buffer): void => {
    this.buffer += chunk.toString("utf8");
    this.processBuffer();
  };

  private readonly onError = (err: Error): void => {
    this.closed = true;
    this.rejectPending(err);
  };

  private readonly onClose = (): void => {
    this.closed = true;
    this.rejectPending(new Error("SMTP connection closed unexpectedly"));
  };

  private attachListeners(socket: net.Socket | tls.TLSSocket): void {
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
  }

  private detachListeners(socket: net.Socket | tls.TLSSocket): void {
    socket.off("data", this.onData);
    socket.off("error", this.onError);
    socket.off("close", this.onClose);
  }

  private processBuffer(): void {
    if (!this.pendingResolve) {
      return;
    }
    while (true) {
      const nlIndex = this.buffer.indexOf("\n");
      if (nlIndex === -1) {
        return;
      }
      const line = this.buffer.slice(0, nlIndex).replace(/\r$/, "");
      this.buffer = this.buffer.slice(nlIndex + 1);
      if (line.length === 0) {
        continue;
      }
      this.collectedLines.push(line);

      const match = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!match) {
        const raw = this.collectedLines.join("\n");
        this.collectedLines = [];
        this.rejectPending(new Error(`Malformed SMTP response: ${raw}`));
        return;
      }
      const code = Number(match[1]);
      const separator = match[2];
      if (separator === " ") {
        const lines = this.collectedLines;
        this.collectedLines = [];
        this.resolvePending({
          code,
          lines,
          raw: lines.join("\n"),
        });
        return;
      }
    }
  }

  private clearPendingTimer(): void {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  private resolvePending(response: SmtpResponse): void {
    this.clearPendingTimer();
    const resolve = this.pendingResolve;
    this.pendingResolve = null;
    this.pendingReject = null;
    resolve?.(response);
  }

  private rejectPending(error: Error): void {
    this.clearPendingTimer();
    const reject = this.pendingReject;
    this.pendingResolve = null;
    this.pendingReject = null;
    reject?.(error);
  }

  readResponse(): Promise<SmtpResponse> {
    if (this.closed) {
      return Promise.reject(new Error("SMTP socket is closed"));
    }
    return new Promise<SmtpResponse>((resolve, reject) => {
      this.pendingResolve = resolve;
      this.pendingReject = reject;
      this.pendingTimer = setTimeout(() => {
        this.rejectPending(new Error(`SMTP response timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      this.processBuffer();
    });
  }

  async sendCommand(command: string, expectedCodes: number[]): Promise<SmtpResponse> {
    await this.writeRaw(`${command}\r\n`);
    const response = await this.readResponse();
    if (!expectedCodes.includes(response.code)) {
      throw new Error(`SMTP error (${response.code}): ${response.raw}`);
    }
    return response;
  }

  writeRaw(data: string): Promise<void> {
    if (this.closed) {
      return Promise.reject(new Error("SMTP socket is closed"));
    }
    return new Promise<void>((resolve, reject) => {
      this.socket.write(data, "utf8", (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async upgradeToTls(host: string, rejectUnauthorized: boolean): Promise<void> {
    const rawSocket = this.socket;
    this.detachListeners(rawSocket);
    this.buffer = "";
    this.collectedLines = [];

    const tlsSocket = await new Promise<tls.TLSSocket>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`SMTP STARTTLS handshake timed out after ${this.timeoutMs}ms`));
        }
      }, this.timeoutMs);

      const upgraded = tls.connect(
        {
          socket: rawSocket,
          servername: net.isIP(host) ? undefined : host,
          rejectUnauthorized,
        },
        () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(upgraded);
          }
        },
      );

      upgraded.once("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
    });

    this.socket = tlsSocket;
    this.attachListeners(tlsSocket);
  }

  destroy(): void {
    this.closed = true;
    this.clearPendingTimer();
    this.detachListeners(this.socket);
    if (!this.socket.destroyed) {
      this.socket.destroy();
    }
  }
}

export class NodeSmtpTransport implements EmailTransport {
  private readonly config: SmtpConfig;
  private readonly timeoutMs: number;

  constructor(config: SmtpConfig, timeoutMs = DEFAULT_SMTP_TIMEOUT_MS) {
    this.config = config;
    this.timeoutMs = timeoutMs;
  }

  async sendMail(message: EmailMessage, signal?: AbortSignal): Promise<EmailSendResult> {
    const host = this.config.host?.trim();
    if (!host) {
      throw new Error("SMTP host is not configured");
    }
    const port = this.config.port ?? 587;
    const implicitTls = this.config.secure ?? port === 465;
    const rejectUnauthorized = this.config.rejectUnauthorized ?? true;
    const ehloDomain = this.config.ehloDomain?.trim() || "localhost";

    if (signal?.aborted) {
      throw new Error("SMTP send aborted");
    }

    const socket = await this.connectSocket(host, port, implicitTls, rejectUnauthorized);
    const session = new SmtpSocketSession(socket, this.timeoutMs);

    const onAbort = (): void => {
      session.destroy();
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const greeting = await session.readResponse();
      if (greeting.code !== 220) {
        throw new Error(`Unexpected SMTP greeting (${greeting.code}): ${greeting.raw}`);
      }

      let ehlo = await session.sendCommand(`EHLO ${ehloDomain}`, [250]);
      const supportsStartTls = ehlo.lines.some((line) => /\bSTARTTLS\b/i.test(line));

      if (!implicitTls && supportsStartTls) {
        await session.sendCommand("STARTTLS", [220]);
        await session.upgradeToTls(host, rejectUnauthorized);
        ehlo = await session.sendCommand(`EHLO ${ehloDomain}`, [250]);
      } else if (!implicitTls && this.config.requireTls) {
        throw new Error("SMTP server does not advertise STARTTLS and requireTls is enabled");
      }

      if (this.config.user && this.config.pass) {
        await this.authenticate(session, ehlo.lines, this.config.user, this.config.pass);
      }

      const envelopeFrom = sanitizeHeaderValue(message.from);
      await session.sendCommand(`MAIL FROM:<${envelopeFrom}>`, [250]);

      const accepted: string[] = [];
      for (const recipient of message.to) {
        const cleanRecipient = sanitizeHeaderValue(recipient);
        await session.sendCommand(`RCPT TO:<${cleanRecipient}>`, [250, 251]);
        accepted.push(cleanRecipient);
      }

      await session.sendCommand("DATA", [354]);
      const messageId = `<${randomUUID()}@${extractDomain(envelopeFrom)}>`;
      const mimeBody = buildPlainTextMime(message, messageId);
      await session.writeRaw(`${mimeBody}\r\n.\r\n`);
      const dataResult = await session.readResponse();
      if (dataResult.code !== 250) {
        throw new Error(`SMTP DATA rejected (${dataResult.code}): ${dataResult.raw}`);
      }

      try {
        await session.sendCommand("QUIT", [221]);
      } catch {
        // Ignore QUIT errors after message acceptance
      }

      return {
        messageId,
        accepted,
        response: dataResult.raw,
      };
    } finally {
      signal?.removeEventListener("abort", onAbort);
      session.destroy();
    }
  }

  private async authenticate(
    session: SmtpSocketSession,
    ehloLines: string[],
    user: string,
    pass: string,
  ): Promise<void> {
    const authLine = ehloLines.find((line) => /\bAUTH\b/i.test(line)) ?? "";
    const supportsPlain = /\bPLAIN\b/i.test(authLine);
    const supportsLogin = /\bLOGIN\b/i.test(authLine);

    if (supportsPlain || !supportsLogin) {
      const token = Buffer.from(`\u0000${user}\u0000${pass}`, "utf8").toString("base64");
      try {
        await session.sendCommand(`AUTH PLAIN ${token}`, [235]);
        return;
      } catch (err) {
        if (!supportsLogin) {
          throw new Error(
            err instanceof Error ? `SMTP AUTH failed: ${err.message}` : "SMTP AUTH failed",
          );
        }
      }
    }

    await session.sendCommand("AUTH LOGIN", [334]);
    await session.sendCommand(Buffer.from(user, "utf8").toString("base64"), [334]);
    await session.sendCommand(Buffer.from(pass, "utf8").toString("base64"), [235]);
  }

  private connectSocket(
    host: string,
    port: number,
    implicitTls: boolean,
    rejectUnauthorized: boolean,
  ): Promise<net.Socket | tls.TLSSocket> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(new Error(`SMTP connection to ${host}:${port} timed out after ${this.timeoutMs}ms`));
        }
      }, this.timeoutMs);

      const onConnect = (): void => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(socket);
        }
      };

      const socket: net.Socket | tls.TLSSocket = implicitTls
        ? tls.connect(
            {
              host,
              port,
              servername: net.isIP(host) ? undefined : host,
              rejectUnauthorized,
            },
            onConnect,
          )
        : net.createConnection({ host, port }, onConnect);

      socket.once("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }
}
