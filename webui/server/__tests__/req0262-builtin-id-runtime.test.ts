import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity";
import { validateLucyConfigCopyCandidate } from "../admin/roles";
import { expandTemplate } from "../admin/role-templates";

const OPS_SCHEMA_YAML = `tables:
  ops_calls:
    table: ops_calls
`;
const DEMO_SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`;

const CANONICAL_ACCESS = `roles:
  system_catalog_explorer:
    description: 全启用表
    permission_model_version: 2
    allow:
      connections:
        - "*"
      source_scope: catalog_bound
      tools:
        - lucy_catalog
        - lucy_query
        - connection_list
  system_usage_analyst:
    description: 平台用量分析
    allow:
      connections:
        - platform-telemetry
      tableSelectors:
        - connection: platform-telemetry
          schema: main
          names:
            - ops_calls
          row_access: all
      tools:
        - lucy_catalog
        - lucy_query
        - connection_list
  demo_readonly:
    description: demo readonly
    allow:
      connections:
        - demo-mysql
      tableSelectors:
        - connection: demo-mysql
          schema: dataforai
          names:
            - superstore_orders
      tools:
        - lucy_catalog
        - lucy_query
        - connection_list
users:
  - id: admin_agent
    enabled: true
    role: system_catalog_explorer
    tokens: []
  - id: ops_agent
    enabled: true
    role: system_usage_analyst
    tokens: []
  - id: demo_agent
    enabled: true
    role: demo_readonly
    tokens: []
defaults:
  deny_tools: []
