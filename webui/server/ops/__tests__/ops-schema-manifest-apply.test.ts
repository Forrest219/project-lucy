/**
 * REQ-0264 — `gov_schema_manifest_apply` 单表追加（SC-04 / SC-05 / SC-06 / SC-07 / SC-08 / SC-10 / SC-11 / SC-12）。
 *
 * 覆盖：
 * - 省略 dry_run 默认预演；单表提交经 withOpsWriteLocks + 无锁内层落盘（零嵌套锁死锁）；
 * - P1-90 错误面与 nextSteps；EXISTING_STANDALONE_SHADOW 告警；
 * - C4.9 锁内权威复核（工具级撤权 vs 连接级撤权）、锁内重演与 before-image CAS；
 * - 幂等同键同参重放 / 异参冲突；
 * - 写后管线故障注入（reloadCatalog / validateSource / applySharedSemanticLegality / Split Runtime）；
 * - 单一审计归口 source=`mcp:gov_schema_manifest_apply`、无双写 `schema_manifest_append_api`；
 * - 既有 REST 路径缺省来源仍为 `schema_manifest_append_api`。
 */

import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getOpsDatabase } from "../ops-idempotency.js";
import {
  createSnapshotOpsAuthority,
  invokeOpsTool,
  opsAdapterFor,
  opsToolDescriptors,
  OPS_TOOL_SCHEMA_MANIFEST_APPLY,
  type OpsToolAuthority
} from "../ops-tools.js";
import {
  hasEffectiveControlPlaneWriteGrant,
  WAVE_A_OPS_WRITE_TOOL_NAMES
} from "../ops-grants.js";
import { CONTROL_PLANE_TOOLS } from "../control-plane.js";
import { OPS_AUTHORITY_EXECUTION_CONTRACT } from "../ops-batch.js";
import { OpsSchemaManifestApplyAdapter, OPS_SCHEMA_MANIFEST_APPLY_CODES } from "../ops-schema-manifest-append.js";
import { planSchemaManifestAppend, writeSchemaManifestAppend } from "../../schema-manifest-append.js";
import { KNOWN_TOOLS } from "../../admin/mcp-tools.js";
import { TOOL_REGISTRY } from "../../mcp/tool-registry.js";
import { translateIncomingToolCall } from "../../mcp/tool-profile.js";

const hooks = vi.hoisted(() => ({
  reloadFail: false,
  validateOk: true,
  legalityOk: true
}));

vi.mock("../../ktx.js", () => ({
  validateSource: vi.fn(async () => {
    if (hooks.validateOk) {
      return { ok: true, exitCode: 0, stdout: "ok", stderr: "", issues: [] };
    }
    return {
      ok: false,
      exitCode: 1,
      stdout: "",
      stderr: "invalid",
      issues: [{ message: "validateSource failed" }]
    };
  })
}));

vi.mock("../../catalog-reload.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../catalog-reload.js")>();
  return {
    ...actual,
    reloadCatalog: vi.fn(async (projectRoot: string, input?: Parameters<typeof actual.reloadCatalog>[1]) => {
      if (hooks.reloadFail) throw new Error("reload boom");
      return actual.reloadCatalog(projectRoot, input);
    })
  };
});

vi.mock("../../semantic-checks.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../semantic-checks.js")>();
  return {
    ...actual,
    applySharedSemanticLegality: vi.fn(async (...args: Parameters<typeof actual.applySharedSemanticLegality>) => {
      if (!hooks.legalityOk) {
        return {
          ok: false,
          exitCode: 1,
          stdout: "",
          stderr: "",
          issues: [{ message: "shared legality failed" }]
        };
      }
      return actual.applySharedSemanticLegality(...args);
    })
  };
});

const WRITER = "writer_agent";
const READER = "reader_agent";
const CONN = "conn_a";
const SCHEMA = "s1";
const MANIFEST_REL = "semantic-layer/conn_a/_schema/s1.yaml";

const ACCESS_YAML = `roles:
  schema_writer:
    allow:
      ops:
        - tools:
            - gov_schema_manifest_apply
            - lucy_ops_source_import
          asset_kinds:
            - semantic
          connections:
            - conn_a
  semantic_reader:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - conn_a
  readonly_scope_writer:
    allow:
      ops:
        - tools:
            - gov_schema_manifest_apply
          asset_kinds:
            - semantic
          connections:
            - conn_a
          instance_scope: read_only
users:
  - id: writer_agent
    enabled: true
    roles:
      - schema_writer
    delegated_from: owner_demo
  - id: writer_agent_2
    enabled: true
    roles:
      - schema_writer
  - id: reader_agent
    enabled: true
    roles:
      - semantic_reader
  - id: readonly_scope_agent
    enabled: true
    roles:
      - readonly_scope_writer
defaults:
  deny_tools: []
  known_tools:
    - gov_schema_manifest_apply
    - gov_source_semantic_get
    - lucy_ops_source_import
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

const KTX_YAML = `connections:
  conn_a:
    driver: duckdb
    schemas:
      - s1
    enabled_tables:
      - s1.orders
  conn_b:
    driver: duckdb
    schemas:
      - s1
    enabled_tables: []
