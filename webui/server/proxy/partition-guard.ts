/**
 * REQ-0222 Task 3 — 连接级 `partition_guard`（off｜warn）与请求级 `partitionScan` 判定。
 *
 * 一期仅披露、零新增拒绝。`require` 不在本文件出口。
 * 判定输入＝行策略／明细改写前的 `originalUserFilters`（Spec D7）。
 */
import type { HivePartitionKey, HivePartitionProfile } from "../hive/partition-profile.js";

export type PartitionGuardMode = "off" | "warn";

export type PartitionScanStatus = "filtered" | "unfiltered" | "unknown";

export type PartitionScanDisclosure = {
  status: PartitionScanStatus;
  /** 仅可见且可过滤的分区键名；限权时可不出现。 */
  keys?: string[];
};

/** Lucy 私有连接键（ktx.yaml connections.<id>）；未知／非法一律 fail-safe 为 off。 */
export const PARTITION_GUARD_YAML_KEY = "partition_guard";

const FILTERABLE_OPS = new Set(["=", ">", ">=", "<", "<=", "in"]);

export function parsePartitionGuardMode(raw: unknown): PartitionGuardMode {
  if (typeof raw !== "string") return "off";
  const normalized = raw.trim().toLowerCase();
  return normalized === "warn" ? "warn" : "off";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function columnOfField(field: string): string {
  const dot = field.lastIndexOf(".");
  return (dot >= 0 ? field.slice(dot + 1) : field).trim().toLowerCase();
}

function normalizeOp(op: unknown): string | null {
  if (typeof op !== "string") return null;
  const raw = op.trim().toLowerCase();
  if (raw === "eq") return "=";
  if (raw === "neq" || raw === "ne") return "!=";
  if (raw === "gt") return ">";
  if (raw === "gte" || raw === "ge") return ">=";
  if (raw === "lt") return "<";
  if (raw === "lte" || raw === "le") return "<=";
  return raw;
}

function partitionKeyNames(keys: HivePartitionKey[]): string[] {
  return keys.map((k) => k.name.trim().toLowerCase()).filter(Boolean);
}

/**
 * 单来源保守判定（Spec D7）。
 * - 多级分区键（>1）一期一律 unknown（仍采集键序）。
 * - 字符串 filter／or／表达式／segments → unknown。
 * - 结构化顶层合取且命中分区键比较 → filtered；明确无任何分区键条件 → unfiltered。
 */
export function judgePartitionFilters(
  filters: unknown,
  partitionKeys: HivePartitionKey[],
  options?: { hasSegments?: boolean }
): PartitionScanStatus {
  try {
    if (options?.hasSegments) return "unknown";
    if (partitionKeys.length > 1) return "unknown";
    const names = new Set(partitionKeyNames(partitionKeys));
    if (names.size === 0) return "unknown";

    if (filters === undefined || filters === null) return "unfiltered";

    // 整段 JSON 字符串：尝试恢复；失败 → unknown。
    let value: unknown = filters;
    if (typeof filters === "string") {
      const trimmed = filters.trim();
      if (!trimmed) return "unfiltered";
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        try {
          value = JSON.parse(trimmed);
        } catch {
          return "unknown";
        }
      } else {
        return "unknown";
      }
    }

    const items: unknown[] = Array.isArray(value) ? value : [value];
    if (items.length === 0) return "unfiltered";

    let hitPartition = false;
    for (const item of items) {
      if (typeof item === "string") return "unknown";
      if (!isPlainRecord(item)) return "unknown";
      if (typeof item.field !== "string" || !item.field.trim()) return "unknown";
      const op = normalizeOp(item.op);
      if (!op) return "unknown";
      if (!FILTERABLE_OPS.has(op)) return "unknown";
      if (op === "in") {
        const values = item.values ?? item.value;
        if (!Array.isArray(values) || values.length === 0) return "unknown";
      }
      const col = columnOfField(item.field);
      if (names.has(col)) hitPartition = true;
    }
    return hitPartition ? "filtered" : "unfiltered";
  } catch {
    return "unknown";
  }
}

function weaken(a: PartitionScanStatus, b: PartitionScanStatus): PartitionScanStatus {
  if (a === "unknown" || b === "unknown") return "unknown";
  if (a === "unfiltered" || b === "unfiltered") return "unfiltered";
  return "filtered";
}

export type PartitionScanSourceInput = {
  profile: HivePartitionProfile | undefined;
  /** 对该来源可见且可过滤的分区键名（已按身份裁剪）；undefined＝不回显 keys。 */
  visibleKeyNames?: string[] | null;
};

/**
 * 多来源最弱合并：unpartitioned 不参与；任一 unknown → unknown；
 * 否则任一 unfiltered → unfiltered；全部 filtered → filtered。
 * mode≠warn 或无参与来源 → null（不加块）。
 */
export function buildPartitionScanDisclosure(input: {
  mode: PartitionGuardMode;
  filters: unknown;
  hasSegments?: boolean;
  sources: PartitionScanSourceInput[];
}): PartitionScanDisclosure | null {
  try {
    if (input.mode !== "warn") return null;
    const participants: Array<{
      status: PartitionScanStatus;
      visibleKeyNames?: string[] | null;
    }> = [];

    for (const source of input.sources) {
      const profile = source.profile;
      if (!profile || profile.status === "unpartitioned") continue;
      if (profile.status === "unknown") {
        participants.push({ status: "unknown", visibleKeyNames: source.visibleKeyNames });
        continue;
      }
      // partitioned
      const status = judgePartitionFilters(input.filters, profile.keys, {
        hasSegments: input.hasSegments
      });
      participants.push({ status, visibleKeyNames: source.visibleKeyNames });
    }

    if (participants.length === 0) return null;

    let status: PartitionScanStatus = participants[0]!.status;
    for (let i = 1; i < participants.length; i++) {
      status = weaken(status, participants[i]!.status);
    }

    // 键名：仅当所有参与来源都提供了可见列表时合并去重；否则只给 status（限权）。
    const keyLists = participants.map((p) => p.visibleKeyNames);
    if (keyLists.some((k) => k == null)) {
      return { status };
    }
    const merged = [...new Set(keyLists.flatMap((k) => k ?? []))];
    return merged.length ? { status, keys: merged } : { status };
  } catch {
    return { status: "unknown" };
  }
}
