/**
 * REQ-0289 v0.6 Plan §2.1 — 对账单页 Worker 分档内存准入（实验候选上限）。
 *
 * - 先识别容器限额（本次运行读取 cgroup；测试可用环境变量模拟），再分 L/S 档；
 * - 门限：`C + Pc + R ≤ 0.75M`；预留表按 jobId 唯一登记，真实停工后归还一次；
 * - 未知/未限额/采样缺失 → 拒绝启用（429 paused），不得把预留压低到恰好通过；
 * - 树 RSS 样本年龄 ≤2 s；分离控制面档的树门按 Plan §2.1 同步核对。
 */

import { readFile } from "node:fs/promises";

export const MIB = 1024 * 1024;
export const RECONCILIATION_PAGE_HARD_DEADLINE_MS = 90_000;
export const RECONCILIATION_REVALIDATE_BUDGET_MS = 500;

/** 可调（测试/校准）：有界重验预算，默认 500 ms，计入等待 5 s。 */
export function reconciliationRevalidateBudgetMs(): number {
  const raw = Number(process.env.LUCY_RECONCILIATION_REVALIDATE_BUDGET_MS);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : RECONCILIATION_REVALIDATE_BUDGET_MS;
}
export const RECONCILIATION_WAIT_DEADLINE_MS = 5_000;
export const RECONCILIATION_SAMPLE_MAX_AGE_MS = 2_000;
export const BACKGROUND_HELPER_RESERVE_BYTES = 110 * MIB;

export type ReconciliationMemoryTier = "L" | "S";

export type ReconciliationMemoryProfile = {
  tier: ReconciliationMemoryTier;
  containerLimitBytes: number;
  marginBytes: number;
  reserveBytes: number;
  workerMaxHeapMb: number;
  source: "env" | "cgroup" | "test";
  detachedControlPlane: boolean;
};

export type ReconciliationReservation = { jobId: string; bytes: number };

export type ReconciliationMemoryAdmission =
  | {
      ok: true;
      profile: ReconciliationMemoryProfile;
      reservation: ReconciliationReservation;
      release: () => void;
      snapshot: { containerUsageBytes: number; treeRssBytes: number; reservedOtherBytes: number };
    }
  | { ok: false; reason: string };

const activeReservations = new Map<string, ReconciliationReservation>();

let cachedTreeSample: { at: number; rssBytes: number } | null = null;

export function resetReconciliationMemoryBudgetForTests(): void {
  activeReservations.clear();
  cachedTreeSample = null;
}

/** 仅测试/诊断：当前在途预留总量。 */
export function reconciliationReservedBytes(): number {
  let total = 0;
  for (const reservation of activeReservations.values()) total += reservation.bytes;
  return total;
}

async function readCgroupNumber(paths: string[]): Promise<number | null> {
  for (const file of paths) {
    try {
      const raw = (await readFile(file, "utf8")).trim();
      if (!raw || raw === "max") continue;
      const value = Number(raw);
      if (Number.isFinite(value) && value > 0 && value < 1e18) return value;
    } catch {
      /* try next */
    }
  }
  return null;
}

export async function readContainerMemoryLimitBytes(): Promise<number | null> {
  const env = Number(process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES);
  if (Number.isFinite(env) && env > 0) return env;
  if (process.env.VITEST === "true") return 4096 * MIB;
  return readCgroupNumber([
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory/memory.limit_in_bytes"
  ]);
}

export async function readContainerMemoryUsageBytes(limit: number): Promise<number | null> {
  const env = Number(process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES);
  if (Number.isFinite(env) && env >= 0) return env;
  if (process.env.VITEST === "true") return 0;
  const value = await readCgroupNumber([
    "/sys/fs/cgroup/memory.current",
    "/sys/fs/cgroup/memory/memory.usage_in_bytes"
  ]);
  if (value === null) return null;
  return Math.min(value, limit);
}

/** 受控树 RSS 样本（进程自身；不含未接入的分离控制面进程树，见实施记录）。 */
export function sampleTreeRssBytes(now = Date.now()): { rssBytes: number; ageMs: number } | null {
  const envRss = Number(process.env.LUCY_RECONCILIATION_TREE_RSS_BYTES);
  const current = Number.isFinite(envRss) && envRss >= 0 ? envRss : process.memoryUsage().rss;
  if (!cachedTreeSample || cachedTreeSample.at > now || now - cachedTreeSample.at > RECONCILIATION_SAMPLE_MAX_AGE_MS) {
    cachedTreeSample = { at: now, rssBytes: current };
  }
  return { rssBytes: cachedTreeSample.rssBytes, ageMs: now - cachedTreeSample.at };
}

