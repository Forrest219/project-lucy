/**
 * REQ-0171 T08 — 组上下文后锁权威复核（OpsGroupContext.recheckAuthorityAfterLock）。
 *
 * 用**模拟锁队列的假适配器**闭合 TOCTOU 窗口场景：
 * - 撤权发生在「适配器已进锁队列、尚未产生首个不可逆效果」之间 → 后锁复核必须拦截；
 * - 显式权威在场而适配器**未声明权威执行契约** → 编排层在任何认领/效果**之前**
 *   类型化拒绝（零认领、零执行、零效果、零回执残留）；已成交同键重放保留
 *   pre-admission 原回执语义；
 * - 进入组循环**之前**的撤权/权威不可用 → C6.1b 写前早拒拦截；
 * - 拒绝按「组未写」记 failed（不走回滚、尽力丢弃暂存），可同键重试成交；
 * - 权威不可用在后锁处 fail closed（可重试码），回执不泄漏内部错误／路径／摘要；
 * - 适配器接受权威却忽略 hook → 编排层熔断（收回效果）；不携带权威的旧路径不受影响；
 * - 已记录效果后才抛拒绝属契约外 → 保守转恢复分支；重放/早拒路径保持不变。
 */

import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getOpsToolSpec } from "../control-plane";
import {
  OPS_AUTHORITY_CONTRACT_UNSUPPORTED,
  OPS_AUTHORITY_EXECUTION_CONTRACT,
  OpsAuthorityContractUnsupportedError,
  OpsAuthorityRecheckDeniedError,
  requireAuthorityContractAdapter,
  runOpsCommit,
  runOpsPreview,
  type OpsAuthorityRecheckDecision,
  type OpsGroupContext,
  type OpsPlanBuildContext,
  type OpsPlanDraft,
  type OpsRollbackResult,
  type OpsToolAdapter
} from "../ops-batch";
import { getOpsDatabase } from "../ops-idempotency";
import type { OpsGrant } from "../ops-grants";
import {
  createOpsAuthorityGroupRecheck,
  createSnapshotOpsAuthority,
  unavailableOpsAuthority,
  type OpsToolAuthority
} from "../ops-tools";

const TOOL = "lucy_ops_connection_tables";
const ACTOR = "ops_agent";
const EFFECT = "after-lock-effect.txt";

const GRANTS: OpsGrant[] = [
  { tools: [TOOL], asset_kinds: ["governance"], connections: ["conn_a"] }
];

const GRANTING_SNAPSHOT = `roles:
  ops_writer:
    allow:
      ops:
        - tools:
            - ${TOOL}
          asset_kinds:
            - governance
          connections:
            - conn_a
users:
  - id: ${ACTOR}
    enabled: true
    roles:
      - ops_writer
    tokens: []
defaults:
  deny_tools: []
`;

const REVOKED_GRANTS_SNAPSHOT = GRANTING_SNAPSHOT.replace("    roles:\n      - ops_writer\n", "    roles: []\n");

interface FakeTarget {
  id: string;
  connectionId: string;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * 模拟「自己的工作锁／发布窗口排队」的适配器：
 * `executeGroup` 先在锁队列等待（测试可在此期间翻转权威），持锁后按新合同执行
 * `recheckAuthorityAfterLock`，再放行首个不可逆效果。
 */
class LockAwareAdapter implements OpsToolAdapter {
  /** 声明权威执行契约（opt-in 标记）——本类兑现后锁复核，见 executeGroup。 */
  readonly [OPS_AUTHORITY_EXECUTION_CONTRACT] = true as const;

  readonly toolName = TOOL;

  /** false → 模拟尚未接通后锁复核的旧适配器（hook 被忽略）。 */
  honoring = true;
  /** true → 契约外行为：已记录效果后才抛拒绝（测试保守恢复分支）。 */
  denyAfterEffect = false;

  readonly executedGroups: string[] = [];
  readonly rolledBack: string[] = [];
  readonly discarded: string[] = [];

  private queueGate = deferred();
  private queuedSignal = deferred();

  /** 每次 attempt 前重置「锁队列」门。 */
  primeAttempt(): void {
    this.queueGate = deferred();
    this.queuedSignal = deferred();
  }

  async waitUntilQueued(): Promise<void> {
    await this.queuedSignal.promise;
  }

  releaseLock(): void {
    this.queueGate.resolve();
  }

