import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SIDECAR_SCRIPT = path.resolve(__dirname, "sidecar.mjs");
export const DEMO_MCP_SERVER_SCRIPT = path.resolve(__dirname, "demo-mcp-server.mjs");

export type SidecarRecord = Record<string, unknown>;
export type EventCallback = (record: SidecarRecord) => void;

export interface WireLogEntry {
  ts: number;
  direction: "tx" | "rx";
  record: SidecarRecord;
}

export interface AuditEntry {
  id: string;
  ts: number;
  name: string;
  input: string;
  content?: string;
  usage?: Record<string, number>;
  error?: string;
}

interface PendingRequest {
  resolve: (data: SidecarRecord) => void;
  reject: (err: Error) => void;
  onEvent?: EventCallback;
  timer?: ReturnType<typeof setTimeout>;
}

const PROTOCOL = 1;
const MAX_STDERR_LINES = 200;
const MAX_WIRE_LOGS = 120;
const MAX_AUDIT_ENTRIES = 100;

export function splitFrontmatter(text: string): { frontmatter: string; body: string } {
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---", 4);
    if (end !== -1) {
      return {
        frontmatter: text.slice(4, end),
        body: text.slice(end + 4).replace(/^\n+/, ""),
      };
    }
  }
  return { frontmatter: "", body: text };
}

export function buildInstructions(
  instructions?: string | string[] | null,
  skillMarkdown?: string | null,
): string | undefined {
  const base = Array.isArray(instructions)
    ? instructions.join("\n")
    : (instructions ?? undefined);
  const trimmedBase = base?.trim() ? base.trim() : undefined;
  if (!skillMarkdown?.trim()) return trimmedBase;
  const { body } = splitFrontmatter(skillMarkdown);
  const trimmedSkill = body.trim();
  if (!trimmedSkill) return trimmedBase;
  return trimmedBase ? `${trimmedBase}\n\n${trimmedSkill}` : trimmedSkill;
}

export function totalUsage(messages: unknown[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const usage = (m as Record<string, unknown>).usage;
    if (!usage || typeof usage !== "object") continue;
    for (const [k, v] of Object.entries(usage as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        totals[k] = (totals[k] ?? 0) + v;
      }
    }
  }
  return totals;
}

export function sanitizeAuditName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+|[._]+$/g, "");
  return cleaned || "run";
}

function redactForWireLog(record: SidecarRecord): SidecarRecord {
  const clone: SidecarRecord = { ...record };
  if (clone.provider && typeof clone.provider === "object") {
    const p = { ...(clone.provider as Record<string, unknown>) };
    if ("apiKey" in p && p.apiKey) {
      p.apiKey = "***redacted***";
    }
    clone.provider = p;
  }
  return clone;
}

export class SidecarManager {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private startPromise: Promise<void> | null = null;
  private pending = new Map<string, PendingRequest>();
  private timedOutIds = new Set<string>();
  private nextId = 0;
  private stdoutBuf = "";
  private stderrLines: string[] = [];
  private wireLogs: WireLogEntry[] = [];
  private auditEntries: AuditEntry[] = [];
  private nodeVersion: string | null = null;
  private protocolVersion: number | null = null;
  private exitCode: number | null = null;
  private lastError: string | null = null;
  private activeRequestId: string | null = null;

  public getStatus() {
    return {
      alive: this.proc !== null && !this.proc.killed && this.proc.exitCode === null,
      nodeVersion: this.nodeVersion,
      protocol: this.protocolVersion,
      exitCode: this.exitCode,
      lastError: this.lastError,
      activeRequestId: this.activeRequestId,
      stderrTail: this.stderrLines.slice(-60),
      wireLogs: this.wireLogs.slice(-50),
    };
  }

  public getAuditLogs(): AuditEntry[] {
    return [...this.auditEntries].reverse();
  }

  public clearAuditLogs(): void {
    this.auditEntries = [];
  }

