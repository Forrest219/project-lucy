/**
 * REQ-0171 T08 — 控制面 ops 权威**集成缝**（integration seam）。
 *
 * 拆分运行时里，控制面处理 `controlTool.invoke` 时需要两个同源证据：
 *
 * 1. **初始快照权威**（initial snapshot authority）：绑定时一次冷读证明
 *    （`AccessDataPlaneReader.loadColdProof()`），产出身份＋授权基线快照——
 *    含快照原文、**吊销 Token 哈希集**与恢复态；冷读不通过或恢复中 → 绑定失败。
 * 2. **活复读闭包**（live re-read closure）：每次调用都从**同一个已选中的
 *    AccessStore 读面**现读当前已验证快照——同一份原文＋吊销哈希＋恢复态，
 *    绝不回落启动期/陈旧快照，绝不旁读其他载体。
 *
 * **写的精确活跃证明**（exact active proof for write）：复读快照须与绑定基线
 * **逐字节一致**（同 `version`＋原文；WAL 载体另核 `policyRevision` 的
 * `operationId`/`rev`）。任一项漂移（依赖不匹配）→ 证明缺失——按合同**只阻断
 * 写**，授权的常规查询与读路径不受影响（`controlTool.invoke` 的读工具照常）。
 * 写者自身推进修订后须重新绑定（rebind）以刷新基线；本 worktree 的只读实验
 * 运行时 `excludeWrites` 恒为 true，任何模式均不可写。
 *
 * 权威不可用（不可读 / 恢复中）→ 读写一律 fail closed（`unavailable`，可重试）；
 * 吊销 / 未知身份 → `unconfirmed`。回执绝不携带内部路径、摘要或异常细节。
 */

import type { AccessColdSnapshot, AccessDataPlaneReader } from "../access-store/types.js";
import {
  createSnapshotOpsAuthority,
  type OpsAuthoritySnapshotSource
} from "../ops/ops-tools.js";
import type { ControlToolAuthorityResolution } from "./control-tool-channel.js";

/** 写的精确活跃证明＝绑定基线：复读快照须与之逐项一致。 */
export interface ControlWriteActiveProof {
  /** 读写载体原生版本标识（legacy `mtimeMs-sha256head` / WAL `wal-<rev>-<digest>`）。 */
  version: string;
  /** WAL 精确提交标记；legacy 载体为 `null`。 */
  operationId: string | null;
  /** WAL 单调代次；legacy 载体为 `null`。 */
  policyRev: number | null;
}

/** 活复读结果：权威不可用 / 恢复中 → `{ ok: false }`（通道按 fail closed 处理）。 */
export type ControlOpsSnapshotRead =
  | {
      ok: true;
      /** 同库现读的已验证快照原文＋吊销哈希（读路径立即生效）。 */
      snapshot: OpsAuthoritySnapshotSource;
      /** 快照权威身份（诊断/证明对照用，无敏感信息）。 */
      version: string;
      /** 复读与绑定基线逐字节一致 → 精确活跃证明；漂移/缺标记 → `null`（只阻写）。 */
      activeProof: ControlWriteActiveProof | null;
    }
  | { ok: false };

/**
 * 控制面权威绑定：初始快照权威＋活复读闭包，全部来自**同一个已选中 AccessStore
 * 读面**。绑定不持有关闭权——读面的生命周期由宿主进程管理。
 */
export interface ControlOpsAuthorityBinding {
  /** 初始快照权威（绑定瞬间的冷读证明原文＋吊销哈希）。 */
  initial: OpsAuthoritySnapshotSource;
  /** 初始快照的权威身份基线——写的精确活跃证明以它为对照。 */
  baseline: ControlWriteActiveProof;
  /** 活复读闭包：每次现读同一读面；不可用/恢复中 → `{ ok: false }`。 */
  reread(): Promise<ControlOpsSnapshotRead>;
}

function snapshotSourceOf(snapshot: AccessColdSnapshot): OpsAuthoritySnapshotSource {
  return {
    raw: snapshot.raw,
    revokedTokenHashes: snapshot.revokedTokens.map((record) => record.tokenHash)
  };
}

function proofOf(snapshot: AccessColdSnapshot): ControlWriteActiveProof {
  return {
    version: snapshot.version,
    operationId: snapshot.policyRevision?.operationId ?? null,
    policyRev: snapshot.policyRevision?.rev ?? null
  };
}

/** 复读快照与绑定基线是否**逐字节一致**（依赖未漂移）。 */
function exactlyActive(
  baseline: ControlWriteActiveProof,
  rawBaseline: string,
  snapshot: AccessColdSnapshot
): boolean {
  return (
    snapshot.version === baseline.version &&
    (snapshot.policyRevision?.operationId ?? null) === baseline.operationId &&
    (snapshot.policyRevision?.rev ?? null) === baseline.policyRev &&
    snapshot.raw === rawBaseline
  );
}

/**
 * 绑定控制面权威：以 `reader.loadColdProof()` 的一次冷读证明作为初始快照权威；
 * 冷读不通过或标记恢复中 → 返回 `null`（由解析层映射 fail closed）。
 */
export async function bindControlOpsAuthority(input: {
  /** 已选中 AccessStore 的读面（本绑定的一切证据只来自它）。 */
  reader: Pick<AccessDataPlaneReader, "loadColdProof">;
}): Promise<ControlOpsAuthorityBinding | null> {
  let initialProof: Awaited<ReturnType<AccessDataPlaneReader["loadColdProof"]>>;
  try {
    initialProof = await input.reader.loadColdProof();
  } catch {
    return null;
  }
  if (initialProof.status !== "ok" || initialProof.snapshot.recovery.required) return null;
  const baseline = proofOf(initialProof.snapshot);
  const initial = snapshotSourceOf(initialProof.snapshot);
  return {
    initial,
    baseline,
    async reread() {
      let proof: Awaited<ReturnType<AccessDataPlaneReader["loadColdProof"]>>;
      try {
        proof = await input.reader.loadColdProof();
      } catch {
        return { ok: false };
      }
      if (proof.status !== "ok" || proof.snapshot.recovery.required) return { ok: false };
      return {
        ok: true,
        snapshot: snapshotSourceOf(proof.snapshot),
        version: proof.snapshot.version,
        activeProof: exactlyActive(baseline, initial.raw, proof.snapshot) ? baseline : null
      };
    }
  };
}

/**
 * 把绑定适配为 `createControlToolHandlers` 的一次性权威解析：
 * 每次调用经活复读现读同一读面，从**同一份**快照解析身份并构造快照权威——
 * 读路径只用快照；写所需的精确活跃证明缺失时置 `writeActiveProof: false`
 * （由通道只阻断写）。绑定缺失 / 权威不可用 → `unavailable`；
 * 吊销 / 未知身份 → `unconfirmed`。
 */
export function createChannelAuthorityResolver(
  binding: ControlOpsAuthorityBinding | null
): (tokenHash: string) => Promise<ControlToolAuthorityResolution> {
  return async (tokenHash) => {
    if (!binding) return { ok: false, reason: "unavailable" };
    const read = await binding.reread();
    if (!read.ok) return { ok: false, reason: "unavailable" };
    const authority = createSnapshotOpsAuthority(read.snapshot);
    const userId = await authority.authenticateToken(tokenHash).catch(() => null);
    if (userId === null) return { ok: false, reason: "unconfirmed" };
    return { ok: true, userId, authority, writeActiveProof: read.activeProof !== null };
  };
}
