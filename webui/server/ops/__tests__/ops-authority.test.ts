/**
 * REQ-0171 T08 / REQ-0161 — 纯 MCP 控制面写的快照权威端口（P0 前置）。
 *
 * 覆盖：
 * - 快照权威单元行为：同一快照解析身份（含吊销）与角色 grant；不可解析 / 显式不可用 → fail closed；
 * - 陈旧 YAML 不得左右授权：显式权威与磁盘 YAML 不一致时只听权威（两个方向都验）；
 * - 显式不可用权威 fail closed，绝不回落 YAML；
 * - 权威执行契约守门（C4.9）：真实适配器（OpsTables，接线归配对任务）未声明契约 →
 *   在任何认领/效果**之前**类型化拒绝——零认领、零文件效果，且逐组复核端口
 *   （C6.1b/C6.2）根本不被触达；逐组复核与后锁合同的行为覆盖见
 *   `ops-after-lock-recheck.test.ts`（带契约假适配器）；
 * - 幂等回执保留：同键重放返回原回执；digest 不匹配不认领；撤权后的重放不放行。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getOpsDatabase } from "../ops-idempotency";
import {
  createSnapshotOpsAuthority,
  invokeOpsTool,
  OPS_AUTHORITY_UNAVAILABLE,
  unavailableOpsAuthority,
  type OpsToolAuthority
} from "../ops-tools";
import { hashRequestBearer, invalidateAccessConfigCache } from "../../proxy/identity";

const TOOL = "lucy_ops_connection_tables";
const ACTOR = "ops_agent";
const TOKEN = "ops-agent-credential";
const TOKEN_HASH = hashRequestBearer(`Bearer ${TOKEN}`)!;
const UNKNOWN_TOKEN_HASH = hashRequestBearer("Bearer nobody")!;

/** 权威快照：授予 ops_agent 连接表写。 */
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
    tokens:
      - value: ${TOKEN}
  - id: disabled_agent
    enabled: false
    roles:
      - ops_writer
    tokens: []
  - id: conflicted_agent
    enabled: true
    role: ops_writer
    roles:
      - ops_writer
    tokens: []
defaults:
  deny_tools: []
`;

/** 权威快照：同一身份仍在，但 ops 授权已撤（roles 为空）。 */
const REVOKED_GRANTS_SNAPSHOT = `roles:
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
    roles: []
    tokens:
      - value: ${TOKEN}
defaults:
  deny_tools: []
`;

/** 磁盘上的陈旧 YAML：什么授权也没有。 */
const STALE_DENY_YAML = "roles: {}\nusers: []\n";

const KTX_YAML = `connections:
  conn_a:
    driver: postgres
    schemas:
      - s1
    enabled_tables:
      - s1.orders
      - s1.legacy
`;

const MANIFEST = `tables:
  orders:
    table: orders
    columns:
      - name: id
        type: integer