  operationAudit() {
    return { filePath: "fake/operation.yaml", changeType: "ops_fake_batch", assetKind: "governance" as const };
  }

  parseTargets(request: Record<string, unknown>): unknown[] {
    const raw = request.targets;
    return Array.isArray(raw) ? raw : [];
  }

  targetId(target: unknown): string {
    return (target as FakeTarget).id;
  }

  connectionId(target: unknown): string {
    return (target as FakeTarget).connectionId;
  }

  async buildPlan(ctx: OpsPlanBuildContext): Promise<OpsPlanDraft> {
    const targets = this.parseTargets(ctx.request) as FakeTarget[];
    return {
      perTarget: targets.map((target) => ({
        id: target.id,
        groupId: "g-1",
        connectionId: target.connectionId,
        payload: { id: target.id },
        before: { v: 0 },
        after: { v: 1 },
        blockers: [],
        writeSet: [EFFECT],
        audit: {
          changeType: "ops_fake_target",
          assetKind: "governance" as const,
          targetId: target.id,
          filePath: `fake/${target.id}.yaml`
        }
      })),
      groups: [{ id: "g-1", memberIds: targets.map((target) => target.id), sharedFiles: [EFFECT] }]
    };
  }

  async executeGroup(ctx: OpsGroupContext): Promise<void> {
    this.executedGroups.push(ctx.group.id);
    // 模拟适配器内部的工作锁队列等待——测试在此窗口内翻转权威。
    this.queuedSignal.resolve();
    await this.queueGate.promise;
    if (this.denyAfterEffect && ctx.recheckAuthorityAfterLock) {
      ctx.setEffectPhase(ctx.members[0]!.id, "written");
      throw new OpsAuthorityRecheckDeniedError({ ok: false, code: "ops_grant_unmatched", retryable: false });
    }
    // 持锁后、首个不可逆效果前：按合同执行后锁权威复核。
    if (this.honoring && ctx.recheckAuthorityAfterLock) {
      const decision = await ctx.recheckAuthorityAfterLock();
      if (!decision.ok) throw new OpsAuthorityRecheckDeniedError(decision);
    }
    await writeFile(path.join(ctx.projectRoot, EFFECT), "written", "utf8");
  }

  async rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult> {
    this.rolledBack.push(ctx.group.id);
    await rm(path.join(ctx.projectRoot, EFFECT), { force: true });
    return { complete: true };
  }

  async discardGroup(ctx: OpsGroupContext): Promise<void> {
    this.discarded.push(ctx.group.id);
  }
}

/**
 * 未声明权威执行契约的适配器——等价于配对任务接线前的旧适配器：
 * 显式权威在场时必须被守门在任何认领/效果之前。
 */
class UnpreparedAdapter extends LockAwareAdapter {
  constructor() {
    super();
    delete (this as unknown as Record<PropertyKey, unknown>)[OPS_AUTHORITY_EXECUTION_CONTRACT];
  }
}

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-ops-after-lock-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), "roles: {}\nusers: []\n", "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  const database = await getOpsDatabase();
  database.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log;"
  );
  await rm(path.join(projectRoot, EFFECT), { force: true });
});

afterEach(async () => {
  const { resetAuditDbForTests } = await import("../../admin/audit");
  resetAuditDbForTests();
});

const spec = getOpsToolSpec(TOOL)!;

async function preview(adapter: LockAwareAdapter): Promise<{ planId: string; digest: string }> {
  const envelope = await runOpsPreview({
    adapter,
    projectRoot,
    actor: ACTOR,
    delegatedFrom: null,
    request: { targets: [{ id: "t-1", connectionId: "conn_a" }] }
  });
  expect(envelope.ok).toBe(true);
  if (!envelope.ok) throw new Error("preview should pass");
  return { planId: envelope.data.plan_id as string, digest: envelope.data.confirm_digest as string };
}

function commit(
  adapter: LockAwareAdapter,
  key: string,
  planId: string,
  digest: string,
  authority?: OpsToolAuthority
) {
  return runOpsCommit({
    adapter,
    projectRoot,
    actor: ACTOR,
    delegatedFrom: null,
    idempotencyKey: key,
    planId,
    confirmDigest: digest,
    requestTargetIds: ["t-1"],
    grants: GRANTS,
    tool: spec,
    ...(authority
      ? { recheckGroupAuthority: createOpsAuthorityGroupRecheck(authority, ACTOR, spec) }
      : {})
  });
}

