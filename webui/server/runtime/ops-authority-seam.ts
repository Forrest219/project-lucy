import { createHash } from "node:crypto";
/**
 * REQ-0171 T08 — 控制面 ops 权威**集成缝**（integration seam），生产权威终审版。
 *
 * 拆分运行时里，控制面处理 `controlTool.invoke` 需要两类同源证据：
 *
 * 1. **初始快照权威**（initial snapshot authority）：绑定时一次冷读证明
 *    （`AccessDataPlaneReader.loadColdProof()`），产出身份＋授权基线快照——
 *    含快照原文与**吊销 Token 哈希集**；冷读不通过或恢复中 → 绑定失败。
 *    初始快照只服务**预览合同**（`resolveActor` / 入口身份），**绝不充当写证明**。
 * 2. **活复读闭包**（live re-read closure）：每次调用都从**同一个已选中的
 *    AccessStore 读面**现读当前已验证快照——同一份原文＋吊销哈希＋恢复态，
 *    绝不回落启动期/陈旧快照，绝不旁读其他载体。
 *
 * **写的精确活跃证明**（exact active proof for write）**不再**对照启动期基线
 * 字节：启动时刻的字节一致既不能证明运行面已激活该代次，也会在合法代次推进
 * 后误阻写。改为**显式注入的独立确认端点** `confirmActive`——按**最新现读**
 * 到的权威标记（WAL `operationId` / `policyRev` / 载体 `version`；legacy 载体
 * 无 WAL 标记则为 `null`）**逐项现查**「已提交＋已激活」（dynamic per read，
 * 不缓存）。lead 启动接线以真实 UDS 的 `ACCESS_POLICY_CONFIRM_CURRENT` 加
 * durable ack（`recordWalRuntimeAck`）实现该端点；本模块不实现、也不以任何
 * 启动期证明替代——**写者使能的调用未注入确认端点时写证明恒缺失**（只阻断
 * 写，授权的常规查询与读路径不受影响）。
 *
 * 写组的后锁终判走派发权威的 `confirmWrite`（见 ops-tools）：在适配器持锁后的
 * 回调现场**重载当前已选中权威**，复核 ① 最新已提交＋已激活证明在场、
 * ② 原始 tokenHash → 同一 Agent（等锁期间的吊销/换人在此现形）、③ 精确工具
 * 授权逐对象完整匹配。读不到当前权威或证明缺失 → 可重试不可用；吊销/改判/
 * 授权漂移 → 不可重试拒绝；判定只带稳定原因码（resource output 保持不变）。
 *
 * 权威不可用（不可读 / 恢复中）→ 读写一律 fail closed（`unavailable`，可重试）；
 * 吊销 / 未知身份 → `unconfirmed`。回执绝不携带内部路径、摘要或异常细节。
 */

import type { AccessColdSnapshot, AccessDataPlaneReader } from "../access-store/types.js";
import type { OpsAuthorityRecheckDecision } from "../ops/ops-batch.js";
import { authorizeOpsTargets } from "../ops/ops-grants.js";
import {
  createSnapshotOpsAuthority,
  OPS_AUTHORITY_UNAVAILABLE,
  type OpsAuthoritySnapshotSource,
  type OpsToolAuthority
} from "../ops/ops-tools.js";
import type { ControlToolAuthorityResolution } from "./control-tool-channel.js";

/** 最新现读到的权威标记：载体版本标识＋WAL 精确提交标记（legacy 载体为 `null`）。 */
export interface ControlWriteActiveProof {
  /** 读写载体原生版本标识（legacy `mtimeMs-sha256head` / WAL `wal-<rev>-<digest>`）。 */
  version: string;
  /** WAL 精确提交标记；legacy 载体为 `null`。 */
  operationId: string | null;
  /** WAL 单调代次；legacy 载体为 `null`。 */
  policyRev: number | null;
}

/**
 * 「已提交＋已激活」的独立确认端点（显式注入）：按**最新现读**到的权威标记现查
 * 该代次是否已提交且已被运行面激活（lead 启动接线：真实 UDS
 * `ACCESS_POLICY_CONFIRM_CURRENT` ＋ durable ack）。
 *
 * 合同：**每次调用都现场判定**（dynamic per read）——不得缓存启动期结果、不得
 * 以绑定初始快照的字节一致充当活跃证明；无法确认 / 确认失败 → `false`
 * （写证明缺失，写 fail closed，读不受影响）。异常视同无法确认。
 */