`;

function manifestYaml(extra = ""): string {
  return `tables:
  orders:
    table: orders
    columns:
      - name: id
        type: number
  items:
    table: items
    columns:
      - name: id
        type: number
${extra}`;
}

const NEW_TABLE_YAML = `table: s1.new_orders
columns:
  - name: id
    type: number
  - name: amount
    type: number
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeAll(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0264-apply-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
});

afterAll(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  try {
    const { resetAuditDbForTests } = await import("../../admin/audit.js");
    resetAuditDbForTests();
  } catch {
    // optional
  }
  await rm(projectRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  hooks.reloadFail = false;
  hooks.validateOk = true;
  hooks.legalityOk = true;
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, MANIFEST_REL), manifestYaml(), "utf8");
  await rm(path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "altview.yaml"), { force: true });
  await rm(path.join(projectRoot, "semantic-layer", "conn_a", "new_orders.yaml"), { force: true });
  await rm(path.join(projectRoot, ".ktx-ui", "table-yaml-history"), { recursive: true, force: true });
  const database = await getOpsDatabase();
  database.exec(
    "DELETE FROM ops_operations; DELETE FROM ops_targets; DELETE FROM ops_plans; DELETE FROM config_change_log;"
  );
});

afterEach(() => {
  hooks.reloadFail = false;
  hooks.validateOk = true;
  hooks.legalityOk = true;
});

async function invoke(
  toolName: string,
  args: Record<string, unknown>,
  userId = WRITER,
  authority?: ReturnType<typeof createSnapshotOpsAuthority>
) {
  return invokeOpsTool({
    toolName,
    args,
    userId,
    projectRoot,
    ...(authority ? { authority } : {})
  });
}

function expectOk<T = Record<string, unknown>>(envelope: Awaited<ReturnType<typeof invokeOpsTool>>): T {
  if (!envelope.ok) throw new Error(JSON.stringify(envelope));
  expect(envelope.ok).toBe(true);
  return envelope.data as T;
}

function expectErr(
  envelope: Awaited<ReturnType<typeof invokeOpsTool>>,
  code?: string
): { code: string; message?: string; detail?: unknown } {
  expect(envelope.ok).toBe(false);
  if (envelope.ok) throw new Error("expected error envelope");
  if (code) expect(envelope.error.code).toBe(code);
  return envelope.error;
}

async function previewNew(
  args: Record<string, unknown> = {},
  userId = WRITER,
  authority?: ReturnType<typeof createSnapshotOpsAuthority>
) {
  const data = expectOk<{
    plan_id: string;
    confirm_digest: string;
    schema_name: string;
    rel_path: string;
    table: string;
    diff: string;
    proposed_yaml: string;
    warnings: unknown[];
    before_image_digest: string;
  }>(
    await invoke(
      OPS_TOOL_SCHEMA_MANIFEST_APPLY,
      {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        ...args
      },
      userId,
      authority
    )
  );
  return data;
}

async function commitNew(
  options: {
    key?: string;
    previewArgs?: Record<string, unknown>;
    commitArgs?: Record<string, unknown>;
    userId?: string;
    authority?: ReturnType<typeof createSnapshotOpsAuthority>;
  } = {}
) {
  const preview = await previewNew(options.previewArgs, options.userId, options.authority);
  const commit = await invoke(
    OPS_TOOL_SCHEMA_MANIFEST_APPLY,
    {
      connection_id: CONN,
      schema_name: SCHEMA,
      table: "new_orders",
      yaml: NEW_TABLE_YAML,
      dry_run: false,
      idempotency_key: options.key ?? "req0264-apply-1",
      plan_id: preview.plan_id,
      confirm_digest: preview.confirm_digest,
      ...(options.commitArgs ?? {})
    },
    options.userId,
    options.authority
  );
  return { preview, commit };
}

