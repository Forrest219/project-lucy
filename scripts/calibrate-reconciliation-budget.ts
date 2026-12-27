/**
 * REQ-0289 Plan §2.1 — 分档预算校准 CLI（在目标容器内运行）。
 *
 * 用法（通过 webui/node_modules/.bin/tsx 运行）：
 *   webui/node_modules/.bin/tsx scripts/calibrate-reconciliation-budget.ts \
 *     --tier L --idle-ms 300000 --coload-ms 300000 --interval-ms 1000 \
 *     --out inbox/reconciliation-calibration.json
 *
 * 说明：本工具只采样当前进程树 RSS、cgroup 容器用量/限额与对账在途预留；
 * 正式校准需在目标档隔离 Docker（固定 2 vCPU/4 GiB 或对应档）内、空载与典型共载
 * 各 5 分钟运行，共载由外部驱动（诊断/状态探测/周期任务与对账负载）。短窗仅作冒烟。
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  runReconciliationBudgetCalibration,
  type CalibrationSample,
  type CalibrationTier
} from "../webui/server/admin/reconciliation-budget-calibration.js";
import { reconciliationReservedBytes } from "../webui/server/admin/reconciliation-memory-budget.js";

function arg(name: string, fallback?: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx < 0) return fallback;
  return process.argv[idx + 1] ?? fallback;
}

async function readNumberFile(file: string): Promise<number | null> {
  try {
    const raw = (await readFile(file, "utf8")).trim();
    if (!raw || raw === "max") return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value >= 2 ** 60) return null;
    return value;
  } catch {
    return null;
  }
}

async function sampler(): Promise<CalibrationSample> {
  const containerCurrentBytes =
    (await readNumberFile("/sys/fs/cgroup/memory.current")) ??
    (await readNumberFile("/sys/fs/cgroup/memory/memory.usage_in_bytes"));
  const containerLimitBytes =
    (await readNumberFile("/sys/fs/cgroup/memory.max")) ??
    (await readNumberFile("/sys/fs/cgroup/memory/memory.limit_in_bytes"));
  return {
    tMs: Date.now(),
    treeRssBytes: process.memoryUsage().rss,
    containerCurrentBytes,
    containerLimitBytes,
    reservedBytes: reconciliationReservedBytes()
  };
}

async function main(): Promise<void> {
  const tierRaw = arg("tier", "L")!.toUpperCase();
  if (tierRaw !== "L" && tierRaw !== "S") throw new Error("--tier must be L or S");
  const tier = tierRaw as CalibrationTier;
  const idleMs = Number(arg("idle-ms", "300000"));
  const coLoadMs = Number(arg("coload-ms", "300000"));
  const intervalMs = Number(arg("interval-ms", "1000"));
  const out = arg("out", "inbox/reconciliation-calibration.json")!;
  if (!Number.isFinite(idleMs) || idleMs <= 0 || !Number.isFinite(coLoadMs) || coLoadMs <= 0) {
    throw new Error("--idle-ms and --coload-ms must be positive numbers");
  }
  const report = await runReconciliationBudgetCalibration({
    tier,
    idleMs,
    coLoadMs,
    intervalMs,
    sampler,
    onSample: (phase, sample) => {
      process.stderr.write(
        `[calibration] phase=${phase} t=${sample.tMs} rssMiB=${(sample.treeRssBytes / 1048576).toFixed(1)} reservedMiB=${(sample.reservedBytes / 1048576).toFixed(1)}\n`
      );
    }
  });
  await writeFile(path.resolve(out), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify(report.derivation, null, 2)}\n`);
  process.stdout.write(`report: ${path.resolve(out)}\n`);
}

main().catch((error) => {
  process.stderr.write(`[calibration] failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
