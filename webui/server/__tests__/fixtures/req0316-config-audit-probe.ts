import { readFile } from "node:fs/promises";
import path from "node:path";
import { PerformanceObserver } from "node:perf_hooks";
import { beginConfigAuditIntent, completeConfigAuditTerminal } from "../../admin/config-audit-write.js";
import { getAuditDb } from "../../admin/audit.js";

const projectRoot = process.env.KTX_PROJECT_ROOT;
if (!projectRoot || !path.basename(projectRoot).startsWith("lucy-0316-audit-delay-") ||
    process.env.LUCY_AUDIT_DB !== path.join(projectRoot, ".ktx-ui", "audit.sqlite")) {
  throw new Error("The audit probe requires its own temporary project and database");
}
const { newYaml, diff } = JSON.parse(await readFile(path.join(projectRoot, "fixture.json"), "utf8"));
const db = await getAuditDb();

// Track attribution for diagnostics only. Never subtract GC, CPU or scheduling
// time from the actual 10 ms heartbeat, including the original drain window.
const gc: { startTime: number; duration: number }[] = [];
const observer = new PerformanceObserver((list) => gc.push(...list.getEntries()));
observer.observe({ entryTypes: ["gc"] });
let phase = "intent";
let previousPhase = phase;
let peakInterval = "";
let maxDelayMs = 0;
let ticks = 0;
const cpu = process.cpuUsage();
const start = performance.now();
let last = start;
function observeInterval(): void {
  const now = performance.now();
  const delay = now - last - 10;
  if (delay > maxDelayMs) {
    maxDelayMs = delay;
    peakInterval = previousPhase + " -> " + phase;
  }
  last = now;
  previousPhase = phase;
}
const timer = setInterval(() => {
  observeInterval();
  ticks++;
}, 10);
try {
  const { intentId } = await beginConfigAuditIntent(
    projectRoot,
    "webui/config/access.yaml",
    { enabled: true, changeType: "role_create", assetKind: "governance", actor: "uat", diff },
    { newText: newYaml }
  );
  const intentEnd = performance.now();
  phase = "terminal";
  await completeConfigAuditTerminal(intentId, { writeStatus: "committed", diff });
  const terminalEnd = performance.now();
  phase = "drain";
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  observeInterval(); // Include any trailing gap before the interval is cleared.
  const used = process.cpuUsage(cpu);
  const row = db.prepare("SELECT write_status FROM config_change_log WHERE id = ?")
    .get(intentId) as { write_status: string } | undefined;
  console.log(JSON.stringify({
    intentId, writeStatus: row?.write_status, diffLength: diff.length,
    ticks, maxDelayMs, peakInterval, intentMs: intentEnd - start, terminalMs: terminalEnd - intentEnd,
    processCpuMs: (used.user + used.system) / 1000,
    observedGcMs: gc.filter((v) => v.startTime >= start).reduce((sum, v) => sum + v.duration, 0)
  }));
} finally {
  clearInterval(timer);
  observer.disconnect();
  db.close();
}
