import { sidecarManager, totalUsage } from "./sidecar-manager.ts";
import {
  SessionRecorder,
  normalizeUsage,
  type EffectiveStepConfig,
  type TokenUsage,
} from "./session-store.ts";

export interface ProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  api: "openai-completions" | "anthropic-messages" | "openai-responses";
  apiKey: string;
  sessionHeader?: string;
  compat?: Record<string, unknown>;
  models: Array<{
    id: string;
    name: string;
    reasoning: boolean;
    input: string[];
    cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
    contextWindow: number;
    maxTokens: number;
  }>;
}

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface GraphNodeSpec {
  id: string;
  role: string;
  instructions: string;
  promptTemplate: string;
  nextNode: string;
  loopBackNode?: string;
  approvePrefix?: string;
  // Per-node config overrides (Layer 2)
  providerId?: string;
  model?: string;
  thinkingLevel?: ThinkingLevel | "";
}

export interface FlowDefaultsSpec {
  providerId: string;
  model: string;
  thinkingLevel: ThinkingLevel | "";
}

export interface GraphFlowSpec {
  id: string;
  name: string;
  description: string;
  maxRounds: number;
  defaults?: FlowDefaultsSpec;
  nodes: GraphNodeSpec[];
}

export interface FlowStepEvent {
  type: "session_start" | "node_start" | "node_end" | "flow_end" | "flow_error";
  sessionId?: string;
  node?: string;
  role?: string;
  round?: number;
  effectiveConfig?: EffectiveStepConfig;
  transition?: string;
  elapsedMs?: number;
  elapsedSec?: number;
  usage?: TokenUsage;
  output?: string;
  state?: Record<string, unknown>;
  totalElapsedMs?: number;
  totalUsage?: TokenUsage;
  error?: string;
  simulated?: boolean;
}

const VALID_THINKING = new Set<string>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export const DEFAULT_FLOW_SPEC: GraphFlowSpec = {
  id: "plan-code-review",
  name: "plan-code-review",
  description: "planner -> coder -> reviewer，各节点独立配置模型与推理档位，未通过则打回 coder",
  maxRounds: 2,
  defaults: {
    providerId: "dianxian-note",
    model: "dots3-note-prev",
    thinkingLevel: "medium",
  },
  nodes: [
    {
      id: "Plan",
      role: "architect",
      model: "dots3-note-prev",
      thinkingLevel: "high",
      instructions: "你是架构师。只输出 3 步以内的实现方案，不写代码。",
      promptTemplate: "任务：{{task}}\n给出 3 步以内的实现方案。",
      nextNode: "Code",
    },
    {
      id: "Code",
      role: "coder",
      model: "dots3-note-prev",
      thinkingLevel: "medium",
      instructions: "你是工程师。只输出完整单文件代码，不解释。",
      promptTemplate: "方案：{{Plan}}\n上一轮审阅反馈（如有）：{{Review}}\n写出完整实现，单文件。",
      nextNode: "Review",
    },
    {
      id: "Review",
      role: "reviewer",
      model: "dots3-note-fast",
      thinkingLevel: "low",
      instructions: "你是严格的代码审阅者。第一行只写 APPROVED 或 REJECTED，其后一句话说明理由。",
      promptTemplate: "代码：\n{{Code}}\n请审阅并判断 APPROVED 或 REJECTED。",
      nextNode: "End",
      loopBackNode: "Code",
      approvePrefix: "APPROVED",
    },
  ],
};

/**
 * Layer 3 CLI-style runtime overrides:
 * Accepts strings like ["Plan.thinking=high", "Review.model=openai/gpt-5-mini", "defaults.thinking=low"]
 */
