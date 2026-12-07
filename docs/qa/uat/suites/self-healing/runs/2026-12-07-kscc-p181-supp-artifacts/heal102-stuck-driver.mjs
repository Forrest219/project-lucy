// UAT-SUITE-SELF-HEAL 补证跑次（2026-12-07）：假活构造与自愈观测驱动。
// 只读观测产品自身机制；不做手工 docker restart。用法：node heal102-stuck-driver.mjs <outDir>
import { execFileSync, execSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";

const outDir = process.argv[2] ?? process.cwd();
mkdirSync(outDir, { recursive: true });
const WEB = "http://127.0.0.1:55217";
const CONTAINER = "lucy-uat-heal102-heal102-lucy-1";
const KTX_PID = process.env.KTX_PID ?? "500";
const POLL_MS = 2000;
const MAX_MS = 300_000;

const log = (o) => {
  appendFileSync(path.join(outDir, "stuck-timeline.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...o }) + "\n");
  console.log(JSON.stringify(o).slice(0, 500));
};

const docker = (args) => execFileSync("docker", args, { encoding: "utf8" });
const inspect = (fmt) => docker(["inspect", CONTAINER, "--format", fmt]).trim();

async function get(url, timeoutMs, headers) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => null);
    return { status: res.status, wallMs: Date.now() - t0, body };
  } catch (e) {
    return { status: null, wallMs: Date.now() - t0, error: String(e && e.name ? e.name : e).slice(0, 80) };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// —— 0. 假活前基线 ——
const before = {
  startedAt: inspect("{{.State.StartedAt}}"),
  restartCount: Number(inspect("{{.RestartCount}}")),
  healthStatus: inspect("{{.State.Health.Status}}"),
  pid1Cmdline: "tini -- /app/scripts/runtime/docker-entrypoint.sh",
  ktxPid: KTX_PID,
  ktxCmdline: docker(["exec", CONTAINER, "sh", "-c", `tr "\\0" " " < /proc/${KTX_PID}/cmdline`]).trim(),
};
log({ step: "baseline-before-stop", ...before });

// —— 1. 真实构造假活：kill -STOP 冻结上游 KTX 进程（非桩）——
const stopOut = docker(["exec", CONTAINER, "sh", "-c", `kill -STOP ${KTX_PID} && echo STOP_OK`]).trim();
const stopAt = Date.now();
log({ step: "kill-STOP", ktxPid: KTX_PID, result: stopAt && stopOut, stoppedAtEpochMs: stopAt });
writeFileSync(path.join(outDir, "kill-stop-record.json"), JSON.stringify({ ...before, stopOut, stopAt: new Date(stopAt).toISOString() }, null, 2));

// —— 2. 观测窗口：每 2s 记录 health/readyz；每 10s 记录一次业务读 /api/sources ——
let recoveredAt = null;
let stuckSeenAt = null;
let sourcesProbeIdx = 0;
const start = Date.now();
while (Date.now() - start < MAX_MS) {
  const h = await get(`${WEB}/api/health`, 5000);
  const rz = await get(`${WEB}/api/readyz`, 5000);
  const phase = h.body?.data?.selfHeal?.phase ?? null;
  const hs = h.body?.data?.status ?? null;
  let sample = { tMs: Date.now() - stopAt, healthStatus: h.status, healthHttpStatus: hs, selfHealPhase: phase, readyzStatus: rz.status };
  if (phase === "stuck" && stuckSeenAt === null) stuckSeenAt = Date.now();
  // 业务读探针（低频，避免影响被测进程）
  if (sourcesProbeIdx % 5 === 0 || (stuckSeenAt && Date.now() - stuckSeenAt > 30_000)) {
    const s = await get(`${WEB}/api/sources`, 12000);
    sample.sourcesProbe = { status: s.status, wallMs: s.wallMs, error: s.error ?? null };
  }
  sourcesProbeIdx += 1;
  log({ step: "poll", ...sample });
  if (
    recoveredAt === null &&
    stuckSeenAt !== null &&
    hs === "ok" &&
    h.status === 200 &&
    rz.status === 200 &&
    (phase === "normal" || phase === null)
  ) {
    recoveredAt = Date.now();
    log({ step: "recovered-observed", tMs: recoveredAt - stopAt, stuckObservedMs: stuckSeenAt - stopAt });
    break;
  }
  await sleep(POLL_MS);
}

// —— 3. 恢复后核对：容器态、业务读恢复 ——
const after = {
  startedAt: inspect("{{.State.StartedAt}}"),
  restartCount: Number(inspect("{{.RestartCount}}")),
  healthStatus: inspect("{{.State.Health.Status}}"),
};
const postSources = await get(`${WEB}/api/sources`, 30000);
log({ step: "after-recovery", ...after, startedAtUnchanged: after.startedAt === before.startedAt, sourcesProbe: postSources });

const report = {
  before,
  stopOut,
  stopAt: new Date(stopAt).toISOString(),
  stuckObservedAt: stuckSeenAt ? new Date(stuckSeenAt).toISOString() : null,
  recoveredObservedAt: recoveredAt ? new Date(recoveredAt).toISOString() : null,
  recoverWallMsFromStop: recoveredAt ? recoveredAt - stopAt : null,
  stuckDetectWallMsFromStop: stuckSeenAt ? stuckSeenAt - stopAt : null,
  after,
  startedAtUnchanged: after.startedAt === before.startedAt,
  restartDelta: after.restartCount - before.restartCount,
  postSources,
  verdict:
    stuckSeenAt !== null && recoveredAt !== null && after.startedAt === before.startedAt && postSources.status === 200
      ? "PASS_IN_PLACE"
      : stuckSeenAt !== null && after.restartCount > before.restartCount && postSources.status === 200
        ? "PASS_PROBE_RESTART"
        : "FAIL",
};
writeFileSync(path.join(outDir, "stuck-report.json"), JSON.stringify(report, null, 2));
try {
  execSync(
    `docker exec ${CONTAINER} cat /data/lucy/.ktx-ui/self-heal-events.jsonl > ${path.join(outDir, "self-heal-events.jsonl")}`,
    { shell: "/bin/bash", encoding: "utf8" }
  );
} catch (e) {
  writeFileSync(path.join(outDir, "self-heal-events.jsonl"), `FETCH_ERROR ${e}`);
}
console.log("REPORT", path.join(outDir, "stuck-report.json"));
console.log("VERDICT", report.verdict);
