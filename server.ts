import express, { type Request, type Response } from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEMO_MCP_SERVER_SCRIPT,
  buildInstructions,
  sidecarManager,
  totalUsage,
  type SidecarRecord,
} from "./server/sidecar-manager.ts";
import {
  DEFAULT_FLOW_SPEC,
  generatePydanticGraphCode,
  generateTomlConfig,
  parseRuntimeOverrides,
  renderMermaid,
  runGraphFlow,
  type GraphFlowSpec,
  type GraphNodeSpec,
  type ProviderConfig,
  type ThinkingLevel,
} from "./server/flow-runner.ts";
import {
  SessionRecorder,
  deleteSession,
  getSessionDetail,
  listSessions,
  normalizeUsage,
} from "./server/session-store.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";

const ALLOWED_SIDECAR_COMMANDS = new Set([
  "ping",
  "echo",
  "selfcheck",
  "emit-test-event",
]);

const ALLOWED_APIS = new Set([
  "openai-completions",
  "anthropic-messages",
  "openai-responses",
]);

const ALLOWED_THINKING_LEVELS = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

const DOC_FILES: Record<string, { title: string; file: string }> = {
  "framework-api": { title: "二开接口与 CLI 规范", file: "framework-api.md" },
  index: { title: "首页 / 快速开始", file: "index.md" },
  sidecar: { title: "Sidecar 机制", file: "sidecar.md" },
  "tools-mcp": { title: "工具调用（MCP）", file: "tools-mcp.md" },
  flow: { title: "流程编排（Flow）", file: "flow.md" },
};

function defaultProviderMeta() {
  const model = process.env.PI2PY_MODEL || "dots3-note-prev";
  const api = ALLOWED_APIS.has(process.env.PI2PY_PROVIDER_API || "")
    ? (process.env.PI2PY_PROVIDER_API as ProviderConfig["api"])
    : "openai-completions";
  return {
    providerId: process.env.PI2PY_PROVIDER_ID || "dianxian-note",
    providerName: process.env.PI2PY_PROVIDER_NAME || "Diandian Note Prev",
    baseUrl: process.env.PI2PY_TEST_BASE_URL || "https://note3-prev-api.askdiandian.com/v1",
    api,
    model,
    sessionHeader: process.env.PI2PY_SESSION_HEADER || "",
    hasApiKey: Boolean(process.env.PI2PY_TEST_API_KEY?.trim()),
  };
}

function buildProviderConfig(overrides?: {
  providerId?: string;
  providerName?: string;
  baseUrl?: string;
  api?: string;
  model?: string;
  sessionHeader?: string;
}): { model: string; provider: ProviderConfig } {
  const defaults = defaultProviderMeta();
  const modelId = (overrides?.model || defaults.model).trim();
  const api = ALLOWED_APIS.has(overrides?.api || "")
    ? (overrides!.api as ProviderConfig["api"])
    : defaults.api;
  const baseUrl = (overrides?.baseUrl || defaults.baseUrl).trim();
  const providerId = (overrides?.providerId || defaults.providerId).trim();
  const providerName = (overrides?.providerName || defaults.providerName).trim();
  const sessionHeader = (overrides?.sessionHeader ?? defaults.sessionHeader).trim();

  const provider: ProviderConfig = {
    id: providerId,
    name: providerName,
    baseUrl,
    api,
    apiKey: process.env.PI2PY_TEST_API_KEY || "",
    ...(sessionHeader ? { sessionHeader } : {}),
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_tokens",
    },
    models: [
      {
        id: modelId,
        name: modelId,
        reasoning: true,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 16384,
      },
    ],
  };

  return { model: modelId, provider };
}

function resolveMcpServers(useDemoMcp: boolean, httpUrls?: string[]): Array<Record<string, unknown>> {
  const servers: Array<Record<string, unknown>> = [];
  if (useDemoMcp) {
    servers.push({
      command: process.execPath,
      args: [DEMO_MCP_SERVER_SCRIPT],
    });
  }
  for (const rawUrl of httpUrls ?? []) {
    const trimmed = rawUrl.trim();
    if (!trimmed) continue;
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`MCP server URL must use http or https: ${trimmed}`);
    }
    servers.push({ url: parsed.toString() });
  }
  return servers;
}

function sanitizeThinking(val: unknown): ThinkingLevel | "" {
  const s = String(val ?? "").trim();
  return ALLOWED_THINKING_LEVELS.has(s) ? (s as ThinkingLevel) : "";
}

