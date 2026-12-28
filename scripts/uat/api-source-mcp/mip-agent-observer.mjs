// Local transparent HTTP observer for UAT / D21 cleanup auditing.
// Forwards all MCP traffic to Lucy unchanged, injects a per-request client
// trace header for pre-header close correlation, captures server-issued
// operation IDs from response headers, and records host-side close evidence.
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";

const hash = (value) => (value ? createHash("sha256").update(String(value)).digest("hex") : null);

function firstHeader(headers, ...names) {
  for (const name of names) {
    const raw = headers?.[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/**
 * Pure derivation of host-side cancellation proofs and teardown-aligned turn
 * windows from observed loopback HTTP operations.
 *
 * Fail-closed rules:
 * - Never fabricates `cancelRequested: true` when the host process exited
 *   non-zero, was signalled, timed out, or failed to complete the turn.
 * - Never leaks raw operation IDs or raw client trace IDs (hashes only).
 * - Clamps teardown end strictly before the next turn's start so adjacent
 *   turns can never borrow operations from each other.
 */
export function deriveHostCleanupProofs({ turns, operations, teardownGraceMs = 5000 }) {
  const ops = (operations ?? []).filter((op) => op.method === "GET" || op.method === "DELETE");
  const proofs = [];
  const used = new Set();
  const adjustedTurns = turns.map((turn, index) => {
    const nextStart = index + 1 < turns.length ? turns[index + 1].start : null;
    const windowEnd = nextStart != null ? nextStart - 1 : turn.end + teardownGraceMs;
    const cleanExit = turn.complete === true &&
      (turn.exitCode === 0 || turn.exitCode === undefined) &&
      !turn.signal &&
      turn.timedOut !== true;
    let teardownEnd = turn.end;
    for (const op of ops) {
      if (used.has(op)) continue;
      if (op.startedAt < turn.start || op.startedAt > windowEnd) continue;
      used.add(op);
      const opEnd = Math.max(op.startedAt, op.closedAt ?? op.startedAt);
      const boundedEnd = nextStart != null ? Math.min(opEnd, nextStart - 1) : opEnd;
      if (boundedEnd > teardownEnd) teardownEnd = boundedEnd;
      const cancelRequested = cleanExit && (
        op.method === "DELETE"
          ? true
          : op.clientClosed === true && (op.closedAt == null || op.closedAt >= turn.start)
      );
      proofs.push({
        method: op.method,
        operation: op.operation ?? hash(op.operationId),
        clientTrace: op.clientTrace ?? hash(op.clientTraceId),
        cancelRequested,
        taskComplete: turn.complete === true
      });
    }
    return { ...turn, end: teardownEnd };
  });
  return { turns: adjustedTurns, proofs };
}

export async function startMcpObserver(targetUrl) {
  const target = new URL(targetUrl);
  const operations = [];
  const active = new Set();

  const server = http.createServer((req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    const clientTraceId = `obs_${randomUUID()}`;
    const record = {
      method,
      operationId: null,
      operation: null,
      clientTraceId,
      clientTrace: hash(clientTraceId),
      startedAt: Date.now(),
      headersAt: null,
      closedAt: null,
      clientClosed: false,
      upstreamEnded: false,
      upstreamStatus: null
    };
    if (method === "GET" || method === "DELETE") operations.push(record);

    const headers = { ...req.headers, host: target.host, "x-lucy-client-trace-id": clientTraceId };
    let resolveDone;
    const done = new Promise((resolve) => { resolveDone = resolve; });
    active.add(done);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      record.closedAt ??= Date.now();
      active.delete(done);
      resolveDone();
    };

    const upstreamReq = http.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === "https:" ? 443 : 80),
      method,
      path: req.url || target.pathname,
      headers
    }, (upstreamRes) => {
      record.headersAt = Date.now();
      record.upstreamStatus = upstreamRes.statusCode ?? null;
      const opId = firstHeader(upstreamRes.headers, "x-gateway-operation-id", "x-lucy-operation-id");
      if (opId) {
        record.operationId = opId;
        record.operation = hash(opId);
      }
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.on("end", () => { record.upstreamEnded = true; });
      upstreamRes.on("close", finish);
      upstreamRes.pipe(res);
    });

    upstreamReq.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      if (!res.writableEnded && !res.destroyed) res.end(JSON.stringify({ error: "observer_upstream_error" }));
      finish();
    });

    const onClientClose = () => {
      if (!res.writableFinished && !record.upstreamEnded) {
        record.clientClosed = true;
      }
      record.closedAt ??= Date.now();
      if (!upstreamReq.destroyed) upstreamReq.destroy();
      finish();
    };
    req.on("aborted", onClientClose);
    res.on("close", onClientClose);
    res.on("finish", finish);
    req.pipe(upstreamReq);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const local = new URL(target.href);
  local.hostname = "127.0.0.1";
  local.port = String(addr.port);
  const mcpUrl = local.toString();

  return {
    mcpUrl,
    operations,
    async drain(timeoutMs = 500) {
      if (active.size === 0) return;
      await Promise.race([
        Promise.allSettled([...active]),
        new Promise((resolve) => setTimeout(resolve, timeoutMs).unref())
      ]);
    },
    collectForTurns(turns) {
      return deriveHostCleanupProofs({ turns, operations });
    },
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}
