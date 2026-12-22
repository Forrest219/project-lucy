/**
 * REQ-0297 T1 — cgroup v1/v2 memory limit reader (async FS, non-blocking).
 * Returns null when no limit is configured or the file cannot be read.
 * Paths are injectable for unit tests.
 */
import { readFile } from "node:fs/promises";

const DEFAULT_V2_PATH = "/sys/fs/cgroup/memory.max";
const DEFAULT_V1_PATH = "/sys/fs/cgroup/memory/memory.limit_in_bytes";

// Values at or above this sentinel mean "no limit" in cgroup v1 (2^63 or similar large constants).
// 2^60 ≈ 1.15 × 10^18 bytes is well above any real DRAM, safe as a sentinel threshold.
const HUGE_SENTINEL = 2 ** 60;

let v2PathOverride: string | null = null;
let v1PathOverride: string | null = null;

/** Test hook: inject alternative cgroup file paths. Pass null to clear override. */
export function configureCgroupPathsForTests(
  options: { v2?: string | null; v1?: string | null }
): void {
  if (options.v2 !== undefined) v2PathOverride = options.v2;
  if (options.v1 !== undefined) v1PathOverride = options.v1;
}

async function readLimitBytes(filePath: string): Promise<number | null> {
  try {
    const raw = (await readFile(filePath, "utf8")).trim();
    if (!raw || raw === "max") return null;
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) return null;
    if (val >= HUGE_SENTINEL) return null;
    return val;
  } catch {
    return null;
  }
}

/** Returns cgroup memory limit in bytes, or null if unlimited / unreadable. */
export async function readCgroupMemoryLimitBytes(): Promise<number | null> {
  const v2 = await readLimitBytes(v2PathOverride ?? DEFAULT_V2_PATH);
  if (v2 !== null) return v2;
  return readLimitBytes(v1PathOverride ?? DEFAULT_V1_PATH);
}

/** Returns cgroup memory limit in MiB (rounded to 1 decimal), or null. */
export async function readCgroupMemoryLimitMb(): Promise<number | null> {
  const bytes = await readCgroupMemoryLimitBytes();
  if (bytes === null) return null;
  return Math.round((bytes / 1024 / 1024) * 10) / 10;
}
