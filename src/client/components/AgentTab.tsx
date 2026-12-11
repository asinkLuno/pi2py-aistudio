import { useEffect, useState } from "react";
import { Play, Square, Wrench, AlertCircle } from "lucide-react";
import type { ProviderDefaults } from "../types.ts";

interface Props {
  defaults: ProviderDefaults | null;
  onRunComplete: () => Promise<void>;
}

const THINKING_LEVELS = ["", "off", "minimal", "low", "medium", "high", "xhigh", "max"];

export function AgentTab({ defaults, onRunComplete }: Props) {
  const [providerId, setProviderId] = useState("dianxian-note");
  const [baseUrl, setBaseUrl] = useState("https://note3-prev-api.askdiandian.com/v1");
  const [api, setApi] = useState<"openai-completions" | "anthropic-messages" | "openai-responses">(
    "openai-completions",
  );
  const [model, setModel] = useState("dots3-note-prev");
  const [sessionHeader, setSessionHeader] = useState("");
  const [thinkingLevel, setThinkingLevel] = useState("");
  const [instructions, setInstructions] = useState("用中文回答，保持简洁。");
  const [skillMarkdown, setSkillMarkdown] = useState("");
  const [input, setInput] = useState("用 add 工具计算 123 + 459，并简述 JSONL 协议特点。");
  const [stream, setStream] = useState(true);
  const [useDemoMcp, setUseDemoMcp] = useState(true);
  const [mcpHttpUrl, setMcpHttpUrl] = useState("");
  const [auditName, setAuditName] = useState("compute");

  const [running, setRunning] = useState(false);
  const [thinkingText, setThinkingText] = useState("");
  const [outputText, setOutputText] = useState("");
  const [toolEvents, setToolEvents] = useState<string[]>([]);
  const [usage, setUsage] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!defaults) return;
    setProviderId(defaults.providerId);
    setBaseUrl(defaults.baseUrl);
    setApi(defaults.api);
    setModel(defaults.model);
    setSessionHeader(defaults.sessionHeader);
  }, [defaults]);

  async function handleRun() {
    if (!input.trim() || running) return;
    setRunning(true);
    setThinkingText("");
    setOutputText("");
    setToolEvents([]);
    setUsage(null);
    setError(null);

    const body = {
      input,
      instructions,
      skillMarkdown: skillMarkdown.trim() || undefined,
      thinkingLevel: thinkingLevel || undefined,
      useDemoMcp,
      mcpHttpUrls: mcpHttpUrl.trim() ? [mcpHttpUrl.trim()] : [],
      name: auditName,
      provider: {
        providerId,
        baseUrl,
        api,
        model,
        sessionHeader,
      },
    };

    try {
      if (!stream) {
        const res = await fetch("/api/agent/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        if (!res.ok) {
          setError(json.error || "Agent run failed");
        } else {
          setOutputText(json.content || "");
          setUsage(json.usage || null);
        }
      } else {
        const res = await fetch("/api/agent/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok || !res.body) {
          const json = await res.json().catch(() => ({ error: "Stream failed" }));
          setError(json.error || "Stream failed");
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
            const eventMatch = /^event:\s*(.+)$/m.exec(frame);
            const dataMatch = /^data:\s*(.+)$/m.exec(frame);
            if (!eventMatch || !dataMatch) continue;
            const eventName = eventMatch[1].trim();
            const payload = JSON.parse(dataMatch[1]);
            if (eventName === "agent_event") {
              if (payload.type === "message_update") {
                const ame = payload.assistantMessageEvent ?? {};
                if (ame.type === "thinking_delta" && typeof ame.delta === "string") {
                  setThinkingText((prev) => prev + ame.delta);
                } else if (ame.type === "text_delta" && typeof ame.delta === "string") {
                  setOutputText((prev) => prev + ame.delta);
                }
              } else if (String(payload.type || "").startsWith("tool_execution")) {
                setToolEvents((prev) => [...prev, JSON.stringify(payload)]);
              }
            } else if (eventName === "done") {
              if (payload.content) setOutputText(payload.content);
              setUsage(payload.usage || null);
            } else if (eventName === "error") {
              setError(payload.error || "Agent stream error");
            }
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

  async function handleAbort() {
    await fetch("/api/agent/abort", { method: "POST" });
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wide text-slate-200 uppercase">
            Agent Configuration
          </h2>
          <span
            className={`rounded px-2 py-0.5 font-mono text-[11px] ${
              defaults?.hasApiKey
                ? "bg-emerald-950/70 text-emerald-300 border border-emerald-800"
                : "bg-amber-950/70 text-amber-300 border border-amber-800"
            }`}
          >
            {defaults?.hasApiKey ? "PI2PY_TEST_API_KEY set" : "API key env unset"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-xs text-slate-400">
            <span>Provider ID</span>
            <input
              value={providerId}
              onChange={(e) => setProviderId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
          <label className="space-y-1 text-xs text-slate-400">
            <span>Model ID</span>
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs text-slate-400">
          <span>Base URL</span>
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
        </label>

        <div className="grid grid-cols-3 gap-2">
          <label className="space-y-1 text-xs text-slate-400">
            <span>API Protocol</span>
            <select
              value={api}
              onChange={(e) =>
                setApi(
                  e.target.value as
                    | "openai-completions"
                    | "anthropic-messages"
                    | "openai-responses",
                )
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
            >
              <option value="openai-completions">openai-completions</option>
              <option value="anthropic-messages">anthropic-messages</option>
              <option value="openai-responses">openai-responses</option>
            </select>
          </label>
          <label className="space-y-1 text-xs text-slate-400">
            <span>Thinking</span>
            <select
              value={thinkingLevel}
              onChange={(e) => setThinkingLevel(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
            >
              {THINKING_LEVELS.map((lvl) => (
                <option key={lvl || "default"} value={lvl}>
                  {lvl || "default"}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-xs text-slate-400">
            <span>Audit Name</span>
            <input
              value={auditName}
              onChange={(e) => setAuditName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs text-slate-400">
          <span>Session Header (optional, e.g. x-opencode-session)</span>
          <input
            value={sessionHeader}
            onChange={(e) => setSessionHeader(e.target.value)}
            placeholder="x-opencode-session"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
        </label>

        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <Wrench className="h-3.5 w-3.5 text-sky-400" />
            MCP Tools
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={useDemoMcp}
              onChange={(e) => setUseDemoMcp(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900"
            />
            Attach built-in stdio MCP server (<code className="text-sky-300">add</code>,{" "}
            <code className="text-sky-300">fail</code>)
          </label>
          <input
            value={mcpHttpUrl}
            onChange={(e) => setMcpHttpUrl(e.target.value)}
            placeholder="Optional Streamable HTTP MCP URL (https://...)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
        </div>

        <label className="block space-y-1 text-xs text-slate-400">
          <span>Instructions (System Prompt)</span>
          <textarea
            rows={2}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          />
        </label>

        <label className="block space-y-1 text-xs text-slate-400">
          <span>Optional SKILL.md Injection (YAML frontmatter stripped automatically)</span>
          <textarea
            rows={2}
            value={skillMarkdown}
            onChange={(e) => setSkillMarkdown(e.target.value)}
            placeholder={"---\nname: example\n---\nAlways format numbers with commas."}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
        </label>
      </section>

      <section className="flex flex-col space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold tracking-wide text-slate-300 uppercase">
              Prompt Input
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={stream}
                onChange={(e) => setStream(e.target.checked)}
              />
              stream=True (SSE RunEvents)
            </label>
          </div>
          <textarea
            rows={3}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? "Running..." : "Agent.run()"}
            </button>
            {running && (
              <button
                type="button"
                onClick={handleAbort}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-700 bg-rose-950/60 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-900/60"
              >
                <Square className="h-3.5 w-3.5" />
                Abort
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-800/80 bg-rose-950/40 p-3 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {thinkingText && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="mb-1 font-mono text-[11px] text-slate-500 uppercase">
              Reasoning (thinking_delta)
            </div>
            <pre className="whitespace-pre-wrap font-mono text-xs text-slate-400">
              {thinkingText}
            </pre>
          </div>
        )}

        {toolEvents.length > 0 && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="mb-1 font-mono text-[11px] text-sky-400 uppercase">
              MCP Tool Execution Events
            </div>
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap font-mono text-xs text-slate-300">
              {toolEvents.join("\n")}
            </pre>
          </div>
        )}

        <div className="flex-1 rounded-lg border border-slate-800 bg-slate-950 p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[11px] text-slate-400 uppercase">
              RunOutput.content
            </span>
            {usage && Object.keys(usage).length > 0 && (
              <span className="font-mono text-[11px] text-emerald-400">
                usage: {JSON.stringify(usage)}
              </span>
            )}
          </div>
          <div className="min-h-40 whitespace-pre-wrap text-sm leading-relaxed text-slate-100">
            {outputText || (
              <span className="text-slate-500">
                Output will stream here. Configure PI2PY_TEST_API_KEY in server env to invoke a live
                custom provider endpoint.
              </span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
