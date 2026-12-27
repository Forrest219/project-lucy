/**
 * REQ-0171 T08 — 控制面 ops 权威集成缝（ops-authority-seam），生产权威终审版。
 *
 * 覆盖（全部基于**真实载体**：legacy access.yaml + audit.sqlite / 迁移 staging 的 WAL；
 * 不开套接字——`confirmActive` 以显式注入的可变函数模拟「UDS＋durable ack」现查，
 * 真实传输由 lead 启动接线）：
 * - 初始快照权威：身份/授权/吊销哈希同源；吊销随活复读即时生效；
 *   绑定失败 / 权威不可读 / 恢复标记在场 → fail closed（unavailable，可重试）；
 * - 写证明=注入的独立 `confirmActive` 对**最新现读标记**（WAL operationId/policyRev/
 *   version，legacy 两标记为 null）的**逐次现查**：未注入 → 写证明恒缺失（不得以
 *   启动期基线字节替代），授权读照常；注入端点的调用随每次复读发生；
 * - **批准的代次推进**（真实 WAL rev1→rev2）：新代次未确认 → 写证明缺失只阻写；
 *   一经确认 → 合法写当场恢复，**无需重绑**（旧 boot 基线比对会的误阻在此回归）；
 * - 写组后锁终判 `confirmWrite`：回调现场重载当前已选中权威——等锁期间吊销原始
 *   tokenHash → 拒（`ops_actor_unconfirmed`，不可重试）；授权漂移 →
 *   `ops_grant_unmatched`；后锁前读面/活跃证明丢失 → 可重试 `unavailable`；
 *   拒绝均为窄结果（稳定码＋可重试位，resource output 不变）；预览合同
 *   （`resolveActor`）仍持调用初始快照——初始快照 auth/role 即预览的当前；
 * - 授权读经**私有通道**（forwardControlTool → 控制面 handler 的回环：与真实 UDS
 *   同一「方法路由＋载荷契约＋AbortSignal」合同；套接字传输的监听事实由既有
 *   `control-tool-channel.test.ts` 的 withPeer 用例在授权环境覆盖）；
 * - 只读实验运行时窄接线参数（excludeWrites: true）下写保持阻断——任何模式均不可写。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createLegacyAccessStore } from "../access-store/legacy";
import { openPrivateAccessWriter } from "../access-store/wal-location";
import { openWalDataPlaneReader } from "../access-store/wal-reader";
import { stageWalAuthorityMigration } from "../access-store/wal-migrate";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit";
import type { UdsIpcClient } from "../ipc/uds-provider";
import { getOpsToolSpec } from "../ops/control-plane";
import { opsDeny, opsOk, type OpsEnvelope } from "../ops/ops-envelope";
import { OPS_AUTHORITY_UNAVAILABLE, type OpsToolInvocation } from "../ops/ops-tools";
import { hashRequestBearer } from "../proxy/identity";
import {
  createControlToolHandlers,
  forwardControlTool,
  INVOKE_CONTROL_TOOL
} from "./control-tool-channel";
import {
  bindControlOpsAuthority,
  createChannelAuthorityResolver,
  type ControlActiveConfirmation,
  type ControlWriteActiveProof
} from "./ops-authority-seam";

const ACTOR = "seam_agent";
const TOKEN = "seam-agent-credential";
const TOKEN_HASH = hashRequestBearer(`Bearer ${TOKEN}`)!;
const UNKNOWN_HASH = hashRequestBearer("Bearer no-such-agent")!;
const WRITE_KEY = "seam-write-key";

/** 写工具 spec 与逐对象判定目标（与 GRANTING_V1 的 grant 完全匹配）。 */
const WRITE_SPEC = getOpsToolSpec("lucy_ops_connection_tables")!;
const GRANT_TARGETS = [{ id: "conn_a:tables", connectionId: "conn_a" }];

/** 真实快照 v1：授予 seam_agent 控制面读+连接表写。 */
const GRANTING_V1 = `roles:
  ops_writer:
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
            - lucy_ops_concept_list
          asset_kinds:
            - governance
          connections:
            - conn_a
users:
  - id: ${ACTOR}
    enabled: true
    roles:
      - ops_writer
    tokens:
      - value: ${TOKEN}
        label: seam-credential
        created: "2026-01-01T00:00:00.000Z"
defaults:
  deny_tools: []
`;