function holderOf(initial: OpsToolAuthority): {
  authority: OpsToolAuthority;
  set(next: OpsToolAuthority): void;
} {
  let live = initial;
  return {
    authority: {
      authenticateToken: (hash) => live.authenticateToken(hash),
      resolveActor: (userId) => live.resolveActor(userId)
    },
    set(next) {
      live = next;
    }
  };
}

describe("C6.2 后锁权威复核（持锁后、首个不可逆效果前）", () => {
  it("锁队列等待期间发生的撤权由后锁复核拦截：组不写、不走回滚、可同键重试成交", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
    );
    const { planId, digest } = await preview(adapter);

    const commitPromise = commit(adapter, "after-lock-toctou", planId, digest, holder.authority);
    await adapter.waitUntilQueued(); // 适配器已在锁队列（写前早拒已通过）
    holder.set(createSnapshotOpsAuthority({ raw: REVOKED_GRANTS_SNAPSHOT, revokedTokenHashes: [] }));
    adapter.releaseLock(); // 持锁 → 后锁复核必须看到撤权
    const envelope = await commitPromise;

    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    expect(envelope.data).toMatchObject({
      operation_state: "failed",
      succeeded: 0,
      failed: 1,
      per_target: [
        {
          id: "t-1",
          kind: "failed",
          code: "ops_grant_unmatched",
          stage: "authority_after_lock",
          attempt: 1
        }
      ]
    });
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();
    expect(adapter.rolledBack).toEqual([]); // 组未写 → 不走回滚
    expect(adapter.discarded).toEqual(["g-1"]); // 暂存已尽力丢弃
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain("sha256:");
    expect(serialized).not.toContain(projectRoot);
    expect(serialized).not.toContain("Error");

    // 恢复授权后同键重试：新 attempt，后锁复核放行并成交（回执与计划保留）。
    holder.set(createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] }));
    adapter.primeAttempt();
    const retryPromise = commit(adapter, "after-lock-toctou", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    const retried = await retryPromise;
    expect(retried).toMatchObject({
      ok: true,
      data: {
        operation_state: "succeeded",
        per_target: [{ id: "t-1", kind: "succeeded", attempt: 2 }]
      }
    });
    await expect(readFile(path.join(projectRoot, EFFECT), "utf8")).resolves.toBe("written");
  });

  it("后锁复核时权威不可用 → fail closed（可重试原因码，无内部错误／路径泄漏）", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
    );
    const { planId, digest } = await preview(adapter);

    const commitPromise = commit(adapter, "after-lock-unavailable", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    holder.set(unavailableOpsAuthority());
    adapter.releaseLock();
    const envelope = await commitPromise;

    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "failed",
        per_target: [
          {
            id: "t-1",
            kind: "failed",
            code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
            stage: "authority_after_lock"
          }
        ]
      }
    });
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();
    expect(adapter.rolledBack).toEqual([]);
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain("sha256:");
    expect(serialized).not.toContain(projectRoot);
    expect(serialized).not.toContain("Error");
  });

  it("适配器忽略后锁复核 hook → 编排层熔断（收回效果）；修复后同键重试成交；旧路径不受熔断影响", async () => {
    const adapter = new LockAwareAdapter();
    adapter.honoring = false; // 未接通后锁复核的旧适配器
    adapter.primeAttempt();
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
    );
    const { planId, digest } = await preview(adapter);

    const commitPromise = commit(adapter, "after-lock-ignored", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    const envelope = await commitPromise;

    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "failed",
        per_target: [
          {
            id: "t-1",
            kind: "failed",
            code: "ops_authority_after_lock_unchecked",
            stage: "authority_after_lock",
            attempt: 1
          }
        ]
      }
    });
    expect(adapter.rolledBack).toEqual(["g-1"]); // 暂态写已被收回
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();

    // 适配器修复（开始兑现回调）后同键重试 → 成交。
    adapter.honoring = true;
    adapter.primeAttempt();
    const retryPromise = commit(adapter, "after-lock-ignored", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    const retried = await retryPromise;
    expect(retried).toMatchObject({
      ok: true,
      data: {
        operation_state: "succeeded",
        per_target: [{ id: "t-1", kind: "succeeded", attempt: 2 }]
      }
    });
    await expect(readFile(path.join(projectRoot, EFFECT), "utf8")).resolves.toBe("written");
    await rm(path.join(projectRoot, EFFECT), { force: true });

    // 不携带权威的旧提交：适配器不含回调也按原样成交（熔断只在权威模式下生效）。
    const legacyAdapter = new LockAwareAdapter();
    legacyAdapter.honoring = false;
    legacyAdapter.primeAttempt();
    const legacyPlan = await preview(legacyAdapter);
    const legacyPromise = commit(legacyAdapter, "after-lock-legacy", legacyPlan.planId, legacyPlan.digest);
    await legacyAdapter.waitUntilQueued();
    legacyAdapter.releaseLock();
    const legacy = await legacyPromise;
    expect(legacy).toMatchObject({ ok: true, data: { operation_state: "succeeded" } });
    expect(legacyAdapter.rolledBack).toEqual([]);
  });

  it("已记录效果后才抛拒绝属契约外 → 保守转恢复分支并阻断该组，重放按恢复态拒绝", async () => {
    const adapter = new LockAwareAdapter();
    adapter.denyAfterEffect = true;
    adapter.primeAttempt();
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
    );
    const { planId, digest } = await preview(adapter);

    const commitPromise = commit(adapter, "after-lock-violation", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    const envelope = await commitPromise;

    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "recovery_required",
        blocked_groups: ["g-1"],
        per_target: [{ id: "t-1", kind: "recovery_required", attempt: 1 }]
      }
    });

    const replay = await commit(adapter, "after-lock-violation", planId, digest, holder.authority);
    expect(replay).toMatchObject({
      ok: false,
      error: { code: "ops_operation_recovery_required" }
    });
  });

  it("成交后同键重放走 pre-claim 早路径：直接返回原回执，不再执行适配器", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
    );
    const { planId, digest } = await preview(adapter);

    const commitPromise = commit(adapter, "after-lock-replay", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    const first = await commitPromise;
    expect(first).toMatchObject({ ok: true, data: { operation_state: "succeeded" } });
    expect(adapter.executedGroups).toEqual(["g-1"]);

    const replay = await commit(adapter, "after-lock-replay", planId, digest, holder.authority);
    expect(replay).toMatchObject({
      ok: true,
      data: { replayed: true, operation_state: "succeeded" }
    });
    expect(adapter.executedGroups).toEqual(["g-1"]); // 重放不再进入组执行
  });
});