export function parseRuntimeOverrides(raw?: string | string[]): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : raw
        .split(/[\n,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
  return list.filter((item) => /^[A-Za-z0-9_]+\.[A-Za-z0-9_]+=.+$/.test(item));
}

export function resolveNodeConfig(
  node: GraphNodeSpec,
  baseProvider: ProviderConfig,
  baseModel: string,
  defaults?: FlowDefaultsSpec,
  runtimeOverrides?: string[],
): EffectiveStepConfig {
  let providerId = node.providerId?.trim() || defaults?.providerId?.trim() || baseProvider.id;
  let model = node.model?.trim() || defaults?.model?.trim() || baseModel;
  let thinkingLevel: string =
    (node.thinkingLevel && VALID_THINKING.has(node.thinkingLevel) ? node.thinkingLevel : "") ||
    (defaults?.thinkingLevel && VALID_THINKING.has(defaults.thinkingLevel)
      ? defaults.thinkingLevel
      : "") ||
    "default";

  // Allow provider/model shorthand
  if (model.includes("/")) {
    const [p, ...rest] = model.split("/");
    if (p && rest.length > 0) {
      providerId = p;
      model = rest.join("/");
    }
  }

  for (const expr of runtimeOverrides ?? []) {
    const eqIdx = expr.indexOf("=");
    if (eqIdx <= 0) continue;
    const lhs = expr.slice(0, eqIdx);
    const val = expr.slice(eqIdx + 1).trim();
    const dotIdx = lhs.indexOf(".");
    if (dotIdx <= 0) continue;
    const target = lhs.slice(0, dotIdx);
    const field = lhs.slice(dotIdx + 1).toLowerCase();

    if (target !== node.id && target !== "defaults") continue;
    if (field === "model" && val) {
      if (val.includes("/")) {
        const [p, ...rest] = val.split("/");
        if (p && rest.length > 0) {
          providerId = p;
          model = rest.join("/");
        }
      } else {
        model = val;
      }
    } else if (field === "provider" || field === "provider_id") {
      if (val) providerId = val;
    } else if (field === "thinking" || field === "thinking_level") {
      if (VALID_THINKING.has(val)) thinkingLevel = val;
    }
  }

  return { providerId, model, thinkingLevel };
}

export function renderMermaid(spec: GraphFlowSpec): string {
  const lines: string[] = ["---", `title: ${spec.name}`, "---", "stateDiagram-v2"];
  if (spec.nodes.length > 0) {
    lines.push(`  [*] --> ${spec.nodes[0].id}`);
  }
  for (const node of spec.nodes) {
    if (node.loopBackNode) {
      lines.push(`  ${node.id} --> ${node.loopBackNode}`);
    }
    const target = node.nextNode === "End" ? "[*]" : node.nextNode;
    lines.push(`  ${node.id} --> ${target}`);
  }
  return lines.join("\n");
}

export function generateTomlConfig(spec: GraphFlowSpec): string {
  const defProvider = spec.defaults?.providerId || "dianxian-note";
  const defModel = spec.defaults?.model || "dots3-note-prev";
  const defThinking = spec.defaults?.thinkingLevel || "medium";

  const lines: string[] = [
    `# pi2py.toml — 3-layer config (defaults -> nodes.<Name> -> CLI --set)`,
    `[flow]`,
    `name = ${JSON.stringify(spec.name)}`,
    `max_rounds = ${spec.maxRounds}`,
    `session_dir = "logs/sessions"`,
    ``,
    `[defaults]`,
    `provider = ${JSON.stringify(defProvider)}`,
    `model = ${JSON.stringify(defModel)}`,
    `thinking_level = ${JSON.stringify(defThinking)}`,
  ];

  for (const node of spec.nodes) {
    lines.push(``);
    lines.push(`[nodes.${node.id}]`);
    lines.push(`role = ${JSON.stringify(node.role)}`);
    if (node.providerId) lines.push(`provider = ${JSON.stringify(node.providerId)}`);
    if (node.model) lines.push(`model = ${JSON.stringify(node.model)}`);
    if (node.thinkingLevel) lines.push(`thinking_level = ${JSON.stringify(node.thinkingLevel)}`);
  }

  return lines.join("\n");
}

export function generatePydanticGraphCode(spec: GraphFlowSpec): string {
  const stateFields = spec.nodes.map((n) => `    ${n.id.toLowerCase()}: str = ""`).join("\n");

  const nodeConfigLines = spec.nodes
    .map((n) => {
      const args: string[] = [];
      if (n.model) args.push(`model=${JSON.stringify(n.model)}`);
      if (n.thinkingLevel) args.push(`thinking_level=${JSON.stringify(n.thinkingLevel)}`);
      return `    ${JSON.stringify(n.id)}: NodeConfig(${args.join(", ")}),`;
    })
    .join("\n");

  const nodeClasses = spec.nodes
    .map((n) => {
      const nextTarget = n.nextNode === "End" ? "End[str]" : n.nextNode;
      const returnType = n.loopBackNode ? `${n.loopBackNode} | ${nextTarget}` : nextTarget;
      const key = n.id.toLowerCase();
      const transitionBody = n.loopBackNode
        ? `        ctx.state.rounds += 1
        approved = ctx.state.${key}.lstrip().upper().startswith(${JSON.stringify(n.approvePrefix || "APPROVED")})
        if approved or ctx.state.rounds >= MAX_ROUNDS:
            return ${n.nextNode === "End" ? `End(ctx.state.${spec.nodes[Math.max(0, spec.nodes.length - 2)]?.id.toLowerCase() || key})` : `${n.nextNode}()`}
        return ${n.loopBackNode}()`
        : `        return ${n.nextNode === "End" ? `End(ctx.state.${key})` : `${n.nextNode}()`}`;

      return `class ${n.id}(BaseNode[FlowState, PiDeps, str]):
    """${n.role}"""

    async def run(self, ctx) -> ${returnType}:
        ctx.state.${key} = ask(
            ctx,
            ${JSON.stringify(n.promptTemplate)},
            instructions=${JSON.stringify(n.instructions)},
            name=${JSON.stringify(n.id)},
        ).content
${transitionBody}`;
    })
    .join("\n\n\n");

  const nodeNames = spec.nodes.map((n) => n.id).join(", ");
  const defModel = spec.defaults?.model || "dots3-note-prev";
  const defThinking = spec.defaults?.thinkingLevel || "medium";

  return `from __future__ import annotations

from pydantic import BaseModel
from pydantic_graph import BaseNode, End
from pi2py.flow import Flow, NodeConfig, PiDeps, ask

MAX_ROUNDS = ${spec.maxRounds}


class FlowState(BaseModel):
    task: str
${stateFields}
    rounds: int = 0


${nodeClasses}


NODE_CONFIGS = {
${nodeConfigLines}
}

flow = Flow(state_type=FlowState, output_type=str, name=${JSON.stringify(spec.name)}).add(${nodeNames})

# Run with Rich terminal rendering + per-node model/thinking overrides + JSONL session logging:
# flow.run(
#     FlowState(task="..."),
#     deps=PiDeps(
#         model=${JSON.stringify(defModel)},
#         provider=PROVIDER,
#         thinking_level=${JSON.stringify(defThinking)},
#         node_configs=NODE_CONFIGS,
#         session_dir="logs/sessions",
#     ),
# )
`;
}

function interpolateTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => vars[key] ?? "");
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 3.2));
}