describe("REQ-0264 gov_schema_manifest_apply — registration & preview/commit (SC-04/05/10/12)", () => {
  it("registers the adapter with the authority execution contract and canonical snake_case surface", () => {
    expect(OPS_TOOL_SCHEMA_MANIFEST_APPLY).toBe("gov_schema_manifest_apply");
    expect(CONTROL_PLANE_TOOLS.map((tool) => tool.name)).toContain("gov_schema_manifest_apply");
    expect(CONTROL_PLANE_TOOLS.map((tool) => tool.name)).toContain("gov_source_semantic_get");
    expect(WAVE_A_OPS_WRITE_TOOL_NAMES).toContain("gov_schema_manifest_apply");
    expect(KNOWN_TOOLS.map((tool) => tool.name)).toContain("gov_schema_manifest_apply");
    expect(KNOWN_TOOLS.map((tool) => tool.name)).toContain("gov_source_semantic_get");
    expect(TOOL_REGISTRY.map((entry) => entry.canonicalName)).toContain("gov_schema_manifest_apply");
    expect(TOOL_REGISTRY.map((entry) => entry.canonicalName)).toContain("gov_source_semantic_get");
    // SC-10 — 写权转换谓词识别新增写工具（REQ-0161 §5.2.1 全集）。
    expect(
      hasEffectiveControlPlaneWriteGrant(
        {
          roles: {
            ops_writer: {
              allow: {
                ops: [
                  {
                    tools: ["gov_schema_manifest_apply"],
                    asset_kinds: ["semantic"],
                    connections: ["conn_a"]
                  }
                ]
              }
            }
          }
        },
        ["ops_writer"],
        ["conn_a"]
      )
    ).toBe(true);
    expect(
      hasEffectiveControlPlaneWriteGrant(
        {
          roles: {
            readonly_ops: {
              allow: {
                ops: [
                  {
                    tools: ["gov_source_semantic_get"],
                    asset_kinds: ["semantic"],
                    connections: ["conn_a"]
                  }
                ]
              }
            }
          }
        },
        ["readonly_ops"],
        ["conn_a"]
      )
    ).toBe(false);

    const adapter = opsAdapterFor(OPS_TOOL_SCHEMA_MANIFEST_APPLY);
    expect(adapter).toBeInstanceOf(OpsSchemaManifestApplyAdapter);
    expect(
      (adapter as unknown as Record<symbol, unknown>)[OPS_AUTHORITY_EXECUTION_CONTRACT]
    ).toBe(true);

    const descriptor = opsToolDescriptors().find((item) => item.name === "gov_schema_manifest_apply");
    expect(descriptor).toBeDefined();
    const properties = (descriptor!.inputSchema as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(properties).sort()).toEqual([
      "confirm_digest",
      "connection_id",
      "dry_run",
      "idempotency_key",
      "plan_id",
      "schema_name",
      "table",
      "yaml"
    ]);
    expect(descriptor!.inputSchema).toMatchObject({ additionalProperties: false });

    const semanticGet = opsToolDescriptors().find((item) => item.name === "gov_source_semantic_get");
    expect(semanticGet).toBeDefined();
    expect(Object.keys((semanticGet!.inputSchema as { properties: Record<string, unknown> }).properties).sort()).toEqual([
      "candidate_yaml",
      "compare_version_id",
      "connection_id",
      "cursor",
      "limit",
      "schema_name",
      "table_name",
      "version_id",
      "view"
    ]);

    // columns 业务负载（YAML 字符串 / 顶层参数）不被递归键/值改写。
    const translated = translateIncomingToolCall("gov_schema_manifest_apply", {
      connection_id: CONN,
      schema_name: SCHEMA,
      table: "new_orders",
      yaml: NEW_TABLE_YAML,
      dry_run: false
    });
    expect(translated.ok).toBe(true);
    if (translated.ok) {
      expect(translated.executionToolName).toBe("gov_schema_manifest_apply");
      expect(translated.executionArgs).toMatchObject({
        connection_id: CONN,
        schema_name: SCHEMA,
        dry_run: false
      });
      expect(String(translated.executionArgs.yaml)).toContain("columns:");
    }
  });

  it("defaults dry_run to true when omitted, returns normalized preview fields and writes nothing", async () => {
    const beforeBytes = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    // 大写 schema 输入应归一化为磁盘 Manifest 的实际大小写。
    const preview = await previewNew({ schema_name: "S1" });
    expect(preview.schema_name).toBe("s1");
    expect(preview.rel_path).toBe(MANIFEST_REL);
    expect(preview.table).toBe("new_orders");
    expect(preview.diff).toContain("new_orders");
    expect(preview.proposed_yaml).toContain("new_orders");
    expect(Array.isArray(preview.warnings)).toBe(true);
    expect(typeof preview.plan_id).toBe("string");
    expect(typeof preview.confirm_digest).toBe("string");
    expect(typeof preview.before_image_digest).toBe("string");
    expect(preview.before_image_digest).toBe(
      createHash("sha256").update(beforeBytes, "utf8").digest("hex")
    );
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(beforeBytes);
  });

  it("commits a single table without nested-lock deadlock, preserves existing tables and emits truthful receipt", async () => {
    const beforeBytes = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    const ktxBefore = await readFile(path.join(projectRoot, "ktx.yaml"), "utf8");
    const { preview, commit } = await commitNew({ key: "req0264-commit-1" });
    expect(preview.diff).toContain("new_orders");
    const receipt = expectOk<Record<string, unknown>>(commit);
    expect(receipt).toMatchObject({
      operation_state: "succeeded",
      persisted: true,
      runtimeAck: true,
      operationId: "req0264-commit-1",
      schema_name: "s1",
      rel_path: MANIFEST_REL,
      table: "new_orders",
      writtenFiles: [MANIFEST_REL]
    });
    expect(Array.isArray(receipt.changedFiles)).toBe(true);
    expect(receipt.validation).toBeDefined();
    expect(Array.isArray(receipt.warnings)).toBe(true);
    expect(receipt.nextSteps).toEqual([
      "PUT /api/connections/conn_a/enabled-tables",
      "POST /api/semantic-assets/reindex"
    ]);

    const afterBytes = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    expect(afterBytes).toContain("new_orders");
    expect(afterBytes).toContain("orders:");
    expect(afterBytes).toContain("items:");
    // 既有表节点逐字节保留（按 YAML 解析比对）。
    const { parse } = await import("yaml");
    const before = parse(beforeBytes) as { tables: Record<string, unknown> };
    const after = parse(afterBytes) as { tables: Record<string, unknown> };
    for (const key of Object.keys(before.tables)) {
      expect(after.tables[key]).toEqual(before.tables[key]);
    }
    // 新表不被隐式启用（SC-09 权限边界）；既有启用表保持。
    await expect(readFile(path.join(projectRoot, "ktx.yaml"), "utf8")).resolves.toBe(ktxBefore);
    const { listSourcesWithManifests } = await import("../../semantic-layer.js");
    const listing = await listSourcesWithManifests(projectRoot, { skipAuthorizedCounts: true });
    const appended = listing.tables.find((item) => item.conn === CONN && item.table === "new_orders");
    const existingEnabled = listing.tables.find((item) => item.conn === CONN && item.table === "orders");
    expect(appended?.enabled).toBe(false);
    expect(existingEnabled?.enabled).toBe(true);
  });

  it("supports immediate re-read via gov_source_semantic_get and subsequent lucy_ops_source_import update", async () => {
    const { commit } = await commitNew({ key: "req0264-closure-1" });
    expectOk(commit);

    const readEnvelope = expectOk<{
      view: string;
      data: Record<string, unknown>;
    }>(
      await invoke("gov_source_semantic_get", {
        connection_id: CONN,
        view: "detail",
        schema_name: SCHEMA,
        table_name: "new_orders"
      }, READER)
    );
    expect(String(readEnvelope.data.manifest_yaml)).toContain("new_orders");
    expect(readEnvelope.data.has_overlay).toBe(false);
    expect(readEnvelope.data.overlay_yaml).toBeNull();

    // lucy_ops_source_import 可继续更新该新表语义（overlay）。
    const importArgs = {
      targets: [
        {
          connectionId: CONN,
          schema: SCHEMA,
          table: "new_orders",
          yaml: "grain:\n  - id\n"
        }
      ]
    };
    const importPreview = expectOk<{ plan_id: string; confirm_digest: string }>(
      await invoke("lucy_ops_source_import", { ...importArgs, dry_run: true }, WRITER)
    );
    const importCommit = expectOk<Record<string, unknown>>(
      await invoke(
        "lucy_ops_source_import",
        {
          ...importArgs,
          dry_run: false,
          idempotency_key: "req0264-import-1",
          plan_id: importPreview.plan_id,
          confirm_digest: importPreview.confirm_digest
        },
        WRITER
      )
    );
    expect(importCommit.operation_state).toBe("succeeded");
    const overlay = await readFile(
      path.join(projectRoot, "semantic-layer", "conn_a", "new_orders.yaml"),
      "utf8"
    );
    expect(overlay).toContain("grain:");
  });

  it("rejects tables[] batch input and unknown body fields with INVALID_SCHEMA_APPEND_BODY", async () => {
    const batch = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        tables: [{ table: "new_orders", yaml: NEW_TABLE_YAML }]
      }),
      "INVALID_SCHEMA_APPEND_BODY"
    );
    expect(batch.detail).toMatchObject({ nextSteps: expect.any(Array) });
    // 只读 grant（instance_scope: read_only）不构成写授权。
    expectErr(
      await invoke(
        OPS_TOOL_SCHEMA_MANIFEST_APPLY,
        {
          connection_id: CONN,
          schema_name: SCHEMA,
          table: "new_orders",
          yaml: NEW_TABLE_YAML
        },
        "readonly_scope_agent"
      ),
      "ops_not_granted:gov_schema_manifest_apply"
    );
    const unknown = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        confirm_overwrite: true
      }),
      "INVALID_SCHEMA_APPEND_BODY"
    );
    expect(unknown.detail).toMatchObject({ nextSteps: expect.any(Array) });
  });

  it("inherits P1-90 error surface: exists, mismatch, overlay-only, unknown key, yaml parse, missing manifest, standalone shadow", async () => {
    const existing = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "orders",
        yaml: "table: orders\ncolumns:\n  - name: id\n    type: number\n"
      }),
      "TABLE_ALREADY_EXISTS"
    );
    expect(existing.detail).toMatchObject({
      nextSteps: ["POST /api/sources/conn_a/s1/orders/import"]
    });

    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "bad_name",
        yaml: "table: dbo.other_name\ncolumns:\n  - name: id\n    type: number\n"
      }),
      "TABLE_NAME_MISMATCH"
    );
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "derived",
        yaml: "table: derived\ncolumns:\n  - name: margin\n    expr: a - b\n"
      }),
      "OVERLAY_ONLY_KEY"
    );
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "extra",
        yaml: "table: extra\nnot_a_real_key: 1\ncolumns:\n  - name: id\n    type: number\n"
      }),
      "SCHEMA_APPEND_UNKNOWN_KEY"
    );
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "broken",
        yaml: "table: [unclosed"
      }),
      "YAML_PARSE_ERROR"
    );
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: "NO_SUCH_SCHEMA",
        table: "x",
        yaml: "table: x\ncolumns:\n  - name: id\n    type: number\n"
      }),
      "SCHEMA_MANIFEST_NOT_FOUND"
    );
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "empty_fragment",
        yaml: "tables:\n  another_table:\n    columns: []\n"
      }),
      "SOURCE_NOT_FOUND"
    );

    // standalone shadow → 非阻断告警（预演与提交回执均透出）。
    await writeFile(
      path.join(projectRoot, "semantic-layer", "conn_a", "new_orders.yaml"),
      "name: new_orders\ntable: s1.new_orders\ngrain:\n  - id\n",
      "utf8"
    );
    const preview = await previewNew();
    expect(preview.warnings).toEqual([
      expect.objectContaining({
        code: "EXISTING_STANDALONE_SHADOW",
        file: "semantic-layer/conn_a/new_orders.yaml"
      })
    ]);
    const commit = await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
      connection_id: CONN,
      schema_name: SCHEMA,
      table: "new_orders",
      yaml: NEW_TABLE_YAML,
      dry_run: false,
      idempotency_key: "req0264-shadow-1",
      plan_id: preview.plan_id,
      confirm_digest: preview.confirm_digest
    });
    const receipt = expectOk<Record<string, unknown>>(commit);
    expect(receipt.warnings).toEqual([
      expect.objectContaining({ code: "EXISTING_STANDALONE_SHADOW" })
    ]);
    // 拒绝路径零写盘。
    expect(await readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).toContain("new_orders");
  });
});

