import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BuiltInIdMigrationError,
  migrateBuiltInIdsV2ToV3,
  permissionEquivalenceSignature,
  planBuiltInIdMigration,
  planBuiltInIdRollback,
  rollbackBuiltInIdsV3ToV2
} from "../config/builtin-id-migration";
import type { AccessConfig } from "../proxy/identity";
import type { RoleResolutionResult } from "../proxy/acl";

const LEGACY_ACCESS = `roles:
  lucy_admin:
    description: 全启用表
    permission_model_version: 2
    allow:
      connections:
        - "*"
      source_scope: catalog_bound
      tools:
        - lucy_catalog
        - lucy_query
  lucy_ops_reader:
    description: 平台用量分析
    allow:
      connections:
        - lucy-ops
      tableSelectors:
        - connection: lucy-ops
          schema: main
          names:
            - ops_calls
          row_access: all
      tools:
        - lucy_catalog
        - lucy_query
  lucy_config:
    description: 配置助手
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
  lucy_ops_probe_reader:
    description: 运维探针
    allow:
      ops:
        - tools:
            - lucy_ops_runtime_status
          asset_kinds:
            - governance
          instance_scope: read_only
users:
  - id: admin_agent
    name: Admin
    enabled: true
    role: lucy_admin
    tokens:
      - hash: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        label: admin
        created: 2026-01-01
  - id: ops_agent
    name: Ops
    enabled: true
    role: lucy_ops_reader
    tokens:
      - hash: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        label: ops
        created: 2026-01-01
  - id: config_agent
    name: Config
    enabled: true
    role: lucy_config
    tokens: []
defaults:
  deny_tools: []
`;

const LEGACY_KTX = `connections:
  demo-mysql:
    driver: mysql
    schemas:
      - dataforai
    enabled_tables:
      - dataforai.superstore_orders
  lucy-ops:
    driver: sqlite
    readonly: true
    path: .ktx-ui/audit.sqlite
    database: .ktx-ui/audit.sqlite
    schemas:
      - main
    enabled_tables:
      - ops_calls
setup:
  database_connection_ids:
    - demo-mysql
`;