function simulatedNodeOutput(node: GraphNodeSpec, round: number, task: string): string {
  const idLower = node.id.toLowerCase();
  if (idLower === "plan") {
    return `1. 读取任务「${task}」的输入流，采用纯 \\n 分帧避免 U+2028/U+2029 破坏 JSON。\n2. 按天（YYYY-MM-DD）惰性创建写入流并缓存句柄，非法行写告警后跳过。\n3. 在 finally 中统一关闭全部写入流，保证落盘完整。`;
  }
  if (idLower === "code") {
    if (round === 1) {
      return `import fs from "node:fs";\nimport readline from "node:readline";\n\nexport async function splitJsonlByDay(inputPath, outDir) {\n  fs.mkdirSync(outDir, { recursive: true });\n  const writers = new Map();\n  const rl = readline.createInterface({ input: fs.createReadStream(inputPath) });\n  for await (const line of rl) {\n    if (!line.trim()) continue;\n    const rec = JSON.parse(line);\n    const day = new Date(rec.ts).toISOString().slice(0, 10);\n    if (!writers.has(day)) writers.set(day, fs.createWriteStream(\`\${outDir}/\${day}.jsonl\`, { flags: "a" }));\n    writers.get(day).write(line + "\\n");\n  }\n  for (const w of writers.values()) w.end();\n}`;
    }
    return `import fs from "node:fs";\nimport path from "node:path";\n\nexport async function splitJsonlByDay(inputPath, outDir) {\n  fs.mkdirSync(outDir, { recursive: true });\n  const writers = new Map();\n  let buf = "";\n  try {\n    for await (const chunk of fs.createReadStream(inputPath, { encoding: "utf8" })) {\n      buf += chunk;\n      let idx;\n      while ((idx = buf.indexOf("\\n")) >= 0) {\n        const line = buf.slice(0, idx).replace(/\\r$/, "").trim();\n        buf = buf.slice(idx + 1);\n        if (!line) continue;\n        try {\n          const rec = JSON.parse(line);\n          const day = new Date(rec.ts).toISOString().slice(0, 10);\n          if (!writers.has(day)) {\n            writers.set(day, fs.createWriteStream(path.join(outDir, \`\${day}.jsonl\`), { flags: "a" }));\n          }\n          writers.get(day).write(line + "\\n");\n        } catch {\n          // skip malformed JSON\n        }\n      }\n    }\n  } finally {\n    for (const w of writers.values()) w.end();\n  }\n}`;
  }
  if (idLower === "review") {
    return round === 1
      ? "REJECTED 缺少非法 JSON 行的异常兜底，且 readline 会按 U+2028/U+2029 切行，请改用纯 \\n 分帧并保证 finally 关闭流。"
      : "APPROVED 已使用纯 \\n 分帧、加入非法 JSON 容错并在 finally 中释放全部写入流。";
  }
  return `[${node.id}/${node.role}] 已完成第 ${round} 轮处理：${task}`;
}

