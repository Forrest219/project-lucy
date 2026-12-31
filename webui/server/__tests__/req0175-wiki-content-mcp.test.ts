/**
 * REQ-0175 — 配置助手 C1a Wiki MCP 集成测试（真实 Wiki 写服务 + ops 编排 + 审计）。
 *
 * 覆盖 SC-01–SC-06、SC-08–SC-10、SC-13–SC-17 的核心正负控分支：
 * - 正文 upload / create / update / restore；expected:null 新建；restore 历史 key 逃逸；
 * - 反枚举拒绝（越界 key 不泄露存在性/版本/实例列表）；
 * - 前缀边界 `finance/` vs `finance-old/`、编码穿越 `%2e%2e`、zip-slip/符号链接；
 * - TOCTOU 撤权与 expected 变化；同键同参重放 / 同键异参拒绝；
 * - 正文与 ACL 严格分授、跨 grant 拼接拒绝、ACL 角色上限、private→public；
 * - 审计可区分 MCP（actor_type = mcp_control_plane）；
 * - §5.2.1 写权全集：首次获写 / 扩权 / 失权重授 + 吊销核对。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as wikiService from "../wiki.js";
import * as wikiBytes from "../wiki-access-operation.js";
import { getAuditDb, resetAuditDbForTests } from "../admin/audit.js";
import { invalidateAccessConfigCache } from "../proxy/identity.js";
import { closeSecurityStore } from "../security/instance.js";
import { getOpsDatabase } from "../ops/ops-idempotency.js";
import { invokeOpsTool } from "../ops/ops-tools.js";
import { readWiki, listWikiVersions } from "../wiki.js";
import { readWikiBytes } from "../wiki-access-operation.js";
import { OpsWikiContentAdapter } from "../ops/wiki-adapter.js";
import { getDirectPreviewInternalFacts } from "../ops/authoring-preview.js";
import { wikiContentHash } from "../wiki-hash.js";
import {
  enforceFirstGrantRevocationInvariant,
  isFirstControlPlaneWriteGrantTransition,
  roleSetHasControlPlaneWriteBinding
} from "../admin/req0161-first-grant.js";

const CONTENT = "gov_wiki_content_apply";
const ACCESS = "gov_wiki_access_apply";

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let accessYaml: string;
let idemSequence = 0;
const sharedAuditDb = path.join(os.tmpdir(), `req0175-wiki-audit-${process.pid}.sqlite`);

function baseAccessYaml(): string {
  return `roles:
  content_ops:
    description: wiki content writer (prefix finance + exact ops/guide.md)
    allow:
      ops:
        - tools:
            - ${CONTENT}
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
          wiki_keys:
            - ops/guide.md
          wiki_initial_readers: { roles: [demo_readonly], version: v1, approved_by: owner }
  exact_ops:
    description: wiki content writer (single exact key)
    allow:
      ops:
        - tools:
            - ${CONTENT}
          asset_kinds:
            - wiki
          wiki_keys:
            - finance/exact.md
          wiki_initial_readers: { roles: [demo_readonly], version: v1, approved_by: owner }
  access_ops:
    description: wiki ACL writer (roles cap demo_readonly + lucy_admin)
    allow:
      ops:
        - tools:
            - ${ACCESS}
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
          allowed_target_roles:
            - demo_readonly
            - lucy_admin
  access_public:
    description: wiki ACL writer allowed to grant all roles
    allow:
      ops:
        - tools:
            - ${ACCESS}
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
          allowed_target_roles:
            - "*"
  full_ops:
    description: content + ACL writer
    allow:
      ops:
        - tools:
            - ${CONTENT}
            - ${ACCESS}
          wiki_initial_readers: { roles: [demo_readonly], version: v1, approved_by: owner }
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
          allowed_target_roles:
            - demo_readonly
            - lucy_admin
  stitch_a:
    description: right tool, no wiki target range
    allow:
      ops:
        - tools:
            - ${CONTENT}
          asset_kinds:
            - wiki
  stitch_b:
    description: right wiki target range but different tool
    allow:
      ops:
        - tools:
            - lucy_ops_wiki_inventory
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
  plain_role:
    description: no ops grant
    allow:
      tools:
        - lucy_catalog
users:
  - id: content_agent
    enabled: true
    roles:
      - content_ops
  - id: exact_agent
    enabled: true
    roles:
      - exact_ops
  - id: access_agent
    enabled: true
    roles:
      - access_ops
  - id: public_agent
    enabled: true
    roles:
      - access_public
  - id: full_agent
    enabled: true
    roles:
      - full_ops
  - id: stitch_agent
    enabled: true
    roles:
      - stitch_a
      - stitch_b
  - id: plain_agent
    enabled: true
    roles:
      - plain_role
defaults:
  deny_tools: []
  known_tools:
    - lucy_catalog
    - gov_wiki_content_apply
    - gov_wiki_access_apply
    - lucy_ops_wiki_inventory
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;
}

function markdown(roles: unknown, marker: string): string {
  return `---\nallowed_roles: ${JSON.stringify(roles)}\nsummary: ${marker}\n---\n# ${marker}\n\n${marker}\n`;
}

function wikiPath(key: string): string {
  return path.join(projectRoot, "wiki", key);
}

async function seedDoc(key: string, roles: unknown, marker: string): Promise<string> {
  await mkdir(path.dirname(wikiPath(key)), { recursive: true });
  const text = markdown(roles, marker);
  await writeFile(wikiPath(key), text, "utf8");
  return wikiContentHash(text);
}

async function currentVersion(key: string): Promise<string> {
  const bytes = await readWikiBytes(projectRoot, key);
  if (bytes === null) throw new Error(`missing ${key}`);
  return wikiContentHash(bytes);
}

async function call(userId: string, toolName: string, args: Record<string, unknown>) {
  return invokeOpsTool({ toolName, args, userId, projectRoot });
}

function expectOk<T = Record<string, unknown>>(env: Awaited<ReturnType<typeof invokeOpsTool>>): T {
  expect(env.ok, JSON.stringify(env)).toBe(true);
  if (!env.ok) throw new Error("expected ok envelope");
  return env.data as unknown as T;
}

function expectErr(
  env: Awaited<ReturnType<typeof invokeOpsTool>>,
  code: string
): { detail?: Record<string, unknown>; message?: string } {
  expect(env.ok, JSON.stringify(env)).toBe(false);
  if (env.ok) throw new Error("expected error envelope");
  expect(env.error.code).toBe(code);
  return { detail: env.error.detail as Record<string, unknown> | undefined, message: env.error.message };
}

async function previewThenCommit(
  userId: string,
  toolName: string,
  args: Record<string, unknown>,
  idempotencyKey: string,
  mutate?: (preview: { plan_id: string; confirm_digest: string }) => Promise<void> | void
) {
  const previewEnv = await call(userId, toolName, { ...args, dry_run: true });
  const preview = expectOk<{ plan_id: string; confirm_digest: string }>(previewEnv);
  if (mutate) await mutate(preview);
  const commitArgs = {
    ...args,
    dry_run: false,
    idempotency_key: idempotencyKey,
    plan_id: preview.plan_id,
    confirm_digest: preview.confirm_digest
  };
  const commitEnv = await call(userId, toolName, commitArgs);
  return { preview, previewEnv, commitEnv, commitArgs };
}

function nextKey(name: string): string {
  idemSequence += 1;
  return `req0175-${name}-${idemSequence}-${Date.now()}`;
}

beforeEach(async () => {
  idemSequence = 0;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "req0175-wiki-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "wiki"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  accessYaml = baseAccessYaml();
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml, "utf8");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = sharedAuditDb;
  resetAuditDbForTests();
  const opsDb = await getOpsDatabase();
  opsDb.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log; DELETE FROM revoked_tokens;"
  );
  invalidateAccessConfigCache();
});

afterAll(async () => {
  resetAuditDbForTests();
  await rm(sharedAuditDb, { force: true });
});

afterEach(async () => {
  closeSecurityStore();
  resetAuditDbForTests();
  invalidateAccessConfigCache();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0175 content apply — upload / create / update / restore (SC-02/03/08/13)", () => {
  it("preview → commit upload create: disk/runtime consistent, audit distinguishes MCP, replay does not duplicate", async () => {
    const key = "finance/guide.md";
    const args = {
      operation: "upload",
      targets: [
        {
          key,
          markdown: markdown(["demo_readonly"], "v1-marker"),
          mode: "create",
          expected: null
        }
      ]
    };
    const first = await previewThenCommit("content_agent", CONTENT, args, nextKey("upload-create"));
    expectOk(first.previewEnv);
    const previewData = first.previewEnv.ok ? first.previewEnv.data : {};
    expect((previewData.per_target as Array<{ after?: Record<string, unknown> }>)[0]?.after).toMatchObject({
      operation: "upload_create",
      access_unchanged: false,
      initial_readers: { roles: ["demo_readonly"], version: "v1" }
    });

    const committed = expectOk<Record<string, unknown>>(first.commitEnv);
    expect(committed).toMatchObject({
      operation_state: "succeeded",
      succeeded: 1,
      persisted: true,
      runtimeAck: true
    });
    const page = await readWiki(projectRoot, key);
    expect(page.content).toContain("v1-marker");
    expect(page.acl).toEqual({ state: "roles", roles: ["demo_readonly"] });
    expect(await readFile(wikiPath(key), "utf8")).toContain("v1-marker");

    // Audit: control plane rows carry actor_type = mcp_control_plane.
    const db = await getAuditDb();
    const rows = db
      .prepare("SELECT actor_type, asset_kind, target_id, change_type FROM config_change_log WHERE target_id = ?")
      .all(key) as Array<{ actor_type: string; asset_kind: string; target_id: string; change_type: string }>;
    expect(rows.some((row) => row.actor_type === "mcp_control_plane" && row.asset_kind === "wiki")).toBe(true);
    const versionsBefore = await listWikiVersions(projectRoot, key);

    // Same key + same params replay returns the original receipt, no second write/version.
    const replayEnv = await call("content_agent", CONTENT, first.commitArgs);
    const replay = expectOk<Record<string, unknown>>(replayEnv);
    expect(replay).toMatchObject({
      operation_state: "succeeded",
      succeeded: 1,
      replayed: true,
      persisted: true,
      runtimeAck: true
    });
    expect((await listWikiVersions(projectRoot, key)).versions.length).toBe(versionsBefore.versions.length);

    // Same idempotency key + different params is rejected.
    const otherArgs = {
      operation: "upload",
      targets: [
        {
          key,
          markdown: markdown(["demo_readonly"], "v1-different-marker"),
          mode: "replace",
          expected: await currentVersion(key)
        }
      ]
    };
    const otherPreview = expectOk<{ plan_id: string; confirm_digest: string }>(
      await call("content_agent", CONTENT, { ...otherArgs, dry_run: true })
    );
    const conflict = await call("content_agent", CONTENT, {
      ...otherArgs,
      dry_run: false,
      idempotency_key: first.commitArgs.idempotency_key,
      plan_id: otherPreview.plan_id,
      confirm_digest: otherPreview.confirm_digest
    });
    expectErr(conflict, "ops_idempotency_conflict");
    expect(await readFile(wikiPath(key), "utf8")).not.toContain("v1-different-marker");
  });

  it("upload replace never changes object ACL (even when uploaded markdown declares a different ACL)", async () => {
    const key = "finance/acl-preserve.md";
    const create = await previewThenCommit(
      "content_agent",
      CONTENT,
      {
        operation: "upload",
        targets: [{ key, markdown: markdown(["demo_readonly"], "base"), mode: "create", expected: null }]
      },
      nextKey("preserve-create")
    );
    expectOk(create.commitEnv);
    const v2Markdown = markdown(["lucy_admin"], "replaced");
    const replace = await previewThenCommit(
      "content_agent",
      CONTENT,
      {
        operation: "upload",
        targets: [{ key, markdown: v2Markdown, mode: "replace", expected: await currentVersion(key) }]
      },
      nextKey("preserve-replace")
    );
    const previewData = expectOk<{ per_target: Array<{ after: Record<string, unknown> }> }>(replace.previewEnv);
    expect(previewData.per_target[0]?.after).toMatchObject({ access_unchanged: true });
    expectOk(replace.commitEnv);
    const page = await readWiki(projectRoot, key);
    expect(page.content).toContain("replaced");
    // ACL unchanged: still demo_readonly, not lucy_admin.
    expect(page.acl).toEqual({ state: "roles", roles: ["demo_readonly"] });
  });

  it("requires explicit expected:null (or must_not_exist) for create and rejects create over existing target", async () => {
    const key = "finance/create-contract.md";
    const missing = await call("content_agent", CONTENT, {
      operation: "create",
      dry_run: true,
      targets: [
        {
          key,
          content: "new body",
          frontmatter: { allowed_roles: ["demo_readonly"] }
        }
      ]
    });
    expectErr(missing, "wiki_expected_null_required");
    expect(await readWikiBytes(projectRoot, key)).toBeNull();

    const sentinel = await previewThenCommit(
      "content_agent",
      CONTENT,
      {
        operation: "create",
        targets: [
          {
            key,
            content: "new body",
            frontmatter: { allowed_roles: ["demo_readonly"] },
            must_not_exist: true
          }
        ]
      },
      nextKey("create-sentinel")
    );
    expectOk(sentinel.commitEnv);
    expect((await readWiki(projectRoot, key)).content).toContain("new body");

    const existing = await call("content_agent", CONTENT, {
      operation: "create",
      dry_run: true,
      targets: [
        {
          key,
          content: "overwrite body",
          frontmatter: { allowed_roles: ["demo_readonly"] },
          expected: null
        }
      ]
    });
    expectErr(existing, "wiki_write_conflict");
    expect((await readWiki(projectRoot, key)).content).toContain("new body");
  });

  it("update requires expected, rejects stale expected without writing, and rejects explicit ACL changes", async () => {
    const key = "finance/update.md";
    expectOk(
      (
        await previewThenCommit(
          "content_agent",
          CONTENT,
          {
            operation: "create",
            targets: [
              {
                key,
                content: "v1",
                frontmatter: { allowed_roles: ["demo_readonly"] },
                expected: null
              }
            ]
          },
          nextKey("update-create")
        )
      ).commitEnv
    );
    const v1 = await currentVersion(key);

    const aclAttempt = await call("content_agent", CONTENT, {
      operation: "update",
      dry_run: true,
      targets: [
        {
          key,
          content: "v2",
          frontmatter: { allowed_roles: ["lucy_admin"] },
          expected: v1
        }
      ]
    });
    expectErr(aclAttempt, "ops_wiki_acl_change_forbidden");

    const noExpected = await call("content_agent", CONTENT, {
      operation: "update",
      dry_run: true,
      targets: [{ key, content: "v2" }]
    });
    expectErr(noExpected, "wiki_expected_version_required");

    const stale = await call("content_agent", CONTENT, {
      operation: "update",
      dry_run: true,
      targets: [{ key, content: "v2", expected: "sha256:stale" }]
    });
    expectErr(stale, "wiki_write_conflict");

    const update = await previewThenCommit(
      "content_agent",
      CONTENT,
      { operation: "update", targets: [{ key, content: "v2-body", expected: v1 }] },
      nextKey("update-ok")
    );
    expectOk(update.commitEnv);
    const page = await readWiki(projectRoot, key);
    expect(page.content).toContain("v2-body");
    expect(page.acl).toEqual({ state: "roles", roles: ["demo_readonly"] });
  });

  it("REQ-0375 P0-1: 直接预览计划经内部 WeakMap 携带当前正文与 restore 历史正文，公共载荷不泄露", async () => {
    const key = "finance/authoring-original.md";
    expectOk(
      (
        await previewThenCommit(
          "content_agent",
          CONTENT,
          {
            operation: "create",
            targets: [
              {
                key,
                content: "authoring-v1",
                frontmatter: { allowed_roles: ["demo_readonly"] },
                expected: null
              }
            ]
          },
          nextKey("authoring-original-v1")
        )
      ).commitEnv
    );
    expectOk(
      (
        await previewThenCommit(
          "content_agent",
          CONTENT,
          {
            operation: "update",
            targets: [{ key, content: "authoring-v2", expected: await currentVersion(key) }]
          },
          nextKey("authoring-original-v2")
        )
      ).commitEnv
    );
    const versions = await listWikiVersions(projectRoot, key);
    const oldest = versions.versions[versions.versions.length - 1]!;
    const adapter = new OpsWikiContentAdapter();

    const updateDraft = await adapter.buildPlan({
      projectRoot,
      actor: "content_agent",
      delegatedFrom: null,
      request: {
        operation: "update",
        targets: [{ key, content: "authoring-v3", expected: await currentVersion(key) }]
      }
    });
    const updateTarget = updateDraft.perTarget[0]!;
    const updateFacts = getDirectPreviewInternalFacts(updateTarget);
    expect(updateFacts?.restoreCandidate).toBeUndefined();
    expect(updateFacts?.original).toMatchObject({ origin: "read" });
    expect(String((updateFacts?.original as Record<string, unknown>).markdown)).toContain(
      "authoring-v2"
    );
    expect(
      JSON.stringify({
        payload: updateTarget.payload,
        before: updateTarget.before,
        after: updateTarget.after
      })
    ).not.toContain("authoring-v2");

    const restoreDraft = await adapter.buildPlan({
      projectRoot,
      actor: "content_agent",
      delegatedFrom: null,
      request: {
        operation: "restore",
        targets: [{ key, version_id: oldest.versionId, expected: await currentVersion(key) }]
      }
    });
    const restoreTarget = restoreDraft.perTarget[0]!;
    const restoreFacts = getDirectPreviewInternalFacts(restoreTarget);
    expect(String((restoreFacts?.original as Record<string, unknown>).markdown)).toContain(
      "authoring-v2"
    );
    expect(restoreFacts?.restoreCandidate).toContain("authoring-v1");
    const restorePublic = JSON.stringify({
      payload: restoreTarget.payload,
      before: restoreTarget.before,
      after: restoreTarget.after
    });
    expect(restorePublic).not.toContain("authoring-v1");
    expect(restorePublic).not.toContain("authoring-v2");
  });

  it("restore: succeeds to a chosen version; rejects missing expected and historical key escape", async () => {
    const key = "finance/restore.md";
    expectOk(
      (
        await previewThenCommit(
          "content_agent",
          CONTENT,
          {
            operation: "create",
            targets: [
              {
                key,
                content: "restore-v1",
                frontmatter: { allowed_roles: ["demo_readonly"] },
                expected: null
              }
            ]
          },
          nextKey("restore-v1")
        )
      ).commitEnv
    );
    expectOk(
      (
        await previewThenCommit(
          "content_agent",
          CONTENT,
          {
            operation: "update",
            targets: [{ key, content: "restore-v2", expected: await currentVersion(key) }]
          },
          nextKey("restore-v2")
        )
      ).commitEnv
    );
    const versions = await listWikiVersions(projectRoot, key);
    expect(versions.versions.length).toBeGreaterThanOrEqual(2);
    const oldest = versions.versions[versions.versions.length - 1]!;

    const missingExpected = await call("content_agent", CONTENT, {
      operation: "restore",
      dry_run: true,
      targets: [{ key, version_id: oldest.versionId }]
    });
    expectErr(missingExpected, "wiki_expected_version_required");

    const restore = await previewThenCommit(
      "content_agent",
      CONTENT,
      {
        operation: "restore",
        targets: [{ key, version_id: oldest.versionId, expected: await currentVersion(key) }]
      },
      nextKey("restore-ok")
    );
    expectOk(restore.commitEnv);
    expect((await readWiki(projectRoot, key)).content).toContain("restore-v1");

    // Historical key/snapshot escape: tampered index key & snapshotPath are re-canonicalized
    // to the current normalized target key (files outside wiki/ are never touched), and a
    // historical wider ACL is never revived by restore.
    const indexPath = path.join(projectRoot, "wiki", ".lucy-history", "index.json");
    const index = JSON.parse(await readFile(indexPath, "utf8")) as {
      documents: Record<string, { versions: Array<{ versionId: string; key: string; snapshotPath: string }> }>;
    };
    const entry = index.documents[key]?.versions.find((v) => v.versionId === oldest.versionId);
    expect(entry).toBeDefined();
    const snapshotAbs = path.join(projectRoot, entry!.snapshotPath);
    entry!.key = "other/evil.md";
    entry!.snapshotPath = "wiki/../outside.md";
    await writeFile(indexPath, JSON.stringify(index, null, 2), "utf8");
    // Snapshot carries a wider ACL than the current document; restore must keep current ACL.
    await writeFile(snapshotAbs, markdown(["*"], "restore-v1-wider-acl"), "utf8");
    const escaped = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "restore",
      targets: [{ key, version_id: oldest.versionId, expected: await currentVersion(key) }]
    });
    const escapedPreview = expectOk<{ per_target: Array<{ id: string; after: Record<string, unknown> }> }>(escaped);
    expect(escapedPreview.per_target[0]?.id).toBe(key);
    const escapedCommit = await previewThenCommit(
      "content_agent",
      CONTENT,
      {
        operation: "restore",
        targets: [{ key, version_id: oldest.versionId, expected: await currentVersion(key) }]
      },
      nextKey("restore-escape")
    );
    expectOk(escapedCommit.commitEnv);
    const restoredPage = await readWiki(projectRoot, key);
    expect(restoredPage.acl).toEqual({ state: "roles", roles: ["demo_readonly"] });
    expect(restoredPage.content).toContain("restore-v1-wider-acl");
    await expect(readFile(path.join(projectRoot, "outside.md"), "utf8")).rejects.toThrow();

    // Non-YAML frontmatter engine in a snapshot is rejected before any write.
    await writeFile(snapshotAbs, "---js\nallowed_roles: ['*']\n---\n# js\n", "utf8");
    const engine = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "restore",
      targets: [{ key, version_id: oldest.versionId, expected: await currentVersion(key) }]
    });
    expectErr(engine, "FRONTMATTER_ENGINE_FORBIDDEN");
  });

  it("all-or-nothing preflight: one invalid/conflicting target rejects the whole batch with zero writes", async () => {
    const goodKey = "finance/batch-good.md";
    const conflictKey = "finance/batch-conflict.md";
    await seedDoc(conflictKey, ["demo_readonly"], "existing");
    const conflictVersion = await currentVersion(conflictKey);
    const args = {
      operation: "upload",
      targets: [
        {
          key: goodKey,
          markdown: markdown(["demo_readonly"], "batch-good"),
          mode: "create",
          expected: null
        },
        {
          key: conflictKey,
          markdown: markdown(["demo_readonly"], "batch-conflict"),
          mode: "replace",
          expected: "sha256:not-current"
        }
      ]
    };
    const preview = await call("content_agent", CONTENT, { ...args, dry_run: true });
    expectErr(preview, "wiki_write_conflict");
    expect(await readWikiBytes(projectRoot, goodKey)).toBeNull();
    expect(wikiContentHash((await readWikiBytes(projectRoot, conflictKey))!)).toBe(conflictVersion);

    // Also: one target outside scope rejects the whole batch (target-level denial, no writes).
    const outOfScope = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [
        { key: goodKey, markdown: markdown(["demo_readonly"], "ok"), mode: "create", expected: null },
        { key: "finance-old/evil.md", markdown: markdown(["demo_readonly"], "evil"), mode: "create", expected: null }
      ]
    });
    expectErr(outOfScope, "ops_grant_unmatched");
    expect(await readWikiBytes(projectRoot, goodKey)).toBeNull();
  });
});

describe("REQ-0175 scope fence / path traversal / anti-enumeration (SC-04/13)", () => {
  it("allows exact key + directory descendants and rejects same-name prefix collisions", async () => {
    const allowedPrefix = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [
        { key: "finance/deep/page.md", markdown: markdown(["demo_readonly"], "deep"), mode: "create", expected: null }
      ]
    });
    expectOk(allowedPrefix);

    const allowedExact = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [
        { key: "ops/guide.md", markdown: markdown(["demo_readonly"], "ops"), mode: "create", expected: null }
      ]
    });
    expectOk(allowedExact);

    const sibling = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [
        { key: "finance-old/page.md", markdown: markdown(["demo_readonly"], "sibling"), mode: "create", expected: null }
      ]
    });
    const err = expectErr(sibling, "ops_grant_unmatched");
    expect((err.detail as { reasons?: string[] })?.reasons).toContain("wiki_scope_out_of_scope");

    const exactOther = await call("exact_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [
        { key: "finance/other.md", markdown: markdown(["demo_readonly"], "other"), mode: "create", expected: null }
      ]
    });
    expectErr(exactOther, "ops_grant_unmatched");
    const exactOk = await call("exact_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [
        { key: "finance/exact.md", markdown: markdown(["demo_readonly"], "exact"), mode: "create", expected: null }
      ]
    });
    expectOk(exactOk);
  });

  it("rejects encoded traversal, backslash, double slash, wildcards, NUL, zip-slip and symlink entries before any write", async () => {
    const badTargets: Array<Record<string, unknown>> = [
      { key: "finance/%2e%2e/secret.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "finance/../secret.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "finance\\secret.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "finance//secret.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "/finance/secret.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "./finance/secret.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "finance/*.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "finance/[a-z].md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "finance/bad\u0000.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "../evil.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null },
      { key: "finance/symlink.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null, entry_type: "symlink" },
      { key: "finance/symlink2.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null, symlink: true }
    ];
    for (const target of badTargets) {
      const env = await call("content_agent", CONTENT, {
        dry_run: true,
        operation: "upload",
        targets: [target]
      });
      expect(env.ok, JSON.stringify(target)).toBe(false);
      expect(["ops_wiki_path_forbidden", "ops_wiki_entry_type_forbidden"]).toContain(
        env.ok ? "" : env.error.code
      );
      expect(await readWikiBytes(projectRoot, "finance/secret.md")).toBeNull();
    }
    // Nothing escaped the content root either.
    await expect(readFile(path.join(projectRoot, "secret.md"), "utf8")).rejects.toThrow();
  });

  it("anti-enumeration: out-of-scope denial does not reveal existence, version, or instance Wiki listing", async () => {
    await seedDoc("finance/secret.md", ["demo_readonly"], "secret-existing");
    await seedDoc("other/unrelated.md", ["lucy_admin"], "unrelated-secret");
    const existing = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [{ key: "finance-old/existing.md", markdown: markdown(["demo_readonly"], "x"), mode: "replace", expected: "sha256:any" }]
    });
    const nonexistent = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [{ key: "finance-old/missing.md", markdown: markdown(["demo_readonly"], "x"), mode: "replace", expected: "sha256:any" }]
    });
    const e1 = expectErr(existing, "ops_grant_unmatched");
    const e2 = expectErr(nonexistent, "ops_grant_unmatched");
    const reason1 = (e1.detail as { reasons?: string[] })?.reasons;
    const reason2 = (e2.detail as { reasons?: string[] })?.reasons;
    expect(reason1).toEqual(reason2);
    expect(reason1).toContain("wiki_scope_out_of_scope");
    const serialized = JSON.stringify(existing);
    expect(serialized).not.toContain("unrelated-secret");
    expect(serialized).not.toContain("secret-existing");
    expect(serialized).not.toContain("sha256:");
    // No file created for the denied target.
    expect(await readWikiBytes(projectRoot, "finance-old/existing.md")).toBeNull();

    // Re-preview on an authorized target still succeeds.
    const legal = await call("content_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [{ key: "finance/legal.md", markdown: markdown(["demo_readonly"], "legal"), mode: "create", expected: null }]
    });
    expectOk(legal);
  });

  it("fail-closed on missing target scope, cross-grant stitching, and plain agents", async () => {
    const stitch = await call("stitch_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [{ key: "finance/guide.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null }]
    });
    expectErr(stitch, "ops_grant_unmatched");

    const plain = await call("plain_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [{ key: "finance/guide.md", markdown: markdown(["demo_readonly"], "x"), mode: "create", expected: null }]
    });
    expectErr(plain, `ops_not_granted:${CONTENT}`);
  });
});

describe("REQ-0175 submit critical section / TOCTOU / revocation (SC-15)", () => {
  it("revocation between preview and commit is rejected inside the lock with zero writes", async () => {
    const key = "finance/revoked.md";
    const args = {
      operation: "upload",
      targets: [{ key, markdown: markdown(["demo_readonly"], "revoked-body"), mode: "create", expected: null }]
    };
    const result = await previewThenCommit("content_agent", CONTENT, args, nextKey("revoked"), async () => {
      // Revoke content grant between preview and commit.
      accessYaml = baseAccessYaml().replace(
        `  content_ops:
    description: wiki content writer (prefix finance + exact ops/guide.md)
    allow:
      ops:
        - tools:
            - ${CONTENT}
          asset_kinds:
            - wiki
          wiki_path_prefixes:
            - finance
          wiki_keys:
            - ops/guide.md
          wiki_initial_readers: { roles: [demo_readonly], version: v1, approved_by: owner }
`,
        `  content_ops:
    description: revoked content grant
    allow: {}
`
      );
      await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml, "utf8");
      invalidateAccessConfigCache();
    });
    expectErr(result.commitEnv, `ops_not_granted:${CONTENT}`);
    expect(await readWikiBytes(projectRoot, key)).toBeNull();
  });

  it("revocation observed only after entering the lock is rejected by the in-lock authority recheck", async () => {
    const key = "finance/lock-recheck.md";
    const staleGrants = [
      {
        tools: [CONTENT],
        asset_kinds: ["wiki" as const],
        wiki_path_prefixes: ["finance"],
        wiki_initial_readers: { roles: ["demo_readonly"], version: "v1", approved_by: "owner" }
      }
    ];
    let resolveCalls = 0;
    const authority = {
      authenticateToken: async () => "content_agent",
      resolveActor: async () => {
        resolveCalls += 1;
        // Call 1: invokeOpsTool initial resolution. Call 2: C6.1b early recheck.
        // Call 3: adapter's in-lock recheck sees the revoked grant.
        if (resolveCalls >= 3) {
          return { ok: true as const, context: { actor: "content_agent", delegatedFrom: null, grants: [] } };
        }
        return { ok: true as const, context: { actor: "content_agent", delegatedFrom: null, grants: staleGrants } };
      }
    };
    const args = {
      operation: "upload",
      targets: [{ key, markdown: markdown(["demo_readonly"], "lock-body"), mode: "create", expected: null }]
    };
    const preview = await invokeOpsTool({
      toolName: CONTENT,
      args: { ...args, dry_run: true },
      userId: "content_agent",
      projectRoot,
      authority
    });
    const previewData = expectOk<{ plan_id: string; confirm_digest: string }>(preview);
    resolveCalls = 0;
    const commit = await invokeOpsTool({
      toolName: CONTENT,
      args: {
        ...args,
        dry_run: false,
        idempotency_key: nextKey("lock-recheck"),
        plan_id: previewData.plan_id,
        confirm_digest: previewData.confirm_digest
      },
      userId: "content_agent",
      projectRoot,
      authority
    });
    const err = expectErr(commit, "ops_grant_unmatched");
    expect((err.detail as { http_status?: number })?.http_status).toBe(403);
    expect(resolveCalls).toBeGreaterThanOrEqual(3);
    expect(await readWikiBytes(projectRoot, key)).toBeNull();
  });

  it("expected change between preview and commit is rejected with deterministic 409 and zero writes", async () => {
    const key = "finance/toctou.md";
    await seedDoc(key, ["demo_readonly"], "toctou-v1");
    const expected = await currentVersion(key);
    const args = {
      operation: "upload",
      targets: [{ key, markdown: markdown(["demo_readonly"], "toctou-v2"), mode: "replace", expected }]
    };
    const result = await previewThenCommit("content_agent", CONTENT, args, nextKey("toctou"), async () => {
      await writeFile(wikiPath(key), markdown(["demo_readonly"], "external-change"), "utf8");
    });
    const err = expectErr(result.commitEnv, "wiki_write_conflict");
    expect((err.detail as { http_status?: number })?.http_status).toBe(409);
    expect(await readFile(wikiPath(key), "utf8")).toContain("external-change");
  });
});

describe("REQ-0175 Wiki ACL tool separation, role cap and private→public (SC-05/06/14)", () => {
  it("access apply previews/commits ACL changes without touching body and audits MCP", async () => {
    const key = "finance/acl.md";
    const original = markdown(["demo_readonly"], "acl-body-marker");
    await seedDoc(key, ["demo_readonly"], "acl-body-marker");
    const version = await currentVersion(key);
    const args = {
      items: [{ key, expected_version: version }],
      action: { mode: "replace", allowed_roles: ["lucy_admin"] }
    };
    const result = await previewThenCommit("access_agent", ACCESS, args, nextKey("acl-replace"));
    const previewData = expectOk<{ per_target: Array<{ before: Record<string, unknown>; after: Record<string, unknown> }> }>(
      result.previewEnv
    );
    expect(previewData.per_target[0]?.before).toMatchObject({ key });
    expect(previewData.per_target[0]?.after).toMatchObject({
      next_acl: { state: "roles", roles: ["lucy_admin"] }
    });
    const committed = expectOk<Record<string, unknown>>(result.commitEnv);
    expect(committed).toMatchObject({ operation_state: "succeeded", persisted: true, runtimeAck: true });
    const page = await readWiki(projectRoot, key);
    expect(page.acl).toEqual({ state: "roles", roles: ["lucy_admin"] });
    // Body preserved verbatim (ignoring canonical frontmatter serialization).
    expect(page.content).toContain("acl-body-marker");

    const db = await getAuditDb();
    const rows = db
      .prepare("SELECT actor_type, asset_kind, target_id FROM config_change_log WHERE target_id = ?")
      .all(key) as Array<{ actor_type: string; asset_kind: string; target_id: string }>;
    expect(rows.some((row) => row.actor_type === "mcp_control_plane" && row.asset_kind === "wiki")).toBe(true);
    void original;
  });

  it("strictly separates content and ACL grants and rejects cross-grant stitching", async () => {
    const key = "finance/sep.md";
    await seedDoc(key, ["demo_readonly"], "sep");
    const version = await currentVersion(key);

    const contentCallingAccess = await call("content_agent", ACCESS, {
      dry_run: true,
      items: [{ key, expected_version: version }],
      action: { mode: "add", role_ids: ["lucy_admin"] }
    });
    expectErr(contentCallingAccess, `ops_not_granted:${ACCESS}`);

    const accessCallingContent = await call("access_agent", CONTENT, {
      dry_run: true,
      operation: "upload",
      targets: [{ key, markdown: markdown(["demo_readonly"], "x"), mode: "replace", expected: version }]
    });
    expectErr(accessCallingContent, `ops_not_granted:${CONTENT}`);

    const stitched = await call("stitch_agent", ACCESS, {
      dry_run: true,
      items: [{ key, expected_version: version }],
      action: { mode: "add", role_ids: ["demo_readonly"] }
    });
    expectErr(stitched, `ops_not_granted:${ACCESS}`);

    // full_agent grant covers both tools in one complete grant.
    const full = await call("full_agent", ACCESS, {
      dry_run: true,
      items: [{ key, expected_version: version }],
      action: { mode: "add", role_ids: ["lucy_admin"] }
    });
    expectOk(full);
  });

  it("supports narrowing to an explicit empty ACL with confirmed_empty", async () => {
    const key = "finance/acl-empty.md";
    await seedDoc(key, ["demo_readonly"], "empty-acl");
    const version = await currentVersion(key);
    const args = {
      items: [{ key, expected_version: version }],
      action: { mode: "replace", allowed_roles: [] },
      confirmed_empty: true
    };
    const result = await previewThenCommit("access_agent", ACCESS, args, nextKey("acl-empty"));
    expectOk(result.previewEnv);
    expectOk(result.commitEnv);
    const page = await readWiki(projectRoot, key);
    expect(page.acl).toEqual({ state: "empty" });
    expect(page.content).toContain("empty-acl");
  });

  it("enforces allowed_target_roles cap and refuses private→public without explicit confirmation", async () => {
    const key = "finance/cap.md";
    await seedDoc(key, ["demo_readonly"], "cap");
    const version = await currentVersion(key);

    const outOfCap = await call("access_agent", ACCESS, {
      dry_run: true,
      items: [{ key, expected_version: version }],
      action: { mode: "replace", allowed_roles: ["finance"] }
    });
    const capErr = expectErr(outOfCap, "ops_grant_unmatched");
    expect((capErr.detail as { reasons?: string[] })?.reasons).toContain("target_role_out_of_scope");

    const starDenied = await call("access_agent", ACCESS, {
      dry_run: true,
      items: [{ key, expected_version: version }],
      action: { mode: "replace", allowed_roles: ["*"] },
      confirmed_all: true
    });
    expectErr(starDenied, "ops_grant_unmatched");

    // public_agent may reach * but still needs explicit confirmed_all at commit.
    const noConfirm = await previewThenCommit(
      "public_agent",
      ACCESS,
      {
        items: [{ key, expected_version: version }],
        action: { mode: "replace", allowed_roles: ["*"] }
      },
      nextKey("cap-public-no-confirm")
    );
    expectOk(noConfirm.previewEnv);
    const noConfirmErr = expectErr(noConfirm.commitEnv, "wiki_batch_blocked");
    expect(noConfirmErr.detail?.http_status).toBe(400);
    expect((await readWiki(projectRoot, key)).acl).toEqual({ state: "roles", roles: ["demo_readonly"] });

    const confirmed = await previewThenCommit(
      "public_agent",
      ACCESS,
      {
        items: [{ key, expected_version: version }],
        action: { mode: "replace", allowed_roles: ["*"] },
        confirmed_all: true
      },
      nextKey("cap-public-confirm")
    );
    expectOk(confirmed.commitEnv);
    expect((await readWiki(projectRoot, key)).acl).toEqual({ state: "all" });
  });

  it("requires expected_version and rejects stale ACL baseline atomically", async () => {
    const key = "finance/acl-stale.md";
    await seedDoc(key, ["demo_readonly"], "stale");
    const version = await currentVersion(key);

    const missing = await call("access_agent", ACCESS, {
      dry_run: true,
      items: [{ key }],
      action: { mode: "add", role_ids: ["lucy_admin"] }
    });
    expectErr(missing, "wiki_expected_version_required");

    const result = await previewThenCommit(
      "access_agent",
      ACCESS,
      {
        items: [{ key, expected_version: version }],
        action: { mode: "add", role_ids: ["lucy_admin"] }
      },
      nextKey("acl-stale"),
      async () => {
        await writeFile(wikiPath(key), markdown(["demo_readonly"], "external-change"), "utf8");
      }
    );
    const err = expectErr(result.commitEnv, "wiki_batch_preview_stale");
    expect((err.detail as { http_status?: number })?.http_status).toBe(409);
    expect((await readWiki(projectRoot, key)).rawMarkdown).toContain("external-change");
  });
});

describe("REQ-0175 §5.2.1 write conversion with wiki write tools (SC-10/17)", () => {
  const prefixGrant = (tools: string[], withRoles = false) => ({
    tools,
    asset_kinds: ["wiki"],
    wiki_path_prefixes: ["finance"],
    ...(withRoles ? { allowed_target_roles: ["demo_readonly"] } : {})
  });
  const configWith = (ops: unknown[]) => ({
    roles: { wiki_ops: { allow: { ops } } }
  });

  it("first grant requires durable revocation of existing tokens; expansion does not; re-grant after loss does", async () => {
    const contentOnly = configWith([prefixGrant([CONTENT])]);
    const contentAndAccess = configWith([prefixGrant([CONTENT, ACCESS], true)]);
    expect(roleSetHasControlPlaneWriteBinding(contentOnly, ["wiki_ops"])).toBe(true);
    expect(isFirstControlPlaneWriteGrantTransition({
      previousConfig: {},
      previousRoleIds: [],
      candidateConfig: contentOnly,
      candidateRoleIds: ["wiki_ops"]
    })).toBe(true);
    expect(isFirstControlPlaneWriteGrantTransition({
      previousConfig: contentOnly,
      previousRoleIds: ["wiki_ops"],
      candidateConfig: contentAndAccess,
      candidateRoleIds: ["wiki_ops"]
    })).toBe(false);
    expect(isFirstControlPlaneWriteGrantTransition({
      previousConfig: {},
      previousRoleIds: ["wiki_ops"],
      candidateConfig: contentOnly,
      candidateRoleIds: ["wiki_ops"]
    })).toBe(true);

    // Existing token blocks first grant until durably revoked.
    const db = await getAuditDb();
    const tokenHash = "sha256:" + "b".repeat(64);
    const blocked = await enforceFirstGrantRevocationInvariant({
      previousConfig: {},
      candidateConfig: contentOnly,
      agents: [{
        agentId: "wiki_agent",
        previousRoleIds: [],
        candidateRoleIds: ["wiki_ops"],
        tokens: [{ hash: tokenHash }]
      }]
    });
    expect(blocked).toMatchObject({ ok: false, code: "FIRST_GRANT_TOKENS_NOT_REVOKED" });
    db.prepare("INSERT OR REPLACE INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)").run(
      tokenHash,
      new Date().toISOString(),
      "req0175-test"
    );
    const allowed = await enforceFirstGrantRevocationInvariant({
      previousConfig: {},
      candidateConfig: contentOnly,
      agents: [{
        agentId: "wiki_agent",
        previousRoleIds: [],
        candidateRoleIds: ["wiki_ops"],
        tokens: [{ hash: tokenHash }]
      }]
    });
    expect(allowed).toEqual({ ok: true, transitioningAgents: ["wiki_agent"] });

    // Expansion (already holds content write, adds ACL write) does not require re-revocation.
    const expansion = await enforceFirstGrantRevocationInvariant({
      previousConfig: contentOnly,
      candidateConfig: contentAndAccess,
      agents: [{
        agentId: "wiki_agent",
        previousRoleIds: ["wiki_ops"],
        candidateRoleIds: ["wiki_ops"],
        tokens: [{ hash: "sha256:" + "c".repeat(64) }]
      }]
    });
    expect(expansion).toEqual({ ok: true, transitioningAgents: [] });
  });
});

describe("REQ-0175 owner-approved readers on creation", () => {
  const key = "finance/new.md";
  const preset = "wiki_initial_readers: { roles: [demo_readonly], version: v1, approved_by: owner }";
  async function replacePreset(value: string) {
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), baseAccessYaml().replace(preset, value));
    invalidateAccessConfigCache();
  }

  it.each(["", preset.replace("version: v1", "version: v1, expires_at: '2001-01-01T00:00:00Z'"),
    preset + "\n        - tools: [gov_wiki_content_apply]\n          asset_kinds: [wiki]\n          wiki_keys: [finance/new.md]\n          " + preset
  ])("rejects absent, expired or ambiguous preset (%#) without writing", async (replacement) => {
    await replacePreset(replacement);
    const target = { key, content: "body", frontmatter: { allowed_roles: ["demo_readonly"] }, expected: null };
    expectErr(await call("content_agent", CONTENT, { operation: "create", targets: [target], dry_run: true }),
      "ops_wiki_initial_readers_required");
    expect(await readWikiBytes(projectRoot, key)).toBeNull();
  });

  it("one mismatched audience rejects the entire batch, including an explicitly confirmed public upload", async () => {
    const targets = [
      { key, markdown: markdown(["demo_readonly"], "ok"), mode: "create", expected: null },
      { key: "finance/public.md", markdown: markdown(["*"], "bad"), mode: "create", expected: null, confirmed_all: true }
    ];
    expectErr(await call("content_agent", CONTENT, { operation: "upload", targets, dry_run: true }),
      "ops_wiki_initial_readers_required");
    for (const target of targets) expect(await readWikiBytes(projectRoot, target.key)).toBeNull();
  });

  it.each([[], ["*"]].map(roles => ({ roles })))("requires separate confirmation of $roles even when approved", async ({ roles }) => {
    await replacePreset(preset.replace("[demo_readonly]", JSON.stringify(roles)));
    const target = { key, content: "new", frontmatter: { allowed_roles: roles }, expected: null };
    expectErr(await call("content_agent", CONTENT, { operation: "create", targets: [target], dry_run: true }),
      "wiki_upload_access_required");
    const confirmed = roles.length ? { confirmed_all: true } : { confirmed_empty: true };
    const { commitEnv } = await previewThenCommit("content_agent", CONTENT,
      { operation: "create", targets: [{ ...target, ...confirmed }] }, nextKey("explicit"));
    expectOk(commitEnv);
    expect((await readWiki(projectRoot, key)).acl.state).toBe(roles.length ? "all" : "empty");
  });

  it.each(["", preset.replace("v1", "v2")])("invalidates a stale preview after revocation or rotation (%#)", async replacement => {
    const target = { key, content: "new", frontmatter: { allowed_roles: ["demo_readonly"] }, expected: null };
    const { commitEnv } = await previewThenCommit("content_agent", CONTENT,
      { operation: "create", targets: [target] }, nextKey("stale"), () => replacePreset(replacement));
    const err = expectErr(commitEnv, "ops_grant_unmatched");
    expect(err.detail?.reasons).toContain("wiki_initial_readers_stale");
    expect(await readWikiBytes(projectRoot, key)).toBeNull();
  });

  it("rechecks the version against fresh authority inside the lock", async () => {
    let count = 0;
    const authority = {
      authenticateToken: async () => "content_agent",
      resolveActor: async () => ({ ok: true as const, context: {
        actor: "content_agent", delegatedFrom: null, grants: [{
          tools: [CONTENT], asset_kinds: ["wiki" as const], wiki_path_prefixes: ["finance"],
          wiki_initial_readers: { roles: ["demo_readonly"], version: ++count === 4 ? "v2" : "v1", approved_by: "owner" }
        }]
      } })
    };
    const args = { operation: "create", targets: [{ key, content: "x", frontmatter: { allowed_roles: ["demo_readonly"] }, expected: null }] };
    const context = { toolName: CONTENT, projectRoot, userId: "content_agent", authority };
    const preview = expectOk(await invokeOpsTool({ ...context, args: { ...args, dry_run: true } }));
    expectErr(await invokeOpsTool({ ...context, args: { ...args, dry_run: false, idempotency_key: nextKey("locked"),
      plan_id: preview.plan_id, confirm_digest: preview.confirm_digest } }), "ops_grant_unmatched");
    expect(count).toBe(4);
    expect(await readWikiBytes(projectRoot, key)).toBeNull();
  });
});

describe("REQ-0175 写入与运行确认失败", () => {
  it.each(["before", "after", "readback"])("区分文件未写、已写和复读失败 (%s)", async stage => {
    const key = "finance/fault.md";
    const target = { key, operation: "create", content: "persisted", expected: null, frontmatter: { allowed_roles: ["demo_readonly"] } };
    const originalWrite = wikiService.writeWikiUnlocked;
    const write = vi.spyOn(wikiService, "writeWikiUnlocked").mockImplementationOnce(async (...args) => {
      if (stage === "before") throw new Error("simulated failure before writing");
      const written = await originalWrite(...args);
      if (stage === "after") throw new Error("simulated failure after writing");
      vi.spyOn(wikiBytes, "readWikiBytes").mockRejectedValueOnce(new Error("simulated readback failure"));
      return written;
    });
    try {
      const { commitEnv, commitArgs } = await previewThenCommit("content_agent", CONTENT, { targets: [target] }, nextKey(stage));
      expect(write).toHaveBeenCalledOnce();
      if (stage === "before") {
        expect(commitEnv.ok).toBe(false);
        expect(await readWikiBytes(projectRoot, key)).toBeNull();
      } else {
        expect(expectOk(commitEnv)).toMatchObject({ operation_state: "recovery_required", runtimeAck: false,
          per_target: [expect.objectContaining({ persisted: true, effect_phase: "written" })] });
        expect(await readWikiBytes(projectRoot, key)).toContain("persisted");
        const replay = await call("content_agent", CONTENT, commitArgs);
        expect(replay.ok).toBe(false);
        expect(write).toHaveBeenCalledOnce();
        expect((await listWikiVersions(projectRoot, key)).versions).toHaveLength(1);
      }
    } finally {
      vi.restoreAllMocks();
    }
  });
});