function sanitizeFlowSpec(raw: unknown): GraphFlowSpec {
  if (!raw || typeof raw !== "object") return DEFAULT_FLOW_SPEC;
  const obj = raw as Record<string, unknown>;
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  if (rawNodes.length === 0) return DEFAULT_FLOW_SPEC;

  const nodes: GraphNodeSpec[] = [];
  for (const item of rawNodes.slice(0, 12)) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    const id = String(n.id ?? "").replace(/[^A-Za-z0-9_]+/g, "").trim();
    if (!id) continue;
    const thinkingLevel = sanitizeThinking(n.thinkingLevel);
    nodes.push({
      id,
      role: String(n.role ?? id).trim().slice(0, 48),
      instructions: String(n.instructions ?? "").trim(),
      promptTemplate: String(n.promptTemplate ?? "{{task}}").trim(),
      nextNode: String(n.nextNode ?? "End").trim() || "End",
      ...(n.loopBackNode ? { loopBackNode: String(n.loopBackNode).trim() } : {}),
      ...(n.approvePrefix ? { approvePrefix: String(n.approvePrefix).trim() } : {}),
      ...(n.providerId ? { providerId: String(n.providerId).trim() } : {}),
      ...(n.model ? { model: String(n.model).trim() } : {}),
      ...(thinkingLevel ? { thinkingLevel } : {}),
    });
  }
  if (nodes.length === 0) return DEFAULT_FLOW_SPEC;

  const rawDef =
    obj.defaults && typeof obj.defaults === "object"
      ? (obj.defaults as Record<string, unknown>)
      : null;

  const defaults = rawDef
    ? {
        providerId: String(rawDef.providerId ?? "dianxian-note").trim() || "dianxian-note",
        model: String(rawDef.model ?? "dots3-note-prev").trim() || "dots3-note-prev",
        thinkingLevel: sanitizeThinking(rawDef.thinkingLevel) || "medium",
      }
    : DEFAULT_FLOW_SPEC.defaults;

  const maxRoundsNum = Number(obj.maxRounds);
  return {
    id: String(obj.id ?? "custom-flow").trim() || "custom-flow",
    name: String(obj.name ?? "custom-flow").trim() || "custom-flow",
    description: String(obj.description ?? "").trim(),
    maxRounds: Number.isFinite(maxRoundsNum) ? Math.min(8, Math.max(1, Math.round(maxRoundsNum))) : 2,
    defaults,
    nodes,
  };
}

function sendSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  sidecarManager.ensureStarted().catch((err) => {
    console.warn("[pi2py] sidecar initial start deferred:", err instanceof Error ? err.message : String(err));
  });

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, sidecar: sidecarManager.getStatus().alive });
  });

  app.get("/api/status", async (_req: Request, res: Response) => {
    try {
      await sidecarManager.ensureStarted();
    } catch {
      // report status even if sidecar failed to start
    }
    res.json({
      sidecar: sidecarManager.getStatus(),
      defaults: defaultProviderMeta(),
    });
  });

  app.post("/api/sidecar/command", async (req: Request, res: Response) => {
    const { command, payload } = req.body ?? {};
    if (typeof command !== "string" || !ALLOWED_SIDECAR_COMMANDS.has(command)) {
      res.status(400).json({
        error: `Unsupported command. Allowed: ${Array.from(ALLOWED_SIDECAR_COMMANDS).join(", ")}`,
      });
      return;
    }

    const events: SidecarRecord[] = [];
    try {
      const { id, data } = await sidecarManager.request(
        command,
        payload && typeof payload === "object" ? (payload as SidecarRecord) : {},
        {
          timeoutMs: 15000,
          onEvent: (evt) => events.push(evt),
        },
      );
      res.json({ id, command, data, events, sidecar: sidecarManager.getStatus() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
        sidecar: sidecarManager.getStatus(),
      });
    }
  });

  app.post("/api/sidecar/restart", async (_req: Request, res: Response) => {
    try {
      await sidecarManager.restart();
      res.json({ ok: true, sidecar: sidecarManager.getStatus() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
        sidecar: sidecarManager.getStatus(),
      });
    }
  });

  app.post("/api/agent/abort", (req: Request, res: Response) => {
    const id = typeof req.body?.id === "string" ? req.body.id : undefined;
    const aborted = sidecarManager.abort(id);
    res.json({ aborted });
  });

  app.post("/api/agent/run", async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const input = typeof body.input === "string" ? body.input.trim() : "";
    if (!input) {
      res.status(400).json({ error: "input is required" });
      return;
    }

    const thinkingLevel =
      typeof body.thinkingLevel === "string" && body.thinkingLevel
        ? body.thinkingLevel
        : undefined;
    if (thinkingLevel && !ALLOWED_THINKING_LEVELS.has(thinkingLevel)) {
      res.status(400).json({ error: `invalid thinkingLevel: ${thinkingLevel}` });
      return;
    }

    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : "agent";
    const { model, provider } = buildProviderConfig(body.provider);
    if (!provider.apiKey) {
      res.status(400).json({
        error:
          "PI2PY_TEST_API_KEY is not set on the server. Add PI2PY_TEST_API_KEY in environment settings to invoke live LLM providers, or test the Sidecar Inspector / Simulated Flow.",
      });
      return;
    }

    let mcpServers: Array<Record<string, unknown>>;
    try {
      mcpServers = resolveMcpServers(Boolean(body.useDemoMcp), body.mcpHttpUrls);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      return;
    }

    const instructions = buildInstructions(body.instructions, body.skillMarkdown);
    const effectiveConfig = {
      providerId: provider.id,
      model,
      thinkingLevel: thinkingLevel || "default",
      ...(mcpServers.length > 0 ? { mcpServers: mcpServers.map((_, i) => `mcp-${i + 1}`) } : {}),
    };
    const recorder = new SessionRecorder({
      kind: "agent",
      flowName: name,
      task: input,
      model,
      defaultThinkingLevel: thinkingLevel || "default",
      simulated: false,
    });
    const startedAt = Date.now();

    try {
      const { data } = await sidecarManager.request(
        "agent.run",
        {
          model,
          provider,
          input,
          ...(instructions ? { instructions } : {}),
          ...(thinkingLevel ? { thinkingLevel } : {}),
          ...(body.sessionId ? { sessionId: String(body.sessionId) } : {}),
          ...(mcpServers.length > 0 ? { mcpServers } : {}),
        },
        { timeoutMs: 120000 },
      );
      const finishedAt = Date.now();
      const messages = Array.isArray(data.messages) ? data.messages : [];
      const usage = normalizeUsage(totalUsage(messages));
      const content = String(data.content ?? "");
      sidecarManager.recordAudit({ name, input, content, usage });
      recorder.recordStep({
        node: name,
        role: "agent",
        round: 1,
        startedAt,
        finishedAt,
        effectiveConfig,
        transition: "→ End",
        instructions,
        prompt: input,
        output: content,
        usage,
        status: "ok",
      });
      recorder.finish({ rounds: 1, status: "ok" });
      res.json({ content, usage, messages, sessionId: recorder.id, elapsedMs: finishedAt - startedAt });
    } catch (err) {
      const finishedAt = Date.now();
      const msg = err instanceof Error ? err.message : String(err);
      sidecarManager.recordAudit({ name, input, error: msg });
      recorder.recordStep({
        node: name,
        role: "agent",
        round: 1,
        startedAt,
        finishedAt,
        effectiveConfig,
        instructions,
        prompt: input,
        status: "error",
        error: msg,
      });
      recorder.finish({ rounds: 1, status: "error", error: msg });
      res.status(502).json({ error: msg, sessionId: recorder.id });
    }
  });

  app.post("/api/agent/stream", async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const input = typeof body.input === "string" ? body.input.trim() : "";
    if (!input) {
      res.status(400).json({ error: "input is required" });
      return;
    }

    const thinkingLevel =
      typeof body.thinkingLevel === "string" && body.thinkingLevel
        ? body.thinkingLevel
        : undefined;
    if (thinkingLevel && !ALLOWED_THINKING_LEVELS.has(thinkingLevel)) {
      res.status(400).json({ error: `invalid thinkingLevel: ${thinkingLevel}` });
      return;
    }

    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : "agent";
    const { model, provider } = buildProviderConfig(body.provider);
    if (!provider.apiKey) {
      res.status(400).json({
        error:
          "PI2PY_TEST_API_KEY is not set on the server. Add PI2PY_TEST_API_KEY in environment settings to run live streaming calls.",
      });
      return;
    }

    let mcpServers: Array<Record<string, unknown>>;
    try {
      mcpServers = resolveMcpServers(Boolean(body.useDemoMcp), body.mcpHttpUrls);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      return;
    }

    const instructions = buildInstructions(body.instructions, body.skillMarkdown);
    const effectiveConfig = {
      providerId: provider.id,
      model,
      thinkingLevel: thinkingLevel || "default",
      ...(mcpServers.length > 0 ? { mcpServers: mcpServers.map((_, i) => `mcp-${i + 1}`) } : {}),
    };
    const recorder = new SessionRecorder({
      kind: "agent",
      flowName: name,
      task: input,
      model,
      defaultThinkingLevel: thinkingLevel || "default",
      simulated: false,
    });
    const startedAt = Date.now();

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    try {
      const { data } = await sidecarManager.request(
        "agent.run",
        {
          model,
          provider,
          input,
          stream: true,
          ...(instructions ? { instructions } : {}),
          ...(thinkingLevel ? { thinkingLevel } : {}),
          ...(body.sessionId ? { sessionId: String(body.sessionId) } : {}),
          ...(mcpServers.length > 0 ? { mcpServers } : {}),
        },
        {
          timeoutMs: 120000,
          onEvent: (record) => {
            if (record.kind === "agent" && record.event) {
              sendSse(res, "agent_event", record.event);
            }
          },
        },
      );
      const finishedAt = Date.now();
      const messages = Array.isArray(data.messages) ? data.messages : [];
      const usage = normalizeUsage(totalUsage(messages));
      const content = String(data.content ?? "");
      sidecarManager.recordAudit({ name, input, content, usage });
      recorder.recordStep({
        node: name,
        role: "agent",
        round: 1,
        startedAt,
        finishedAt,
        effectiveConfig,
        transition: "→ End",
        instructions,
        prompt: input,
        output: content,
        usage,
        status: "ok",
      });
      recorder.finish({ rounds: 1, status: "ok" });
      sendSse(res, "done", {
        content,
        usage,
        messages,
        sessionId: recorder.id,
        elapsedMs: finishedAt - startedAt,
      });
    } catch (err) {
      const finishedAt = Date.now();
      const msg = err instanceof Error ? err.message : String(err);
      sidecarManager.recordAudit({ name, input, error: msg });
      recorder.recordStep({
        node: name,
        role: "agent",
        round: 1,
        startedAt,
        finishedAt,
        effectiveConfig,
        instructions,
        prompt: input,
        status: "error",
        error: msg,
      });
      recorder.finish({ rounds: 1, status: "error", error: msg });
      sendSse(res, "error", { error: msg, sessionId: recorder.id });
    } finally {
      res.end();
    }
  });

  app.get("/api/audit", (_req: Request, res: Response) => {
    res.json({ entries: sidecarManager.getAuditLogs() });
  });

  app.delete("/api/audit", (_req: Request, res: Response) => {
    sidecarManager.clearAuditLogs();
    res.json({ ok: true });
  });

  // --- Flows ---
  app.get("/api/flows", (_req: Request, res: Response) => {
    res.json({
      defaultFlow: DEFAULT_FLOW_SPEC,
      mermaid: renderMermaid(DEFAULT_FLOW_SPEC),
      pythonCode: generatePydanticGraphCode(DEFAULT_FLOW_SPEC),
      tomlConfig: generateTomlConfig(DEFAULT_FLOW_SPEC),
      hasApiKey: defaultProviderMeta().hasApiKey,
    });
  });

  app.post("/api/flows/render", (req: Request, res: Response) => {
    const spec = sanitizeFlowSpec(req.body?.flow);
    res.json({
      flow: spec,
      mermaid: renderMermaid(spec),
      pythonCode: generatePydanticGraphCode(spec),
      tomlConfig: generateTomlConfig(spec),
    });
  });

  app.post("/api/flows/run", async (req: Request, res: Response) => {
    const task =
      typeof req.body?.task === "string" && req.body.task.trim()
        ? req.body.task.trim()
        : "写一个把 JSONL 日志按天切分的函数";
    const spec = sanitizeFlowSpec(req.body?.flow);
    const runtimeOverrides = parseRuntimeOverrides(req.body?.runtimeOverrides);
    const { model, provider } = buildProviderConfig(req.body?.provider);
    const simulated = Boolean(req.body?.simulate) || !provider.apiKey;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    await runGraphFlow(spec, task, model, provider, simulated, runtimeOverrides, (evt) => {
      sendSse(res, "flow_event", evt);
    });
    res.end();
  });

  // --- Sessions ---
  app.get("/api/sessions", (_req: Request, res: Response) => {
    res.json({ sessions: listSessions() });
  });

  app.get("/api/sessions/:id", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const detail = getSessionDetail(id);
    if (!detail) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    res.json(detail);
  });

  app.get("/api/sessions/:id/jsonl", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const detail = getSessionDetail(id);
    if (!detail) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${detail.id}.jsonl"`);
    res.send(detail.jsonl);
  });

  app.delete("/api/sessions/:id", (req: Request, res: Response) => {
    const id = String(req.params.id || "");
    const removed = deleteSession(id);
    if (!removed) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    res.json({ ok: true });
  });

  // --- Docs ---
  app.get("/api/docs", (_req: Request, res: Response) => {
    res.json({
      docs: Object.entries(DOC_FILES).map(([slug, meta]) => ({
        slug,
        title: meta.title,
      })),
    });
  });

  app.get("/api/docs/:slug", async (req: Request, res: Response) => {
    const slug = String(req.params.slug || "");
    const entry = DOC_FILES[slug];
    if (!entry) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    try {
      const content = await fs.readFile(path.join(__dirname, "docs", entry.file), "utf8");
      res.json({ slug, title: entry.title, content });
    } catch {
      res.status(404).json({ error: "Document file unavailable" });
    }
  });

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`pi2py web server listening on http://${HOST}:${PORT}`);
  });

  const shutdown = async () => {
    await sidecarManager.close();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

createServer().catch((err) => {
  console.error("Failed to start pi2py server:", err);
  process.exit(1);
});
