import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface TokenUsage {
  input: number;
  output: number;
  total: number;
  [key: string]: number;
}

export interface EffectiveStepConfig {
  providerId: string;
  model: string;
  thinkingLevel: string;
  skills?: string[];
  mcpServers?: string[];
}

export interface SessionHeaderRecord {
  type: "session";
  version: 1;
  id: string;
  kind: "flow" | "agent";
  flowName: string;
  task: string;
  model: string;
  defaultThinkingLevel?: string;
  runtimeOverrides?: string[];
  simulated: boolean;
  startedAt: number;
}

export interface SessionStepRecord {
  type: "step";
  id: string;
  parentId: string | null;
  seq: number;
  node: string;
  role?: string;
  round: number;
  startedAt: number;
  finishedAt: number;
  elapsedMs: number;
  effectiveConfig: EffectiveStepConfig;
  transition?: string;
  instructions?: string;
  prompt: string;
  output?: string;
  usage: TokenUsage;
  status: "ok" | "error";
  error?: string;
  stateSnapshot?: Record<string, unknown>;
}

export interface SessionEndRecord {
  type: "session_end";
  id: string;
  finishedAt: number;
  totalElapsedMs: number;
  totalUsage: TokenUsage;
  rounds: number;
  stepCount: number;
  status: "ok" | "error";
  error?: string;
}

export type SessionRecord = SessionHeaderRecord | SessionStepRecord | SessionEndRecord;

export interface NodeAggregate {
  node: string;
  modelsUsed: string[];
  thinkingLevels: string[];
  calls: number;
  totalElapsedMs: number;
  avgElapsedMs: number;
  elapsedSharePct: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  tokenSharePct: number;
  errors: number;
}

export interface SessionSummary {
  id: string;
  kind: "flow" | "agent";
  flowName: string;
  task: string;
  model: string;
  defaultThinkingLevel?: string;
  runtimeOverrides?: string[];
  simulated: boolean;
  startedAt: number;
  finishedAt: number | null;
  totalElapsedMs: number;
  totalUsage: TokenUsage;
  rounds: number;
  stepCount: number;
  status: "running" | "ok" | "error";
  error?: string;
}

export interface SessionDetail extends SessionSummary {
  steps: SessionStepRecord[];
  byNode: NodeAggregate[];
  jsonl: string;
}

const SESSIONS_DIR = path.resolve(process.cwd(), "logs", "sessions");
const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

export function normalizeUsage(raw?: Record<string, number> | null): TokenUsage {
  const input = Number(raw?.input ?? raw?.inputTokens ?? raw?.prompt_tokens ?? 0) || 0;
  const output = Number(raw?.output ?? raw?.outputTokens ?? raw?.completion_tokens ?? 0) || 0;
  const rawTotal = Number(raw?.total ?? raw?.totalTokens ?? raw?.total_tokens ?? 0) || 0;
  const total = rawTotal > 0 ? rawTotal : input + output;
  const result: TokenUsage = { input, output, total };
  if (raw) {
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "number" && Number.isFinite(v) && !(k in result)) {
        result[k] = v;
      }
    }
  }
  return result;
}

export function sumUsage(items: TokenUsage[]): TokenUsage {
  let input = 0;
  let output = 0;
  let total = 0;
  for (const u of items) {
    input += u.input || 0;
    output += u.output || 0;
    total += u.total || 0;
  }
  return { input, output, total };
}

function ensureDir() {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
}

function sessionFilePath(id: string): string {
  if (!SAFE_ID_RE.test(id)) {
    throw new Error("Invalid session id");
  }
  return path.join(SESSIONS_DIR, `${id}.jsonl`);
}