/** 真实快照：同一身份与 token 仍在，但 ops 授权已撤（roles 为空）。 */
const GRANTLESS_SNAPSHOT = GRANTING_V1.replace("    roles:\n      - ops_writer\n", "    roles: []\n");

/** 真实快照：授权仍在，但调用者已被禁用。 */
const ACTOR_DISABLED_SNAPSHOT = GRANTING_V1.replace("    enabled: true\n", "    enabled: false\n");

// 防御：替换必须真实生效，否则以下漂移用例的断言会失去意义。
expect(GRANTLESS_SNAPSHOT).not.toBe(GRANTING_V1);
expect(ACTOR_DISABLED_SNAPSHOT).not.toBe(GRANTING_V1);

const READ_ARGS: Record<string, unknown> = {};
const WRITE_ARGS = { idempotency_key: WRITE_KEY, targets: [] as never[] };

/** forward 载荷含 projectRoot（通道剥到只剩 tool/name/hash/args——handler 校验原样保留）。 */
function readInvocation() {
  return { toolName: "lucy_ops_concept_list", userId: ACTOR, tokenHash: TOKEN_HASH, args: READ_ARGS, projectRoot };
}
function writeInvocation() {
  return {
    toolName: "lucy_ops_connection_tables",
    userId: ACTOR,
    tokenHash: TOKEN_HASH,
    args: WRITE_ARGS,
    projectRoot
  };
}

let projectRoot: string;
let accessPath: string;
let recoveryMarkerPath: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ops-authority-seam-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
  recoveryMarkerPath = path.join(projectRoot, ".ktx-ui", "access-recovery.json");
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  resetAuditDbForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await writeFile(accessPath, GRANTING_V1, "utf8");
  await rm(recoveryMarkerPath, { force: true });
  const db = await getAuditDb();
  db.exec("DELETE FROM revoked_tokens; DELETE FROM config_change_log;");
});

afterEach(() => {
  resetAuditDbForTests();
});

/**
 * 私有通道回环：与真实 UDS 同一「方法路由＋载荷契约＋AbortSignal」合同，
 * 不监听套接字（本环境禁网）；传输层监听事实归既有 withPeer 用例。
 */
function loopbackChannel(deps: Parameters<typeof createControlToolHandlers>[0]) {
  const handler = createControlToolHandlers(deps)[INVOKE_CONTROL_TOOL]!;
  const context = {
    id: "req-loopback",
    method: INVOKE_CONTROL_TOOL,
    signal: new AbortController().signal
  };
  return forwardControlTool({
    call: ((method: string, payload: unknown) => {
      expect(method).toBe(INVOKE_CONTROL_TOOL);
      return handler(payload as Record<string, unknown>, context);
    }) as UdsIpcClient["call"]
  });
}

/** 注入端点替身：以可变「已激活集合」模拟 UDS＋durable ack 的现查结果，并记录每次现查。 */
function activationMock() {
  const activated = new Set<string>();
  const checked: ControlWriteActiveProof[] = [];
  let broken = false;
  const keyOf = (markers: ControlWriteActiveProof) =>
    `${markers.operationId}@${markers.policyRev}@${markers.version}`;
  const confirmActive: ControlActiveConfirmation = async (markers) => {
    if (broken) throw new Error("confirmation transport lost");
    checked.push(markers);
    return activated.has(keyOf(markers));
  };
  return {
    checked,
    confirmActive,
    activate: (markers: ControlWriteActiveProof) => activated.add(keyOf(markers)),
    breakTransport: () => {
      broken = true;
    }
  };
}

async function revokeToken(hash: string): Promise<void> {
  const db = await getAuditDb();
  db.prepare(
    "INSERT OR REPLACE INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)"
  ).run(hash, new Date().toISOString(), "seam-revocation-drill");
}