  public recordAudit(entry: Omit<AuditEntry, "id" | "ts">): AuditEntry {
    const full: AuditEntry = {
      id: `${sanitizeAuditName(entry.name)}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      ts: Date.now(),
      ...entry,
    };
    this.auditEntries.push(full);
    if (this.auditEntries.length > MAX_AUDIT_ENTRIES) {
      this.auditEntries.shift();
    }
    return full;
  }

  private pushWire(direction: "tx" | "rx", record: SidecarRecord) {
    this.wireLogs.push({
      ts: Date.now(),
      direction,
      record: redactForWireLog(record),
    });
    if (this.wireLogs.length > MAX_WIRE_LOGS) {
      this.wireLogs.shift();
    }
  }

  private pushStderr(line: string) {
    if (!line) return;
    this.stderrLines.push(line);
    if (this.stderrLines.length > MAX_STDERR_LINES) {
      this.stderrLines.shift();
    }
  }

  public async ensureStarted(): Promise<void> {
    if (this.proc && this.proc.exitCode === null) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    this.startPromise = this.spawnSidecar().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private spawnSidecar(): Promise<void> {
    return new Promise((resolve, reject) => {
      const nodeBin = process.env.PI2PY_NODE || process.execPath;
      const script = process.env.PI2PY_SIDECAR_DIR
        ? path.join(process.env.PI2PY_SIDECAR_DIR, "sidecar.mjs")
        : DEFAULT_SIDECAR_SCRIPT;

      this.stdoutBuf = "";
      this.exitCode = null;
      this.lastError = null;
      this.nodeVersion = null;
      this.protocolVersion = null;

      const child = spawn(nodeBin, [script], {
        cwd: process.cwd(),
        stdio: ["pipe", "pipe", "pipe"],
        env: process.env,
      });
      this.proc = child;

      let settled = false;
      const readyTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.lastError = "sidecar did not report ready within 15s";
          child.kill("SIGKILL");
          reject(new Error(this.lastError));
        }
      }, 15000);

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        this.stdoutBuf += chunk;
        let idx: number;
        while ((idx = this.stdoutBuf.indexOf("\n")) >= 0) {
          const line = this.stdoutBuf.slice(0, idx).replace(/\r$/, "").trim();
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
          if (!line) continue;
          let record: SidecarRecord;
          try {
            record = JSON.parse(line) as SidecarRecord;
          } catch {
            this.pushStderr(`[manager] non-JSON stdout: ${line.slice(0, 200)}`);
            continue;
          }
          this.pushWire("rx", record);
          if (record.type === "ready") {
            this.protocolVersion = typeof record.protocol === "number" ? record.protocol : null;
            this.nodeVersion = typeof record.node === "string" ? record.node : null;
            if (!settled) {
              settled = true;
              clearTimeout(readyTimer);
              if (this.protocolVersion !== PROTOCOL) {
                this.lastError = `sidecar protocol mismatch: got ${this.protocolVersion}, expected ${PROTOCOL}`;
                child.kill("SIGKILL");
                reject(new Error(this.lastError));
              } else {
                resolve();
              }
            }
          } else if (record.type === "fatal") {
            const msg = String(record.message ?? "unknown fatal error");
            this.lastError = msg;
            if (!settled) {
              settled = true;
              clearTimeout(readyTimer);
              reject(new Error(`sidecar fatal: ${msg}`));
            }
          } else {
            this.dispatch(record);
          }
        }
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        for (const line of chunk.split("\n")) {
          if (line.trim()) this.pushStderr(line.trimEnd());
        }
      });

      child.on("error", (err) => {
        this.lastError = err.message;
        if (!settled) {
          settled = true;
          clearTimeout(readyTimer);
          reject(err);
        }
      });

      child.on("exit", (code) => {
        this.exitCode = code ?? -1;
        if (this.proc === child) {
          this.proc = null;
        }
        this.activeRequestId = null;
        const msg = `sidecar exited (code ${this.exitCode})`;
        if (!settled) {
          settled = true;
          clearTimeout(readyTimer);
          reject(new Error(msg));
        }
        for (const [id, req] of this.pending.entries()) {
          if (req.timer) clearTimeout(req.timer);
          req.reject(new Error(msg));
          this.pending.delete(id);
        }
      });
    });
  }

  private dispatch(record: SidecarRecord) {
    if (record.type === "response") {
      const id = typeof record.id === "string" ? record.id : null;
      if (!id) return;
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (this.activeRequestId === id) {
        this.activeRequestId = null;
      }
      if (pending.timer) clearTimeout(pending.timer);
      if (record.success) {
        pending.resolve((record.data as SidecarRecord) ?? {});
      } else {
        pending.reject(new Error(String(record.error ?? "sidecar command failed")));
      }
    } else if (record.type === "event") {
      const id = typeof record.id === "string" ? record.id : null;
      if (id && this.timedOutIds.has(id)) return;
      if (id) {
        const pending = this.pending.get(id);
        if (pending?.onEvent) {
          pending.onEvent(record);
        }
      }
    }
  }

  public async request(
    command: string,
    payload: SidecarRecord = {},
    options: { timeoutMs?: number; onEvent?: EventCallback } = {},
  ): Promise<{ id: string; data: SidecarRecord }> {
    await this.ensureStarted();
    const proc = this.proc;
    if (!proc || proc.exitCode !== null) {
      throw new Error("sidecar process is not running");
    }

    const id = String(this.nextId++);
    const record: SidecarRecord = { id, type: command, ...payload };
    if (command === "agent.run") {
      this.activeRequestId = id;
    }

    const data = await new Promise<SidecarRecord>((resolve, reject) => {
      const entry: PendingRequest = {
        resolve,
        reject,
        onEvent: options.onEvent,
      };
      if (options.timeoutMs && options.timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          this.timedOutIds.add(id);
          if (this.timedOutIds.size > 256) {
            const first = this.timedOutIds.values().next().value;
            if (first !== undefined) this.timedOutIds.delete(first);
          }
          this.abort(id);
          reject(new Error(`timeout waiting for '${command}' after ${options.timeoutMs}ms`));
        }, options.timeoutMs);
      }
      this.pending.set(id, entry);
      this.pushWire("tx", record);
      proc.stdin.write(`${JSON.stringify(record)}\n`, (err) => {
        if (err) {
          this.pending.delete(id);
          if (entry.timer) clearTimeout(entry.timer);
          reject(err);
        }
      });
    });

    return { id, data };
  }

  public abort(id?: string): boolean {
    const proc = this.proc;
    if (!proc || proc.exitCode !== null) return false;
    const targetId = id ?? this.activeRequestId ?? undefined;
    const frame: SidecarRecord = targetId !== undefined ? { type: "abort", id: targetId } : { type: "abort" };
    this.pushWire("tx", frame);
    proc.stdin.write(`${JSON.stringify(frame)}\n`);
    return true;
  }

  public async restart(): Promise<void> {
    await this.close();
    await this.ensureStarted();
  }

  public async close(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    this.proc = null;
    await new Promise<void>((resolve) => {
      const forceKill = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve();
      }, 3000);
      proc.once("exit", () => {
        clearTimeout(forceKill);
        resolve();
      });
      try {
        proc.stdin.end();
      } catch {
        proc.kill("SIGTERM");
      }
    });
  }
}

export const sidecarManager = new SidecarManager();