describe("C4.9 权威执行契约守门（显式权威在场，先于任何认领/效果）", () => {
  it("未声明契约的适配器：类型化拒绝——零认领、零执行、零效果、权威复核零咨询、无回执残留", async () => {
    const adapter = new UnpreparedAdapter();
    adapter.primeAttempt();
    const base = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    let resolveCalls = 0;
    const counting: OpsToolAuthority = {
      authenticateToken: (hash) => base.authenticateToken(hash),
      resolveActor: async (userId) => {
        resolveCalls += 1;
        return base.resolveActor(userId);
      }
    };
    const { planId, digest } = await preview(adapter);

    expect(() => requireAuthorityContractAdapter(adapter)).toThrowError(
      OpsAuthorityContractUnsupportedError
    );
    const envelope = await commit(adapter, "contract-gate-unprepared", planId, digest, counting);
    expect(envelope).toEqual({
      ok: false,
      error: {
        code: OPS_AUTHORITY_CONTRACT_UNSUPPORTED,
        message: expect.any(String),
        detail: { retryable: false }
      }
    });
    expect(JSON.stringify(envelope)).not.toContain(projectRoot);
    // 适配器根本没有入场：零执行、零回滚、零丢弃
    expect(adapter.executedGroups).toEqual([]);
    expect(adapter.rolledBack).toEqual([]);
    expect(adapter.discarded).toEqual([]);
    // 守门先于任何权威复核端口调用
    expect(resolveCalls).toBe(0);
    // 零效果
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();
    // 零认领（beforeEach 已清库——只有 preview 的 plan 行）
    const database = await getOpsDatabase();
    expect(
      (database.prepare("SELECT COUNT(*) AS c FROM ops_operations").get() as { c: number }).c
    ).toBe(0);
    expect((database.prepare("SELECT COUNT(*) AS c FROM ops_targets").get() as { c: number }).c).toBe(
      0
    );

    // 同键重试：一致地再次写前拒绝，仍零认领（拒绝不留半受理残留）。
    const retried = await commit(adapter, "contract-gate-unprepared", planId, digest, counting);
    expect(retried).toMatchObject({
      ok: false,
      error: { code: OPS_AUTHORITY_CONTRACT_UNSUPPORTED }
    });
    expect(
      (database.prepare("SELECT COUNT(*) AS c FROM ops_operations").get() as { c: number }).c
    ).toBe(0);
  });

  it("已成交同键重放保留 pre-admission 原回执：换成未声明契约的适配器也不重跑、不拒", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
    );
    const { planId, digest } = await preview(adapter);
    const commitPromise = commit(adapter, "contract-gate-replay", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    expect(await commitPromise).toMatchObject({
      ok: true,
      data: { operation_state: "succeeded" }
    });

    // 已接受操作的逐字重放：即使执行面换成未声明契约的适配器，也直接返回原回执。
    const unprepared = new UnpreparedAdapter();
    const replay = await commit(unprepared, "contract-gate-replay", planId, digest, holder.authority);
    expect(replay).toMatchObject({
      ok: true,
      data: { replayed: true, operation_state: "succeeded", per_target: [{ id: "t-1" }] }
    });
    expect(unprepared.executedGroups).toEqual([]);
  });

  it("适配器修复并声明契约后同键入场：守门放行，按合同成交（此前拒绝未消耗 attempt）", async () => {
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
    );
    const unprepared = new UnpreparedAdapter();
    const { planId, digest } = await preview(unprepared);
    await expect(
      commit(unprepared, "contract-gate-later-fixed", planId, digest, holder.authority)
    ).resolves.toMatchObject({
      ok: false,
      error: { code: OPS_AUTHORITY_CONTRACT_UNSUPPORTED }
    });

    const fixed = new LockAwareAdapter();
    fixed.primeAttempt();
    const retryPromise = commit(
      fixed,
      "contract-gate-later-fixed",
      planId,
      digest,
      holder.authority
    );
    await fixed.waitUntilQueued();
    fixed.releaseLock();
    expect(await retryPromise).toMatchObject({
      ok: true,
      data: {
        operation_state: "succeeded",
        // 契约拒绝发生在认领之前 → 入场后从 attempt 1 起
        per_target: [{ id: "t-1", kind: "succeeded", attempt: 1 }]
      }
    });
    await expect(readFile(path.join(projectRoot, EFFECT), "utf8")).resolves.toBe("written");
  });
});