function withModelInProvider(base: ProviderConfig, effective: EffectiveStepConfig): ProviderConfig {
  const hasModel = base.models.some((m) => m.id === effective.model);
  return {
    ...base,
    id: effective.providerId || base.id,
    models: hasModel
      ? base.models
      : [
          ...base.models,
          {
            id: effective.model,
            name: effective.model,
            reasoning: effective.thinkingLevel !== "off",
            input: ["text"],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 128000,
            maxTokens: 16384,
          },
        ],
  };
}

async function executePiNode(
  provider: ProviderConfig,
  effective: EffectiveStepConfig,
  node: GraphNodeSpec,
  prompt: string,
  round: number,
  task: string,
  simulated: boolean,
): Promise<{ content: string; usage: TokenUsage }> {
  if (simulated) {
    const thinkingFactor =
      effective.thinkingLevel === "high" || effective.thinkingLevel === "xhigh" || effective.thinkingLevel === "max"
        ? 1.35
        : effective.thinkingLevel === "low" || effective.thinkingLevel === "off"
          ? 0.7
          : 1.0;
    const baseDelay =
      node.id.toLowerCase() === "code" ? 480 : node.id.toLowerCase() === "plan" ? 300 : 210;
    await new Promise((r) => setTimeout(r, Math.round(baseDelay * thinkingFactor)));
    const content = simulatedNodeOutput(node, round, task);
    const input = estimateTokens(`${node.instructions}\n${prompt}`);
    const reasoningOverhead =
      effective.thinkingLevel === "high" ? 140 : effective.thinkingLevel === "medium" ? 60 : 15;
    const output = estimateTokens(content) + reasoningOverhead;
    const usage = normalizeUsage({ input, output, total: input + output });
    sidecarManager.recordAudit({
      name: `flow:${node.id.toLowerCase()}`,
      input: prompt,
      content,
      usage,
    });
    return { content, usage };
  }

  const effectiveProvider = withModelInProvider(provider, effective);
  const { data } = await sidecarManager.request(
    "agent.run",
    {
      model: effective.model,
      provider: effectiveProvider,
      instructions: node.instructions,
      input: prompt,
      ...(VALID_THINKING.has(effective.thinkingLevel)
        ? { thinkingLevel: effective.thinkingLevel }
        : {}),
    },
    { timeoutMs: 120000 },
  );
  const content = String(data.content ?? "");
  const messages = Array.isArray(data.messages) ? data.messages : [];
  const rawUsage = totalUsage(messages);
  const usage =
    Object.keys(rawUsage).length > 0
      ? normalizeUsage(rawUsage)
      : normalizeUsage({
          input: estimateTokens(`${node.instructions}\n${prompt}`),
          output: estimateTokens(content),
        });
  sidecarManager.recordAudit({
    name: `flow:${node.id.toLowerCase()}`,
    input: prompt,
    content,
    usage,
  });
  return { content, usage };
}

