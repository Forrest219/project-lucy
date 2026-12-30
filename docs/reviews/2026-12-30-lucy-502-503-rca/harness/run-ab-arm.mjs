import fs from "node:fs";
import path from "node:path";

const WEBUI = "http://127.0.0.1:55276";
const MCP = "http://127.0.0.1:57981/mcp";
const ENV_FILE = "/Users/zhangxingchen/.gemini/antigravity/brain/4ba25781-0205-493d-ba82-da488b990dfe/scratch/rca-env.json";
const RESULTS_DIR = "/Users/zhangxingchen/.gemini/antigravity/brain/4ba25781-0205-493d-ba82-da488b990dfe/scratch/results";
fs.mkdirSync(RESULTS_DIR, { recursive: true });

const armName = process.argv[2] || "baseline";
const durationSec = Number(process.argv[3] || 60);
const concurrency = Number(process.argv[4] || 2);
const envCfg = JSON.parse(fs.readFileSync(ENV_FILE, "utf8"));

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.floor((p / 100) * s.length));
  return Math.round(s[idx] * 10) / 10;
}

function extractCookie(res) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  return sc.map((c) => c.split(";")[0]).join("; ");
}

async function waitReady(maxSec = 120) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxSec * 1000) {
    try {
      const r = await fetch(`${WEBUI}/api/readyz`, { signal: AbortSignal.timeout(2000) });
      if (r.status === 200) return Math.round((Date.now() - t0) / 1000);
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`readyz did not become 200 within ${maxSec}s`);
}