export type ControlActiveConfirmation = (checked: ControlWriteActiveProof) => Promise<boolean>;

/** 活复读结果：权威不可用 / 恢复中 → `{ ok: false }`（通道按 fail closed 处理）。 */
export type ControlOpsSnapshotRead =
  | {
      ok: true;
      /** 同库现读的已验证快照原文＋吊销哈希（读路径立即生效）。 */
      snapshot: OpsAuthoritySnapshotSource;
      /** 快照权威身份（诊断/证明对照用，无敏感信息）。 */
      version: string;
      /**
       * 本次现读标记经注入端点确认「已提交＋已激活」→ 精确活跃证明（即本次
       * 现读标记本身）；未注入端点／未获确认 → `null`（只阻写）。
       */
      activeProof: ControlWriteActiveProof | null;
    }
  | { ok: false };

/**
 * 控制面权威绑定：初始快照权威＋活复读闭包，全部来自**同一个已选中 AccessStore
 * 读面**。绑定不持有关闭权——读面的生命周期由宿主进程管理；绑定也不持有任何
 * 启动期证明，写证明每一次都由活复读＋注入端点现查产生。
 */
export interface ControlOpsAuthorityBinding {
  /**
   * 初始快照权威（绑定瞬间的冷读证明原文＋吊销哈希）——只服务预览合同
   * （诊断／预览展示），**不得**作为写或当前授权的证明材料。
   */
  initial: OpsAuthoritySnapshotSource;
  /** 活复读闭包：每次现读同一读面＋现查活跃确认；不可用/恢复中 → `{ ok: false }`。 */
  reread(): Promise<ControlOpsSnapshotRead>;
}

function snapshotSourceOf(snapshot: AccessColdSnapshot): OpsAuthoritySnapshotSource {
  return {
    raw: snapshot.raw,
    revokedTokenHashes: snapshot.revokedTokens.map((record) => record.tokenHash)
  };
}

function markersOf(snapshot: AccessColdSnapshot): ControlWriteActiveProof {
  return {
    version: snapshot.version,
    operationId: snapshot.policyRevision?.operationId ?? null,
    policyRev: snapshot.policyRevision?.rev ?? null
  };
}

/**
 * 绑定控制面权威：以 `reader.loadColdProof()` 的一次冷读证明作为初始快照权威；
 * 冷读不通过或标记恢复中 → 返回 `null`（由解析层映射 fail closed）。
 *
 * `confirmActive`：**写者使能调用必传**——按最新现读标记动态确认「已提交＋已
 * 激活」。缺省（如只读实验运行时）→ 写证明恒缺失：写一律 fail closed，
 * **不存在**任何启动期证明替代；授权读照常。
 */
export async function bindControlOpsAuthority(input: {
  /** 已选中 AccessStore 的读面（本绑定的一切证据只来自它）。 */
  reader: Pick<AccessDataPlaneReader, "loadColdProof">;
  /** 独立注入的「已提交＋已激活」确认端点（按最新标记逐项现查）。 */
  confirmActive?: ControlActiveConfirmation;
}): Promise<ControlOpsAuthorityBinding | null> {
  let initialProof: Awaited<ReturnType<AccessDataPlaneReader["loadColdProof"]>>;
  try {
    initialProof = await input.reader.loadColdProof();
  } catch {
    return null;
  }
  if (initialProof.status !== "ok" || initialProof.snapshot.recovery.required) return null;
  const initial = snapshotSourceOf(initialProof.snapshot);
  return {
    initial,
    async reread() {
      let proof: Awaited<ReturnType<AccessDataPlaneReader["loadColdProof"]>>;
      try {
        proof = await input.reader.loadColdProof();
      } catch {
        return { ok: false };
      }
      if (proof.status !== "ok" || proof.snapshot.recovery.required) return { ok: false };
      const markers = markersOf(proof.snapshot);
      let confirmed = false;
      if (input.confirmActive) {
        try {
          // dynamic per read：每次复读都以最新现读标记现场咨询，不缓存。
          confirmed = await input.confirmActive(markers);
        } catch {
          confirmed = false; // 无法确认视同证明缺失——只阻写。
        }
      }
      return {
        ok: true,
        snapshot: snapshotSourceOf(proof.snapshot),
        version: proof.snapshot.version,
        activeProof: confirmed ? markers : null
      };
    }
  };
}