`;

const TARGETS = [{ connectionId: "conn_a", enabledTables: ["s1.orders"] }];

let projectRoot: string;
let previousRoot: string | undefined;
let previousAuditDb: string | undefined;
let ktxPath: string;
let accessPath: string;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-ops-authority-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  ktxPath = path.join(projectRoot, "ktx.yaml");
  accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
  await writeFile(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"), MANIFEST, "utf8");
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
  await writeFile(ktxPath, KTX_YAML, "utf8");
  await writeDiskAccessYaml(STALE_DENY_YAML);
  const database = await getOpsDatabase();
  database.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log;"
  );
});

afterEach(async () => {
  const { resetAuditDbForTests } = await import("../../admin/audit");
  resetAuditDbForTests();
});

async function writeDiskAccessYaml(content: string): Promise<void> {
  await writeFile(accessPath, content, "utf8");
  invalidateAccessConfigCache();
}

function invocation(
  args: Record<string, unknown>,
  authority?: OpsToolAuthority
): Parameters<typeof invokeOpsTool>[0] {
  return {
    toolName: TOOL,
    args,
    userId: ACTOR,
    projectRoot,
    ...(authority ? { authority } : {})
  };
}

async function previewWith(authority: OpsToolAuthority): Promise<{ planId: string; digest: string }> {
  const envelope = await invokeOpsTool(
    invocation({ targets: TARGETS, dry_run: true }, authority)
  );
  expect(envelope.ok).toBe(true);
  if (!envelope.ok) throw new Error("preview should pass");
    return {
      planId: envelope.data.plan_id as string,
      digest: envelope.data.confirm_digest as string
    };
}

/** 当前测试库中 ops_operations / ops_targets 的行数（beforeEach 已清库）。 */
async function claimedRowCounts(): Promise<{ operations: number; targets: number }> {
  const database = await getOpsDatabase();
  return {
    operations: (
      database.prepare("SELECT COUNT(*) AS c FROM ops_operations").get() as { c: number }
    ).c,
    targets: (database.prepare("SELECT COUNT(*) AS c FROM ops_targets").get() as { c: number }).c
  };
}

describe("快照权威端口（单元）", () => {
  it("同一快照解析身份（含吊销）与角色 grant", async () => {
    const authority = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    await expect(authority.authenticateToken(TOKEN_HASH)).resolves.toBe(ACTOR);
    await expect(authority.authenticateToken(UNKNOWN_TOKEN_HASH)).resolves.toBeNull();

    const revoked = createSnapshotOpsAuthority({
      raw: GRANTING_SNAPSHOT,
      revokedTokenHashes: [TOKEN_HASH]
    });
    await expect(revoked.authenticateToken(TOKEN_HASH)).resolves.toBeNull();

    const context = await authority.resolveActor(ACTOR);
    expect(context).toMatchObject({ ok: true, context: { actor: ACTOR } });
    if (!context.ok) return;
    expect(context.context.grants).toEqual([
      { tools: [TOOL], asset_kinds: ["governance"], connections: ["conn_a"] }
    ]);

    await expect(authority.resolveActor("ghost")).resolves.toMatchObject({
      ok: false,
      code: "ops_agent_disabled"
    });
    await expect(authority.resolveActor("disabled_agent")).resolves.toMatchObject({
      ok: false,
      code: "ops_agent_disabled"
    });
    // `role` 与 `roles` 同时声明 → fail closed，不猜默认（与 YAML 路径同口径）。
    await expect(authority.resolveActor("conflicted_agent")).resolves.toMatchObject({
      ok: false,
      code: "role_resolution_failed:role_and_roles"
    });
  });

  it("快照不可解析 / 显式不可用 → fail closed（可重试），绝不制造身份", async () => {
    const corrupt = createSnapshotOpsAuthority({ raw: "users: not-a-list", revokedTokenHashes: [] });
    await expect(corrupt.authenticateToken(TOKEN_HASH)).resolves.toBeNull();
    await expect(corrupt.resolveActor(ACTOR)).resolves.toEqual({
      ok: false,
      code: OPS_AUTHORITY_UNAVAILABLE,
      detail: { retryable: true }
    });

    const unavailable = unavailableOpsAuthority();
    await expect(unavailable.authenticateToken(TOKEN_HASH)).resolves.toBeNull();
    await expect(unavailable.resolveActor(ACTOR)).resolves.toEqual({
      ok: false,
      code: OPS_AUTHORITY_UNAVAILABLE,
      detail: { retryable: true }
    });
  });
});

describe("invokeOpsTool + authority：陈旧 YAML 不得左右授权", () => {
  it("磁盘 YAML 无授权时，权威授予仍可预览（授权只听权威）", async () => {
    await writeDiskAccessYaml(STALE_DENY_YAML);
    const envelope = await invokeOpsTool(
      invocation(
        { targets: TARGETS, dry_run: true },
        createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] })
      )
    );
    expect(envelope.ok).toBe(true);
    if (!envelope.ok) return;
    expect(envelope.data.plan_id).toEqual(expect.any(String));
    expect(envelope.data.confirm_digest).toEqual(expect.any(String));
  });

  it("陈旧 YAML 的授权不得放行——权威未授予即拒绝", async () => {
    await writeDiskAccessYaml(GRANTING_SNAPSHOT);
    const envelope = await invokeOpsTool(
      invocation(
        { targets: TARGETS, dry_run: true },
        createSnapshotOpsAuthority({ raw: REVOKED_GRANTS_SNAPSHOT, revokedTokenHashes: [] })
      )
    );
    expect(envelope).toMatchObject({ ok: false, error: { code: `ops_not_granted:${TOOL}` } });
  });

  it("显式不可用权威 fail closed——不回落 YAML，可重试", async () => {
    await writeDiskAccessYaml(GRANTING_SNAPSHOT);
    const envelope = await invokeOpsTool(
      invocation({ targets: TARGETS, dry_run: true }, unavailableOpsAuthority())
    );
    expect(envelope).toMatchObject({
      ok: false,
      error: { code: OPS_AUTHORITY_UNAVAILABLE, detail: { retryable: true } }
    });
  });

  it("未提供权威时旧 YAML 路径原样保留", async () => {
    await writeDiskAccessYaml(GRANTING_SNAPSHOT);
    const granted = await invokeOpsTool(invocation({ targets: TARGETS, dry_run: true }));
    expect(granted.ok).toBe(true);

    await writeDiskAccessYaml(STALE_DENY_YAML);
    const denied = await invokeOpsTool(invocation({ targets: TARGETS, dry_run: true }));
    expect(denied).toMatchObject({ ok: false, error: { code: "ops_agent_disabled" } });
  });
});

describe("写路径 commit：逐组复核与幂等回执", () => {
  it("真实适配器按当前权威提交并用原幂等键复读已成交回执", async () => {
    await writeDiskAccessYaml(STALE_DENY_YAML); // 磁盘 YAML 与权威冲突也不影响
    const authority = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    const { planId, digest } = await previewWith(authority);

    const before = await readFile(ktxPath, "utf8");
    const commitArgs = {
      targets: TARGETS,
      idempotency_key: "auth-commit-matched",
      plan_id: planId,
      confirm_digest: digest
    };
    const commit = await invokeOpsTool(invocation(commitArgs, authority));
    expect(commit).toMatchObject({
      ok: true, data: { operation_state: "succeeded", succeeded: 1 }
    });
    const committed = await readFile(ktxPath, "utf8");
    expect(committed).not.toBe(before);
    expect(committed).not.toContain("s1.legacy");
    await expect(claimedRowCounts()).resolves.toEqual({ operations: 1, targets: 1 });

    const retried = await invokeOpsTool(invocation(commitArgs, authority));
    expect(retried).toMatchObject({
      ok: true, data: { operation_state: "succeeded", succeeded: 1, replayed: true }
    });
    await expect(readFile(ktxPath, "utf8")).resolves.toBe(committed);
    await expect(claimedRowCounts()).resolves.toEqual({ operations: 1, targets: 1 });
  });

  it("入口后撤回授权时，逐组复核拒绝实际写入", async () => {
    const granting = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    const revoked = createSnapshotOpsAuthority({ raw: REVOKED_GRANTS_SNAPSHOT, revokedTokenHashes: [] });
    const unavailable = unavailableOpsAuthority();
    const { planId, digest } = await previewWith(granting);
    const before = await readFile(ktxPath, "utf8");

    // 入口解析后依次返回「撤权」「不可用」——若复核端口被触达，这些会被消费。
    const staged = [granting, revoked, unavailable];
    let resolveCalls = 0;
    const flipAtRecheck: OpsToolAuthority = {
      authenticateToken: (hash) => granting.authenticateToken(hash),
      resolveActor: async (userId) => {
        resolveCalls += 1;
        return (staged[Math.min(resolveCalls - 1, staged.length - 1)] ?? unavailable).resolveActor(
          userId
        );
      }
    };
    const denied = await invokeOpsTool(
      invocation(
        {
          targets: TARGETS,
          idempotency_key: "auth-commit-gate-first",
          plan_id: planId,
          confirm_digest: digest
        },
        flipAtRecheck
      )
    );
    expect(resolveCalls).toBe(2);
    expect(denied).toMatchObject({
      ok: true, data: { operation_state: "failed", failed: 1, per_target: [{ stage: "authority_recheck" }] }
    });
    await expect(readFile(ktxPath, "utf8")).resolves.toBe(before);
    await expect(claimedRowCounts()).resolves.toEqual({ operations: 1, targets: 1 });
  });

  it("confirm_digest 不匹配直接拒绝且不认领，修正摘要后可用同键提交", async () => {
    const granting = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    const { planId, digest } = await previewWith(granting);
    const before = await readFile(ktxPath, "utf8");

    const mismatched = await invokeOpsTool(
      invocation(
        {
          targets: TARGETS,
          idempotency_key: "auth-commit-digest",
          plan_id: planId,
          confirm_digest: "sha256:deadbeef"
        },
        granting
      )
    );
    expect(mismatched).toMatchObject({
      ok: false,
      error: { code: "ops_confirm_digest_mismatch" }
    });
    await expect(readFile(ktxPath, "utf8")).resolves.toBe(before);
    await expect(claimedRowCounts()).resolves.toEqual({ operations: 0, targets: 0 });

    const retried = await invokeOpsTool(
      invocation(
        {
          targets: TARGETS,
          idempotency_key: "auth-commit-digest",
          plan_id: planId,
          confirm_digest: digest
        },
        granting
      )
    );
    expect(retried).toMatchObject({
      ok: true, data: { operation_state: "succeeded", succeeded: 1 }
    });
    expect(await readFile(ktxPath, "utf8")).not.toContain("s1.legacy");
    await expect(claimedRowCounts()).resolves.toEqual({ operations: 1, targets: 1 });
  });

  it("撤权后同键调用在入口被重新拒绝（重放不成为放行旁路）", async () => {
    const granting = createSnapshotOpsAuthority({ raw: GRANTING_SNAPSHOT, revokedTokenHashes: [] });
    const revoked = createSnapshotOpsAuthority({ raw: REVOKED_GRANTS_SNAPSHOT, revokedTokenHashes: [] });
    const { planId, digest } = await previewWith(granting);
    const commitArgs = {
      targets: TARGETS,
      idempotency_key: "auth-commit-replay",
      plan_id: planId,
      confirm_digest: digest
    };
    const commit = await invokeOpsTool(invocation(commitArgs, granting));
    expect(commit).toMatchObject({
      ok: true, data: { operation_state: "succeeded", succeeded: 1 }
    });

    const deniedReplay = await invokeOpsTool(invocation(commitArgs, revoked));
    expect(deniedReplay).toMatchObject({
      ok: false,
      error: { code: `ops_not_granted:${TOOL}` }
    });
    await expect(claimedRowCounts()).resolves.toEqual({ operations: 1, targets: 1 });
  });
});