const OPS_SCHEMA_YAML = `tables:
  ops_calls:
    table: ops_calls
`;
const DEMO_SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`;

let tempRoots: string[] = [];
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
});

afterEach(async () => {
  vi.resetModules();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  for (const root of tempRoots) await rm(root, { recursive: true, force: true });
  tempRoots = [];
});

async function makeLegacyProject(options: { accessYaml?: string } = {}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0262-migration-"));
  tempRoots.push(root);
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "lucy-ops", "_schema"), { recursive: true });
  await mkdir(path.join(root, "skills", "lucy-ops"), { recursive: true });
  await mkdir(path.join(root, "wiki", "lucy-ops"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), LEGACY_KTX, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), options.accessYaml ?? LEGACY_ACCESS, "utf8");
  await writeFile(path.join(root, "semantic-layer", "lucy-ops", "_schema", "main.yaml"), OPS_SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "demo-mysql", "_schema", "dataforai.yaml"), DEMO_SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "skills", "lucy-ops", "note.md"), "note\n", "utf8");
  await writeFile(path.join(root, "wiki", "lucy-ops", "note.md"), "note\n", "utf8");
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = root;
  process.env.LUCY_AUDIT_DB = path.join(root, ".ktx-ui", "audit.sqlite");
  return root;
}

describe("REQ-0262 Wave P0-A — pure v2→v3 planner", () => {
  it("freezes the complete builtin role/connection map and preserves permission_model_version", () => {
    const parsed = { roles: {
      lucy_admin: { permission_model_version: 2, allow: { connections: ["*"], source_scope: "catalog_bound", tools: ["lucy_catalog"] } },
      lucy_ops_reader: { allow: { connections: ["lucy-ops"], tableSelectors: [{ connection: "lucy-ops", schema: "main", names: ["ops_calls"], row_access: "all" }], tools: ["lucy_catalog"] } },
      lucy_config: { allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] }] } },
      lucy_ops_probe_reader: { allow: { ops: [{ tools: ["lucy_ops_runtime_status"], asset_kinds: ["governance"], instance_scope: "read_only" }] } }
    }, users: [
      { id: "a", role: "lucy_admin", tokens: [] },
      { id: "b", roles: ["lucy_ops_reader", "lucy_ops_reader"], tokens: [] }
    ] } as Record<string, unknown>;
    const plan = planBuiltInIdMigration(parsed);
    expect(plan.changed).toBe(true);
    expect(plan.doc.builtin_id_schema_version).toBe(3);
    const roles = plan.doc.roles as Record<string, Record<string, unknown>>;
    expect(Object.keys(roles).sort()).toEqual([
      "system_catalog_explorer",
      "system_usage_analyst",
      "template_config_operator",
      "template_ops_observer"
    ]);
    expect(roles.system_catalog_explorer.permission_model_version).toBe(2);
    expect((roles.system_usage_analyst.allow as { connections: string[] }).connections).toEqual(["platform-telemetry"]);
    expect((((roles.system_usage_analyst.allow as { tableSelectors: Array<{ connection: string }> }).tableSelectors)[0]).connection).toBe("platform-telemetry");
    const users = plan.doc.users as Array<Record<string, unknown>>;
    expect(users[0].role).toBe("system_catalog_explorer");
    expect(users[1].roles).toEqual(["system_usage_analyst"]);
  });

  it("fails closed on non-equivalent legacy+canonical collision and folds equivalent duplicates", () => {
    const conflicting = {
      roles: {
        lucy_admin: { allow: { connections: ["*"], source_scope: "catalog_bound", tools: ["lucy_catalog"] } },
        system_catalog_explorer: { allow: { connections: ["*"], source_scope: "catalog_bound", tools: ["lucy_query"] } }
      },
      users: []
    };
    expect(() => planBuiltInIdMigration(conflicting)).toThrowError(BuiltInIdMigrationError);
    try {
      planBuiltInIdMigration(conflicting);
    } catch (error) {
      const err = error as BuiltInIdMigrationError;
      expect(err.code).toBe("BUILTIN_ID_CONFLICT");
      expect(err.conflicts?.[0]).toMatchObject({ kind: "role", legacyId: "lucy_admin", canonicalId: "system_catalog_explorer" });
      expect(String(err.details?.diff)).toContain("lucy_admin");
    }

    const equal = {
      roles: {
        lucy_admin: { allow: { connections: ["*"], source_scope: "catalog_bound", tools: ["lucy_catalog"] } },
        system_catalog_explorer: { allow: { connections: ["*"], source_scope: "catalog_bound", tools: ["lucy_catalog"] } }
      },
      users: [{ id: "a", role: "lucy_admin", tokens: [] }]
    };
    const plan = planBuiltInIdMigration(equal);
    expect(plan.changedRoles).toEqual([{ from: "lucy_admin", to: "system_catalog_explorer", action: "dedupe" }]);
    expect(Object.keys(plan.doc.roles as object)).toEqual(["system_catalog_explorer"]);
    expect((plan.doc.users as Array<{ role: string }>)[0].role).toBe("system_catalog_explorer");
  });

  it("v3 rollback planner is the inverse and conflict-closed", () => {
    const v3 = {
      builtin_id_schema_version: 3,
      roles: {
        system_catalog_explorer: { allow: { connections: ["*"], source_scope: "catalog_bound", tools: ["lucy_catalog"] } },
        system_usage_analyst: { allow: { connections: ["platform-telemetry"], tools: ["lucy_catalog"] } }
      },
      users: [{ id: "a", role: "system_usage_analyst", tokens: [] }]
    };
    const plan = planBuiltInIdRollback(v3);
    expect(plan.doc.builtin_id_schema_version).toBe(2);
    expect((plan.doc.roles as Record<string, unknown>).lucy_admin).toBeDefined();
    expect((plan.doc.roles as Record<string, unknown>).lucy_ops_reader).toBeDefined();
    expect((plan.doc.users as Array<{ role: string }>)[0].role).toBe("lucy_ops_reader");
  });
});

describe("REQ-0262 SC-06 — file migration, idempotency, conflict closure and rollback", () => {
  it("migrates access.yaml + ktx.yaml + telemetry dirs, backs up v2 and is idempotent", async () => {
    const root = await makeLegacyProject();
    const accessPath = path.join(root, "webui", "config", "access.yaml");
    const beforeBytes = await readFile(accessPath);

    const first = await migrateBuiltInIdsV2ToV3(root);
    expect(first.status).toBe("migrated");
    expect(first.permissionsVerified).toBe(true);
    expect(first.walSynced).toBe(false);
    expect(first.backupPath).toContain("access.yaml.v2.");
    expect(await readFile(first.backupLatestPath!, "utf8")).toBe(beforeBytes.toString("utf8"));
    expect(await readFile(path.join(root, "webui", "config", "access.yaml.v2.bak"), "utf8")).toBe(beforeBytes.toString("utf8"));

    const migrated = await readFile(accessPath, "utf8");
    expect(migrated).toContain("system_catalog_explorer:");
    expect(migrated).toContain("system_usage_analyst:");
    expect(migrated).toContain("template_config_operator:");
    expect(migrated).toContain("template_ops_observer:");
    expect(migrated).toContain("platform-telemetry");
    expect(migrated).toContain("builtin_id_schema_version: 3");
    expect(migrated).not.toMatch(/^lucy_admin:/m);
    expect(migrated).not.toContain("lucy-ops");
    const ktx = await readFile(path.join(root, "ktx.yaml"), "utf8");
    expect(ktx).toContain("platform-telemetry:");
    expect(ktx).not.toContain("  lucy-ops:");
    expect(await readdir(path.join(root, "semantic-layer"))).toEqual(expect.arrayContaining(["demo-mysql", "platform-telemetry"]));
    expect(await readdir(path.join(root, "semantic-layer"))).not.toContain("lucy-ops");
    expect(await readdir(path.join(root, "skills"))).toContain("platform-telemetry");
    expect(await readdir(path.join(root, "wiki"))).toContain("platform-telemetry");

    const second = await migrateBuiltInIdsV2ToV3(root);
    expect(second.status).toBe("noop");
    expect(await readFile(accessPath, "utf8")).toBe(migrated);
  });

  it("refuses conflicting legacy+canonical roles with zero file mutation", async () => {
    const conflictYaml = `roles:
  lucy_admin:
    allow:
      connections: ["*"]
      source_scope: catalog_bound
      tools: [lucy_catalog]
  system_catalog_explorer:
    allow:
      connections: ["*"]
      source_scope: catalog_bound
      tools: [lucy_query]
