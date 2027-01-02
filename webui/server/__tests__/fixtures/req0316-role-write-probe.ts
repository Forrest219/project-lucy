import { readFile } from "node:fs/promises";
import path from "node:path";
import { PerformanceObserver } from "node:perf_hooks";
import request from "supertest";
import { resolveAuthMode } from "../../auth/admins-store.js";
import { buildServer } from "../../index.js";
import { parseAccessYamlDocument } from "../../yaml-parse-async.js";

const projectRoot = process.env.KTX_PROJECT_ROOT;
const auditDb = path.join(projectRoot ?? "", ".ktx-ui", "audit.sqlite");
if (!projectRoot || !path.basename(projectRoot).startsWith("lucy-0316-role-write-") ||
    process.env.LUCY_AUDIT_DB !== auditDb) {
  throw new Error("The role-write probe requires its own temporary project and audit database");
}
if (process.env.LUCY_CONTENT_ROOT !== ".") {
  throw new Error('The role-write probe requires LUCY_CONTENT_ROOT="."');
}

const app = buildServer();
await app.ready();
// Vitest starts the diagnostic collector immediately onReady, unlike
// production. Finish that tick before measuring the first real role POST.
const diagnostics = (app as { diagnosticSnapshot?: { waitUntilIdle(): Promise<void> } }).diagnosticSnapshot;
await diagnostics?.waitUntilIdle();

// Track attribution for diagnostics only. Never subtract GC, CPU or scheduling
// time from the actual 10 ms heartbeat, including the original drain window.
const gc: { startTime: number; duration: number }[] = [];
const observer = new PerformanceObserver((list) => gc.push(...list.getEntries()));
observer.observe({ entryTypes: ["gc"] });
let phase = "post";
let previousPhase = phase;
let peakInterval = "";
let maxDelayMs = 0;
let ticks = 0;
function threadCpuMs(): number | null {
  const usage = process.threadCpuUsage?.();
  return usage ? (usage.user + usage.system) / 1000 : null;
}
let lastCpuMs = threadCpuMs();
let peakCpuMs: number | null = null;
let peakStart = 0;
let peakEnd = 0;
const start = performance.now();
let last = start;
function observeInterval(): number {
  const now = performance.now();
  const currentCpuMs = threadCpuMs();
  const delay = now - last - 10;
  if (delay > maxDelayMs) {
    maxDelayMs = delay;
    peakInterval = previousPhase + " -> " + phase;
    peakStart = last;
    peakEnd = now;
    peakCpuMs = currentCpuMs !== null && lastCpuMs !== null ? currentCpuMs - lastCpuMs : null;
  }
  lastCpuMs = currentCpuMs;
  last = now;
  previousPhase = phase;
  return delay;
}
const timer = setInterval(() => {
  observeInterval();
  ticks++;
}, 10);

let result: Record<string, unknown>;
try {
  const res = await request(app.server)
    .post("/api/admin/roles")
    .send({
      dryRun: false,
      roleId: "wiki_only",
      role: { allow: { tools: ["wiki_search", "wiki_read"] } }
    });
  const status = res.status;
  const postEnd = performance.now();
  phase = "drain";
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  const maxDelayBeforeFinalGapMs = maxDelayMs;
  const trailingGapMs = observeInterval(); // Include any trailing gap before the interval is cleared.
  clearInterval(timer); // Persistence verification is outside the HTTP + drain window.
  const drainEnd = last;

  const raw = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
  const persistedConfig = await parseAccessYamlDocument(raw) as {
    roles?: Record<string, { allow?: { tools?: string[] } } | undefined>;
  };
  const roleIds = Object.keys(persistedConfig.roles ?? {});
  const overlap = (from: number, to: number): number =>
    Math.max(0, Math.min(to, peakEnd) - Math.max(from, peakStart));

  result = {
    status,
    authMode: await resolveAuthMode(),
    ticks,
    maxDelayMs,
    maxDelayBeforeFinalGapMs,
    trailingGapMs,
    peakInterval,
    peakWindow: {
      wallMs: peakEnd - peakStart,
      postMs: overlap(start, postEnd),
      drainMs: overlap(postEnd, drainEnd),
      threadCpuMs: peakCpuMs,
      observedGcMs: gc.reduce((sum, v) => sum + overlap(v.startTime, v.startTime + v.duration), 0)
    },
    persisted: {
      bytes: raw.length,
      roleCount: roleIds.length,
      originalRoleCount: roleIds.filter((id) => id.startsWith("uat_role_")).length,
      wikiOnlyTools: [...(persistedConfig.roles?.wiki_only?.allow?.tools ?? [])].sort()
    },
    observedGcMs: gc.filter((v) => v.startTime >= start).reduce((sum, v) => sum + v.duration, 0)
  };
} finally {
  clearInterval(timer);
  observer.disconnect();
  await app.close();
}
console.log("REQ-0316_ROLE_WRITE_RESULT " + JSON.stringify(result));