function parseSessionJsonl(jsonl: string): SessionDetail | null {
  const lines = jsonl
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  let header: SessionHeaderRecord | null = null;
  const steps: SessionStepRecord[] = [];
  let endRec: SessionEndRecord | null = null;

  for (const line of lines) {
    try {
      const rec = JSON.parse(line) as SessionRecord;
      if (rec.type === "session") header = rec;
      else if (rec.type === "step") {
        // Backwards-compatible fallback for sessions created before effectiveConfig
        const normalizedStep: SessionStepRecord = {
          ...rec,
          effectiveConfig: rec.effectiveConfig ?? {
            providerId: "default",
            model: header?.model ?? "unknown",
            thinkingLevel: "default",
          },
        };
        steps.push(normalizedStep);
      } else if (rec.type === "session_end") endRec = rec;
    } catch {
      // skip malformed line
    }
  }

  if (!header) return null;

  const totalElapsedMs =
    endRec?.totalElapsedMs ?? steps.reduce((acc, s) => acc + (s.elapsedMs || 0), 0);
  const totalUsage = endRec?.totalUsage ?? sumUsage(steps.map((s) => normalizeUsage(s.usage)));

  const nodeMap = new Map<
    string,
    {
      models: Set<string>;
      thinkings: Set<string>;
      calls: number;
      totalElapsedMs: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      errors: number;
    }
  >();

  for (const step of steps) {
    const u = normalizeUsage(step.usage);
    const prev = nodeMap.get(step.node) ?? {
      models: new Set<string>(),
      thinkings: new Set<string>(),
      calls: 0,
      totalElapsedMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      errors: 0,
    };
    prev.models.add(step.effectiveConfig.model);
    prev.thinkings.add(step.effectiveConfig.thinkingLevel);
    prev.calls += 1;
    prev.totalElapsedMs += step.elapsedMs || 0;
    prev.inputTokens += u.input;
    prev.outputTokens += u.output;
    prev.totalTokens += u.total;
    if (step.status === "error") prev.errors += 1;
    nodeMap.set(step.node, prev);
  }

  const byNode: NodeAggregate[] = Array.from(nodeMap.entries()).map(([node, agg]) => ({
    node,
    modelsUsed: Array.from(agg.models),
    thinkingLevels: Array.from(agg.thinkings),
    calls: agg.calls,
    totalElapsedMs: agg.totalElapsedMs,
    avgElapsedMs: Math.round(agg.totalElapsedMs / Math.max(1, agg.calls)),
    elapsedSharePct:
      totalElapsedMs > 0 ? Number(((agg.totalElapsedMs / totalElapsedMs) * 100).toFixed(1)) : 0,
    inputTokens: agg.inputTokens,
    outputTokens: agg.outputTokens,
    totalTokens: agg.totalTokens,
    tokenSharePct:
      totalUsage.total > 0 ? Number(((agg.totalTokens / totalUsage.total) * 100).toFixed(1)) : 0,
    errors: agg.errors,
  }));

  return {
    id: header.id,
    kind: header.kind,
    flowName: header.flowName,
    task: header.task,
    model: header.model,
    defaultThinkingLevel: header.defaultThinkingLevel,
    runtimeOverrides: header.runtimeOverrides,
    simulated: header.simulated,
    startedAt: header.startedAt,
    finishedAt: endRec?.finishedAt ?? null,
    totalElapsedMs,
    totalUsage,
    rounds: endRec?.rounds ?? Math.max(1, ...steps.map((s) => s.round || 1)),
    stepCount: endRec?.stepCount ?? steps.length,
    status: endRec ? endRec.status : "running",
    error: endRec?.error,
    steps,
    byNode,
    jsonl,
  };
}

export class SessionRecorder {
  public readonly id: string;
  private readonly filePath: string;
  private readonly startedAt: number;
  private seq = 0;
  private lastStepId: string | null = null;
  private usages: TokenUsage[] = [];