/** 写组后锁终判的拒绝原因（窄结果：稳定码＋可重试位，不携带内部细节）。 */
const WRITE_RECHECK_UNAVAILABLE: OpsAuthorityRecheckDecision = {
  ok: false,
  code: OPS_AUTHORITY_UNAVAILABLE,
  retryable: true
};
const WRITE_RECHECK_ACTOR_UNCONFIRMED: OpsAuthorityRecheckDecision = {
  ok: false,
  code: "ops_actor_unconfirmed",
  retryable: false
};
const WRITE_RECHECK_GRANT_UNMATCHED: OpsAuthorityRecheckDecision = {
  ok: false,
  code: "ops_grant_unmatched",
  retryable: false
};

/**
 * 把绑定适配为 `createControlToolHandlers` 的一次性权威解析：
 * 每次调用经活复读现读同一读面，从**同一份**现读快照解析身份——
 *
 * - **预览合同**：派发权威的 `authenticateToken` / `resolveActor` 以本次调用的
 *   初始现读快照为「当前」服务（初始快照 auth/role 即预览的当前）；
 * - **写证明**：`writeActiveProof` 来自本次现读标记经注入端点的现查结果——
 *   缺失时**只阻断写**（由通道判定），授权读照常 dispatch；
 * - **写组终判**：派发权威携带 `confirmWrite`——在后锁回调现场重载当前已选中
 *   权威（再次活复读），复核最新已提交＋已激活证明、原始 tokenHash → 同一
 *   Agent 与精确工具授权；等锁期间的吊销/漂移/权威丢失都在此现形。
 *
 * 绑定缺失 / 权威不可用 → `unavailable`；吊销 / 未知身份 → `unconfirmed`。
 */
export function createChannelAuthorityResolver(
  binding: ControlOpsAuthorityBinding | null
): (tokenHash: string) => Promise<ControlToolAuthorityResolution> {
  return async (tokenHash) => {
    if (!binding) return { ok: false, reason: "unavailable" };
    const read = await binding.reread();
    if (!read.ok) return { ok: false, reason: "unavailable" };
    // 预览合同：本次调用的初始现读快照即预览的当前（身份/授权预览同一份）。
    const preview = createSnapshotOpsAuthority(read.snapshot);
    const userId = await preview.authenticateToken(tokenHash).catch(() => null);
    if (userId === null) return { ok: false, reason: "unconfirmed" };
    const authority: OpsToolAuthority = {
      authoringGeneration: () => read.version + "+" + createHash("sha256").update(read.snapshot.raw).digest("hex"),
      authenticateToken: (hash) => preview.authenticateToken(hash),
      resolveActor: (id) => preview.resolveActor(id),
      async governanceSnapshot(actor) {
        const current = await binding.reread();
        if (!current.ok || !current.activeProof || actor !== userId) return null;
        const fresh = createSnapshotOpsAuthority(current.snapshot);
        if (await fresh.authenticateToken(tokenHash) !== actor) return null;
        return fresh.governanceSnapshot?.(actor) ?? null;
      },
      async confirmWrite({ actor, tool, targets }) {
        try {
          // 后锁终判：重载当前已选中权威——只读、不取锁（适配器已持锁）。
          const current = await binding.reread();
          // 实际选中读面不可用／精确活跃证明缺失 → 拒绝（可重试）。
          if (!current.ok || !current.activeProof) return WRITE_RECHECK_UNAVAILABLE;
          const fresh = createSnapshotOpsAuthority(current.snapshot);
          // 原始 tokenHash → 同一 Agent 的现权威再审（吊销/换人 → 拒，不可重试）。
          const confirmedActor = await fresh.authenticateToken(tokenHash).catch(() => null);
          if (confirmedActor === null || confirmedActor !== actor) {
            return WRITE_RECHECK_ACTOR_UNCONFIRMED;
          }
          // 现权威内的角色 grant＋逐对象完整匹配（授权漂移 → 拒，不可重试）。
          const context = await fresh.resolveActor(actor);
          if (!context.ok) {
            return context.code === OPS_AUTHORITY_UNAVAILABLE
              ? WRITE_RECHECK_UNAVAILABLE
              : { ok: false, code: context.code, retryable: false };
          }
          if (!authorizeOpsTargets(context.context.grants, tool, targets).ok) {
            return WRITE_RECHECK_GRANT_UNMATCHED;
          }
          return { ok: true };
        } catch {
          // fail closed：终判异常绝不放行。
          return WRITE_RECHECK_UNAVAILABLE;
        }
      }
    };
    return { ok: true, userId, authority, writeActiveProof: read.activeProof !== null };
  };
}