users:
  - id: admin_agent
    role: lucy_admin
    tokens: []
defaults: {}
`;
    const root = await makeLegacyProject({ accessYaml: conflictYaml });
    const accessPath = path.join(root, "webui", "config", "access.yaml");
    const ktxPath = path.join(root, "ktx.yaml");
    const beforeAccess = await readFile(accessPath);
    const beforeKtx = await readFile(ktxPath);
    await expect(migrateBuiltInIdsV2ToV3(root)).rejects.toMatchObject({ code: "BUILTIN_ID_CONFLICT" });
    expect(await readFile(accessPath)).toEqual(beforeAccess);
    expect(await readFile(ktxPath)).toEqual(beforeKtx);
    expect(await readdir(path.join(root, "semantic-layer"))).toContain("lucy-ops");
  });

  it("audited v3→v2 rollback restores IDs, connection and directories", async () => {
    const root = await makeLegacyProject();
    await migrateBuiltInIdsV2ToV3(root);
    const rolled = await rollbackBuiltInIdsV3ToV2(root);
    expect(rolled.status).toBe("rolled_back");
    expect(rolled.permissionsVerified).toBe(true);
    const access = await readFile(path.join(root, "webui", "config", "access.yaml"), "utf8");
    expect(access).toContain("lucy_admin:");
    expect(access).toContain("lucy_ops_reader:");
    expect(access).toContain("lucy_config:");
    expect(access).toContain("lucy_ops_probe_reader:");
    expect(access).toContain("lucy-ops");
    expect(access).toContain("builtin_id_schema_version: 2");
    expect(access).not.toContain("platform-telemetry");
    const ktx = await readFile(path.join(root, "ktx.yaml"), "utf8");
    expect(ktx).toContain("lucy-ops:");
    expect(await readdir(path.join(root, "semantic-layer"))).toContain("lucy-ops");
    expect(await readdir(path.join(root, "semantic-layer"))).not.toContain("platform-telemetry");
    expect((await rollbackBuiltInIdsV3ToV2(root)).status).toBe("noop");
  });
});

describe("REQ-0262 SC-06 — REQ-0171 WAL authority sync", () => {
  it("synchronously updates WAL rows/metadata and is idempotent + rollbackable", async () => {
    const root = await makeLegacyProject();
    const { openPrivateAccessWriter } = await import("../access-store/wal-location");
    const { importLegacyMigration } = await import("../access-store/wal-migration-import");
    const { readWalAccessDocument } = await import("../access-store/wal-document");
    const { canonicalAccessDocumentDigest } = await import("../access-store/wal-write-service");
    const { recordWalRuntimeAck } = await import("../access-store/wal-runtime-receipts");
    const { readWalMigrationStatus } = await import("../access-store/wal-migration-status");
    const sourceDigest = "a".repeat(64);
    const writer = await openPrivateAccessWriter(root);
    const imported = importLegacyMigration(writer, {
      sourceDigest,
      documentMetadata: { defaults: { deny_tools: [] }, builtin_id_schema_version: 2 },
      recoveryRequired: false,
      guards: [],
      roles: [
        { id: "lucy_admin", enabled: true, spec: { description: "全启用表", permission_model_version: 2, allow: { connections: ["*"], source_scope: "catalog_bound", tools: ["lucy_catalog", "lucy_query"] } } },
        { id: "lucy_ops_reader", enabled: true, spec: { description: "平台用量分析", allow: { connections: ["lucy-ops"], tableSelectors: [{ connection: "lucy-ops", schema: "main", names: ["ops_calls"], row_access: "all" }], tools: ["lucy_catalog", "lucy_query"] } } },
        { id: "lucy_config", enabled: true, spec: { description: "配置助手", allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"] }] } } },
        { id: "lucy_ops_probe_reader", enabled: true, spec: { description: "运维探针", allow: { ops: [{ tools: ["lucy_ops_runtime_status"], asset_kinds: ["governance"], instance_scope: "read_only" }] } } }
      ],
      agents: [
        { id: "admin_agent", enabled: true, bindings: { name: "Admin", role: "lucy_admin", ordinal: 0 } },
        { id: "ops_agent", enabled: true, bindings: { name: "Ops", role: "lucy_ops_reader", ordinal: 1 } }
      ],
      tokens: [
        { hash: "sha256:" + "a".repeat(64), agentId: "admin_agent", issuedAt: "2026-01-01", expiresAt: null, metadata: { label: "admin", ordinal: 0 } },
        { hash: "sha256:" + "b".repeat(64), agentId: "ops_agent", issuedAt: "2026-01-01", expiresAt: null, metadata: { label: "ops", ordinal: 0 } }
      ],
      rowPolicyTemplates: [],
      revokedTokens: [],
      deps: { catalogRev: 0, sourceMapVersion: "sources-test", enabledTablesDigest: "tables-test" }
    }, { capabilityDigest: "b".repeat(64), accessConfigDigest: "e".repeat(64) });
    expect(imported.status).toBe("imported");
    recordWalRuntimeAck(writer.db, { operationId: `migration-import-${sourceDigest}`, activePolicyRev: 1 });
    const digest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
    writer.db.prepare("UPDATE policy_revisions SET access_config_digest = ? WHERE policy_rev = 1").run(digest);
    writer.close();
    expect(await readWalMigrationStatus(root)).toBe("completed");

    const migrated = await migrateBuiltInIdsV2ToV3(root);
    expect(migrated.status).toBe("migrated");
    expect(migrated.walSynced).toBe(true);
    expect(migrated.walCheckpointPath).toContain("builtin-id-migration-v2-to-v3");

    const reader = await openPrivateAccessWriter(root);
    let doc: Record<string, unknown>;
    try {
      doc = readWalAccessDocument(reader.db) as Record<string, unknown>;
    } finally {
      reader.close();
    }
    expect(doc.builtin_id_schema_version).toBe(3);
    const roles = doc.roles as Record<string, unknown>;
    expect(Object.keys(roles).sort()).toEqual([
      "system_catalog_explorer",
      "system_usage_analyst",
      "template_config_operator",
      "template_ops_observer"
    ]);
    expect((doc.users as Array<{ role: string }>).map((u) => u.role)).toEqual(["system_catalog_explorer", "system_usage_analyst"]);
    expect(await readFile(path.join(root, "webui", "config", "access.yaml"), "utf8")).toContain("builtin_id_schema_version: 3");
    expect((await migrateBuiltInIdsV2ToV3(root)).status).toBe("noop");

    const rolled = await rollbackBuiltInIdsV3ToV2(root);
    expect(rolled.status).toBe("rolled_back");
    expect(rolled.walSynced).toBe(true);
    const reader2 = await openPrivateAccessWriter(root);
    try {
      const back = readWalAccessDocument(reader2.db) as Record<string, unknown>;
      expect(back.builtin_id_schema_version).toBe(2);
      expect(Object.keys(back.roles as object)).toContain("lucy_admin");
      expect((back.users as Array<{ role: string }>).map((u) => u.role)).toEqual(["lucy_admin", "lucy_ops_reader"]);
    } finally {
      reader2.close();
    }
  });
});

describe("REQ-0262 SC-05 — delete protection / templates / copy contract for both IDs", () => {
  it("delete protection and config-operator helpers accept legacy and canonical IDs", async () => {
    const templates = await import("../admin/role-templates");
    const clientAdmin = await import("../../src/lib/lucyAdminRole");
    const clientConfig = await import("../../src/lib/lucyConfigRole");
    for (const id of ["lucy_admin", "system_catalog_explorer"]) {
      expect(templates.isDeleteProtectedRole(id)).toBe(true);
      expect(clientAdmin.isDeleteProtectedRole(id)).toBe(true);
      expect(clientAdmin.isLucyAdminDataPlaneRole({ id, source_scope: "catalog_bound" })).toBe(true);
    }
    expect(templates.isDeleteProtectedRole("demo_readonly")).toBe(false);
    expect(templates.expandTemplate("system_catalog_explorer")?.allow?.connections).toEqual(["*"]);
    expect(templates.expandTemplate("system_usage_analyst")?.allow?.connections).toEqual(["platform-telemetry"]);
    for (const id of ["lucy_ops_reader", "system_usage_analyst"]) {
      expect(templates.ROLE_TEMPLATES[id]).toBeDefined();
      expect((await import("../ops-evidence/contract")).isOpsEvidenceRole({ id })).toBe(true);
      expect(clientConfig.isLucyConfigRoleId(id)).toBe(false);
    }
    for (const id of ["lucy_config", "template_config_operator"]) {
      expect(templates.expandTemplate(id)?.allow?.ops).toHaveLength(2);
      expect(clientConfig.isLucyConfigRoleId(id)).toBe(true);
    }
    expect(templates.ROLE_TEMPLATES.template_ops_observer?.allow?.ops).toHaveLength(5);
    const builtinIds = await import("../../src/lib/builtinIds");
    expect(builtinIds.isCatalogExplorerRoleId("system_catalog_explorer")).toBe(true);
    expect(builtinIds.isCatalogExplorerRoleId("lucy_admin")).toBe(true);
  });

  it("permission signature normalizes built-in ID renames", () => {
    const base: RoleResolutionResult = {
      ok: true,
      diagnostic: { declaredRoleIds: [], steps: [], contentRoot: ".", contentRootSource: "test", sourceMapVersion: "v" },
      permissions: {
        roleIds: ["lucy_admin"],
        tools: ["lucy_query"],
        tables: ["ops_calls"],
        connections: ["lucy-ops"],
        sources: [{ connectionId: "lucy-ops", schema: "main", sourceName: "ops_calls", table: "ops_calls" }],
        capabilities: [{ tool: "lucy_query", connectionId: "lucy-ops", schema: "main", sourceName: "ops_calls", physicalTable: "ops_calls", rowGrant: { kind: "all" } }],
        metaTools: [],
        opsTools: [],
        opsGrants: [],
        capabilityDigest: "cap",
        sourceMapVersion: "v",
        snapshotHash: "snap",
        rolesJson: {},
        resolvedJson: {},
        legacyAllow: false
      }
    };
    const renamed: RoleResolutionResult = {
      ...base,
      permissions: {
        ...base.permissions,
        roleIds: ["system_catalog_explorer"],
        connections: ["platform-telemetry"],
        sources: [{ connectionId: "platform-telemetry", schema: "main", sourceName: "ops_calls", table: "ops_calls" }],
        capabilities: [{ tool: "lucy_query", connectionId: "platform-telemetry", schema: "main", sourceName: "ops_calls", physicalTable: "ops_calls", rowGrant: { kind: "all" } }]
      }
    };
    expect(permissionEquivalenceSignature(base)).toBe(permissionEquivalenceSignature(renamed));
  });
});