  constructor(params: {
    kind: "flow" | "agent";
    flowName: string;
    task: string;
    model: string;
    defaultThinkingLevel?: string;
    runtimeOverrides?: string[];
    simulated: boolean;
  }) {
    ensureDir();
    const ts = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    const safeFlow = params.flowName.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 24) || "run";
    this.id = `${ts}_${safeFlow}_${crypto.randomBytes(3).toString("hex")}`;
    this.filePath = sessionFilePath(this.id);
    this.startedAt = Date.now();

    const header: SessionHeaderRecord = {
      type: "session",
      version: 1,
      id: this.id,
      kind: params.kind,
      flowName: params.flowName,
      task: params.task,
      model: params.model,
      ...(params.defaultThinkingLevel ? { defaultThinkingLevel: params.defaultThinkingLevel } : {}),
      ...(params.runtimeOverrides?.length ? { runtimeOverrides: params.runtimeOverrides } : {}),
      simulated: params.simulated,
      startedAt: this.startedAt,
    };
    this.append(header);
  }

  private append(record: SessionRecord) {
    fs.appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, "utf8");
  }

  public recordStep(params: {
    node: string;
    role?: string;
    round: number;
    startedAt: number;
    finishedAt: number;
    effectiveConfig: EffectiveStepConfig;
    transition?: string;
    instructions?: string;
    prompt: string;
    output?: string;
    usage?: Record<string, number> | null;
    status: "ok" | "error";
    error?: string;
    stateSnapshot?: Record<string, unknown>;
  }): SessionStepRecord {
    this.seq += 1;
    const stepId = `s${this.seq}`;
    const usage = normalizeUsage(params.usage);
    this.usages.push(usage);

    const step: SessionStepRecord = {
      type: "step",
      id: stepId,
      parentId: this.lastStepId,
      seq: this.seq,
      node: params.node,
      role: params.role,
      round: params.round,
      startedAt: params.startedAt,
      finishedAt: params.finishedAt,
      elapsedMs: Math.max(0, params.finishedAt - params.startedAt),
      effectiveConfig: params.effectiveConfig,
      ...(params.transition ? { transition: params.transition } : {}),
      instructions: params.instructions,
      prompt: params.prompt,
      output: params.output,
      usage,
      status: params.status,
      error: params.error,
      stateSnapshot: params.stateSnapshot,
    };
    this.lastStepId = stepId;
    this.append(step);
    return step;
  }

  public finish(params: { rounds: number; status: "ok" | "error"; error?: string }): SessionEndRecord {
    const finishedAt = Date.now();
    const endRec: SessionEndRecord = {
      type: "session_end",
      id: this.id,
      finishedAt,
      totalElapsedMs: Math.max(0, finishedAt - this.startedAt),
      totalUsage: sumUsage(this.usages),
      rounds: params.rounds,
      stepCount: this.seq,
      status: params.status,
      error: params.error,
    };
    this.append(endRec);
    return endRec;
  }
}

export function listSessions(): SessionSummary[] {
  ensureDir();
  const files = fs
    .readdirSync(SESSIONS_DIR)
    .filter((f) => f.endsWith(".jsonl"))
    .sort()
    .reverse();

  const summaries: SessionSummary[] = [];
  for (const file of files.slice(0, 100)) {
    try {
      const content = fs.readFileSync(path.join(SESSIONS_DIR, file), "utf8");
      const detail = parseSessionJsonl(content);
      if (detail) {
        const { steps: _s, byNode: _b, jsonl: _j, ...summary } = detail;
        summaries.push(summary);
      }
    } catch {
      // skip unreadable
    }
  }
  return summaries;
}

export function getSessionDetail(id: string): SessionDetail | null {
  try {
    const fp = sessionFilePath(id);
    if (!fs.existsSync(fp)) return null;
    const content = fs.readFileSync(fp, "utf8");
    return parseSessionJsonl(content);
  } catch {
    return null;
  }
}

export function deleteSession(id: string): boolean {
  try {
    const fp = sessionFilePath(id);
    if (!fs.existsSync(fp)) return false;
    fs.unlinkSync(fp);
    return true;
  } catch {
    return false;
  }
}
