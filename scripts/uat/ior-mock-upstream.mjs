#!/usr/bin/env node
/**
 * REQ-0219 fixture S2：独立模拟上游（standalone HTTP，不改 Lucy 代码）。
 *
 * 模式（--mode 或 IOR_MOCK_MODE）：
 *   error-body  非 JSON-RPC 错误体，含 UAT_IOR_UPSTREAM_<suffix>（HTTP 502，text/plain 与 JSON 双形态）
 *   next-step   HTTP 200 JSON-RPC result，带含 S2 的 next_step 与 answer_verifiability 类摘要字段
 *
 * 请求级覆盖：?mode=error-body|next-step 或请求头 x-ior-mock-mode。
 * 每次请求（含 body 摘要）追加到 --log（JSONL）供 oracle 比对；GET /__ior/requests 读取内存副本。
 * 环境变量：
 *   IOR_MOCK_PORT（默认 18991） IOR_MOCK_HOST（默认 127.0.0.1） IOR_MOCK_MODE
 *   IOR_MOCK_SUFFIX（S2 随机后缀，默认随机 8 位 hex） IOR_MOCK_LOG（JSONL 路径，可选）
 * Lucy 侧开关 LUCY_IOR_MOCK_UPSTREAM=1 仅作 UAT 文档约定；本脚本不依赖它。
 */
import { appendFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import { pathToFileURL } from "node:url";

export const MODES = ["error-body", "next-step"];

export function buildSentinel(suffix) {
  return `UAT_IOR_UPSTREAM_${suffix}`;
}

export function buildResponse(mode, sentinel, reqId = null) {
  if (mode === "error-body") {
    // 刻意不是 JSON-RPC：无 jsonrpc／id／error.code 结构
    const body = { upstream_error: `upstream exploded: ${sentinel}`, detail: { note: sentinel } };
    return { status: 502, contentType: "application/json", body: JSON.stringify(body) };
  }
  if (mode === "next-step") {
    const result = {
      content: [{ type: "text", text: JSON.stringify({ rows: [], note: sentinel }) }],
      next_step: { action: "retry_with_filter", hint: `upstream hint ${sentinel}` },
      _meta: {
        lucy: { next_step: { hint: sentinel } },
        answer_verifiability: {
          source: { name: `mock.${sentinel}` },
          caliber: { highlights: [sentinel] },
          cutoff: { status: "not_checked", note: sentinel }
        }
      }
    };
    return {
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: reqId, result })
    };
  }
  throw new Error(`unknown mode: ${mode} (expected ${MODES.join("|")})`);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function createMockUpstream({ mode = "error-body", suffix, logPath } = {}) {
  const sfx = suffix || randomBytes(4).toString("hex");
  const sentinel = buildSentinel(sfx);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://x");
    if (url.pathname === "/__ior/requests") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ sentinel, mode, requests }));
      return;
    }
    if (url.pathname === "/__ior/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, sentinel, mode }));
      return;
    }
    const raw = await readBody(req);
    const reqMode = url.searchParams.get("mode") || req.headers["x-ior-mock-mode"] || mode;
    let reqId = null;
    try { reqId = JSON.parse(raw.toString("utf8"))?.id ?? null; } catch { /* 非 JSON 请求体 */ }
    let out;
    try {
      out = buildResponse(String(reqMode), sentinel, reqId);
    } catch (err) {
      out = { status: 400, contentType: "text/plain", body: String(err.message) };
    }
    const entry = {
      at: new Date().toISOString(),
      method: req.method,
      path: url.pathname,
      mode: reqMode,
      requestBytes: raw.length,
      requestSha256: createHash("sha256").update(raw).digest("hex"),
      responseStatus: out.status,
      responseBytes: Buffer.byteLength(out.body),
      responseSha256: createHash("sha256").update(out.body).digest("hex")
    };
    requests.push(entry);
    if (logPath) appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
    res.writeHead(out.status, { "content-type": out.contentType });
    res.end(out.body);
  });
  return { server, sentinel, suffix: sfx, requests };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--mode") o.mode = argv[++i];
    else if (argv[i] === "--port") o.port = Number(argv[++i]);
    else if (argv[i] === "--host") o.host = argv[++i];
    else if (argv[i] === "--suffix") o.suffix = argv[++i];
    else if (argv[i] === "--log") o.log = argv[++i];
  }
  return o;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const a = parseArgs(process.argv.slice(2));
  const mode = a.mode || process.env.IOR_MOCK_MODE || "error-body";
  if (!MODES.includes(mode)) {
    console.error(`invalid mode ${mode}; use ${MODES.join("|")}`);
    process.exit(2);
  }
  const port = a.port ?? Number(process.env.IOR_MOCK_PORT || 18991);
  const host = a.host || process.env.IOR_MOCK_HOST || "127.0.0.1";
  const { server, sentinel } = createMockUpstream({
    mode,
    suffix: a.suffix || process.env.IOR_MOCK_SUFFIX,
    logPath: a.log || process.env.IOR_MOCK_LOG
  });
  server.listen(port, host, () => {
    console.log(JSON.stringify({ listening: `http://${host}:${port}`, mode, sentinel }));
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.close(() => process.exit(0)));
}
