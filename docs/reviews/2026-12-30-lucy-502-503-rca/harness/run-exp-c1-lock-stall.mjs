import fs from "node:fs";
import { spawn } from "node:child_process";

const WEBUI = "http://127.0.0.1:55276";
const MCP = "http://127.0.0.1:57981/mcp";
const SCRATCH = "/Users/zhangxingchen/.gemini/antigravity/brain/4ba25781-0205-493d-ba82-da488b990dfe/scratch";
const ENV_FILE = `${SCRATCH}/rca-env.json`;
const envCfg = JSON.parse(fs.readFileSync(ENV_FILE, "utf8"));

function extractCookie(res) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  return sc.map((c) => c.split(";")[0]).join("; ");
}

async function waitReady(maxSec = 90) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxSec * 1000) {
    try {
      const r = await fetch(`${WEBUI}/api/readyz`, { signal: AbortSignal.timeout(2000) });
      if (r.status === 200) return Math.round((Date.now() - t0) / 1000);
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return -1;
}

async function adminLogin() {
  const r = await fetch(`${WEBUI}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: envCfg.adminUser, password: envCfg.adminPass })
  });
  return extractCookie(r);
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
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "rca-c1", version: "1.0" } }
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
  await waitReady(90);
  const cookie = await adminLogin();
  const beforeSum = await fetch(`${WEBUI}/api/admin/diagnostics/runtime-summary`, { headers: { cookie } }).then((r) => r.json());
  const beforeRunId = beforeSum?.data?.current?.processRunId || "unknown";
  const startIso = new Date().toISOString();
  const sid = await mcpInit();
  console.log(`[C1] beforeRunId=${beforeRunId} sid=${sid}`);

  const timeline = [];
  let running = true;

  // Continuous 500ms probe of /api/livez and /api/readyz
  const prober = (async () => {
    while (running) {
      const t0 = performance.now();
      let livezStatus = 0, readyzStatus = 0;
      try {
        const r = await fetch(`${WEBUI}/api/livez`, { signal: AbortSignal.timeout(1500) });
        livezStatus = r.status;
        await r.text();
      } catch { livezStatus = 0; }
      try {
        const r = await fetch(`${WEBUI}/api/readyz`, { signal: AbortSignal.timeout(1500) });
        readyzStatus = r.status;
        await r.text();
      } catch { readyzStatus = 0; }
      timeline.push({ ts: new Date().toISOString(), livezStatus, readyzStatus, ms: Math.round(performance.now() - t0) });
      await new Promise((r) => setTimeout(r, 500));
    }
  })();

  // Continuous MCP queries (concurrency 2) to trigger main-thread audit writes during lock contention
  const mcpResults = [];
  const mcpWorkers = [0, 1].map((w) =>
    (async () => {
      let seq = 100 + w * 1000;
      while (running) {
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
                  measures: ["superstore_orders.order_count"],
                  dimensions: [{ field: "superstore_orders.order_year" }],
                  limit: 5
                }
              }
            }),
            signal: AbortSignal.timeout(25000)
          });
          await r.text();
          mcpResults.push({ ts: new Date().toISOString(), status: r.status, ms: Math.round(performance.now() - t0) });
        } catch (e) {
          mcpResults.push({ ts: new Date().toISOString(), status: 0, err: e?.name, ms: Math.round(performance.now() - t0) });
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    })()
  );

  // Wait 6s of clean baseline traffic, then hold SQLite write lock for 8.5s (simulating slow-disk WAL checkpoint / worker write)
  await new Promise((r) => setTimeout(r, 6000));
  console.log("[C1b] Injecting 11s SQLite write lock contention on audit.sqlite (triggers 2x busy_timeout=5000 => >6s stall => confirmed_stall KILL 137)...");
  const lockProc = spawn("docker", [
    "compose",
    "-f", "deploy/compose/docker-compose.demo.yml",
    "-f", `${SCRATCH}/docker-compose.rca-override.yml`,
    "-p", "lucy-rca-exp",
    "exec", "-T", "lucy", "node", "-e",
    `const D=require("/app/webui/node_modules/better-sqlite3"); const db=new D("/data/lucy/.ktx-ui/audit.sqlite"); db.exec("BEGIN IMMEDIATE"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 11000); db.exec("ROLLBACK"); db.close(); console.log("LOCK_RELEASED");`
  ], { stdio: "inherit" });

  await new Promise((resolve) => lockProc.on("close", resolve));
  console.log("[C1] Lock released; observing outage & recovery for 40s...");
  await new Promise((r) => setTimeout(r, 40000));
  running = false;
  await Promise.all([prober, ...mcpWorkers]);

  // Wait until ready again and check GET /mcp with stale sid + new processRunId + execution status
  await waitReady(60);
  const staleGet = await fetch(MCP, {
    method: "GET",
    headers: { accept: "text/event-stream", authorization: `Bearer ${envCfg.bearer}`, "mcp-session-id": sid },
    signal: AbortSignal.timeout(5000)
  }).catch(() => ({ status: 0, text: async () => "err" }));
  const staleGetStatus = staleGet.status;
  const staleGetBody = await staleGet.text().catch(() => "");

  const afterCookie = await adminLogin().catch(() => cookie);
  const afterSum = await fetch(`${WEBUI}/api/admin/diagnostics/runtime-summary`, { headers: { cookie: afterCookie } }).then((r) => r.json()).catch(() => null);
  const afterRunId = afterSum?.data?.current?.processRunId || "unknown";
  const health = await fetch(`${WEBUI}/api/health`).then((r) => r.json()).catch(() => null);
  const causal = await fetch(`${WEBUI}/api/admin/diagnostics/causal?since=${encodeURIComponent(startIso)}&limit=200`, { headers: { cookie: afterCookie } }).then((r) => r.json()).catch(() => ({}));
  const events = causal?.data?.entries || causal?.data?.events || [];

  const non200Livez = timeline.filter((x) => x.livezStatus !== 200);
  const non200Readyz = timeline.filter((x) => x.readyzStatus !== 200);
  const outageStart = non200Readyz[0]?.ts || null;
  const outageEnd = non200Readyz[non200Readyz.length - 1]?.ts || null;
  const outageSec = outageStart && outageEnd ? Math.round((new Date(outageEnd) - new Date(outageStart)) / 100) / 10 : 0;

  const result = {
    experiment: "C1-sqlite-lock-contention-confirmed-stall",
    beforeRunId,
    afterRunId,
    processReplaced: beforeRunId !== afterRunId,
    outage: {
      livezNon200Count: non200Livez.length,
      readyzNon200Count: non200Readyz.length,
      readyzStatuses: timeline.reduce((a, x) => { a[x.readyzStatus] = (a[x.readyzStatus] || 0) + 1; return a; }, {}),
      outageStart,
      outageEnd,
      outageSec
    },
    mcpStatuses: mcpResults.reduce((a, x) => { a[x.status] = (a[x.status] || 0) + 1; return a; }, {}),
    postKillStaleGetMcp: {
      status: staleGetStatus,
      bodyPreview: staleGetBody.slice(0, 200)
    },
    postKillExecutionStatus: health?.data?.execution?.status || null,
    causalEvents: events.map((e) => ({ ts: e.ts, kind: e.kind, stallMs: e.evidence?.stallMs, prevRunId: e.evidence?.prevRunId }))
  };

  fs.writeFileSync(`${SCRATCH}/results/exp-C1b-confirmed-stall-kill.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