describe("confirmWrite 终判端口（REQ-0171 T08 生产权威审查）", () => {
  /**
   * 携带 `confirmWrite` 终判端口的权威（生产缝的派发权威形体）：复核工厂把
   * 写前早拒与后锁终判都委托给它，回调现场由它重载当前权威——不再消费
   * `resolveActor` 的冻结解析。
   */
  function confirmingAuthority(
    decisions: OpsAuthorityRecheckDecision[],
    calls: Array<{ actor: string; tool: string; targets: ReadonlyArray<{ id: string; connectionId: string }> }>
  ): OpsToolAuthority {
    const base = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    return {
      authenticateToken: (hash) => base.authenticateToken(hash),
      resolveActor: (userId) => base.resolveActor(userId),
      async confirmWrite(input) {
        calls.push({ actor: input.actor, tool: input.tool.name, targets: input.targets });
        return decisions[Math.min(calls.length - 1, decisions.length - 1)]!;
      }
    };
  }

  it("写前早拒与后锁终判都委托 confirmWrite：等锁期间翻转为拒绝 → 后锁拦截，组不写、不回滚", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const calls: Array<{ actor: string; tool: string; targets: ReadonlyArray<{ id: string; connectionId: string }> }> = [];
    // 第一次（写前早拒）放行；第二次（后锁终判，等锁窗口后）拒绝。
    const authority = confirmingAuthority(
      [{ ok: true }, { ok: false, code: "ops_grant_unmatched", retryable: false }],
      calls
    );
    const { planId, digest } = await preview(adapter);

    const commitPromise = commit(adapter, "confirm-write-delegation", planId, digest, authority);
    await adapter.waitUntilQueued(); // 写前早拒已用第 1 个判定（ok）
    adapter.releaseLock(); // 持锁 → 后锁终判用第 2 个判定（deny）
    const envelope = await commitPromise;

    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "failed",
        per_target: [
          { id: "t-1", kind: "failed", code: "ops_grant_unmatched", stage: "authority_after_lock" }
        ]
      }
    });
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();
    expect(adapter.rolledBack).toEqual([]); // 组未写 → 不走回滚
    // 两次回调的输入与组语义一致（actor / tool / 逐对象判定目标）。
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call).toEqual({ actor: ACTOR, tool: TOOL, targets: [{ id: "t-1", connectionId: "conn_a" }] });
    }
  });

  it("confirmWrite 的不可用判定原样透传（可重试码）；确认放行则成交", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const calls: Array<{ actor: string; tool: string; targets: ReadonlyArray<{ id: string; connectionId: string }> }> = [];
    const authority = confirmingAuthority(
      [{ ok: true }, { ok: false, code: "ACCESS_CONTROL_WRITER_UNAVAILABLE", retryable: true }],
      calls
    );
    const { planId, digest } = await preview(adapter);

    const commitPromise = commit(adapter, "confirm-write-unavailable", planId, digest, authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    const envelope = await commitPromise;
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "failed",
        per_target: [
          {
            id: "t-1",
            kind: "failed",
            code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
            stage: "authority_after_lock",
            attempt: 1
          }
        ]
      }
    });
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();

    // 终判确认放行后同键重试：新 attempt 成交。
    const granting = confirmingAuthority([{ ok: true }], calls);
    adapter.primeAttempt();
    const retryPromise = commit(adapter, "confirm-write-unavailable", planId, digest, granting);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    expect(await retryPromise).toMatchObject({
      ok: true,
      data: {
        operation_state: "succeeded",
        per_target: [{ id: "t-1", kind: "succeeded", attempt: 2 }]
      }
    });
    await expect(readFile(path.join(projectRoot, EFFECT), "utf8")).resolves.toBe("written");
  });

  it("confirmWrite 自身异常 → 复核工厂 fail closed（可重试不可用），绝不放行", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const base = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    const throwing: OpsToolAuthority = {
      authenticateToken: (hash) => base.authenticateToken(hash),
      resolveActor: (userId) => base.resolveActor(userId),
      async confirmWrite() {
        throw new Error("authority seam broken");
      }
    };
    const { planId, digest } = await preview(adapter);

    const envelope = await commit(adapter, "confirm-write-throws", planId, digest, throwing);
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "failed",
        per_target: [
          {
            id: "t-1",
            kind: "failed",
            code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
            stage: "authority_recheck"
          }
        ]
      }
    });
    expect(adapter.executedGroups).toEqual([]);
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain("authority seam broken");
    expect(serialized).not.toContain(projectRoot);
  });
});

