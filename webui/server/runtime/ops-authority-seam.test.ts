/**
 * REQ-0171 T08 — 控制面 ops 权威集成缝（ops-authority-seam）。
 *
 * 覆盖（全部基于**真实载体**：legacy access.yaml + audit.sqlite / 迁移 staging 的 WAL）：
 * - 初始快照权威：身份/授权/吊销哈希同源；活复读闭包即时可见吊销生效；
 * - 依赖漂移（dependency mismatch）：快照/代次在绑定后变化 → 精确活跃证明缺失，
 *   按合同**只阻断写**，授权读照常（legacy 字节漂移 + WAL 原生产次推进两种形体）；
 * - 绑定失败 / 权威不可读 / 恢复标记在场 → fail closed（unavailable，可重试）；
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
import { opsDeny, opsOk, type OpsEnvelope } from "../ops/ops-envelope";
import type { OpsToolInvocation } from "../ops/ops-tools";
import { hashRequestBearer } from "../proxy/identity";
import {
  createControlToolHandlers,
  forwardControlTool,
  INVOKE_CONTROL_TOOL
} from "./control-tool-channel";
import { bindControlOpsAuthority, createChannelAuthorityResolver } from "./ops-authority-seam";

const ACTOR = "seam_agent";
const TOKEN = "seam-agent-credential";
const TOKEN_HASH = hashRequestBearer(`Bearer ${TOKEN}`)!;
const UNKNOWN_HASH = hashRequestBearer("Bearer no-such-agent")!;
const WRITE_KEY = "seam-write-key";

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

/** 真实快照 v2：同一授权语义、不同字节（依赖漂移的最小形体）。 */
const GRANTING_V2 = `${GRANTING_V1}# revision drift: same grants, different bytes\n`;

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

describe("初始快照权威与活复读（真实 legacy 载体）", () => {
  it("初始快照权威同源解析身份/授权；吊销哈希随活复读即时生效", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const binding = await bindControlOpsAuthority({ reader: store.dataPlane });
    expect(binding).not.toBeNull();
    expect(binding!.initial.raw).toBe(await readFile(accessPath, "utf8"));
    // legacy 载体无 WAL 精确提交标记：operationId/policyRev 为 null。
    expect(binding!.baseline).toEqual({
      version: expect.any(String),
      operationId: null,
      policyRev: null
    });

    const resolve = createChannelAuthorityResolver(binding);
    const first = await resolve(TOKEN_HASH);
    expect(first).toMatchObject({ ok: true, userId: ACTOR, writeActiveProof: true });
    if (first.ok) {
      await expect(first.authority.resolveActor(ACTOR)).resolves.toMatchObject({
        ok: true,
        context: { actor: ACTOR }
      });
    }
    expect(await resolve(UNKNOWN_HASH)).toEqual({ ok: false, reason: "unconfirmed" });

    // 吊销一行落库后，同一读面的下一次复核立即按吊销拒绝——不回落启动期快照。
    const db = await getAuditDb();
    db.prepare(
      "INSERT OR REPLACE INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)"
    ).run(TOKEN_HASH, new Date().toISOString(), "seam-revocation-drill");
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

describe("依赖漂移（dependency mismatch）：精确活跃证明缺失只阻断写", () => {
  it("legacy 字节漂移：写证明缺失、读用当前快照；写者重绑基线后写恢复", async () => {
    const store = createLegacyAccessStore({ projectRoot });
    const binding = await bindControlOpsAuthority({ reader: store.dataPlane });
    expect(binding).not.toBeNull();
    const before = await binding!.reread();
    expect(before).toMatchObject({
      ok: true,
      activeProof: { version: binding!.baseline.version, operationId: null, policyRev: null }
    });

    await writeFile(accessPath, GRANTING_V2, "utf8");
    const after = await binding!.reread();
    expect(after.ok).toBe(true);
    if (before.ok && after.ok) {
      expect(after.version).not.toBe(before.version);
      expect(after.activeProof).toBeNull(); // 漂移 → 写证明缺失
      expect(after.snapshot.raw).toBe(GRANTING_V2); // 读仍看当前已提交快照
    }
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

    // 写者推进修订后的标准动作是重绑基线：新绑定以当前快照为基线 → 写恢复。
    const rebound = await bindControlOpsAuthority({ reader: store.dataPlane });
    expect(rebound).not.toBeNull();
    const forward2 = loopbackChannel({
      projectRoot,
      excludeWrites: false,
      authenticate: async () => {
        throw new Error("authority path only");
      },
      authority: createChannelAuthorityResolver(rebound),
      dispatch
    });
    await expect(forward2(writeInvocation())).resolves.toEqual(opsOk({ entries: [] }));
    expect(dispatch).toHaveBeenCalledTimes(2);
    await store.dataPlane.close();
  });

  it("真实 WAL 快照：迁移 staging 后绑定；代次推进漂移 → 证明缺失，读照常", async () => {
    const staged = await stageWalAuthorityMigration(projectRoot);
    expect(["imported", "noop"]).toContain(staged.status);
    const reader = await openWalDataPlaneReader(projectRoot);
    const binding = await bindControlOpsAuthority({ reader });
    expect(binding).not.toBeNull();
    // WAL 载体携带精确提交标记。
    expect(binding!.baseline.operationId).toEqual(expect.any(String));
    expect(binding!.baseline.policyRev).toBeGreaterThanOrEqual(1);
    const resolve = createChannelAuthorityResolver(binding);
    expect(await resolve(TOKEN_HASH)).toMatchObject({
      ok: true,
      userId: ACTOR,
      writeActiveProof: true
    });

    // WAL 原生形体推进一个代次（同一文档、rev+1、digest 不变）→ 复读依赖漂移。
    const writer = await openPrivateAccessWriter(projectRoot);
    try {
      const now = new Date().toISOString();
      writer.db
        .prepare(
          `INSERT INTO idempotency_keys
             (operation_id, actor, request_digest, status, policy_rev, persisted, runtime_ack, created_at, updated_at)
           VALUES (?, ?, 'seam-drift', 'committed', ?, 1, 0, ?, ?)`
        )
        .run("seam-wal-drift-op-2", ACTOR, 2, now, now);
      writer.db
        .prepare(
          `INSERT INTO policy_revisions
             (policy_rev, base_rev, access_commit_rev, catalog_rev, row_policy_template_rev,
              operation_id, access_config_digest, source_map_version, enabled_tables_digest,
              guard_watermark, changed_role_ids, changed_agent_ids, participating_revs, committed_at)
           SELECT 2, 1, access_commit_rev, catalog_rev, row_policy_template_rev, 'seam-wal-drift-op-2',
             access_config_digest, source_map_version, enabled_tables_digest, guard_watermark,
             changed_role_ids, changed_agent_ids, participating_revs, ?
           FROM policy_revisions WHERE policy_rev = 1`
        )
        .run(now);
      writer.db.prepare("UPDATE authority_metadata SET policy_rev = 2 WHERE singleton = 1").run();
    } finally {
      writer.close();
    }

    const drifted = await binding!.reread();
    expect(drifted).toMatchObject({ ok: true, activeProof: null });
    if (drifted.ok) expect(drifted.version).not.toBe(binding!.baseline.version);
    // 身份与授权来自**当前**快照：读照常、写证明缺失。
    expect(await resolve(TOKEN_HASH)).toMatchObject({
      ok: true,
      userId: ACTOR,
      writeActiveProof: false
    });
    await reader.close();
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
      authority: expect.anything()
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
});
