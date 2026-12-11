import { useEffect, useState } from "react";
import {
  GitBranch,
  Play,
  ArrowRight,
  Plus,
  Trash2,
  RotateCcw,
  Code2,
  BarChart3,
  Terminal,
  SlidersHorizontal,
} from "lucide-react";
import type {
  EffectiveStepConfig,
  FlowStepEvent,
  GraphFlowSpec,
  GraphNodeSpec,
  ThinkingLevel,
  TokenUsage,
} from "../types.ts";

interface Props {
  onRunComplete: () => Promise<void>;
  onOpenSession: (sessionId: string) => void;
}

interface TimelineItem {
  node: string;
  round?: number;
  status: "running" | "done";
  effectiveConfig?: EffectiveStepConfig;
  transition?: string;
  elapsedMs?: number;
  usage?: TokenUsage;
}

const THINKING_OPTIONS: Array<{ value: ThinkingLevel | ""; label: string }> = [
  { value: "", label: "inherit default" },
  { value: "off", label: "off" },
  { value: "minimal", label: "minimal" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "xhigh", label: "xhigh" },
  { value: "max", label: "max" },
];

function formatSec(ms?: number) {
  if (ms === undefined) return "  —  ";
  return `${(ms / 1000).toFixed(2)}s`;
}

export function FlowTab({ onRunComplete, onOpenSession }: Props) {
  const [defaultFlow, setDefaultFlow] = useState<GraphFlowSpec | null>(null);
  const [flow, setFlow] = useState<GraphFlowSpec | null>(null);
  const [mermaid, setMermaid] = useState("");
  const [pythonCode, setPythonCode] = useState("");
  const [tomlConfig, setTomlConfig] = useState("");
  const [codeView, setCodeView] = useState<"mermaid" | "python" | "toml">("mermaid");
  const [selectedNodeIdx, setSelectedNodeIdx] = useState<number>(0);

  const [hasApiKey, setHasApiKey] = useState(false);
  const [task, setTask] = useState("写一个把 JSONL 日志按天切分的函数");
  const [runtimeOverrides, setRuntimeOverrides] = useState("");
  const [simulate, setSimulate] = useState(true);
  const [running, setRunning] = useState(false);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [state, setState] = useState<Record<string, unknown> | null>(null);
  const [lastSessionId, setLastSessionId] = useState<string | null>(null);
  const [totalStats, setTotalStats] = useState<{ elapsedMs: number; usage?: TokenUsage } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/flows")
      .then((r) => r.json())
      .then((json) => {
        if (json.defaultFlow) {
          setDefaultFlow(json.defaultFlow);
          setFlow(json.defaultFlow);
        }
        setMermaid(json.mermaid || "");
        setPythonCode(json.pythonCode || "");
        setTomlConfig(json.tomlConfig || "");
        setHasApiKey(Boolean(json.hasApiKey));
        setSimulate(!json.hasApiKey);
      })
      .catch(() => {});
  }, []);

  async function syncRendered(nextFlow: GraphFlowSpec) {
    setFlow(nextFlow);
    try {
      const res = await fetch("/api/flows/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flow: nextFlow }),
      });
      if (res.ok) {
        const json = await res.json();
        setMermaid(json.mermaid || "");
        setPythonCode(json.pythonCode || "");
        setTomlConfig(json.tomlConfig || "");
      }
    } catch {
      // ignore
    }
  }

  function updateDefaults(patch: Partial<NonNullable<GraphFlowSpec["defaults"]>>) {
    if (!flow) return;
    const current = flow.defaults ?? {
      providerId: "dianxian-note",
      model: "dots3-note-prev",
      thinkingLevel: "medium" as const,
    };
    void syncRendered({ ...flow, defaults: { ...current, ...patch } });
  }

  function updateNode(idx: number, patch: Partial<GraphNodeSpec>) {
    if (!flow) return;
    const nodes = flow.nodes.map((n, i) => (i === idx ? { ...n, ...patch } : n));
    void syncRendered({ ...flow, nodes });
  }

  function addNode() {
    if (!flow) return;
    const id = `Step${flow.nodes.length + 1}`;
    const newNode: GraphNodeSpec = {
      id,
      role: "worker",
      instructions: "完成当前步骤并输出结果。",
      promptTemplate: "上一步结果：{{prev}}\n原始任务：{{task}}",
      nextNode: "End",
    };
    const nodes = [...flow.nodes];
    if (nodes.length > 0 && nodes[nodes.length - 1].nextNode === "End") {
      nodes[nodes.length - 1] = { ...nodes[nodes.length - 1], nextNode: id };
    }
    nodes.push(newNode);
    setSelectedNodeIdx(nodes.length - 1);
    void syncRendered({ ...flow, nodes });
  }

  function removeNode(idx: number) {
    if (!flow || flow.nodes.length <= 1) return;
    const removedId = flow.nodes[idx].id;
    const nodes = flow.nodes
      .filter((_, i) => i !== idx)
      .map((n) => ({
        ...n,
        nextNode: n.nextNode === removedId ? "End" : n.nextNode,
        loopBackNode: n.loopBackNode === removedId ? undefined : n.loopBackNode,
      }));
    setSelectedNodeIdx(Math.max(0, idx - 1));
    void syncRendered({ ...flow, nodes });
  }

  function resetPreset() {
    if (!defaultFlow) return;
    setSelectedNodeIdx(0);
    setRuntimeOverrides("");
    void syncRendered(defaultFlow);
  }

  async function handleRunFlow() {
    if (running || !flow) return;
    setRunning(true);
    setTimeline([]);
    setState(null);
    setLastSessionId(null);
    setTotalStats(null);
    setError(null);

    try {
      const res = await fetch("/api/flows/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task,
          simulate,
          flow,
          runtimeOverrides: runtimeOverrides.trim() || undefined,
        }),
      });
      if (!res.ok || !res.body) {
        setError("Failed to start flow run");
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const dataMatch = /^data:\s*(.+)$/m.exec(frame);
          if (!dataMatch) continue;
          const evt = JSON.parse(dataMatch[1]) as FlowStepEvent;
          if (evt.sessionId) setLastSessionId(evt.sessionId);
          if (evt.state) setState(evt.state);
          if (evt.type === "node_start" && evt.node) {
            setTimeline((prev) => [
              ...prev,
              {
                node: evt.node!,
                round: evt.round,
                effectiveConfig: evt.effectiveConfig,
                status: "running",
              },
            ]);
          } else if (evt.type === "node_end" && evt.node) {
            setTimeline((prev) => {
              const next = [...prev];
              const idx = next.findLastIndex((i) => i.node === evt.node && i.status === "running");
              if (idx >= 0) {
                next[idx] = {
                  node: evt.node!,
                  round: evt.round,
                  effectiveConfig: evt.effectiveConfig,
                  transition: evt.transition,
                  status: "done",
                  elapsedMs: evt.elapsedMs,
                  usage: evt.usage,
                };
              }
              return next;
            });
          } else if (evt.type === "flow_end") {
            setTotalStats({
              elapsedMs: evt.totalElapsedMs ?? 0,
              usage: evt.totalUsage,
            });
          } else if (evt.type === "flow_error") {
            setError(evt.error || "Flow error");
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
      await onRunComplete();
    }
  }

  const activeNode = timeline.find((t) => t.status === "running")?.node ?? null;
  const selectedNode = flow?.nodes[selectedNodeIdx] ?? null;
  const nodeTargets = ["End", ...(flow?.nodes.map((n) => n.id) ?? [])];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section className="space-y-4 lg:col-span-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-sky-400" />
              <input
                value={flow?.name ?? ""}
                onChange={(e) => flow && void syncRendered({ ...flow, name: e.target.value })}
                className="w-44 rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-xs font-semibold text-slate-100"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={addNode}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Node
              </button>
              <button
                type="button"
                onClick={resetPreset}
                title="Reset to plan-code-review"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Layer 1: Global Flow Defaults */}
          <div className="mb-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
              <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
              Layer 1 · Global Defaults ([defaults])
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 text-[10px] text-slate-400">
                <span>Provider</span>
                <input
                  value={flow?.defaults?.providerId ?? ""}
                  onChange={(e) => updateDefaults({ providerId: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100"
                />
              </label>
              <label className="space-y-1 text-[10px] text-slate-400">
                <span>Default Model</span>
                <input
                  value={flow?.defaults?.model ?? ""}
                  onChange={(e) => updateDefaults({ model: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100"
                />
              </label>
              <label className="space-y-1 text-[10px] text-slate-400">
                <span>Thinking</span>
                <select
                  value={flow?.defaults?.thinkingLevel ?? "medium"}
                  onChange={(e) =>
                    updateDefaults({ thinkingLevel: e.target.value as ThinkingLevel | "" })
                  }
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100"
                >
                  {THINKING_OPTIONS.filter((o) => o.value !== "").map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(flow?.nodes ?? []).map((n, idx) => {
              const effModel = n.model || flow?.defaults?.model || "default";
              const effThinking = n.thinkingLevel || flow?.defaults?.thinkingLevel || "default";
              return (
                <div key={`${n.id}-${idx}`} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedNodeIdx(idx)}
                    className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                      activeNode === n.id
                        ? "border-emerald-400 bg-emerald-950/60 text-emerald-100"
                        : selectedNodeIdx === idx
                          ? "border-sky-500 bg-sky-950/60 text-sky-100"
                          : "border-slate-700 bg-slate-950 text-slate-200 hover:border-slate-600"
                    }`}
                  >
                    <div className="font-mono font-semibold">{n.id}</div>
                    <div className="text-[10px] text-slate-400">{n.role}</div>
                    <div className="mt-1 font-mono text-[10px] text-sky-300">
                      {effModel} · {effThinking}
                    </div>
                  </button>
                  {idx < (flow?.nodes.length ?? 0) - 1 && (
                    <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                  )}
                </div>
              );
            })}
          </div>

          {/* Layer 2: Per-Node Config */}
          {selectedNode && (
            <div className="mt-4 space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/70 p-3.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-semibold text-sky-300">
                  Layer 2 · [nodes.{selectedNode.id}]
                </span>
                {flow && flow.nodes.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeNode(selectedNodeIdx)}
                    className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Node ID</span>
                  <input
                    value={selectedNode.id}
                    onChange={(e) => updateNode(selectedNodeIdx, { id: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Role</span>
                  <input
                    value={selectedNode.role}
                    onChange={(e) => updateNode(selectedNodeIdx, { role: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Model Override (or provider/model)</span>
                  <input
                    value={selectedNode.model ?? ""}
                    onChange={(e) => updateNode(selectedNodeIdx, { model: e.target.value })}
                    placeholder={flow?.defaults?.model || "inherit default"}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-sky-200"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Thinking Level Override</span>
                  <select
                    value={selectedNode.thinkingLevel ?? ""}
                    onChange={(e) =>
                      updateNode(selectedNodeIdx, {
                        thinkingLevel: e.target.value as ThinkingLevel | "",
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-sky-200"
                  >
                    {THINKING_OPTIONS.map((o) => (
                      <option key={o.value || "inherit"} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1 text-[11px] text-slate-400">
                <span>Pi Instructions (System Prompt)</span>
                <textarea
                  rows={2}
                  value={selectedNode.instructions}
                  onChange={(e) => updateNode(selectedNodeIdx, { instructions: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                />
              </label>

              <label className="block space-y-1 text-[11px] text-slate-400">
                <span>Prompt Template ({"{{task}}"}, {"{{prev}}"}, {"{{NodeId}}"})</span>
                <textarea
                  rows={2}
                  value={selectedNode.promptTemplate}
                  onChange={(e) => updateNode(selectedNodeIdx, { promptTemplate: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Next Edge</span>
                  <select
                    value={selectedNode.nextNode}
                    onChange={(e) => updateNode(selectedNodeIdx, { nextNode: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                  >
                    {nodeTargets.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Loop-back Edge</span>
                  <select
                    value={selectedNode.loopBackNode ?? ""}
                    onChange={(e) =>
                      updateNode(selectedNodeIdx, {
                        loopBackNode: e.target.value || undefined,
                        approvePrefix: e.target.value
                          ? selectedNode.approvePrefix || "APPROVED"
                          : undefined,
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                  >
                    <option value="">None</option>
                    {(flow?.nodes ?? []).map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.id}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}

          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-400">Export Definition</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setCodeView("mermaid")}
                  className={`rounded px-2 py-0.5 text-[11px] ${
                    codeView === "mermaid"
                      ? "bg-sky-600 text-white"
                      : "bg-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Mermaid
                </button>
                <button
                  type="button"
                  onClick={() => setCodeView("toml")}
                  className={`rounded px-2 py-0.5 text-[11px] ${
                    codeView === "toml"
                      ? "bg-sky-600 text-white"
                      : "bg-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  pi2py.toml
                </button>
                <button
                  type="button"
                  onClick={() => setCodeView("python")}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
                    codeView === "python"
                      ? "bg-sky-600 text-white"
                      : "bg-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  pydantic-graph
                </button>
              </div>
            </div>
            <pre className="max-h-48 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-sky-300">
              {codeView === "mermaid"
                ? mermaid
                : codeView === "toml"
                  ? tomlConfig
                  : pythonCode}
            </pre>
          </div>
        </div>
      </section>

      <section className="space-y-4 lg:col-span-7">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold tracking-wide text-slate-200 uppercase">
                Rich CLI Runner & Live Console
              </h2>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-400">
              <span>Max Rounds</span>
              <input
                type="number"
                min={1}
                max={8}
                value={flow?.maxRounds ?? 2}
                onChange={(e) =>
                  flow &&
                  void syncRendered({
                    ...flow,
                    maxRounds: Math.max(1, Math.min(8, Number(e.target.value) || 1)),
                  })
                }
                className="w-14 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs text-slate-400">
            <span>Task Input</span>
            <input
              value={task}
              onChange={(e) => setTask(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
          </label>

          {/* Layer 3: CLI --set overrides */}
          <label className="block space-y-1 text-xs text-slate-400">
            <span>Layer 3 · Runtime CLI Overrides (--set, space/comma separated)</span>
            <input
              value={runtimeOverrides}
              onChange={(e) => setRuntimeOverrides(e.target.value)}
              placeholder="e.g. Plan.thinking=max Review.model=openai/gpt-5-mini"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-amber-200 placeholder:text-slate-600"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={simulate}
                onChange={(e) => setSimulate(e.target.checked)}
                disabled={!hasApiKey}
              />
              Dry-run simulation (writes real JSONL session with per-node model &amp; thinking)
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={running}
                onClick={handleRunFlow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {running ? "Running..." : "pi2py run"}
              </button>
              {lastSessionId && !running && (
                <button
                  type="button"
                  onClick={() => onOpenSession(lastSessionId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-950/60 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-900/60"
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  pi2py inspect
                </button>
              )}
            </div>
          </div>

          {/* Rich-styled Terminal Output */}
          <div className="rounded-lg border border-slate-800 bg-black/80 p-3.5 font-mono text-xs leading-relaxed">
            <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-1.5 text-[11px] text-slate-400">
              <span className="text-sky-400">
                $ pi2py run {flow?.name ?? "flow"}.py --config pi2py.toml
                {runtimeOverrides.trim() ? ` --set ${runtimeOverrides.trim()}` : ""}
              </span>
              {lastSessionId && (
                <span className="text-slate-500">logs/sessions/{lastSessionId}.jsonl</span>
              )}
            </div>

            {timeline.length === 0 ? (
              <div className="py-3 text-slate-500">
                ─── waiting for execution · click <span className="text-sky-300">pi2py run</span>{" "}
                ───
              </div>
            ) : (
              <div className="space-y-1">
                {timeline.map((item, idx) => {
                  const isLoop = item.transition?.startsWith("REJECTED");
                  const icon =
                    item.status === "running" ? (
                      <span className="text-sky-400">⠋</span>
                    ) : isLoop ? (
                      <span className="text-amber-400">↺</span>
                    ) : (
                      <span className="text-emerald-400">✓</span>
                    );
                  const modelTag = item.effectiveConfig
                    ? `[${item.effectiveConfig.model} · ${item.effectiveConfig.thinkingLevel}]`
                    : "";
                  return (
                    <div
                      key={`${item.node}-${idx}`}
                      className="grid grid-cols-12 items-center gap-1 text-[11px]"
                    >
                      <div className="col-span-3 truncate">
                        {icon} <span className="font-semibold text-cyan-300">{item.node}</span>{" "}
                        <span className="text-slate-500">(r{item.round ?? 1})</span>
                      </div>
                      <div className="col-span-4 truncate text-violet-300">{modelTag}</div>
                      <div className="col-span-1 text-right text-amber-300">
                        {formatSec(item.elapsedMs)}
                      </div>
                      <div className="col-span-2 text-right text-slate-300">
                        {item.usage ? `${item.usage.total} tok` : "..."}
                      </div>
                      <div
                        className={`col-span-2 truncate text-right ${
                          isLoop ? "text-amber-400" : "text-emerald-400"
                        }`}
                      >
                        {item.transition ?? (item.status === "running" ? "running" : "")}
                      </div>
                    </div>
                  );
                })}

                {totalStats && (
                  <div className="mt-2 border-t border-slate-800 pt-2 text-[11px]">
                    <div className="flex items-center justify-between text-emerald-300">
                      <span>
                        ╭─ Summary · {timeline.length} steps · {formatSec(totalStats.elapsedMs)}
                      </span>
                      <span>
                        {totalStats.usage?.total ?? 0} tok ({totalStats.usage?.input ?? 0} in /{" "}
                        {totalStats.usage?.output ?? 0} out) ─╯
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-800 bg-rose-950/50 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-wide text-slate-200 uppercase">
              Live Node Outputs
            </h2>
            {state && (
              <span className="font-mono text-xs text-slate-400">
                rounds: {String(state.rounds ?? 0)}
              </span>
            )}
          </div>

          {!state ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
              Click <span className="font-mono text-slate-300">pi2py run</span> to execute each pi
              node with its resolved model/thinking config and inspect live outputs here.
            </div>
          ) : (
            <div className="space-y-3">
              {(flow?.nodes ?? []).map((n) => (
                <div key={n.id} className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <div className="mb-1 flex items-center justify-between font-mono text-[11px]">
                    <span className="text-sky-400">state.{n.id}</span>
                    <span className="text-slate-500">
                      {n.role} · {n.model || flow?.defaults?.model} ·{" "}
                      {n.thinkingLevel || flow?.defaults?.thinkingLevel}
                    </span>
                  </div>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap font-mono text-xs text-slate-200">
                    {String(state[n.id] || "—")}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
