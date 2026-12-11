import { useState } from "react";
import { RefreshCw, Send, Terminal, CheckCircle2, XCircle } from "lucide-react";
import type { SidecarStatus } from "../types.ts";

interface Props {
  status: SidecarStatus | null;
  onRefresh: () => Promise<void>;
}

export function SidecarTab({ status, onRefresh }: Props) {
  const [echoPayload, setEchoPayload] = useState('{"hello":"pi2py"}');
  const [busyCmd, setBusyCmd] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<unknown>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  async function runCommand(command: string, payload?: Record<string, unknown>) {
    setBusyCmd(command);
    setLastError(null);
    try {
      const res = await fetch("/api/sidecar/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, payload }),
      });
      const json = await res.json();
      if (!res.ok) {
        setLastError(json.error || "Command failed");
      } else {
        setLastResult({ id: json.id, command: json.command, data: json.data, events: json.events });
      }
      await onRefresh();
    } catch (err) {
      setLastError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyCmd(null);
    }
  }

  async function handleEcho() {
    let parsed: unknown = echoPayload;
    try {
      parsed = JSON.parse(echoPayload);
    } catch {
      // pass as plain string if not JSON
    }
    await runCommand("echo", { payload: parsed });
  }

  async function handleRestart() {
    setBusyCmd("restart");
    setLastError(null);
    try {
      const res = await fetch("/api/sidecar/restart", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setLastError(json.error || "Restart failed");
      } else {
        setLastResult({ restarted: true, nodeVersion: json.sidecar?.nodeVersion });
      }
      await onRefresh();
    } catch (err) {
      setLastError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyCmd(null);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <section className="space-y-4 lg:col-span-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-wide text-slate-200 uppercase">
              Sidecar Process (JSONL Stdio)
            </h2>
            <button
              type="button"
              onClick={handleRestart}
              disabled={busyCmd !== null}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busyCmd === "restart" ? "animate-spin" : ""}`} />
              Restart
            </button>
          </div>

          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <dt className="text-xs text-slate-400">Process</dt>
              <dd className="mt-1 flex items-center gap-1.5 font-mono text-slate-100">
                {status?.alive ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>Running</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4 text-rose-400" />
                    <span>Stopped</span>
                  </>
                )}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <dt className="text-xs text-slate-400">Node / Protocol</dt>
              <dd className="mt-1 font-mono text-slate-100">
                {status?.nodeVersion ?? "—"} · v{status?.protocol ?? "—"}
              </dd>
            </div>
          </dl>

          <div className="mt-5 space-y-3">
            <div className="text-xs font-medium text-slate-400">Built-in RPC Commands</div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busyCmd !== null}
                onClick={() => runCommand("ping")}
                className="rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                ping
              </button>
              <button
                type="button"
                disabled={busyCmd !== null}
                onClick={() => runCommand("selfcheck")}
                className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                selfcheck
              </button>
              <button
                type="button"
                disabled={busyCmd !== null}
                onClick={() => runCommand("emit-test-event", { n: 42 })}
                className="rounded-lg bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-600 disabled:opacity-50"
              >
                emit-event
              </button>
            </div>

            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={echoPayload}
                onChange={(e) => setEchoPayload(e.target.value)}
                placeholder='{"hello":"pi2py"}'
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={busyCmd !== null}
                onClick={handleEcho}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                echo
              </button>
            </div>
          </div>

          {lastError && (
            <div className="mt-4 rounded-lg border border-rose-800/80 bg-rose-950/40 p-3 font-mono text-xs text-rose-200">
              {lastError}
            </div>
          )}

          {lastResult !== null && (
            <div className="mt-4">
              <div className="mb-1.5 text-xs font-medium text-slate-400">Last Response</div>
              <pre className="max-h-52 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300">
                {JSON.stringify(lastResult, null, 2)}
              </pre>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-300 uppercase">
            <Terminal className="h-4 w-4 text-slate-400" />
            Stderr Ring Buffer
          </div>
          <pre className="max-h-44 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-400">
            {status?.stderrTail?.length ? status.stderrTail.join("\n") : "(no stderr output yet)"}
          </pre>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wide text-slate-200 uppercase">
            JSONL Wire Traffic (TX / RX)
          </h2>
          <span className="font-mono text-xs text-slate-400">
            {status?.wireLogs?.length ?? 0} frames
          </span>
        </div>
        <div className="max-h-[540px] space-y-2 overflow-auto pr-1">
          {status?.wireLogs?.length ? (
            [...status.wireLogs].reverse().map((frame, i) => (
              <div
                key={`${frame.ts}-${i}`}
                className="rounded-lg border border-slate-800 bg-slate-950/80 p-3 font-mono text-xs"
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span
                    className={
                      frame.direction === "tx"
                        ? "font-semibold text-sky-400"
                        : "font-semibold text-emerald-400"
                    }
                  >
                    {frame.direction === "tx" ? "→ TX (host → sidecar)" : "← RX (sidecar → host)"}
                  </span>
                  <span className="text-slate-500">
                    {new Date(frame.ts).toLocaleTimeString()}
                  </span>
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap break-all text-slate-300">
                  {JSON.stringify(frame.record)}
                </pre>
              </div>
            ))
          ) : (
            <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
              Send a command like <span className="font-mono text-slate-300">ping</span> or{" "}
              <span className="font-mono text-slate-300">selfcheck</span> to inspect JSONL frames.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
