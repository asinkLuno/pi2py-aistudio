import { useCallback, useEffect, useState } from "react";
import { Cpu, MessageSquare, GitBranch, BookOpen, BarChart3 } from "lucide-react";
import { SidecarTab } from "./components/SidecarTab.tsx";
import { AgentTab } from "./components/AgentTab.tsx";
import { FlowTab } from "./components/FlowTab.tsx";
import { SessionsTab } from "./components/SessionsTab.tsx";
import { DocsAndAuditTab } from "./components/DocsAndAuditTab.tsx";
import type {
  AuditEntry,
  ProviderDefaults,
  SessionSummary,
  SidecarStatus,
} from "./types.ts";

type TabId = "flow" | "sessions" | "agent" | "sidecar" | "docs";

export function App() {
  const [tab, setTab] = useState<TabId>("flow");
  const [status, setStatus] = useState<SidecarStatus | null>(null);
  const [defaults, setDefaults] = useState<ProviderDefaults | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/status");
      if (res.ok) {
        const json = await res.json();
        setStatus(json.sidecar ?? null);
        setDefaults(json.defaults ?? null);
      }
    } catch {
      // ignore transient poll failures
    }
  }, []);

  const refreshAudit = useCallback(async () => {
    try {
      const res = await fetch("/api/audit");
      if (res.ok) {
        const json = await res.json();
        setAuditEntries(Array.isArray(json.entries) ? json.entries : []);
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/sessions");
      if (res.ok) {
        const json = await res.json();
        setSessions(Array.isArray(json.sessions) ? json.sessions : []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    void refreshAudit();
    void refreshSessions();
  }, [refreshStatus, refreshAudit, refreshSessions]);

  const handleRunComplete = useCallback(async () => {
    await Promise.all([refreshStatus(), refreshAudit(), refreshSessions()]);
  }, [refreshStatus, refreshAudit, refreshSessions]);

  const handleOpenSession = useCallback((sessionId: string) => {
    setSelectedSessionId(sessionId);
    setTab("sessions");
  }, []);

  const tabs: Array<{ id: TabId; label: string; icon: typeof Cpu; count?: number }> = [
    { id: "flow", label: "Flow Graph", icon: GitBranch },
    { id: "sessions", label: "Sessions 复盘", icon: BarChart3, count: sessions.length },
    { id: "agent", label: "Agent Run", icon: MessageSquare },
    { id: "sidecar", label: "Sidecar RPC", icon: Cpu },
    { id: "docs", label: "Audit & Docs", icon: BookOpen },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-mono text-lg font-bold tracking-tight text-white">pi2py</h1>
              <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                pi-node graph · JSONL sessions
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Pi agent node orchestrator & plain-text JSONL execution retrospective (latency & token tracking)
            </p>
          </div>

          <nav className="flex flex-wrap gap-1.5">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-sky-600 text-white"
                      : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                  {t.count !== undefined && t.count > 0 && (
                    <span
                      className={`rounded px-1.5 py-0.2 font-mono text-[10px] ${
                        active ? "bg-sky-500 text-white" : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {t.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-6">
        {tab === "flow" && (
          <FlowTab onRunComplete={handleRunComplete} onOpenSession={handleOpenSession} />
        )}
        {tab === "sessions" && (
          <SessionsTab
            sessions={sessions}
            selectedSessionId={selectedSessionId}
            onSelectSession={setSelectedSessionId}
            onRefreshSessions={refreshSessions}
          />
        )}
        {tab === "agent" && <AgentTab defaults={defaults} onRunComplete={handleRunComplete} />}
        {tab === "sidecar" && <SidecarTab status={status} onRefresh={refreshStatus} />}
        {tab === "docs" && (
          <DocsAndAuditTab auditEntries={auditEntries} onRefreshAudit={refreshAudit} />
        )}
      </main>
    </div>
  );
}
