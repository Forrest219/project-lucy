// 直连 MCP 客户端（不经模型）：用于确定性的工具层用例与环境预检。
// Token 只从调用方传入，不写日志；调用方负责在落盘前脱敏（见 redact.mjs）。

export async function mcpSession(token, url) {
  let sid = "";
  let id = 0;
  async function rpc(method, params, notify = false) {
    const t0 = performance.now();
    const doFetch = () =>
      fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${token}`,
          ...(sid ? { "mcp-session-id": sid } : {})
        },
        body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: ++id }), method, params })
      });
    // 服务端重启后本进程池里的 keep-alive 连接是死的（EPIPE）；重试一次属客户端侧问题，不算被测缺陷。
    const res = await doFetch().catch(async () => {
      await new Promise((r) => setTimeout(r, 500));
      return doFetch();
    });
    sid = res.headers.get("mcp-session-id") ?? sid;
    const text = await res.text();
    let data = null;
    if (text.includes("data:")) data = JSON.parse(text.split("\n").filter((l) => l.startsWith("data:")).pop().slice(5));
    else if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text.slice(0, 300) };
      }
    }
    return { status: res.status, ms: Math.round(performance.now() - t0), data };
  }
  const init = await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "qa-regression", version: "1" } });
  if (init.status >= 400) throw new Error(`initialize HTTP ${init.status}`);
  await rpc("notifications/initialized", {}, true);
  return {
    async listTools() {
      return (await rpc("tools/list", {})).data?.result?.tools ?? [];
    },
    async call(name, args) {
      return summarizeToolResult(await rpc("tools/call", { name, arguments: args }));
    }
  };
}

/** 把 tools/call 返回规整成断言用的结构（不含任何 token）。 */
export function summarizeToolResult(r) {
  const res = r.data?.result;
  const text = (res?.content ?? []).map((c) => c.text ?? "").join("\n");
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* 拒绝/错误是纯文本 */
  }
  const L = res?._meta?.lucy;
  return {
    http: r.status,
    ms: r.ms,
    isError: Boolean(res?.isError),
    rpcError: r.data?.error ?? null,
    rawText: r.data?.raw ?? null,
    text,
    body,
    rows: Array.isArray(body?.rows) ? body.rows : null,
    rowCount: Array.isArray(body?.rows) ? body.rows.length : null,
    headers: body?.headers ?? null,
    sql: body?.sql ?? null,
    meta: L ? { effectiveLimit: L.guardrails?.effectiveLimit, truncated: L.result?.truncated, maxLimit: L.guardrails?.maxLimit } : null,
    denied: /Access denied/i.test(text) ? (text.match(/Access denied: (\w+)/)?.[1] ?? "denied") : null
  };
}