describe("初始快照权威与活复读（真实 legacy 载体）", () => {
  it("初始快照权威同源解析身份/授权；吊销哈希随活复读即时生效", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const binding = await bindControlOpsAuthority({ reader: store.dataPlane });
    expect(binding).not.toBeNull();
    expect(binding!.initial.raw).toBe(await readFile(accessPath, "utf8"));

    const resolve = createChannelAuthorityResolver(binding);
    // 未注入 confirmActive → 写证明恒缺失（无启动期基线字节替代）；身份/读照常。
    const first = await resolve(TOKEN_HASH);
    expect(first).toMatchObject({ ok: true, userId: ACTOR, writeActiveProof: false });
    if (first.ok) {
      await expect(first.authority.resolveActor(ACTOR)).resolves.toMatchObject({
        ok: true,
        context: { actor: ACTOR }
      });
      expect(typeof first.authority.confirmWrite).toBe("function");
    }
    expect(await resolve(UNKNOWN_HASH)).toEqual({ ok: false, reason: "unconfirmed" });

    // 吊销一行落库后，同一读面的下一次复核立即按吊销拒绝——不回落启动期快照。
    await revokeToken(TOKEN_HASH);
    expect(await resolve(TOKEN_HASH)).toEqual({ ok: false, reason: "unconfirmed" });
    expect(await resolve(UNKNOWN_HASH)).toEqual({ ok: false, reason: "unconfirmed" });
    await store.dataPlane.close();
  });

  it("绑定失败 / 权威不可读 / 恢复标记在场 → fail closed（unavailable）；修复后恢复", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    // 初始冷读不通过（access.yaml 缺失）→ 绑定失败 → 一切调用不可用。
    await rm(accessPath);
    const missing = await bindControlOpsAuthority({ reader: store.dataPlane });
    expect(missing).toBeNull();
    await expect(createChannelAuthorityResolver(missing)(TOKEN_HASH)).resolves.toEqual({
      ok: false,
      reason: "unavailable"
    });

    await writeFile(accessPath, GRANTING_V1, "utf8");
    const binding = await bindControlOpsAuthority({ reader: store.dataPlane });
    expect(binding).not.toBeNull();
    expect((await binding!.reread()).ok).toBe(true);
    // 恢复标记在场 → fail closed；清除标记后同一绑定恢复（不重建读面）。
    await writeFile(
      recoveryMarkerPath,
      JSON.stringify({ required: true, reason: "seam-recovery-probe" }),
      "utf8"
    );
    expect(await binding!.reread()).toEqual({ ok: false });
    await expect(createChannelAuthorityResolver(binding)(TOKEN_HASH)).resolves.toEqual({
      ok: false,
      reason: "unavailable"
    });
    await rm(recoveryMarkerPath);
    expect((await binding!.reread()).ok).toBe(true);
    await store.dataPlane.close();
  });
});

