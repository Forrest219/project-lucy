// Run from the repository root with webui/node_modules/.bin/tsx.
// Use only a fresh synthetic project. No server is started.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const project = await mkdtemp(join(tmpdir(), "lucy-cm328-"));
process.env.KTX_PROJECT_ROOT = project;
process.env.LUCY_CONTENT_ROOT = ".";
const file = process.env.LUCY_AUDIT_DB = join(project, "audit.sqlite");
const now = new Date("2026-12-27T01:01:34.497Z");
const Database = createRequire(new URL("../../webui/package.json", import.meta.url))("better-sqlite3");
const report = [];
try {
  await writeFile(join(project, "ktx.yaml"), "connections: {}\n");
  const audit = await import("../../webui/server/proxy/audit.ts");
  try {
    await audit.openProxyAuditDb();
    const db = new Database(file, { fileMustExist: true });
    try {
      const insert = db.prepare(`INSERT INTO access_log
        (ts,user_id,tool,args_summary,outcome,duration_ms,request_id)
        VALUES (?,'mock','lucy_query',?,'ok',10,?)`);
      const args = JSON.stringify({ q: "x".repeat(256) });
      db.transaction(() => {
        for (let i = 0; i < 66706; i++) {
          const age = (i < 458 ? 0 : 2 * 86400000) + i * 500;
          insert.run(new Date(+now - age).toISOString(), args, "row-" + i);
        }
      })();
    } finally {
      db.close();
    }
    for (const range of ["24h", "7d", "24h", "7d", "24h", "7d"] as const) {
      await wait(100);
      const start = performance.now();
      let last = start, maxLag = 0, ticks = 0;
      const interval = setInterval(() => {
        const t = performance.now();
        maxLag = Math.max(maxLag, t - last - 10);
        last = t;
        ticks++;
      }, 10);
      try {
        const snapshot = await audit.readCallMonitorSnapshot({ now, range });
        const end = performance.now();
        // Include a tick spanning completion even when the old code blocked every timer.
        while (last <= end) await wait(10);
        const calls = snapshot.traffic.businessCalls;
        assert.equal(calls, range === "7d" ? 66706 : 458);
        report.push({ range, calls, ms: end - start, ticks, maxLag, pass: maxLag < 100 });
      } finally {
        clearInterval(interval);
      }
    }
  } finally {
    audit.closeAuditDb();
  }
} finally {
  console.log(JSON.stringify(report, null, 2));
  await rm(project, { recursive: true, force: true });
}
if (report.some(row => !row.pass)) process.exitCode = 1;