`;

const LEGACY_ROLE_ACCESS = CANONICAL_ACCESS
  .replace("system_catalog_explorer:", "lucy_admin:")
  .replace("system_usage_analyst:", "lucy_ops_reader:")
  .replace("role: system_catalog_explorer", "role: lucy_admin")
  .replace("role: system_usage_analyst", "role: lucy_ops_reader");

let projectRoot: string | undefined;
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
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true });
    projectRoot = undefined;
  }
});

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function makeProject(options: { connectionId: string; accessYaml: string }): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0262-runtime-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", options.connectionId, "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
  const auditDbPath = path.join(root, ".ktx-ui", "audit.sqlite");
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  demo-mysql:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
    schemas:
      - dataforai
  ${options.connectionId}:
    driver: sqlite
    readonly: true
    path: ${auditDbPath}
    database: ${auditDbPath}
    schemas:
      - main
    enabled_tables:
      - ops_calls
setup:
  database_connection_ids:
    - demo-mysql
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), options.accessYaml, "utf8");
  await writeFile(path.join(root, "semantic-layer", options.connectionId, "_schema", "main.yaml"), OPS_SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "demo-mysql", "_schema", "dataforai.yaml"), DEMO_SCHEMA_YAML, "utf8");
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  return root;
}

async function loadAcl() {
  vi.resetModules();
  const readiness = await import("../ops-evidence/readiness");
  const acl = await import("../proxy/acl");
  return { readiness, acl };
}

describe("REQ-0262 SC-05 / SC-07 — dual built-in role & telemetry connection IDs at runtime", () => {
  it("canonical system_catalog_explorer follows business connections but never gets platform-telemetry", async () => {
    projectRoot = await makeProject({ connectionId: "platform-telemetry", accessYaml: CANONICAL_ACCESS });
    const { readiness, acl } = await loadAcl();
    await readiness.writeOpsEvidenceDigestStamp(projectRoot);

    const resolved = await acl.effectivePermissions(identity("admin_agent"));
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.permissions.connections).toContain("demo-mysql");
    expect(resolved.permissions.connections).not.toContain("platform-telemetry");
    expect(resolved.permissions.sources.some((source) => source.connectionId === "platform-telemetry")).toBe(false);
    const catalog = await acl.lucyCatalog(identity("admin_agent"));
    expect(catalog.connections).not.toContain("platform-telemetry");
    await expect(
      acl.authorizeAndRewrite(identity("admin_agent"), "lucy_query", {
        connectionId: "platform-telemetry",
        measures: ["ops_calls.call_count"]
      })
    ).resolves.toMatchObject({ allowed: false });
  });

  it("canonical system_usage_analyst queries platform-telemetry while business agent is denied", async () => {
    projectRoot = await makeProject({ connectionId: "platform-telemetry", accessYaml: CANONICAL_ACCESS });
    const { readiness, acl } = await loadAcl();
    await readiness.writeOpsEvidenceDigestStamp(projectRoot);

    const opsCatalog = await acl.lucyCatalog(identity("ops_agent"));
    expect(opsCatalog.connections).toContain("platform-telemetry");
    expect(opsCatalog.sources.some((source) => source.connectionId === "platform-telemetry" && source.sourceName === "ops_calls")).toBe(true);
    await expect(
      acl.authorizeAndRewrite(identity("ops_agent"), "lucy_query", {
        connectionId: "platform-telemetry",
        measures: ["ops_calls.call_count"]
      })
    ).resolves.toEqual({ allowed: true });

    const demoCatalog = await acl.lucyCatalog(identity("demo_agent"));
    expect(demoCatalog.connections).not.toContain("platform-telemetry");
    await expect(
      acl.authorizeAndRewrite(identity("demo_agent"), "lucy_query", {
        connectionId: "platform-telemetry",
        measures: ["ops_calls.call_count"]
      })
    ).resolves.toEqual({ allowed: false, reason: "unknown_or_forbidden_connection:platform-telemetry" });
  });

  it("legacy role/connection IDs remain equivalent during the compatibility window", async () => {
    projectRoot = await makeProject({ connectionId: "lucy-ops", accessYaml: LEGACY_ROLE_ACCESS });
    const { readiness, acl } = await loadAcl();
    await readiness.writeOpsEvidenceDigestStamp(projectRoot);

    const opsCatalog = await acl.lucyCatalog(identity("ops_agent"));
    expect(opsCatalog.connections).toContain("lucy-ops");
    await expect(
      acl.authorizeAndRewrite(identity("ops_agent"), "lucy_query", {
        connectionId: "lucy-ops",
        measures: ["ops_calls.call_count"]
      })
    ).resolves.toEqual({ allowed: true });
    const admin = await acl.effectivePermissions(identity("admin_agent"));
    expect(admin.ok).toBe(true);
    if (admin.ok) expect(admin.permissions.connections).not.toContain("lucy-ops");
  });

  it("runtime tolerates mixed spelling (canonical role + legacy connection) without migration", async () => {
    projectRoot = await makeProject({ connectionId: "lucy-ops", accessYaml: CANONICAL_ACCESS });
    const { readiness, acl } = await loadAcl();
    await readiness.writeOpsEvidenceDigestStamp(projectRoot);
    const opsCatalog = await acl.lucyCatalog(identity("ops_agent"));
    expect(opsCatalog.connections).toContain("lucy-ops");
    await expect(
      acl.authorizeAndRewrite(identity("ops_agent"), "lucy_query", {
        connectionId: "lucy-ops",
        measures: ["ops_calls.call_count"]
      })
    ).resolves.toEqual({ allowed: true });
    const admin = await acl.effectivePermissions(identity("admin_agent"));
    expect(admin.ok).toBe(true);
    if (admin.ok) expect(admin.permissions.connections).not.toContain("lucy-ops");
  });

  it("template_config_operator fixed allow.ops copy contract is unchanged for both spellings", () => {
    const present = new Set(["demo-mysql"]);
    for (const sourceId of ["lucy_config", "template_config_operator"]) {
      const source = expandTemplate(sourceId)!;
      const candidate = {
        description: "copy",
        permission_model_version: 2 as const,
        allow: {
          ops: [
            { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo-mysql"] },
            { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["demo-mysql"] }
          ]
        }
      };
      expect(validateLucyConfigCopyCandidate(candidate, source, present)).toMatchObject({ ok: true });
      const invalid = {
        ...candidate,
        allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo-mysql"] }] }
      };
      expect(validateLucyConfigCopyCandidate(invalid, source, present)).toMatchObject({ ok: false });
    }
  });
});