describe("写证明＝注入确认端点对最新标记的逐次现查", () => {
  it("未注入 confirmActive：写证明恒缺失、写一律阻断（无 boot 证明替代）；授权读照常", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const binding = await bindControlOpsAuthority({ reader: store.dataPlane });
    expect(binding).not.toBeNull();
    // legacy 载体两标记为 null；即使字节自绑定起未变，也不存在启动期证明替代。
    expect(await binding!.reread()).toMatchObject({ ok: true, activeProof: null });

    const resolve = createChannelAuthorityResolver(binding);
    expect(await resolve(TOKEN_HASH)).toMatchObject({
      ok: true,
      userId: ACTOR,
      writeActiveProof: false
    });

    // 私有通道：excludeWrites=false 也无证明不写；授权读照常 dispatch。
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const forward = loopbackChannel({
      projectRoot,
      excludeWrites: false,
      authenticate: async () => {
        throw new Error("authority path only");
      },
      authority: resolve,
      dispatch
    });
    await expect(forward(readInvocation())).resolves.toEqual(opsOk({ entries: [] }));
    await expect(forward(writeInvocation())).resolves.toMatchObject({
      error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true, idempotency_key: WRITE_KEY }
      }
    });
    expect(dispatch).toHaveBeenCalledTimes(1); // 只放行读
    await store.dataPlane.close();
  });

  it("注入 confirmActive：每次复读以最新标记现查；确认在场 → 写放行，确认失败/异常 → 只阻写", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const mock = activationMock();
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: mock.confirmActive
    });
    expect(binding).not.toBeNull();

    // 未确认 → 无写证明，且端点确实被以 legacy 标记（null/null + 版本）调用。
    const unproven = await binding!.reread();
    expect(unproven).toMatchObject({ ok: true, activeProof: null });
    expect(mock.checked).toHaveLength(1);
    expect(mock.checked[0]).toMatchObject({ operationId: null, policyRev: null });
    expect(mock.checked[0]!.version).toEqual(expect.any(String));

    // 确认当前标记 → 写证明在场；且证明即本次现读标记本身。
    mock.activate(mock.checked[0]!);
    const proven = await binding!.reread();
    expect(proven).toMatchObject({ ok: true, activeProof: mock.checked[0] });
    expect(mock.checked).toHaveLength(2); // dynamic per read：每次复读都现查

    const resolve = createChannelAuthorityResolver(binding);
    expect(await resolve(TOKEN_HASH)).toMatchObject({ ok: true, writeActiveProof: true });

    // 端点异常（确认传输丢失）→ 视同无法确认：写阻断，读不受影响。
    mock.breakTransport();
    expect(await binding!.reread()).toMatchObject({ ok: true, activeProof: null });
    expect(await resolve(TOKEN_HASH)).toMatchObject({
      ok: true,
      userId: ACTOR,
      writeActiveProof: false
    });
    await store.dataPlane.close();
  });

  it("字节漂移后对照的是最新标记（非启动期基线）：新字节确认即恢复写能力，旧绑定不重建", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const mock = activationMock();
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: mock.confirmActive
    });
    expect(binding).not.toBeNull();
    const resolve = createChannelAuthorityResolver(binding);

    await binding!.reread(); // checked: [m1]
    mock.activate(mock.checked[0]!);
    expect(await resolve(TOKEN_HASH)).toMatchObject({ ok: true, writeActiveProof: true });

    // 合法推进：同一授权语义、不同字节（写者使能方完成了修订）。
    await writeFile(accessPath, `${GRANTING_V1}# revision drift: same grants\n`, "utf8");
    // 新字节尚未确认 → 写证明缺失（现查按最新标记，而非启动期基线判定漂移）。
    const drifted = await binding!.reread();
    expect(drifted).toMatchObject({ ok: true, activeProof: null });
    const driftMarkers = mock.checked[mock.checked.length - 1]!;
    expect(driftMarkers.version).not.toBe(mock.checked[0]!.version);
    expect(await resolve(TOKEN_HASH)).toMatchObject({
      ok: true,
      userId: ACTOR,
      writeActiveProof: false
    });

    // 运行面确认了新字节 → 同一绑定写能力恢复，无需重绑。
    mock.activate(driftMarkers);
    expect(await binding!.reread()).toMatchObject({
      ok: true,
      activeProof: driftMarkers
    });
    expect(await resolve(TOKEN_HASH)).toMatchObject({
      ok: true,
      userId: ACTOR,
      writeActiveProof: true
    });
    await store.dataPlane.close();
  });
});