describe("REQ-0264 gov_schema_manifest_apply — C4.9 authority recheck & before-image CAS (SC-06)", () => {
  function stagedAuthority(freshGrants: Array<Record<string, unknown>>): OpsToolAuthority {
    const granting = createSnapshotOpsAuthority({ raw: ACCESS_YAML, revokedTokenHashes: [] });
    let calls = 0;
    return {
      authenticateToken: (hash) => granting.authenticateToken(hash),
      resolveActor: async (userId) => {
        calls += 1;
        // Call 1: entry resolution; Call 2: C6.1b early recheck; Call 3: in-lock adapter recheck.
        if (calls >= 3) {
          return {
            ok: true as const,
            context: { actor: userId, delegatedFrom: null, grants: freshGrants as never }
          };
        }
        return granting.resolveActor(userId);
      }
    };
  }

  it("tool-level revocation observed in-lock is rejected with ops_not_granted:<tool> and zero writes", async () => {
    const granting = createSnapshotOpsAuthority({ raw: ACCESS_YAML, revokedTokenHashes: [] });
    const preview = await previewNew({}, WRITER, granting);
    const before = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    const authority = stagedAuthority([
      { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: [CONN] }
    ]);
    const err = expectErr(
      await invoke(
        OPS_TOOL_SCHEMA_MANIFEST_APPLY,
        {
          connection_id: CONN,
          schema_name: SCHEMA,
          table: "new_orders",
          yaml: NEW_TABLE_YAML,
          dry_run: false,
          idempotency_key: "req0264-revoke-tool",
          plan_id: preview.plan_id,
          confirm_digest: preview.confirm_digest
        },
        WRITER,
        authority
      ),
      `ops_not_granted:${OPS_TOOL_SCHEMA_MANIFEST_APPLY}`
    );
    expect(err.detail).toBeDefined();
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(before);
  });

  it("connection-level revocation observed in-lock is rejected with ops_grant_unmatched and zero writes", async () => {
    const granting = createSnapshotOpsAuthority({ raw: ACCESS_YAML, revokedTokenHashes: [] });
    const preview = await previewNew({}, WRITER, granting);
    const before = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    const authority = stagedAuthority([
      { tools: ["gov_schema_manifest_apply"], asset_kinds: ["semantic"], connections: ["conn_b"] }
    ]);
    expectErr(
      await invoke(
        OPS_TOOL_SCHEMA_MANIFEST_APPLY,
        {
          connection_id: CONN,
          schema_name: SCHEMA,
          table: "new_orders",
          yaml: NEW_TABLE_YAML,
          dry_run: false,
          idempotency_key: "req0264-revoke-conn",
          plan_id: preview.plan_id,
          confirm_digest: preview.confirm_digest
        },
        WRITER,
        authority
      ),
      "ops_grant_unmatched"
    );
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(before);
  });

  it("rejects when the manifest changed after preview (before-image CAS) and guides re-preview", async () => {
    const preview = await previewNew();
    // 并发写者修改同一 Manifest 的其它表节点。
    await writeFile(
      path.join(projectRoot, MANIFEST_REL),
      manifestYaml("  concurrent:\n    table: concurrent\n    columns:\n      - name: id\n        type: number\n"),
      "utf8"
    );
    const before = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    const err = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-cas-1",
        plan_id: preview.plan_id,
        confirm_digest: preview.confirm_digest
      }),
      "ops_confirm_digest_mismatch"
    );
    expect(err.detail).toMatchObject({
      next_action: "re_preview",
      nextSteps: expect.any(Array)
    });
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(before);
  });

  it("rejects when the target table was added after preview (TABLE_ALREADY_EXISTS) without overwriting it", async () => {
    const preview = await previewNew();
    const concurrent = manifestYaml(
      "  new_orders:\n    table: s1.new_orders\n    columns:\n      - name: id\n        type: number\n"
    );
    await writeFile(path.join(projectRoot, MANIFEST_REL), concurrent, "utf8");
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-exists-race",
        plan_id: preview.plan_id,
        confirm_digest: preview.confirm_digest
      }),
      "TABLE_ALREADY_EXISTS"
    );
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(concurrent);
  });

  it("rejects wrong confirm_digest and expired plan before claiming any effect", async () => {
    const preview = await previewNew();
    const before = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-bad-digest",
        plan_id: preview.plan_id,
        confirm_digest: "sha256:deadbeef"
      }),
      "ops_confirm_digest_mismatch"
    );
    const database = await getOpsDatabase();
    database
      .prepare("UPDATE ops_plans SET expires_at = ? WHERE plan_id = ?")
      .run(new Date(Date.now() - 60_000).toISOString(), preview.plan_id);
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-expired",
        plan_id: preview.plan_id,
        confirm_digest: preview.confirm_digest
      }),
      "ops_plan_expired"
    );
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(before);
  });
});

