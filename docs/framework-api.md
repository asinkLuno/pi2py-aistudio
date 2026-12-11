# pi2py 二开框架接口、配置与 Rich CLI 规范

> 定位：面向 `pi`（`@earendil-works/pi-agent-core`）的轻量二开框架。业务层的流程编排与完成判定归应用代码（`pydantic-graph`），框架只负责：**共享 sidecar、三层参数路由、MCP/Skill 接入、Rich 终端可视化，以及纯文本 JSONL Session 留痕复盘**。

## 1. 三层对外接口

### 执行层：`Agent`
- `Agent(model, provider, instructions, skills, mcp_servers, thinking_level, session_dir)`
- `run(input) -> RunOutput` / `run(input, stream=True) -> Iterator[RunEvent]` / `run_skill(skill, input)`
- `RunOutput` 字段：`content`、`usage`（汇总后的 `input` / `output` / `total`）、`elapsed_ms`、`messages`、`session_path`

### 编排层：`Flow` / `PiDeps` / `NodeConfig` / `ask`
- `PiDeps(model, provider, thinking_level, node_configs, mcp_servers, session_dir, on_step)`
  - 整张图共享一条 `PiProcess` sidecar 与同一个 `JsonlSessionRecorder`。
- `ask(ctx, prompt, *, name, instructions, skills, model, thinking_level, mcp_servers) -> RunOutput`
  - 在 `pydantic-graph` 的 `BaseNode.run` 中一行调用 `pi`，自动解析该节点的生效配置并追加一条 `step` 记录到当前 `.jsonl` session。
- `Flow(state_type, output_type, name).add(*nodes)`
  - `render()` 输出静态 Mermaid `stateDiagram-v2`
  - `run(state, deps=..., verbose=True)` 同步执行到底，并支持通过节点返回边自由表达业务循环（如 `Review -> Code | End[str]`）。

### 扩展与复盘层（无数据库绑定）
- **工具扩展**：统一通过标准 `McpServer(command/args | url)` 接入，业务库连接与权限留在业务侧。
- **执行留痕**：默认写入 `logs/sessions/<ts>_<flow>_<id>.jsonl`，同时提供 `on_step(StepRecord)` 钩子给二开方按需外接监控。

## 2. 三层参数配置与覆盖优先级（低 → 高）

1. **全局默认层（`pi2py.toml` `[defaults]` / `PiDeps`）**：集中注册 `providers`（兼容 pi `models.json`）与默认 `model` / `thinking_level`。
2. **节点级配置层（`[nodes.<NodeName>]` / `node_configs`）**：按节点名指定不同模型与推理档位（例如 `Plan` 用 `high`、`Review` 用快模型 `low`），无需改动业务节点代码即可对比效果。
3. **CLI 运行时覆盖层（`--set`）**：最高优先级，支持 `NodeName.model=...`、`NodeName.thinking=...`、`NodeName.provider=...` 或 `provider/model` 简写。

```toml
[flow]
name = "plan-code-review"
max_rounds = 2
session_dir = "logs/sessions"

[defaults]
provider = "dianxian-note"
model = "dots3-note-prev"
thinking_level = "medium"

[nodes.Plan]
model = "dots3-note-prev"
thinking_level = "high"

[nodes.Review]
model = "dots3-note-fast"
thinking_level = "low"
```

## 3. 纯文本 JSONL Session 协议

每次运行对应一个独立追加式 `.jsonl` 文件（无锁、可 Git/Syncthing 同步、可直接用 DuckDB 查询），**绝不记录 `apiKey`**：

```json
{"type":"session","version":1,"id":"20261211_plan-code-review_a1b2","kind":"flow","flowName":"plan-code-review","task":"...","model":"dots3-note-prev","startedAt":1796950125607}
{"type":"step","id":"s1","parentId":null,"seq":1,"node":"Plan","role":"architect","round":1,"elapsedMs":312,"effectiveConfig":{"providerId":"dianxian-note","model":"dots3-note-prev","thinkingLevel":"high"},"transition":"→ Code","prompt":"...","output":"...","usage":{"input":64,"output":124,"total":188},"status":"ok"}
{"type":"session_end","id":"20261211_plan-code-review_a1b2","finishedAt":1796950127447,"totalElapsedMs":1840,"totalUsage":{"input":715,"output":589,"total":1304},"rounds":2,"stepCount":5,"status":"ok"}
```

## 4. Rich CLI 规范

```bash
# 运行流程并临时覆盖节点参数
pi2py run flow.py --config pi2py.toml --set Plan.thinking=high --set Review.model=dots3-note-fast

# 查看历史 Session 列表（Rich Table）
pi2py sessions --dir logs/sessions

# 终端复盘某次 Session（总览 Panel + 节点耗时/Token 占比 Table + 步骤 Tree）
pi2py inspect logs/sessions/20261211_plan-code-review_a1b2.jsonl
```

运行态终端输出样式：

```text
─── plan-code-review · logs/sessions/20261211_plan-code-review_a1b2.jsonl ───
✓ Plan   (r1)  [dots3-note-prev · high]    0.41s   244 tok (64→180)   → Code
✓ Code   (r1)  [dots3-note-prev · medium]  0.48s   368 tok (140→228)  → Review
↺ Review (r1)  [dots3-note-fast · low]     0.15s   212 tok (164→48)   REJECTED → Code
✓ Code   (r2)  [dots3-note-prev · medium]  0.49s   410 tok (182→228)  → Review
✓ Review (r2)  [dots3-note-fast · low]     0.14s   228 tok (180→48)   APPROVED → End
```