describe("批准的代次推进（真实 WAL 载体）：合法当前使用跨代次，无需重绑", () => {
  /** 迁移 staging 并打开 WAL 读面；向权威库推进一个已提交的代次。 */
  async function stageAndAdvance(): Promise<{
    reader: Awaited<ReturnType<typeof openWalDataPlaneReader>>;
    advance: () => Promise<void>;
  }> {
    const staged = await stageWalAuthorityMigration(projectRoot);
    expect(["imported", "noop"]).toContain(staged.status);
    const reader = await openWalDataPlaneReader(projectRoot);
    return {
      reader,
      async advance() {
        const writer = await openPrivateAccessWriter(projectRoot);
        try {
          const now = new Date().toISOString();
          writer.db
            .prepare(
              `INSERT INTO idempotency_keys
                 (operation_id, actor, request_digest, status, policy_rev, persisted, runtime_ack, created_at, updated_at)
               VALUES (?, ?, 'seam-advance', 'committed', ?, 1, 0, ?, ?)`
            )
            .run("seam-wal-advance-op-2", ACTOR, 2, now, now);
          writer.db
            .prepare(
              `INSERT INTO policy_revisions
                 (policy_rev, base_rev, access_commit_rev, catalog_rev, row_policy_template_rev,
                  operation_id, access_config_digest, source_map_version, enabled_tables_digest,
                  guard_watermark, changed_role_ids, changed_agent_ids, participating_revs, committed_at)
               SELECT 2, 1, access_commit_rev, catalog_rev, row_policy_template_rev, 'seam-wal-advance-op-2',
                 access_config_digest, source_map_version, enabled_tables_digest, guard_watermark,
                 changed_role_ids, changed_agent_ids, participating_revs, ?
               FROM policy_revisions WHERE policy_rev = 1`
            )
            .run(now);
          writer.db.prepare("UPDATE authority_metadata SET policy_rev = 2 WHERE singleton = 1").run();
        } finally {
          writer.close();
        }
      }
    };
  }

  it("rev1→rev2：新代次未确认只阻写；确认后合法写恢复——同一绑定、同一 resolver 跨代次", async () => {
    const { reader, advance } = await stageAndAdvance();
    const mock = activationMock();
    const binding = await bindControlOpsAuthority({
      reader,
      confirmActive: mock.confirmActive
    });
    expect(binding).not.toBeNull();
    const resolve = createChannelAuthorityResolver(binding);

    // rev1 尚未确认激活 → 写证明缺失；标记为 WAL 原生（operationId/policyRev 在场）。
    const rev1Probe = await binding!.reread();
    expect(rev1Probe).toMatchObject({ ok: true, activeProof: null });
    const rev1Markers = mock.checked[mock.checked.length - 1]!;
    expect(rev1Markers.operationId).toEqual(expect.any(String));
    expect(rev1Markers.policyRev).toBeGreaterThanOrEqual(1);
    expect(await resolve(TOKEN_HASH)).toMatchObject({ ok: true, writeActiveProof: false });

    // 运行面确认激活 rev1 → 写证明在场，写工具 dispatch 放行。
    mock.activate(rev1Markers);
    expect(await resolve(TOKEN_HASH)).toMatchObject({ ok: true, writeActiveProof: true });
    const confirmedRev1 = await resolve(TOKEN_HASH);
    if (!confirmedRev1.ok) throw new Error("rev1 confirmed resolve expected");
    await expect(
      confirmedRev1.authority.confirmWrite!({
        actor: ACTOR,
        tool: WRITE_SPEC,
        targets: GRANT_TARGETS
      })
    ).resolves.toEqual({ ok: true });

    // 批准的代次推进：同一文档、rev+1。
    await advance();

    // 新代次未确认前：现查已是 rev2 标记，写证明缺失——旧 rev1 证明不得顺延。
    const drifted = await binding!.reread();
    expect(drifted).toMatchObject({ ok: true, activeProof: null });
    const rev2Markers = mock.checked[mock.checked.length - 1]!;
    expect(rev2Markers).toMatchObject({ operationId: "seam-wal-advance-op-2", policyRev: 2 });
    expect(rev2Markers.version).not.toBe(rev1Markers.version);
    expect(await resolve(TOKEN_HASH)).toMatchObject({
      ok: true,
      userId: ACTOR,
      writeActiveProof: false
    });
    // 后锁终判也按当前代次判定：证明缺失 → 可重试不可用（非旧证明残留放行）。
    await expect(
      confirmedRev1.authority.confirmWrite!({
        actor: ACTOR,
        tool: WRITE_SPEC,
        targets: GRANT_TARGETS
      })
    ).resolves.toEqual({ ok: false, code: OPS_AUTHORITY_UNAVAILABLE, retryable: true });
    // 读（身份/授权）始终来自当前快照：推进期间读不受影响。
    await expect(confirmedRev1.authority.authenticateToken(TOKEN_HASH)).resolves.toBe(ACTOR);

    // 运行面确认激活 rev2 → 合法写恢复：同一绑定、同一 resolver、无需重绑。
    mock.activate(rev2Markers);
    expect(await binding!.reread()).toMatchObject({ ok: true, activeProof: rev2Markers });
    expect(await resolve(TOKEN_HASH)).toMatchObject({ ok: true, writeActiveProof: true });
    const advancedResolve = await resolve(TOKEN_HASH);
    if (!advancedResolve.ok) throw new Error("rev2 confirmed resolve expected");
    await expect(
      advancedResolve.authority.confirmWrite!({
        actor: ACTOR,
        tool: WRITE_SPEC,
        targets: GRANT_TARGETS
      })
    ).resolves.toEqual({ ok: true });
    // 旧的派发权威同样按「当前」判定——代次推进确认后其后锁终判也放行。
    await expect(
      confirmedRev1.authority.confirmWrite!({
        actor: ACTOR,
        tool: WRITE_SPEC,
        targets: GRANT_TARGETS
      })
    ).resolves.toEqual({ ok: true });
    await reader.close();
  });
});

