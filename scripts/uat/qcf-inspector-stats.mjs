/**
 * In-container reader for live sync-capture stats via loopback inspector.
 * Metadata only. Run with: node /data/lucy/qcf-inspector-stats.mjs [reset]
 */
import { readFileSync } from "node:fs";

function listeningPorts() {
  const text = readFileSync("/proc/net/tcp", "utf8").trim().split("\n").slice(1);
  const ports = new Set();
  for (const line of text) {
    const cols = line.trim().split(/\s+/);
    const local = cols[1] ?? "";
    const state = cols[3] ?? "";
    if (state !== "0A") continue;
    const [ip, portHex] = local.split(":");
    if (ip !== "0100007F") continue;
    ports.add(Number.parseInt(portHex, 16));
  }
  return [...ports];
}

async function evaluate(wsUrl, expression) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  let nextId = 1;
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId;
      nextId += 1;
      const timer = setTimeout(() => reject(new Error("inspector_timeout")), 8000);
      const onMessage = (event) => {
        const payload = JSON.parse(String(event.data));
        if (payload.id !== id) return;
        clearTimeout(timer);
        ws.removeEventListener("message", onMessage);
        if (payload.error) reject(new Error(payload.error.message ?? "inspector_error"));
        else resolve(payload.result);
      };
      ws.addEventListener("message", onMessage);
      ws.send(JSON.stringify({ id, method, params }));
    });
  try {
    await send("Runtime.enable");
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result?.exceptionDetails) {
      throw new Error(result.exceptionDetails.text ?? "evaluate_failed");
    }
    return result?.result?.value;
  } finally {
    ws.close();
  }
}

const reset = process.argv[2] === "reset";
const expression = `(async () => {
  const argv = process.argv.join(" ");
  if (!argv.includes("server/index.ts") && !argv.includes("lucy-mcp-proxy")) {
    return { skip: true, pid: process.pid };
  }
  const mod = await import("/app/webui/server/proxy/question-cost-capture.ts");
  if (${reset ? "true" : "false"}) mod.resetSyncCaptureStats();
  const stats = mod.getSyncCaptureStats();
  return {
    pid: process.pid,
    argvKind: argv.includes("lucy-mcp-proxy") ? "proxy" : "webui",
    enabled: stats.enabled,
    count: stats.count,
    sumNs: stats.sumNs,
    meanMs: stats.meanMs,
    sampleCount: stats.samplesNs.length,
    samplesNs: stats.samplesNs
  };
})()`;

const found = [];
for (const port of listeningPorts()) {
  let list;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(500) });
    if (!response.ok) continue;
    list = await response.json();
  } catch {
    continue;
  }
  for (const target of list) {
    if (!target.webSocketDebuggerUrl) continue;
    try {
      const value = await evaluate(target.webSocketDebuggerUrl, expression);
      if (value && value.skip !== true) found.push(value);
    } catch (error) {
      found.push({ port, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
process.stdout.write(`${JSON.stringify({ ok: true, targets: found.length, stats: found })}\n`);