describe("REQ-0264 gov_schema_manifest_apply — idempotency, audit & post-write failure (SC-07/08)", () => {
  it("replays same-key same-params without duplicate write or audit rows; rejects same-key different params", async () => {
    const { preview, commit } = await commitNew({ key: "req0264-idem-1" });
    const first = expectOk<Record<string, unknown>>(commit);
    expect(first.replayed).toBeUndefined();
    const diskAfterFirst = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");
    const database = await getOpsDatabase();
    const auditCount = () =>
      (database.prepare("SELECT COUNT(*) AS n FROM config_change_log").get() as { n: number }).n;
    const countAfterFirst = auditCount();

    // 同键同参重放：使用第一次 preview 的 plan_id / confirm_digest 直接返回持久原回执。
    const replay = expectOk<Record<string, unknown>>(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-idem-1",
        plan_id: preview.plan_id,
        confirm_digest: preview.confirm_digest
      })
    );
    expect(replay).toMatchObject({
      operation_state: "succeeded",
      replayed: true,
      persisted: true,
      runtimeAck: true,
      operationId: "req0264-idem-1"
    });
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(diskAfterFirst);
    expect(auditCount()).toBe(countAfterFirst);

    // 同键异参：另一张表的计划 + 同一幂等键 → ops_idempotency_conflict。
    const otherPreview = expectOk<{ plan_id: string; confirm_digest: string }>(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "another_orders",
        yaml: "table: s1.another_orders\ncolumns:\n  - name: id\n    type: number\n"
      })
    );
    expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "another_orders",
        yaml: "table: s1.another_orders\ncolumns:\n  - name: id\n    type: number\n",
        dry_run: false,
        idempotency_key: "req0264-idem-1",
        plan_id: otherPreview.plan_id,
        confirm_digest: otherPreview.confirm_digest
      }),
      "ops_idempotency_conflict"
    );
  });

  it("writes a single audit source mcp:gov_schema_manifest_apply with actorType mcp_control_plane and no schema_manifest_append_api row", async () => {
    const { commit } = await commitNew({ key: "req0264-audit-1" });
    expectOk(commit);
    const database = await getOpsDatabase();
    const rows = database
      .prepare(
        "SELECT source, actor_type, actor, delegated_from, change_type, target_id, write_status FROM config_change_log ORDER BY id"
      )
      .all() as Array<{
      source: string;
      actor_type: string;
      actor: string;
      delegated_from: string | null;
      change_type: string;
      target_id: string;
      write_status: string;
    }>;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const row of rows) {
      expect(row.source).toBe("mcp:gov_schema_manifest_apply");
      expect(row.actor_type).toBe("mcp_control_plane");
      expect(row.actor).toBe(WRITER);
      expect(row.delegated_from).toBe("owner_demo");
      expect(row.actor_type).not.toBe("ui_admin");
      expect(row.write_status).toBe("committed");
    }
    expect(rows.some((row) => row.target_id === `${CONN}:${SCHEMA}:new_orders`)).toBe(true);
    expect(rows.some((row) => row.source === "schema_manifest_append_api")).toBe(false);
  });

  it("keeps the REST write default audit source as schema_manifest_append_api", async () => {
    const restYaml = "table: s1.rest_orders\ncolumns:\n  - name: id\n    type: number\n";
    const plan = await planSchemaManifestAppend(projectRoot, CONN, SCHEMA, "rest_orders", restYaml);
    await writeSchemaManifestAppend(projectRoot, CONN, SCHEMA, "rest_orders", plan);
    const database = await getOpsDatabase();
    const sources = (
      database.prepare("SELECT DISTINCT source FROM config_change_log").all() as Array<{ source: string }>
    ).map((row) => row.source);
    expect(sources).toContain("schema_manifest_append_api");
    expect(sources).not.toContain("mcp:gov_schema_manifest_apply");
  });

  it("reports recovery_required with persisted:true / runtimeAck:false when reloadCatalog fails after write", async () => {
    hooks.reloadFail = true;
    const { commit } = await commitNew({ key: "req0264-reload-fail" });
    const data = expectOk<Record<string, unknown>>(commit);
    expect(data).toMatchObject({
      operation_state: "recovery_required",
      persisted: true,
      runtimeAck: false,
      failed_stage: "reloadCatalog",
      failure_code: OPS_SCHEMA_MANIFEST_APPLY_CODES.postWriteFailed,
      writtenFiles: [MANIFEST_REL]
    });
    expect(data.nextSteps).toEqual([
      "PUT /api/connections/conn_a/enabled-tables",
      "POST /api/semantic-assets/reindex"
    ]);
    // 写盘已落盘，不静默半回滚。
    expect(await readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).toContain("new_orders");
  });

  it("reports recovery_required when validateSource fails after write", async () => {
    hooks.validateOk = false;
    const { commit } = await commitNew({ key: "req0264-validate-fail" });
    const data = expectOk<Record<string, unknown>>(commit);
    expect(data).toMatchObject({
      operation_state: "recovery_required",
      persisted: true,
      runtimeAck: false,
      failed_stage: "validateSource"
    });
    expect(data.validation).toMatchObject({ ok: false });
    expect(await readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).toContain("new_orders");
  });

  it("reports recovery_required when applySharedSemanticLegality fails after write", async () => {
    hooks.legalityOk = false;
    const { commit } = await commitNew({ key: "req0264-legality-fail" });
    const data = expectOk<Record<string, unknown>>(commit);
    expect(data).toMatchObject({
      operation_state: "recovery_required",
      persisted: true,
      runtimeAck: false,
      failed_stage: "applySharedSemanticLegality"
    });
    expect(data.validation).toMatchObject({ ok: false });
  });

  it("Split Runtime: unwired dataPlane fails closed with zero write; commitDependency throw reports recovery_required", async () => {
    const currentAccessConfig = async () => null;
    // 用 dataPlane 提交一份新计划。
    const planPreview = expectOk<{ plan_id: string; confirm_digest: string }>(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "split_orders",
        yaml: "table: s1.split_orders\ncolumns:\n  - name: id\n    type: number\n"
      })
    );
    const unwired = await invokeOpsTool({
      toolName: OPS_TOOL_SCHEMA_MANIFEST_APPLY,
      args: {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "split_orders",
        yaml: "table: s1.split_orders\ncolumns:\n  - name: id\n    type: number\n",
        dry_run: false,
        idempotency_key: "req0264-split-unwired-2",
        plan_id: planPreview.plan_id,
        confirm_digest: planPreview.confirm_digest
      },
      userId: WRITER,
      projectRoot,
      dataPlane: { currentAccessConfig }
    });
    const unwiredErr = expectErr(unwired, "ops_data_plane_activation_unwired");
    expect(unwiredErr.detail).toMatchObject({
      operation_state: "failed",
      persisted: false,
      runtimeAck: false
    });
    expect(await readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).not.toContain("split_orders");

    const planPreview2 = expectOk<{ plan_id: string; confirm_digest: string }>(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "split_orders",
        yaml: "table: s1.split_orders\ncolumns:\n  - name: id\n    type: number\n"
      })
    );
    const committed = await invokeOpsTool({
      toolName: OPS_TOOL_SCHEMA_MANIFEST_APPLY,
      args: {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "split_orders",
        yaml: "table: s1.split_orders\ncolumns:\n  - name: id\n    type: number\n",
        dry_run: false,
        idempotency_key: "req0264-split-fail-2",
        plan_id: planPreview2.plan_id,
        confirm_digest: planPreview2.confirm_digest
      },
      userId: WRITER,
      projectRoot,
      dataPlane: {
        currentAccessConfig,
        commitDependency: async () => {
          throw new Error("wal activation failed");
        }
      }
    });
    const data = expectOk<Record<string, unknown>>(committed);
    expect(data).toMatchObject({
      operation_state: "recovery_required",
      persisted: true,
      runtimeAck: false,
      failed_stage: "split_runtime_activation"
    });
    expect(await readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).toContain("split_orders");
  });
});