describe("写组后锁终判 confirmWrite：等锁窗口的重载复核", () => {
  it("REQ-0199 无写者证明时治理读取复核最新授权，禁止写入和撤权后读取", async () => {
    const raw = GRANTING_V1.replace("lucy_ops_concept_list", "gov_table_preview")
      .replace("- governance", "- governance\n            - semantic");
    await writeFile(accessPath, raw, "utf8");
    const store = createLegacyAccessStore({ projectRoot });
    try {
      const binding = await bindControlOpsAuthority({ reader: store.dataPlane });
      const resolved = await createChannelAuthorityResolver(binding)(TOKEN_HASH);
      if (!resolved.ok) throw new Error("resolve expected");
      expect(resolved.writeActiveProof).toBe(false);
      const check = (tool: typeof WRITE_SPEC) =>
        resolved.authority.confirmWrite!({ actor: ACTOR, tool, targets: GRANT_TARGETS });
      const read = getOpsToolSpec("gov_table_preview")!;
      await expect(check(read)).resolves.toEqual({ ok: true });
      await expect(check(WRITE_SPEC)).resolves.toMatchObject({ ok: false, retryable: true });
      await writeFile(accessPath, GRANTLESS_SNAPSHOT, "utf8");
      await expect(check(read)).resolves.toMatchObject({ ok: false, retryable: false });
    } finally {
      await store.dataPlane.close();
    }
  });

  it("合法当前使用：最新已提交＋已激活、tokenHash→同一 Agent、精确授权 → 放行；确认端点随回调现查", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const mock = activationMock();
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: mock.confirmActive
    });
    expect(binding).not.toBeNull();
    await binding!.reread();
    mock.activate(mock.checked[mock.checked.length - 1]!);

    const resolved = await createChannelAuthorityResolver(binding)(TOKEN_HASH);
    if (!resolved.ok) throw new Error("resolve expected");
    expect(resolved.writeActiveProof).toBe(true);
    const consultsBefore = mock.checked.length;
    await expect(
      resolved.authority.confirmWrite!({ actor: ACTOR, tool: WRITE_SPEC, targets: GRANT_TARGETS })
    ).resolves.toEqual({ ok: true });
    // 后锁终判独立重载＋现查：端点咨询次数随回调增加（不缓存解决时结论）。
    expect(mock.checked.length).toBeGreaterThan(consultsBefore);
    await store.dataPlane.close();
  });

  it("等锁期间吊销原始 tokenHash → 拒：ops_actor_unconfirmed 不可重试；窄结果、无内部细节", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const mock = activationMock();
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: mock.confirmActive
    });
    expect(binding).not.toBeNull();
    await binding!.reread();
    mock.activate(mock.checked[mock.checked.length - 1]!);
    const resolved = await createChannelAuthorityResolver(binding)(TOKEN_HASH);
    if (!resolved.ok) throw new Error("resolve expected");

    // 吊销发生在「写前早拒已通过、适配器已进锁队列」之后。
    await revokeToken(TOKEN_HASH);
    const decision = await resolved.authority.confirmWrite!({
      actor: ACTOR,
      tool: WRITE_SPEC,
      targets: GRANT_TARGETS
    });
    expect(decision).toEqual({ ok: false, code: "ops_actor_unconfirmed", retryable: false });
    expect(JSON.stringify(decision)).not.toContain(projectRoot);
    expect(JSON.stringify(decision)).not.toContain(TOKEN_HASH);
    await store.dataPlane.close();
  });

  it("等锁期间授权漂移 → ops_grant_unmatched；预览合同仍持调用初始快照（初始即预览的当前）", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: async () => true // 活跃始终确认——本用例只考察授权维度
    });
    expect(binding).not.toBeNull();
    const resolved = await createChannelAuthorityResolver(binding)(TOKEN_HASH);
    if (!resolved.ok) throw new Error("resolve expected");
    // 解决时的预览授权：grant 在场（调用初始快照）。
    await expect(resolved.authority.resolveActor(ACTOR)).resolves.toMatchObject({
      ok: true,
      context: { grants: [{ tools: expect.any(Array), asset_kinds: ["governance"], connections: ["conn_a"] }] }
    });

    // 授权漂移：同一身份/token 仍在，roles 置空。
    await writeFile(accessPath, GRANTLESS_SNAPSHOT, "utf8");
    await expect(
      resolved.authority.confirmWrite!({ actor: ACTOR, tool: WRITE_SPEC, targets: GRANT_TARGETS })
    ).resolves.toEqual({ ok: false, code: "ops_grant_unmatched", retryable: false });

    // 预览合同不变：初始快照 auth/role 仍按调用初始快照返回（写已被终判拦截）。
    await expect(resolved.authority.resolveActor(ACTOR)).resolves.toMatchObject({
      ok: true,
      context: { grants: [{ connections: ["conn_a"] }] }
    });
    await store.dataPlane.close();
  });

  it("等锁期间调用者被禁用 → 拒（ops_agent_disabled 不可重试）；换人不放行", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: async () => true
    });
    expect(binding).not.toBeNull();
    const resolved = await createChannelAuthorityResolver(binding)(TOKEN_HASH);
    if (!resolved.ok) throw new Error("resolve expected");

    await writeFile(accessPath, ACTOR_DISABLED_SNAPSHOT, "utf8");
    await expect(
      resolved.authority.confirmWrite!({ actor: ACTOR, tool: WRITE_SPEC, targets: GRANT_TARGETS })
    ).resolves.toEqual({ ok: false, code: "ops_agent_disabled", retryable: false });

    // 声称他人身份的终判：原始 tokenHash 对不上 actor → unconfirmed。
    await writeFile(accessPath, GRANTING_V1, "utf8");
    await expect(
      resolved.authority.confirmWrite!({ actor: "seam_admin", tool: WRITE_SPEC, targets: GRANT_TARGETS })
    ).resolves.toEqual({ ok: false, code: "ops_actor_unconfirmed", retryable: false });
    await store.dataPlane.close();
  });

  it("后锁检查前权威读面丢失 / 活跃证明丢失 → 可重试 unavailable；读路径同时 fail closed", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const transport = { confirmed: true };
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: async () => transport.confirmed
    });
    expect(binding).not.toBeNull();
    const resolved = await createChannelAuthorityResolver(binding)(TOKEN_HASH);
    if (!resolved.ok) throw new Error("resolve expected");
    await expect(
      resolved.authority.confirmWrite!({ actor: ACTOR, tool: WRITE_SPEC, targets: GRANT_TARGETS })
    ).resolves.toEqual({ ok: true });

    // 活跃证明在后锁前丢失（运行面不再确认当前代次）→ 可重试拒绝。
    transport.confirmed = false;
    await expect(
      resolved.authority.confirmWrite!({ actor: ACTOR, tool: WRITE_SPEC, targets: GRANT_TARGETS })
    ).resolves.toEqual({ ok: false, code: OPS_AUTHORITY_UNAVAILABLE, retryable: true });
    transport.confirmed = true;

    // 权威读面在后锁前进入恢复 → 可重试拒绝，resource output 不变（窄结果）。
    await writeFile(
      recoveryMarkerPath,
      JSON.stringify({ required: true, reason: "seam-after-lock-loss" }),
      "utf8"
    );
    const lost = await resolved.authority.confirmWrite!({
      actor: ACTOR,
      tool: WRITE_SPEC,
      targets: GRANT_TARGETS
    });
    expect(lost).toEqual({ ok: false, code: OPS_AUTHORITY_UNAVAILABLE, retryable: true });
    expect(JSON.stringify(lost)).not.toContain(projectRoot);
    // 恢复后同一派发权威复归——终判按当前状态重新放行。
    await rm(recoveryMarkerPath);
    await expect(
      resolved.authority.confirmWrite!({ actor: ACTOR, tool: WRITE_SPEC, targets: GRANT_TARGETS })
    ).resolves.toEqual({ ok: true });
    await store.dataPlane.close();
  });
});