export type ReconciliationMemoryProfileResolution =
  | { ok: true; profile: ReconciliationMemoryProfile }
  | { ok: false; reason: "container_limit_unreadable" | "container_below_min_4gib" };

export const RECONCILIATION_MIN_CONTAINER_LIMIT_BYTES = 4096 * MIB;

export async function resolveReconciliationMemoryProfileDetailed(): Promise<ReconciliationMemoryProfileResolution> {
  const envTier = process.env.LUCY_RECONCILIATION_MEMORY_TIER?.trim();
  const limit = await readContainerMemoryLimitBytes();
  if (limit === null) return { ok: false, reason: "container_limit_unreadable" };
  // v0.6.1 路线 A：最低配置 2C/4Gi，默认 L 档；显式 S 档例外可低于 4 GiB。
  if (envTier !== "S" && limit < RECONCILIATION_MIN_CONTAINER_LIMIT_BYTES) {
    return { ok: false, reason: "container_below_min_4gib" };
  }
  const source: ReconciliationMemoryProfile["source"] =
    process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES !== undefined
      ? "env"
      : process.env.VITEST === "true"
        ? "test"
        : "cgroup";
  const tier: ReconciliationMemoryTier = envTier === "S" ? "S" : "L";
  const detachedControlPlane = process.env.LUCY_CONTROL_PLANE_DETACHED === "1";
  if (tier === "S") {
    return {
      ok: true,
      profile: {
        tier,
        containerLimitBytes: limit,
        marginBytes: 512 * MIB,
        reserveBytes: 192 * MIB,
        workerMaxHeapMb: 64,
        source,
        detachedControlPlane
      }
    };
  }
  return {
    ok: true,
    profile: {
      tier,
      containerLimitBytes: limit,
      marginBytes: 1024 * MIB,
      reserveBytes: 384 * MIB,
      // 2C/4Gi L 档总预留 384 MiB 不变；Worker 冷启 tsx 加载器约占 70 MiB，
      // 256 MiB old-gen 上限可稳定容纳 104,978 行完整扫描与四维汇总。
      workerMaxHeapMb: 256,
      source,
      detachedControlPlane
    }
  };
}

export async function resolveReconciliationMemoryProfile(): Promise<ReconciliationMemoryProfile | null> {
  const resolved = await resolveReconciliationMemoryProfileDetailed();
  return resolved.ok ? resolved.profile : null;
}

let jobSeq = 0;
let helperSeq = 0;

export function backgroundHelperReserveBytes(): number {
  const raw = Number(process.env.LUCY_BACKGROUND_HELPER_RESERVE_BYTES);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return BACKGROUND_HELPER_RESERVE_BYTES;
}

export type BackgroundHelperAdmission =
  | { ok: true; reservation: ReconciliationReservation; release: () => void; gate: "container" | "detached" }
  | { ok: false; reason: string; snapshot?: {
      usage: number; reservedOther: number; helperBytes: number; gateLimit: number;
    } };

/**
 * REQ-0289 Plan §2.3 A / F09 — 后台辅助进程与对账双向准入。
 *
 * 辅助任务启动前把拟新增量 H 代入同一容器门（及分离控制面树门，用 H 替代 R），
 * 在 Pc/Pt 中保留已准入对账的预留；与对账共用同一预留表，双向互不超发。
 */