export async function runGraphFlow(
  spec: GraphFlowSpec,
  task: string,
  baseModel: string,
  provider: ProviderConfig,
  simulated: boolean,
  runtimeOverrides: string[],
  emit: (event: FlowStepEvent) => void,
): Promise<void> {
  if (!spec.nodes.length) {
    emit({ type: "flow_error", error: "Flow has no nodes", simulated });
    return;
  }

  const defaultModel = spec.defaults?.model || baseModel;
  const defaultThinking = spec.defaults?.thinkingLevel || "medium";

  const recorder = new SessionRecorder({
    kind: "flow",
    flowName: spec.name,
    task,
    model: defaultModel,
    defaultThinkingLevel: defaultThinking,
    runtimeOverrides,
    simulated,
  });

  const nodeById = new Map(spec.nodes.map((n) => [n.id, n]));
  const vars: Record<string, string> = { task, prev: "" };
  const state: Record<string, unknown> = { task, rounds: 0 };
  for (const n of spec.nodes) {
    vars[n.id] = "";
    state[n.id] = "";
  }

  emit({
    type: "session_start",
    sessionId: recorder.id,
    state: { ...state },
    simulated,
  });

  const maxSteps = Math.max(1, spec.nodes.length * (spec.maxRounds + 2));
  let currentId: string | null = spec.nodes[0].id;
  let loopCount = 0;
  let stepCounter = 0;
  let lastOutput = "";

  try {
    while (currentId && currentId !== "End" && stepCounter < maxSteps) {
      const node = nodeById.get(currentId);
      if (!node) {
        throw new Error(`Transition target node '${currentId}' not found`);
      }

      stepCounter += 1;
      const currentRound = loopCount + 1;
      const prompt = interpolateTemplate(node.promptTemplate, vars);
      const effectiveConfig = resolveNodeConfig(
        node,
        provider,
        baseModel,
        spec.defaults,
        runtimeOverrides,
      );

      emit({
        type: "node_start",
        sessionId: recorder.id,
        node: node.id,
        role: node.role,
        round: currentRound,
        effectiveConfig,
        state: { ...state },
        simulated,
      });

      const startedAt = Date.now();
      try {
        const { content, usage } = await executePiNode(
          provider,
          effectiveConfig,
          node,
          prompt,
          currentRound,
          task,
          simulated,
        );
        const finishedAt = Date.now();
        const elapsedMs = finishedAt - startedAt;

        vars[node.id] = content;
        vars.prev = content;
        state[node.id] = content;
        lastOutput = content;

        let nextId: string = node.nextNode || "End";
        let transition = `→ ${nextId}`;
        if (node.loopBackNode) {
          loopCount += 1;
          state.rounds = loopCount;
          const prefix = (node.approvePrefix || "APPROVED").toUpperCase();
          const approved = content.trimStart().toUpperCase().startsWith(prefix);
          if (!approved && loopCount < spec.maxRounds) {
            nextId = node.loopBackNode;
            transition = `REJECTED → ${nextId}`;
          } else {
            transition = approved ? `${prefix} → ${nextId}` : `MAX_ROUNDS → ${nextId}`;
          }
        }

        recorder.recordStep({
          node: node.id,
          role: node.role,
          round: currentRound,
          startedAt,
          finishedAt,
          effectiveConfig,
          transition,
          instructions: node.instructions,
          prompt,
          output: content,
          usage,
          status: "ok",
          stateSnapshot: { ...state },
        });

        emit({
          type: "node_end",
          sessionId: recorder.id,
          node: node.id,
          role: node.role,
          round: currentRound,
          effectiveConfig,
          transition,
          elapsedMs,
          elapsedSec: Number((elapsedMs / 1000).toFixed(2)),
          usage,
          output: content,
          state: { ...state },
          simulated,
        });

        currentId = nextId;
      } catch (err) {
        const finishedAt = Date.now();
        const message = err instanceof Error ? err.message : String(err);
        recorder.recordStep({
          node: node.id,
          role: node.role,
          round: currentRound,
          startedAt,
          finishedAt,
          effectiveConfig,
          instructions: node.instructions,
          prompt,
          status: "error",
          error: message,
          stateSnapshot: { ...state },
        });
        throw err;
      }
    }

    const endRec = recorder.finish({
      rounds: Math.max(1, loopCount),
      status: "ok",
    });

    emit({
      type: "flow_end",
      sessionId: recorder.id,
      state: { ...state },
      output: lastOutput,
      totalElapsedMs: endRec.totalElapsedMs,
      totalUsage: endRec.totalUsage,
      simulated,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const endRec = recorder.finish({
      rounds: Math.max(1, loopCount),
      status: "error",
      error: message,
    });
    emit({
      type: "flow_error",
      sessionId: recorder.id,
      state: { ...state },
      totalElapsedMs: endRec.totalElapsedMs,
      totalUsage: endRec.totalUsage,
      error: message,
      simulated,
    });
  }
}