describe("授权读经私有通道（窄接线参数：excludeWrites 保持 true）", () => {
  it("真实快照权威接线通道：读 dispatch 自带快照权威复核 grant；写仍阻断；身份不符即拒", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const binding = await bindControlOpsAuthority({ reader: store.dataPlane });
    const dispatch = vi.fn(async (invocation: OpsToolInvocation): Promise<OpsEnvelope> => {
      // dispatch 收到的调用必须自带快照权威；以权威体当场复核——读授权真实生效。
      if (!invocation.authority) return opsDeny("ops_actor_unconfirmed");
      const actor = await invocation.authority.resolveActor(invocation.userId);
      return actor.ok ? opsOk({ entries: [actor.context.actor] }) : opsDeny(actor.code);
    });
    const authenticate = vi.fn(async () => null);
    const forward = loopbackChannel({
      projectRoot,
      excludeWrites: true, // 与 start-split-test-plane 窄接线完全一致——任何模式均不可写
      authenticate,
      authority: createChannelAuthorityResolver(binding),
      dispatch
    });

    await expect(forward(readInvocation())).resolves.toEqual(opsOk({ entries: [ACTOR] }));
    expect(authenticate).not.toHaveBeenCalled(); // 权威分支不触达 legacy authenticate
    expect(dispatch).toHaveBeenCalledWith({
      toolName: readInvocation().toolName,
      userId: ACTOR,
      projectRoot,
      args: {},
      authority: expect.objectContaining({ confirmWrite: expect.any(Function) })
    });
    // 写工具在只读实验运行时保持阻断（保留原幂等键）。
    await expect(forward(writeInvocation())).resolves.toMatchObject({
      error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true, idempotency_key: WRITE_KEY }
      }
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    // 身份声称与快照解析不符 → unconfirmed，不 dispatch。
    await expect(forward({ ...readInvocation(), userId: "ghost" })).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    // 未知 token → unconfirmed。
    await expect(forward({ ...readInvocation(), tokenHash: UNKNOWN_HASH })).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    await store.dataPlane.close();
  });

  it("写者使能通道（excludeWrites: false）：活跃确认在场 → 写 dispatch 放行并携带终判权威；确认撤回 → 写阻断", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const transport = { confirmed: true };
    const binding = await bindControlOpsAuthority({
      reader: store.dataPlane,
      confirmActive: async () => transport.confirmed
    });
    expect(binding).not.toBeNull();
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const forward = loopbackChannel({
      projectRoot,
      excludeWrites: false,
      authenticate: async () => {
        throw new Error("authority path only");
      },
      authority: createChannelAuthorityResolver(binding),
      dispatch
    });

    await expect(forward(writeInvocation())).resolves.toEqual(opsOk({ entries: [] }));
    await expect(forward(readInvocation())).resolves.toEqual(opsOk({ entries: [] }));
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        toolName: readInvocation().toolName,
        authority: expect.objectContaining({ confirmWrite: expect.any(Function) })
      })
    );

    // 活跃确认撤回 → 写阻断（读照常）。
    transport.confirmed = false;
    await expect(forward(writeInvocation())).resolves.toMatchObject({
      error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true, idempotency_key: WRITE_KEY }
      }
    });
    await expect(forward(readInvocation())).resolves.toEqual(opsOk({ entries: [] }));
    expect(dispatch).toHaveBeenCalledTimes(3);
    await store.dataPlane.close();
  });
});
