import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type {
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
  McpTransport,
} from "./types.js";

export interface StdioMcpTransportOptions {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  requestTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

interface PendingRpcCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 1_500;
const MAX_STDERR_CHARS = 4_096;

export class StdioMcpTransport implements McpTransport {
  private readonly options: StdioMcpTransportOptions;
  private readonly requestTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private stdoutBuffer = "";
  private stderrTail = "";
  private disposed = false;
  private readonly pending = new Map<number | string, PendingRpcCall>();

  constructor(options: StdioMcpTransportOptions) {
    this.options = options;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  }

  isConnected(): boolean {
    return this.child !== null && this.child.exitCode === null && !this.child.killed && !this.disposed;
  }

  async connect(signal?: AbortSignal): Promise<void> {
    if (this.disposed) {
      throw new Error("MCP stdio transport has been disposed");
    }
    if (this.isConnected()) {
      return;
    }
    if (!this.options.command.trim()) {
      throw new Error("MCP stdio command is required");
    }
    if (signal?.aborted) {
      throw new Error("MCP stdio connect aborted");
    }

    await new Promise<void>((resolve, reject) => {
      const mergedEnv: NodeJS.ProcessEnv = {
        ...process.env,
        ...(this.options.env ?? {}),
      };

      const child = spawn(this.options.command, this.options.args ?? [], {
        stdio: ["pipe", "pipe", "pipe"],
        env: mergedEnv,
        cwd: this.options.cwd,
      });

      this.child = child;
      this.stdoutBuffer = "";
      this.stderrTail = "";

      let settled = false;

      const onSpawn = (): void => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const onSpawnError = (err: Error): void => {
        this.child = null;
        if (!settled) {
          settled = true;
          reject(new Error(`Failed to spawn MCP command "${this.options.command}": ${err.message}`));
        } else {
          this.rejectAllPending(new Error(`MCP process error: ${err.message}`));
        }
      };

      child.once("spawn", onSpawn);
      child.on("error", onSpawnError);

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        this.handleStdoutChunk(chunk);
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        this.stderrTail = (this.stderrTail + chunk).slice(-MAX_STDERR_CHARS);
      });

      child.once("exit", (code, sig) => {
        this.child = null;
        const details = this.stderrTail.trim() ? ` (${this.stderrTail.trim()})` : "";
        const err = new Error(
          `MCP stdio process exited with code=${String(code)} signal=${String(sig)}${details}`,
        );
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.rejectAllPending(err);
      });
    });
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk;
    while (true) {
      const nlIndex = this.stdoutBuffer.indexOf("\n");
      if (nlIndex === -1) {
        return;
      }
      const rawLine = this.stdoutBuffer.slice(0, nlIndex).replace(/\r$/, "").trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(nlIndex + 1);
      if (!rawLine) {
        continue;
      }

      let parsed: JsonRpcResponse;
      try {
        parsed = JSON.parse(rawLine) as JsonRpcResponse;
      } catch {
        // Ignore non-JSON diagnostic lines written to stdout by noisy servers
        continue;
      }

      if (parsed.id === undefined || parsed.id === null) {
        // Server notification; no pending request to resolve
        continue;
      }

      const entry = this.pending.get(parsed.id);
      if (!entry) {
        continue;
      }
      this.clearPendingEntry(parsed.id, entry);

      if (parsed.error) {
        entry.reject(
          new Error(`MCP JSON-RPC error (${parsed.error.code}): ${parsed.error.message}`),
        );
      } else {
        entry.resolve(parsed.result);
      }
    }
  }

  private clearPendingEntry(id: number | string, entry: PendingRpcCall): void {
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
  }

  private rejectAllPending(error: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      this.clearPendingEntry(id, entry);
      entry.reject(error);
    }
  }

  async request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (!this.isConnected() || !this.child) {
      throw new Error("MCP stdio transport is not connected");
    }
    if (signal?.aborted) {
      throw new Error(`MCP request "${method}" aborted`);
    }

    const id = this.nextId++;
    const payload: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const entry = this.pending.get(id);
        if (entry) {
          this.clearPendingEntry(id, entry);
          reject(new Error(`MCP stdio request "${method}" timed out after ${this.requestTimeoutMs}ms`));
        }
      }, this.requestTimeoutMs);

      const onAbort = (): void => {
        const entry = this.pending.get(id);
        if (entry) {
          this.clearPendingEntry(id, entry);
          reject(new Error(`MCP stdio request "${method}" aborted`));
        }
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        onAbort,
        signal,
      });

      const line = `${JSON.stringify(payload)}\n`;
      this.child?.stdin.write(line, "utf8", (err) => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            this.clearPendingEntry(id, entry);
            reject(new Error(`Failed writing MCP stdio request: ${err.message}`));
          }
        }
      });
    });
  }

  async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    if (!this.isConnected() || !this.child) {
      throw new Error("MCP stdio transport is not connected");
    }
    const payload: JsonRpcNotification = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    };
    await new Promise<void>((resolve, reject) => {
      this.child?.stdin.write(`${JSON.stringify(payload)}\n`, "utf8", (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.rejectAllPending(new Error("MCP stdio transport disposed"));

    const child = this.child;
    this.child = null;
    if (!child) {
      return;
    }

    try {
      child.stdin.end();
    } catch {
      // Ignore already closed stdin
    }

    if (child.exitCode !== null || child.killed) {
      return;
    }

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = (): void => {
        if (!finished) {
          finished = true;
          clearTimeout(killTimer);
          resolve();
        }
      };

      child.once("exit", done);
      child.once("close", done);

      try {
        child.kill("SIGTERM");
      } catch {
        done();
        return;
      }

      const killTimer = setTimeout(() => {
        try {
          if (child.exitCode === null) {
            child.kill("SIGKILL");
          }
        } catch {
          // Process already exited
        }
        done();
      }, this.shutdownTimeoutMs);
    });
  }
}
