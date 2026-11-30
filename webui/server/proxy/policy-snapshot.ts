import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { resolveProjectRoot } from "../project.js";
import { stableJson as canonicalStableJson } from "../config-digest.js";
import { resolveAccessConfigPath } from "./identity.js";
import { getCatalogEpoch, getPermissionGeneration } from "./epoch-counters.js";

/**
 * REQ-0133 §2.1 Phase A — 策略编译快照的低层原语。
 *
 * 职责边界：指纹计算、原子落盘（临时文件 + fsync + rename）、带内容校验和的
 * fail-closed 重载。快照内容的组装 / 水合属于策略运行时（policy-warmup +
 * acl），不在本模块。
 */

/** 快照格式版本：结构不兼容变更时递增，旧快照按指纹不匹配 fail-closed 删除。 */
export const POLICY_SNAPSHOT_FORMAT_VERSION = 1;

/** 编译器 / 索引算法版本：编译语义变更时递增，使旧快照整体失效。 */
export const POLICY_SNAPSHOT_COMPILER_VERSION = "policy-compiler-v1";

const SNAPSHOT_DIR_REL = ".ktx-ui";
const SNAPSHOT_FILE_NAME = "policy-snapshot.json";

/**
 * Phase A 冷启动快照 + 懒编译的显式开关（默认关闭＝既有全量编译路径不变）。
 * UAT 冷启动 A/B 台以该开关启用 Phase A 行为。
 */
export function policySnapshotEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.LUCY_POLICY_SNAPSHOT?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

export interface PolicySnapshotFingerprintInputs {
  /** access.yaml 全文（原始字节内容），编译输入清单第 1 项。 */
  accessYamlContent: string;
  /** 活跃语义摘要（source map 版本摘要），与策略编译实际读取集合同范围。 */
  sourceMapVersion: string;
  /** 启用表索引摘要（connections → enabled_tables）。 */
  enabledTablesDigest: string;
}

/**
 * REQ-0133 §2.1(1) — 编译输入确定性 SHA-256 指纹。
 *
 * 覆盖清单（漏项＝正确性缺陷）：access.yaml 全文、活跃语义摘要／启用表索引、
 * `catalogEpoch` × `permissionGeneration` 正交双纪元、快照格式版本、编译器
 * 索引算法版本。
 */
export function buildPolicySnapshotFingerprint(inputs: PolicySnapshotFingerprintInputs): string {
  const material = {
    accessYaml: inputs.accessYamlContent,
    semanticSummary: inputs.sourceMapVersion,
    enabledTables: inputs.enabledTablesDigest,
    catalogEpoch: getCatalogEpoch(),
    permissionGeneration: getPermissionGeneration(),
    snapshotFormatVersion: POLICY_SNAPSHOT_FORMAT_VERSION,
    compilerVersion: POLICY_SNAPSHOT_COMPILER_VERSION
  };
  return createHash("sha256").update(canonicalStableJson(material)).digest("hex");
}

/**
 * 独立指纹入口：自行读取 access.yaml 全文、语义摘要与启用表索引后计算指纹。
 * 编译提交路径内部已有同值输入时，应使用 `buildPolicySnapshotFingerprint`
 * 复用已读内容，避免二次读取造成竞态。
 */
export async function computePolicySnapshotFingerprint(): Promise<string> {
  const acl = await import("./acl.js");
  const configPath = await resolveAccessConfigPath();
  const accessYamlContent = await readFile(configPath, "utf-8");
  const state = await acl.loadSourceMapSnapshot({ fresh: true });
  const enabledByConnection = await acl.loadEnabledTablesByConnection();
  return buildPolicySnapshotFingerprint({
    accessYamlContent,
    sourceMapVersion: state.version,
    enabledTablesDigest: acl.computeEnabledTablesDigest(enabledByConnection)
  });
}

interface SnapshotEnvelope {
  formatVersion: number;
  compilerVersion: string;
  fingerprint: string;
  contentChecksum: string;
  content: string;
}

async function policySnapshotFilePath(): Promise<string> {
  const projectRoot = await resolveProjectRoot();
  return path.join(projectRoot, SNAPSHOT_DIR_REL, SNAPSHOT_FILE_NAME);
}

async function fsyncDirectory(dirPath: string): Promise<void> {
  try {
    const handle = await open(dirPath, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // 目录 fsync 在部分平台 / 文件系统不可用；rename 已提供原子替换语义。
  }
}

/**
 * REQ-0133 §2.1(2) — 原子落盘：写临时文件 + `fsync` + `rename`，防止容器终止
 * 写出半截文件。内容校验和（SHA-256）与指纹随信封一同写入。
 */
export async function persistPolicySnapshot(fingerprint: string, data: Buffer | string): Promise<void> {
  const content = typeof data === "string" ? data : data.toString("utf-8");
  const envelope: SnapshotEnvelope = {
    formatVersion: POLICY_SNAPSHOT_FORMAT_VERSION,
    compilerVersion: POLICY_SNAPSHOT_COMPILER_VERSION,
    fingerprint,
    contentChecksum: createHash("sha256").update(content).digest("hex"),
    content
  };
  const finalPath = await policySnapshotFilePath();
  const dirPath = path.dirname(finalPath);
  await mkdir(dirPath, { recursive: true });
  const tmpPath = path.join(
    dirPath,
    `.${SNAPSHOT_FILE_NAME}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );
  try {
    const handle = await open(tmpPath, "w");
    try {
      await handle.writeFile(JSON.stringify(envelope), "utf-8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmpPath, finalPath);
    await fsyncDirectory(dirPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * REQ-0133 §2.1(2) — 仅当指纹匹配且内容校验和验证通过才返回快照内容；
 * 任一不匹配 / 损坏 fail-closed 删除坏快照并返回 null。文件不存在同样返回
 * null（未命中，无需删除）。
 */
export async function tryLoadPolicySnapshot(fingerprint: string): Promise<Buffer | null> {
  const finalPath = await policySnapshotFilePath();
  let raw: string;
  try {
    raw = await readFile(finalPath, "utf-8");
  } catch {
    return null;
  }
  const failClosed = async (): Promise<null> => {
    await rm(finalPath, { force: true }).catch(() => undefined);
    return null;
  };
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    return failClosed();
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return failClosed();
  const record = envelope as Partial<SnapshotEnvelope>;
  if (
    record.formatVersion !== POLICY_SNAPSHOT_FORMAT_VERSION
    || record.compilerVersion !== POLICY_SNAPSHOT_COMPILER_VERSION
    || typeof record.fingerprint !== "string"
    || record.fingerprint === ""
    || typeof record.contentChecksum !== "string"
    || record.contentChecksum === ""
    || typeof record.content !== "string"
  ) {
    return failClosed();
  }
  if (record.fingerprint !== fingerprint) return failClosed();
  const checksum = createHash("sha256").update(record.content).digest("hex");
  if (checksum !== record.contentChecksum) return failClosed();
  return Buffer.from(record.content, "utf-8");
}

/** fail-closed 清理：显式删除快照文件（结构非法但校验和成立的内容由调用方触发）。 */
export async function deletePolicySnapshotFile(): Promise<void> {
  const finalPath = await policySnapshotFilePath();
  await rm(finalPath, { force: true });
}