describe("REQ-0264 UAT regressions — F-05/F-04/F-03/F-02", () => {
  const ALTVIEW_REL = "semantic-layer/conn_a/_schema/altview.yaml";
  const ALTVIEW_CONFLICT = `tables:
  New_Orders:
    table: s1.new_orders
    columns:
      - name: id
        type: number
`;

  afterEach(async () => {
    await rm(path.join(projectRoot, ALTVIEW_REL), { force: true });
  });

  it("F-05: rejects cross-schema short-name conflicts pre-write with source_ambiguous and zero disk write", async () => {
    const before = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");

    // 预演阶段：同连接另一 Schema 已定义同名短表（大小写不敏感）→ source_ambiguous。
    await writeFile(path.join(projectRoot, ALTVIEW_REL), ALTVIEW_CONFLICT, "utf8");
    const previewErr = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML
      }),
      "source_ambiguous"
    );
    expect(previewErr.message).toContain("altview");
    expect(previewErr.detail).toMatchObject({
      persisted: false,
      runtimeAck: false,
      conflicting_schemas: ["altview"],
      nextSteps: expect.any(Array)
    });
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(before);

    // 提交阶段竞态：预演通过后、提交前另一 Schema 出现冲突定义 → 锁内重演拒绝、零写盘。
    await rm(path.join(projectRoot, ALTVIEW_REL), { force: true });
    const preview = await previewNew();
    await writeFile(path.join(projectRoot, ALTVIEW_REL), ALTVIEW_CONFLICT, "utf8");
    const commitErr = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-f05-race",
        plan_id: preview.plan_id,
        confirm_digest: preview.confirm_digest
      }),
      "source_ambiguous"
    );
    expect(commitErr.message).toContain("altview");
    expect(commitErr.detail).toMatchObject({
      persisted: false,
      runtimeAck: false,
      next_action: "re_preview",
      conflicting_schemas: ["altview"],
      nextSteps: expect.any(Array)
    });
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(before);
    await expect(readFile(path.join(projectRoot, ALTVIEW_REL), "utf8")).resolves.toBe(ALTVIEW_CONFLICT);
  });

  it("F-02: plan-level pre-write denials expose persisted/runtimeAck and re-preview guidance", async () => {
    const preview = await previewNew();
    const before = await readFile(path.join(projectRoot, MANIFEST_REL), "utf8");

    const wrongDigest = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-f02-digest",
        plan_id: preview.plan_id,
        confirm_digest: "sha256:deadbeef"
      }),
      "ops_confirm_digest_mismatch"
    );
    expect(wrongDigest.detail).toMatchObject({
      persisted: false,
      runtimeAck: false,
      next_action: "re_preview",
      nextSteps: expect.any(Array),
      next_steps: expect.any(Array)
    });

    const database = await getOpsDatabase();
    database
      .prepare("UPDATE ops_plans SET expires_at = ? WHERE plan_id = ?")
      .run(new Date(Date.now() - 60_000).toISOString(), preview.plan_id);
    const expired = expectErr(
      await invoke(OPS_TOOL_SCHEMA_MANIFEST_APPLY, {
        connection_id: CONN,
        schema_name: SCHEMA,
        table: "new_orders",
        yaml: NEW_TABLE_YAML,
        dry_run: false,
        idempotency_key: "req0264-f02-expired",
        plan_id: preview.plan_id,
        confirm_digest: preview.confirm_digest
      }),
      "ops_plan_expired"
    );
    expect(expired.detail).toMatchObject({
      persisted: false,
      runtimeAck: false,
      next_action: "re_preview",
      nextSteps: expect.any(Array)
    });
    await expect(readFile(path.join(projectRoot, MANIFEST_REL), "utf8")).resolves.toBe(before);
  });

  it("F-03: cross-actor reuse of an existing idempotency key returns ops_idempotency_actor_mismatch", async () => {
    const { preview, commit } = await commitNew({ key: "req0264-f03" });
    expectOk(commit);

    const err = expectErr(
      await invoke(
        OPS_TOOL_SCHEMA_MANIFEST_APPLY,
        {
          connection_id: CONN,
          schema_name: SCHEMA,
          table: "new_orders",
          yaml: NEW_TABLE_YAML,
          dry_run: false,
          idempotency_key: "req0264-f03",
          plan_id: preview.plan_id,
          confirm_digest: preview.confirm_digest
        },
        "writer_agent_2"
      ),
      "ops_idempotency_actor_mismatch"
    );
    expect(err.detail).toMatchObject({ persisted: false, runtimeAck: false });
  });

  it("F-04: records gov_schema_manifest_apply commit steps in the ops-step journal", async () => {
    const { getOpsStepJournal } = await import("../../runtime/ops-step-journal.js");
    const journal = getOpsStepJournal();
    const existingOpIds = new Set(journal.read().history.map((row) => row.opId));

    const { commit } = await commitNew({ key: "req0264-f04" });
    expectOk(commit);

    const rows = journal
      .read()
      .history.filter(
        (row) => row.op === "gov_schema_manifest_apply" && !existingOpIds.has(row.opId)
      );
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(new Set(rows.map((row) => row.opId)).size).toBe(1);
    expect(rows.map((row) => row.step).sort()).toEqual(
      expect.arrayContaining(["write_config", "catalog_reload", "policy_commit"])
    );
    for (const row of rows) {
      expect(row.state).toBe("ended");
      expect(row.result).toBe("ok");
    }
  });
});