export async function tryReserveBackgroundHelper(
  label = "background-helper",
  options: { helperBytes?: number; now?: number; requireKnownLimit?: boolean } = {}
): Promise<BackgroundHelperAdmission> {
  const resolved = await resolveReconciliationMemoryProfileDetailed();
  if (!resolved.ok) {
    // No enforced container ceiling (e.g. Compose without mem_limit reports
    // cgroup "max"): there is no container gate to exceed and reconciliation
    // pages themselves stay fail-closed, so unresolved-limit deployments must
    // not permanently starve existing maintenance helpers (diagnostics health,
    // audit export/summary, incident bundle, trace read).
    if (!options.requireKnownLimit && resolved.reason === "container_limit_unreadable") {
      const reservation: ReconciliationReservation = {
        jobId: `bg-${label}-${++helperSeq}`,
        bytes: backgroundHelperReserveBytes()
      };
      activeReservations.set(reservation.jobId, reservation);
      let released = false;
      return {
        ok: true,
        reservation,
        gate: "container",
        release: () => {
          if (released) return;
          released = true;
          activeReservations.delete(reservation.jobId);
        }
      };
    }
    return { ok: false, reason: resolved.reason };
  }
  const profile = resolved.profile;
  const usage = await readContainerMemoryUsageBytes(profile.containerLimitBytes);
  if (usage === null) return { ok: false, reason: "container_usage_unavailable" };
  const tree = sampleTreeRssBytes(options.now);
  if (!tree || tree.ageMs > RECONCILIATION_SAMPLE_MAX_AGE_MS) {
    return { ok: false, reason: "tree_sample_stale" };
  }
  const helperBytes = options.helperBytes ?? backgroundHelperReserveBytes();
  if (!Number.isFinite(helperBytes) || helperBytes <= 0) {
    return { ok: false, reason: "helper_size_unknown" };
  }
  const reservedOther = reconciliationReservedBytes();
  const gateLimit = Math.floor(profile.containerLimitBytes * 0.75);
  if (usage + reservedOther + helperBytes > gateLimit) {
    return { ok: false, reason: "container_gate_exceeded", snapshot: { usage, reservedOther, helperBytes, gateLimit } };
  }
  if (profile.detachedControlPlane) {
    const treeMiB = tree.rssBytes / MIB;
    const otherMiB = reservedOther / MIB;
    const helperMiB = helperBytes / MIB;
    // 树门：已准入对账 R 已计入 reservedOther（保守计全额）。
    if (treeMiB + otherMiB + helperMiB >= 576) return { ok: false, reason: "tree_gate_exceeded" };
    if (640 - 16 - 4 - treeMiB - otherMiB < helperMiB) {
      return { ok: false, reason: "isolated_plane_gate_exceeded" };
    }
  }
  const reservation: ReconciliationReservation = {
    jobId: `bg-${label}-${++helperSeq}`,
    bytes: helperBytes
  };
  activeReservations.set(reservation.jobId, reservation);
  let released = false;
  return {
    ok: true,
    reservation,
    gate: profile.detachedControlPlane ? "detached" : "container",
    release: () => {
      if (released) return;
      released = true;
      activeReservations.delete(reservation.jobId);
    }
  };
}

/**
 * 申请一次单页任务的内存准入与预留。
 *
 * 条件：`C + Pc + R ≤ 0.75M`；分离控制面另查计划表树门（T + Pt + R < 576 MiB
 * 且 640 − 16 − 4 − T − Pt ≥ R）。任何样本缺失/超龄/门不符 → 拒绝开工。
 */
export async function reserveReconciliationMemory(
  options: { jobId?: string; now?: number } = {}
): Promise<ReconciliationMemoryAdmission> {
  const resolved = await resolveReconciliationMemoryProfileDetailed();
  if (!resolved.ok) return { ok: false, reason: resolved.reason };
  const profile = resolved.profile;
  const usage = await readContainerMemoryUsageBytes(profile.containerLimitBytes);
  if (usage === null) return { ok: false, reason: "container_usage_unavailable" };
  const tree = sampleTreeRssBytes(options.now);
  if (!tree || tree.ageMs > RECONCILIATION_SAMPLE_MAX_AGE_MS) {
    return { ok: false, reason: "tree_sample_stale" };
  }
  const reservedOther = reconciliationReservedBytes();
  const gateLimit = Math.floor(profile.containerLimitBytes * 0.75);
  if (usage + reservedOther + profile.reserveBytes > gateLimit) {
    return { ok: false, reason: "container_gate_exceeded" };
  }
  if (profile.detachedControlPlane) {
    const treeMiB = tree.rssBytes / MIB;
    const otherMiB = reservedOther / MIB;
    const reserveMiB = profile.reserveBytes / MIB;
    if (treeMiB + otherMiB + reserveMiB >= 576) return { ok: false, reason: "tree_gate_exceeded" };
    if (640 - 16 - 4 - treeMiB - otherMiB < reserveMiB) {
      return { ok: false, reason: "isolated_plane_gate_exceeded" };
    }
  }
  const jobId = options.jobId ?? `recon-mem-${++jobSeq}`;
  if (activeReservations.has(jobId)) return { ok: false, reason: "duplicate_job_id" };
  const reservation: ReconciliationReservation = { jobId, bytes: profile.reserveBytes };
  activeReservations.set(jobId, reservation);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeReservations.delete(jobId);
  };
  return {
    ok: true,
    profile,
    reservation,
    release,
    snapshot: {
      containerUsageBytes: usage,
      treeRssBytes: tree.rssBytes,
      reservedOtherBytes: reservedOther
    }
  };
}