describe("C6.1b 写前早拒（进入组循环前的撤权/权威不可用）", () => {
  it("认领前撤权 → 写前早拒：组不写、适配器不执行、无文件效果；恢复授权同键重试成交", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const holder = holderOf(
      createSnapshotOpsAuthority({ raw: REVOKED_GRANTS_SNAPSHOT, revokedTokenHashes: [] })
    );
    const { planId, digest } = await preview(adapter);
    const envelope = await commit(adapter, "early-deny-revoked", planId, digest, holder.authority);
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "failed",
        succeeded: 0,
        failed: 1,
        per_target: [
          {
            id: "t-1",
            kind: "failed",
            code: "ops_grant_unmatched",
            stage: "authority_recheck",
            attempt: 1
          }
        ]
      }
    });
    expect(adapter.executedGroups).toEqual([]);
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();

    holder.set(createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] }));
    adapter.primeAttempt();
    const retryPromise = commit(adapter, "early-deny-revoked", planId, digest, holder.authority);
    await adapter.waitUntilQueued();
    adapter.releaseLock();
    expect(await retryPromise).toMatchObject({
      ok: true,
      data: {
        operation_state: "succeeded",
        per_target: [{ id: "t-1", kind: "succeeded", attempt: 2 }]
      }
    });
    await expect(readFile(path.join(projectRoot, EFFECT), "utf8")).resolves.toBe("written");
  });

  it("认领前权威不可用 → 写前早拒 fail closed（可重试码），适配器不执行", async () => {
    const adapter = new LockAwareAdapter();
    adapter.primeAttempt();
    const holder = holderOf(unavailableOpsAuthority());
    const { planId, digest } = await preview(adapter);
    const envelope = await commit(
      adapter,
      "early-deny-unavailable",
      planId,
      digest,
      holder.authority
    );
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        operation_state: "failed",
        per_target: [
          {
            id: "t-1",
            kind: "failed",
            code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
            stage: "authority_recheck"
          }
        ]
      }
    });
    expect(adapter.executedGroups).toEqual([]);
    await expect(access(path.join(projectRoot, EFFECT))).rejects.toThrow();
  });
});
