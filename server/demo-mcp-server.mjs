// Minimal stdio MCP server ported from tests/mcp_server.py.
// Implements initialize handshake, tools/list, and tools/call for `add` and `fail`.

const TOOLS = [
  {
    name: "add",
    description: "Add two integers.",
    inputSchema: {
      type: "object",
      properties: {
        a: { type: "integer" },
        b: { type: "integer" },
      },
      required: ["a", "b"],
    },
  },
  {
    name: "fail",
    description: "Always fails.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

function handle(msg) {
  const method = msg.method;
  if (method === "initialize") {
    return {
      protocolVersion: msg.params?.protocolVersion ?? "2024-11-05",
      capabilities: {},
      serverInfo: { name: "pi2py-demo-mcp", version: "1.0" },
    };
  }
  if (method === "notifications/initialized") {
    return null;
  }
  if (method === "tools/list") {
    return { tools: TOOLS };
  }
  if (method === "tools/call") {
    const name = msg.params?.name;
    const args = msg.params?.arguments ?? {};
    if (name === "add") {
      const a = Number(args.a ?? 0);
      const b = Number(args.b ?? 0);
      return { content: [{ type: "text", text: String(a + b) }] };
    }
    if (name === "fail") {
      return { content: [{ type: "text", text: "boom" }], isError: true };
    }
    throw new Error(`unknown tool: ${name}`);
  }
  throw new Error(`unknown method: ${method}`);
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      const result = handle(msg);
      if (result !== null && msg.id !== undefined) {
        process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n`);
      }
    } catch (err) {
      process.stderr.write(`[demo-mcp] error: ${err?.message ?? String(err)}\n`);
    }
  }
});
