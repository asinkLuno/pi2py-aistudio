# pi2py (Node.js Web Workbench)

Web bridge and interactive console for the `pi` agent runtime (`@earendil-works/pi-agent-core` and `@earendil-works/pi-ai`), migrated from the Python `pi2py` wrapper to run natively in Node.js 22 on port 3000.

## Features

- **Sidecar RPC Inspector**: Runs the real `server/sidecar.mjs` JSONL stdio sidecar process with `ping`, `selfcheck`, `echo`, `emit-test-event`, restart, stderr ring buffer, and live TX/RX frame tracing.
- **Agent Runner**: Configures custom `models.json`-style providers (`openai-completions`, `anthropic-messages`, `openai-responses`), `thinkingLevel`, `SKILL.md` frontmatter injection, built-in stdio MCP tools (`add` / `fail`) or Streamable HTTP MCP URLs, SSE streaming, and abort support.
- **Flow Graph**: Visualizes and runs the `plan-code-review` flow (`Plan -> Code -> Review -> Code | End`) with Mermaid `stateDiagram-v2` rendering and dry-run or live execution.
- **Audit Logs & Docs**: Tracks per-run JSONL audit entries and serves the `docs/` documentation pages.

## Development

```bash
npm install
npm run dev
```

Set `PI2PY_TEST_API_KEY` (and optionally `PI2PY_TEST_BASE_URL`, `PI2PY_MODEL`) in your environment to run live provider calls.