async function adminLogin() {
  const r = await fetch(`${WEBUI}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: envCfg.adminUser, password: envCfg.adminPass })
  });
  if (r.status !== 200) throw new Error(`admin login failed: ${r.status}`);
  return extractCookie(r);
}

async function getRuntimeSummary(cookie) {
  const r = await fetch(`${WEBUI}/api/admin/diagnostics/runtime-summary`, {
    headers: { cookie },
    signal: AbortSignal.timeout(5000)
  });
  if (r.status !== 200) return null;
  return await r.json();
}

async function getCausal(cookie, sinceIso) {
  const r = await fetch(`${WEBUI}/api/admin/diagnostics/causal?since=${encodeURIComponent(sinceIso)}&limit=500`, {
    headers: { cookie },
    signal: AbortSignal.timeout(5000)
  });
  if (r.status !== 200) return [];
  const j = await r.json();
  return j?.data?.entries || j?.data?.events || j?.entries || j?.events || [];
}

async function mcpInit() {
  const r = await fetch(MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${envCfg.bearer}`
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: `rca-${armName}`, version: "1.0" } }
    }),
    signal: AbortSignal.timeout(15000)
  });
  const sid = r.headers.get("mcp-session-id");
  await r.text();
  if (r.status !== 200 || !sid) return null;
  await fetch(MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${envCfg.bearer}`,
      "mcp-session-id": sid
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    signal: AbortSignal.timeout(10000)
  });
  return sid;
}

async function main() {
  const readyWaitS = await waitReady(120);
  const cookie = await adminLogin();
  const beforeSummary = await getRuntimeSummary(cookie);
  const beforeRunId = beforeSummary?.data?.current?.processRunId || beforeSummary?.data?.processRunId || "unknown";
  const startIso = new Date().toISOString();
  console.log(`[arm:${armName}] readyWait=${readyWaitS}s beforeRunId=${beforeRunId} duration=${durationSec}s concurrency=${concurrency}`);

  const endAt = Date.now() + durationSec * 1000;

  // Metrics
  const livezSamples = [];
  const readyzSamples = [];
  const mcpCalls = [];
  const sseStatuses = [];
  let staleSession404s = 0;

  // Establish initial session to test post-kill GET /mcp 404
  const initialSid = await mcpInit();

  // Probe loop: every 500ms hit /api/livez and /api/readyz
  const probeLoop = (async () => {
    while (Date.now() < endAt) {
      for (const [name, bucket] of [["livez", livezSamples], ["readyz", readyzSamples]]) {
        const t0 = performance.now();
        try {
          const r = await fetch(`${WEBUI}/api/${name}`, { signal: AbortSignal.timeout(2000) });
          await r.text();
          bucket.push({ status: r.status, ms: Math.round(performance.now() - t0), ts: new Date().toISOString() });
        } catch (e) {
          bucket.push({ status: 0, err: e?.name || "error", ms: Math.round(performance.now() - t0), ts: new Date().toISOString() });
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  })();

  // MCP query workers
  const workers = Array.from({ length: concurrency }, (_, w) =>
    (async () => {
      let sid = w === 0 ? initialSid : await mcpInit();
      let seq = 10 + w * 1000;
      while (Date.now() < endAt) {
        if (!sid) {
          sid = await mcpInit().catch(() => null);
          if (!sid) {
            mcpCalls.push({ status: 0, err: "init_failed", ms: 0 });
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
        }
        const t0 = performance.now();
        try {
          const r = await fetch(MCP, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
              authorization: `Bearer ${envCfg.bearer}`,
              "mcp-session-id": sid
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: ++seq,
              method: "tools/call",
              params: {
                name: "data_query_run",
                arguments: {
                  connectionId: "demo-mysql",
                  sourceName: "superstore_orders",
                  measures: ["superstore_orders.order_count", "superstore_orders.total_sales"],
                  dimensions: [{ field: "superstore_orders.order_year" }],
                  limit: 10
                }
              }
            }),
            signal: AbortSignal.timeout(30000)
          });
          const body = await r.text();
          const ms = Math.round(performance.now() - t0);
          const hasJsonErr = body.includes('"isError":true') || body.includes('"error":{');
          mcpCalls.push({ status: r.status, ms, hasJsonErr, preview: hasJsonErr ? body.slice(0, 160) : undefined });
          if (r.status === 404 || r.status === 502 || r.status === 503) {
            // Test GET /mcp with stale session
            try {
              const g = await fetch(MCP, {
                method: "GET",
                headers: { accept: "text/event-stream", authorization: `Bearer ${envCfg.bearer}`, "mcp-session-id": sid },
                signal: AbortSignal.timeout(2000)
              });
              sseStatuses.push(g.status);
              if (g.status === 404) staleSession404s++;
            } catch {}
            sid = null;
          }
        } catch (e) {
          mcpCalls.push({ status: 0, err: e?.name || "error", ms: Math.round(performance.now() - t0) });
          sid = null;
          await new Promise((r) => setTimeout(r, 1000));
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    })()
  );

  await Promise.all([probeLoop, ...workers]);

  // Wait up to 60s for server to be reachable if it was killed right at the end
  let recoveredAfterS = 0;
  try {
    recoveredAfterS = await waitReady(60);
  } catch {}
  let afterCookie = cookie;
  try { afterCookie = await adminLogin(); } catch {}
  const afterSummary = await getRuntimeSummary(afterCookie).catch(() => null);
  const afterRunId = afterSummary?.data?.current?.processRunId || afterSummary?.data?.processRunId || "unknown";
  const causal = await getCausal(afterCookie, startIso).catch(() => []);
  const health = await fetch(`${WEBUI}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null);

  const stalls = causal.filter((e) => e.kind === "event_loop_stall");
  const stallMsList = stalls.map((e) => e?.evidence?.stallMs || 0);
  const uncleanExits = causal.filter((e) => e.kind === "unclean_exit_detected");

  const statusDist = (arr) => arr.reduce((acc, x) => { acc[x.status] = (acc[x.status] || 0) + 1; return acc; }, {});

  const summary = {
    armName,
    durationSec,
    concurrency,
    startIso,
    endIso: new Date().toISOString(),
    readyWaitS,
    recoveredAfterS,
    processContinuity: {
      beforeRunId,
      afterRunId,
      processReplaced: beforeRunId !== afterRunId,
      uncleanExitDetectedCount: uncleanExits.length
    },
    livez: {
      total: livezSamples.length,
      statuses: statusDist(livezSamples),
      p50Ms: percentile(livezSamples.map((x) => x.ms), 50),
      p95Ms: percentile(livezSamples.map((x) => x.ms), 95),
      p99Ms: percentile(livezSamples.map((x) => x.ms), 99),
      maxMs: Math.max(0, ...livezSamples.map((x) => x.ms))
    },
    readyz: {
      total: readyzSamples.length,
      statuses: statusDist(readyzSamples),
      p50Ms: percentile(readyzSamples.map((x) => x.ms), 50),
      p95Ms: percentile(readyzSamples.map((x) => x.ms), 95),
      p99Ms: percentile(readyzSamples.map((x) => x.ms), 99),
      maxMs: Math.max(0, ...readyzSamples.map((x) => x.ms))
    },
    mcp: {
      total: mcpCalls.length,
      statuses: statusDist(mcpCalls),
      jsonErrorCount: mcpCalls.filter((x) => x.hasJsonErr).length,
      p50Ms: percentile(mcpCalls.filter((x) => x.status === 200).map((x) => x.ms), 50),
      p95Ms: percentile(mcpCalls.filter((x) => x.status === 200).map((x) => x.ms), 95),
      p99Ms: percentile(mcpCalls.filter((x) => x.status === 200).map((x) => x.ms), 99),
      maxMs: Math.max(0, ...mcpCalls.map((x) => x.ms)),
      staleSession404s,
      sampleErrors: mcpCalls.filter((x) => x.status !== 200 || x.hasJsonErr).slice(0, 5)
    },
    causal: {
      totalEvents: causal.length,
      eventLoopStallCount: stalls.length,
      stallBuckets: {
        "1000-1999ms": stallMsList.filter((x) => x >= 1000 && x < 2000).length,
        "2000-5999ms": stallMsList.filter((x) => x >= 2000 && x < 6000).length,
        "6000ms+": stallMsList.filter((x) => x >= 6000).length
      },
      stallMaxMs: Math.max(0, ...stallMsList),
      stallValuesMs: stallMsList
    },
    healthEventLoop: health?.data?.eventLoop || null
  };

  const outPath = path.join(RESULTS_DIR, `arm-${armName}.json`);
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
