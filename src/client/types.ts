export interface WireLogEntry {
  ts: number;
  direction: "tx" | "rx";
  record: Record<string, unknown>;
}

export interface SidecarStatus {
  alive: boolean;
  nodeVersion: string | null;
  protocol: number | null;
  exitCode: number | null;
  lastError: string | null;
  activeRequestId: string | null;
  stderrTail: string[];
  wireLogs: WireLogEntry[];
}

export interface ProviderDefaults {
  providerId: string;
  providerName: string;
  baseUrl: string;
  api: "openai-completions" | "anthropic-messages" | "openai-responses";
  model: string;
  sessionHeader: string;
  hasApiKey: boolean;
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

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface GraphNodeSpec {
  id: string;
  role: string;
  instructions: string;
  promptTemplate: string;
  nextNode: string;
  loopBackNode?: string;
  approvePrefix?: string;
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

export interface DocMeta {
  slug: string;
  title: string;
}
