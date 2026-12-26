import { setTimeout as delay } from "node:timers/promises";

// SC-05. Keep finite initialization/deletion below Lucy's 20-slot handshake
// budget. The *subscriptions*, not the setup, must overlap at width 100.
const width = 100;
const batch = 10;
const rpcHeaders = { "content-type": "application/json", accept: "application/json, text/event-stream" };

function count(statuses, status) {
  statuses[status] = (statuses[status] ?? 0) + 1;
}

async function wave(sessions, send, readDisconnects, seen) {
  const result = { attempted: sessions.size, statuses: {}, arrived: 0, open: 0, premature: 0,
    aborted: 0, serverClosed: null, startedAt: Date.now() };
  const pending = [];
  const controllers = [];
  const operations = [];
  let closing = false;
  await Promise.all([...sessions].map(async id => {
    const controller = new AbortController();
    controllers.push(controller);
    let res;
    try {
      res = await send({ method: "GET", headers: { accept: "text/event-stream", "mcp-session-id": id },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) });
    } catch { count(result.statuses, 0); return; }
    count(result.statuses, res.status);
    if (res.status !== 200 || !res.body ||
        res.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/event-stream") {
      controller.abort();
      return;
    }
    const op = res.headers.get("x-gateway-operation-id");
    if (/^mcp_[0-9a-f-]{36}$/.test(op) && !seen.has(op)) {
      seen.add(op);
      operations.push(op);
      result.arrived++;
    }
    const reader = res.body.getReader();
    result.open++;
    pending.push((async () => {
      try {
        while (!(await reader.read()).done) { /* drain SSE comments / frames */ }
      } catch (error) {
        if (closing && controller.signal.aborted && error?.name === "AbortError") result.aborted++;
      } finally {
        if (!closing) {
          result.premature++;
          result.open--;
        }
        reader.releaseLock();
      }
    })());
  }));
  // Reject a finite response masquerading as a stream, including an early EOF
  // while later handshakes are pending. Save simultaneous open count at barrier.
  await delay(100);
  closing = true;
  for (const controller of controllers) controller.abort();
  await Promise.all(pending);
  if (operations.length) result.serverClosed = await readDisconnects(operations, result.startedAt);
  result.finishedAt = Date.now();
  return result;
}

export async function exerciseStreams(send, readDisconnects) {
  const sessions = new Set();
  const seen = new Set();
  const stats = { initialized: 0, initStatuses: {}, notifyStatuses: {}, waves: [], deleted: 0 };
  async function open(index) {
    const id = index + 1;
    const res = await send({ method: "POST", headers: rpcHeaders, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id, params: {
        protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "uat0316-sse", version: "1" }
      } }) });
    count(stats.initStatuses, res.status);
    const session = res.headers.get("mcp-session-id");
    const owned = res.status === 200 && session && !sessions.has(session);
    if (owned) sessions.add(session);
    const body = await res.text();
    if (!owned) return;
    const reply = JSON.parse(body.split(/\r?\n/).find(line => line.startsWith("data:"))?.slice(5) ?? body);
    if (reply?.id !== id || reply.error || !reply.result?.protocolVersion) return;
    const notice = await send({ method: "POST", headers: { ...rpcHeaders, "mcp-session-id": session },
      signal: AbortSignal.timeout(10_000), body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) });
    count(stats.notifyStatuses, notice.status);
    await notice.text();
    if (notice.ok) stats.initialized++;
  }
  try {
    for (let i = 0; i < width; i += batch) {
      await Promise.allSettled(Array.from({ length: batch }, (_, j) => open(i + j)));
      if (stats.initialized !== i + batch) break;
    }
    if (stats.initialized === width) {
      for (let i = 0; i < 2; i++) {
        const row = await wave(sessions, send, readDisconnects, seen);
        stats.waves.push(row);
        if (row.serverClosed !== width || row.open !== width) break;
      }
    }
  } finally {
    const ids = [...sessions];
    stats.sessions = ids.length;
    for (let i = 0; i < ids.length; i += batch) {
      await Promise.allSettled(ids.slice(i, i + batch).map(async id => {
        const res = await send({ method: "DELETE", headers: { "mcp-session-id": id }, signal: AbortSignal.timeout(10_000) });
        await res.text();
        if (res.ok) stats.deleted++;
      }));
    }
  }
  return stats;
}
