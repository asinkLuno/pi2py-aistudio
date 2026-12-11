import { useEffect, useState } from "react";
import {
  Clock,
  Coins,
  Download,
  FileCode2,
  Layers,
  Trash2,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Terminal,
  LayoutGrid,
} from "lucide-react";
import type { SessionDetail, SessionSummary } from "../types.ts";

interface Props {
  sessions: SessionSummary[];
  selectedSessionId: string | null;
  onSelectSession: (id: string | null) => void;
  onRefreshSessions: () => Promise<void>;
}

function formatMs(ms: number) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function asciiBar(pct: number, width = 12): string {
  const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)));
  return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
}

export function SessionsTab({
  sessions,
  selectedSessionId,
  onSelectSession,
  onRefreshSessions,
}: Props) {
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [viewMode, setViewMode] = useState<"cards" | "rich" | "jsonl">("cards");

  const activeId = selectedSessionId ?? sessions[0]?.id ?? null;

  useEffect(() => {
    if (!activeId) {
      setDetail(null);
      return;
    }
    setLoading(true);
    fetch(`/api/sessions/${encodeURIComponent(activeId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: SessionDetail | null) => {
        setDetail(json);
        setExpandedSteps({});
      })
      .catch(() => setDetail(null))
      .finally(() => setLoading(false));
  }, [activeId]);

  async function handleDelete(id: string) {
    await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (selectedSessionId === id) onSelectSession(null);
    await onRefreshSessions();
  }

  function toggleStep(id: string) {
    setExpandedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const slowestNode = detail?.byNode.length
    ? [...detail.byNode].sort((a, b) => b.totalElapsedMs - a.totalElapsedMs)[0]
    : null;
  const heaviestTokenNode = detail?.byNode.length
    ? [...detail.byNode].sort((a, b) => b.totalTokens - a.totalTokens)[0]
    : null;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 lg:col-span-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Session Records (.jsonl)</h2>
            <p className="text-[11px] text-slate-400">pi2py sessions · 纯文本追加日志</p>
          </div>
          <span className="font-mono text-xs text-slate-400">{sessions.length} runs</span>
        </div>

        <div className="max-h-[640px] space-y-2 overflow-auto pr-1">
          {sessions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
              暂无执行记录。先在 <span className="font-mono text-slate-300">Flow Graph</span> 或{" "}
              <span className="font-mono text-slate-300">Agent Run</span> 运行一次，即可在此复盘每步耗时、生效模型与
              Token 消耗。
            </div>
          ) : (
            sessions.map((s) => {
              const selected = s.id === activeId;
              return (
                <div
                  key={s.id}
                  onClick={() => onSelectSession(s.id)}
                  className={`cursor-pointer rounded-lg border p-3 transition ${
                    selected
                      ? "border-sky-500 bg-sky-950/40"
                      : "border-slate-800 bg-slate-950/70 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {s.status === "ok" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      )}
                      <span className="truncate font-mono text-xs font-semibold text-slate-100">
                        {s.flowName}
                      </span>
                      {s.simulated && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          sim
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(s.id);
                      }}
                      className="text-slate-500 hover:text-rose-400"
                      title="Delete session file"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <p className="mt-1 line-clamp-1 text-xs text-slate-400">{s.task}</p>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-400">
                    <span className="text-amber-300">{formatMs(s.totalElapsedMs)}</span>
                    <span className="text-sky-300">{s.totalUsage.total} tok</span>
                    <span>{s.stepCount} steps</span>
                    <span className="text-slate-500">
                      {new Date(s.startedAt).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      <section className="space-y-4 lg:col-span-8">
        {loading ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-10 text-center text-xs text-slate-400">
            Loading session trace...
          </div>
        ) : !detail ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-10 text-center text-xs text-slate-500">
            选择左侧的一条 Session 记录，切换可视化复盘、Rich CLI (`pi2py inspect`) 或原始 JSONL。
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-base font-bold text-white">{detail.flowName}</h2>
                    <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                      {detail.id}.jsonl
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">Task: {detail.task}</p>
                  {detail.runtimeOverrides && detail.runtimeOverrides.length > 0 && (
                    <p className="mt-1 font-mono text-[11px] text-amber-300">
                      --set {detail.runtimeOverrides.join(" ")}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setViewMode("cards")}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs ${
                      viewMode === "cards"
                        ? "bg-sky-600 text-white"
                        : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    复盘视图
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("rich")}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs ${
                      viewMode === "rich"
                        ? "bg-sky-600 text-white"
                        : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    Rich CLI
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("jsonl")}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs ${
                      viewMode === "jsonl"
                        ? "bg-sky-600 text-white"
                        : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    JSONL
                  </button>
                  <a
                    href={`/api/sessions/${encodeURIComponent(detail.id)}/jsonl`}
                    download={`${detail.id}.jsonl`}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-700 bg-emerald-950/60 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-900/60"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载
                  </a>
                </div>
              </div>

              {viewMode === "jsonl" && (
                <div className="mt-4">
                  <div className="mb-1 font-mono text-[11px] text-slate-400">
                    logs/sessions/{detail.id}.jsonl
                  </div>
                  <pre className="max-h-[480px] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-emerald-300">
                    {detail.jsonl}
                  </pre>
                </div>
              )}

              {viewMode === "rich" && (
                <div className="mt-4 rounded-lg border border-slate-800 bg-black/90 p-4 font-mono text-xs leading-relaxed text-slate-200">
                  <div className="mb-3 text-sky-400">
                    $ pi2py inspect logs/sessions/{detail.id}.jsonl
                  </div>

                  {/* Rich Panel */}
                  <div className="mb-4 rounded border border-cyan-800/80 p-3">
                    <div className="mb-1 font-bold text-cyan-300">
                      ╭─ Session: {detail.flowName} ({detail.status.toUpperCase()}) ─╮
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[11px] sm:grid-cols-4">
                      <div>
                        <span className="text-slate-500">Elapsed: </span>
                        <span className="text-amber-300">{formatMs(detail.totalElapsedMs)}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Tokens: </span>
                        <span className="text-sky-300">
                          {detail.totalUsage.total} ({detail.totalUsage.input}→
                          {detail.totalUsage.output})
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Steps: </span>
                        <span>
                          {detail.stepCount} ({detail.rounds}r)
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Bottleneck: </span>
                        <span className="text-rose-300">{slowestNode?.node ?? "—"}</span>
                      </div>
                    </div>
                  </div>

                  {/* Rich Node Breakdown Table */}
                  <div className="mb-4 overflow-x-auto">
                    <div className="mb-1 text-[11px] font-semibold text-slate-400">
                      Node Latency &amp; Token Breakdown
                    </div>
                    <div className="space-y-1 text-[11px]">
                      {detail.byNode.map((n) => (
                        <div key={n.node} className="grid grid-cols-12 gap-2">
                          <span className="col-span-2 font-semibold text-cyan-300">
                            {n.node} ×{n.calls}
                          </span>
                          <span className="col-span-3 truncate text-violet-300">
                            {n.modelsUsed.join(",")} ({n.thinkingLevels.join(",")})
                          </span>
                          <span className="col-span-3 text-amber-300">
                            {asciiBar(n.elapsedSharePct, 8)} {n.elapsedSharePct}% (
                            {formatMs(n.totalElapsedMs)})
                          </span>
                          <span className="col-span-4 text-sky-300">
                            {asciiBar(n.tokenSharePct, 8)} {n.tokenSharePct}% ({n.totalTokens} tok)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Rich Execution Tree */}
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-slate-400">
                      Execution Tree (parentId chain)
                    </div>
                    <div className="space-y-1 text-[11px]">
                      {detail.steps.map((s, idx) => {
                        const branch = idx === detail.steps.length - 1 ? "└──" : "├──";
                        const isLoop = s.transition?.startsWith("REJECTED");
                        return (
                          <div key={s.id} className="flex flex-wrap items-center gap-2">
                            <span className="text-slate-600">{branch}</span>
                            <span className={isLoop ? "text-amber-400" : "text-emerald-400"}>
                              {isLoop ? "↺" : "✓"}
                            </span>
                            <span className="font-semibold text-cyan-300">{s.node}</span>
                            <span className="text-slate-500">(r{s.round})</span>
                            <span className="text-violet-300">
                              [{s.effectiveConfig.model} · {s.effectiveConfig.thinkingLevel}]
                            </span>
                            <span className="text-amber-300">{formatMs(s.elapsedMs)}</span>
                            <span className="text-sky-300">
                              {s.usage.total} tok ({s.usage.input}→{s.usage.output})
                            </span>
                            {s.transition && (
                              <span className={isLoop ? "text-amber-400" : "text-emerald-400"}>
                                {s.transition}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {viewMode === "cards" && (
                <>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                        <Clock className="h-3.5 w-3.5 text-amber-400" />
                        总耗时
                      </div>
                      <div className="mt-1 font-mono text-lg font-bold text-amber-300">
                        {formatMs(detail.totalElapsedMs)}
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                        <Coins className="h-3.5 w-3.5 text-sky-400" />
                        总 Token
                      </div>
                      <div className="mt-1 font-mono text-lg font-bold text-sky-300">
                        {detail.totalUsage.total}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {detail.totalUsage.input} in / {detail.totalUsage.output} out
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                        <Layers className="h-3.5 w-3.5 text-emerald-400" />
                        步数 / 轮次
                      </div>
                      <div className="mt-1 font-mono text-lg font-bold text-slate-100">
                        {detail.stepCount}{" "}
                        <span className="text-xs font-normal text-slate-400">steps</span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {detail.rounds} round(s)
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                        <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                        瓶颈节点
                      </div>
                      <div className="mt-1 font-mono text-sm font-bold text-slate-100">
                        {slowestNode ? `${slowestNode.node} (${slowestNode.elapsedSharePct}%)` : "—"}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Token 最高:{" "}
                        {heaviestTokenNode
                          ? `${heaviestTokenNode.node} (${heaviestTokenNode.tokenSharePct}%)`
                          : "—"}
                      </div>
                    </div>
                  </div>

                  {detail.byNode.length > 0 && (
                    <div className="mt-5 space-y-2.5">
                      <div className="text-xs font-semibold tracking-wide text-slate-300 uppercase">
                        节点维度复盘（模型配置 · 耗时 &amp; Token 占比）
                      </div>
                      <div className="space-y-2">
                        {detail.byNode.map((n) => (
                          <div
                            key={n.node}
                            className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
                          >
                            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-mono">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-100">
                                  {n.node}{" "}
                                  <span className="text-[11px] font-normal text-slate-500">
                                    ×{n.calls}
                                  </span>
                                </span>
                                <span className="rounded bg-violet-950/60 px-1.5 py-0.5 text-[10px] text-violet-300 border border-violet-800/60">
                                  {n.modelsUsed.join(", ")} · {n.thinkingLevels.join(", ")}
                                </span>
                              </div>
                              <div className="flex items-center gap-4 text-[11px]">
                                <span className="text-amber-300">
                                  {formatMs(n.totalElapsedMs)} ({n.elapsedSharePct}%)
                                </span>
                                <span className="text-sky-300">
                                  {n.totalTokens} tok ({n.tokenSharePct}%)
                                </span>
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="h-1.5 overflow-hidden rounded bg-slate-800">
                                <div
                                  className="h-full bg-amber-400"
                                  style={{
                                    width: `${Math.min(100, Math.max(2, n.elapsedSharePct))}%`,
                                  }}
                                />
                              </div>
                              <div className="h-1.5 overflow-hidden rounded bg-slate-800">
                                <div
                                  className="h-full bg-sky-400"
                                  style={{
                                    width: `${Math.min(100, Math.max(2, n.tokenSharePct))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {viewMode === "cards" && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
                <h3 className="mb-3 text-xs font-semibold tracking-wide text-slate-300 uppercase">
                  单步执行轨迹（点击展开生效配置 / Prompt / Output）
                </h3>
                <div className="space-y-2">
                  {detail.steps.map((step) => {
                    const open = Boolean(expandedSteps[step.id]);
                    const isLoop = step.transition?.startsWith("REJECTED");
                    return (
                      <div
                        key={step.id}
                        className="rounded-lg border border-slate-800 bg-slate-950/70"
                      >
                        <button
                          type="button"
                          onClick={() => toggleStep(step.id)}
                          className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left font-mono text-xs hover:bg-slate-900/60"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            {open ? (
                              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                            )}
                            <span className="text-slate-500">#{step.seq}</span>
                            <span className="font-semibold text-sky-300">{step.node}</span>
                            <span className="text-[11px] text-slate-500">r{step.round}</span>
                            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-violet-300 border border-slate-800">
                              {step.effectiveConfig.model} · {step.effectiveConfig.thinkingLevel}
                            </span>
                            {step.transition && (
                              <span
                                className={`text-[11px] ${
                                  isLoop ? "text-amber-400" : "text-emerald-400"
                                }`}
                              >
                                {step.transition}
                              </span>
                            )}
                            {step.status === "error" && (
                              <span className="rounded bg-rose-950 px-1.5 py-0.5 text-[10px] text-rose-300">
                                ERROR
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 text-[11px]">
                            <span className="text-amber-300">{formatMs(step.elapsedMs)}</span>
                            <span className="text-sky-300">
                              {step.usage.total} tok ({step.usage.input}→{step.usage.output})
                            </span>
                          </div>
                        </button>

                        {open && (
                          <div className="space-y-2.5 border-t border-slate-800 p-3 text-xs">
                            <div>
                              <div className="mb-1 font-mono text-[10px] text-violet-400 uppercase">
                                Effective Config (apiKey never logged)
                              </div>
                              <pre className="whitespace-pre-wrap rounded bg-slate-900 p-2 font-mono text-[11px] text-violet-200">
                                {JSON.stringify(step.effectiveConfig)}
                              </pre>
                            </div>
                            {step.instructions && (
                              <div>
                                <div className="mb-1 font-mono text-[10px] text-slate-500 uppercase">
                                  Instructions
                                </div>
                                <pre className="whitespace-pre-wrap rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-300">
                                  {step.instructions}
                                </pre>
                              </div>
                            )}
                            <div>
                              <div className="mb-1 font-mono text-[10px] text-slate-500 uppercase">
                                Prompt
                              </div>
                              <pre className="whitespace-pre-wrap rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-300">
                                {step.prompt}
                              </pre>
                            </div>
                            {step.error ? (
                              <div>
                                <div className="mb-1 font-mono text-[10px] text-rose-400 uppercase">
                                  Error
                                </div>
                                <pre className="whitespace-pre-wrap rounded bg-rose-950/50 p-2 font-mono text-[11px] text-rose-200">
                                  {step.error}
                                </pre>
                              </div>
                            ) : (
                              <div>
                                <div className="mb-1 font-mono text-[10px] text-emerald-400 uppercase">
                                  Output
                                </div>
                                <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded bg-slate-900 p-2 font-mono text-[11px] text-emerald-200">
                                  {step.output || "—"}
                                </pre>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
