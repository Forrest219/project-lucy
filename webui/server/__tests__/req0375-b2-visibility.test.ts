/**
 * REQ-0375 B2 — `gov_config_prepare` 派生可见性、调用级门禁与注册表语义。
 *
 * 覆盖：
 * - 由有效原配置 grant 派生（连接表范围 / 语义导入 / Manifest 追加 / 语义只读 /
 *   Wiki 正文精确目标）并在 `allowedToolNames` 与 `check` 同时生效；
 * - 直接列 `gov_config_prepare` / 无有效配置授权 / 数据面 / 业务 Skill 通道不派生；
 * - 无已配置连接、只读范围、Wiki 缺精确目标范围 fail-closed；
 * - 原工具可见性与授权不变；
 * - 管理员目录 / 角色编辑器工具名集合不包含派生工具。
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity.js";

const ACCESS_YAML = `roles:
  config_tables:
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - conn_a
  config_source_import:
    allow:
      ops:
        - tools:
            - lucy_ops_source_import
          asset_kinds:
            - semantic
          connections:
            - conn_a
  config_manifest:
    allow:
      ops:
        - tools:
            - gov_schema_manifest_apply
          asset_kinds:
            - semantic
          connections:
            - conn_a
  config_wiki:
    allow:
      ops:
        - tools:
            - gov_wiki_content_apply
          asset_kinds:
            - wiki
          wiki_keys:
            - sales/refund.md
  config_semantic_get:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - conn_a
  direct_prepare:
    allow:
      ops:
        - tools:
            - gov_config_prepare
          asset_kinds:
            - governance
          connections:
            - conn_a
  unconfigured_conn:
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - conn_never_configured
  readonly_tables:
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - conn_a
          instance_scope: read_only
  wiki_no_scope:
    allow:
      ops:
        - tools:
            - gov_wiki_content_apply
          asset_kinds:
            - wiki
  catalog_only:
    allow:
      tools:
        - lucy_catalog
  skill_only:
    allow:
      tools:
        - lucy_skill_search
        - lucy_skill_read
users:
  - id: config_tables
    enabled: true
    roles: [config_tables]
  - id: config_source_import
    enabled: true
    roles: [config_source_import]
  - id: config_manifest
    enabled: true
    roles: [config_manifest]
  - id: config_wiki
    enabled: true
    roles: [config_wiki]
  - id: config_semantic_get
    enabled: true
    roles: [config_semantic_get]
  - id: direct_prepare
    enabled: true
    roles: [direct_prepare]
  - id: unconfigured_conn
    enabled: true
    roles: [unconfigured_conn]
  - id: readonly_tables
    enabled: true
    roles: [readonly_tables]
  - id: wiki_no_scope
    enabled: true
    roles: [wiki_no_scope]
  - id: catalog_only
    enabled: true
    roles: [catalog_only]
  - id: skill_only
    enabled: true
    roles: [skill_only]
defaults:
  deny_tools: []
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

const POSITIVE_USERS = [
  "config_tables",
  "config_source_import",
  "config_manifest",
  "config_wiki",
  "config_semantic_get"
] as const;
const NEGATIVE_USERS = [
  "direct_prepare",
  "unconfigured_conn",
  "readonly_tables",
  "wiki_no_scope",
  "catalog_only",
  "skill_only"
] as const;

let projectRoot: string;
let previousRoot: string | undefined;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function loadAcl() {
  vi.resetModules();
  return import("../proxy/acl.js");
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-req0375-b2-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), {
    recursive: true
  });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    `connections:
  conn_a:
    driver: postgres
    schemas:
      - s1
`,
    "utf8"
  );
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0375 B2 gov_config_prepare 派生可见性与调用级门禁", () => {
  it.each(POSITIVE_USERS)("有效原配置授权派生可见且可调用：%s", async (userId) => {
    const { allowedToolNames, check } = await loadAcl();
    const visible = await allowedToolNames(identity(userId));
    expect(visible).toContain("gov_config_prepare");
    await expect(check(identity(userId), "gov_config_prepare", {})).resolves.toEqual({
      allowed: true
    });
  });

  it.each(NEGATIVE_USERS)("无有效原配置授权不派生、调用被拒：%s", async (userId) => {
    const { allowedToolNames, check } = await loadAcl();
    const visible = await allowedToolNames(identity(userId));
    expect(visible).not.toContain("gov_config_prepare");
    await expect(check(identity(userId), "gov_config_prepare", {})).resolves.toEqual({
      allowed: false,
      reason: "ops_not_granted:gov_config_prepare"
    });
  });

  it("直接列名 gov_config_prepare 不产生任何授权", async () => {
    const { resolveEffectivePermissionsForAdmin } = await loadAcl();
    const result = await resolveEffectivePermissionsForAdmin("direct_prepare");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.permissions.opsTools).toEqual([]);
  });

  it("原工具可见性与调用授权保持不变", async () => {
    const { allowedToolNames, check } = await loadAcl();

    const tables = await allowedToolNames(identity("config_tables"));
    expect(tables).toContain("lucy_ops_connection_tables");
    await expect(
      check(identity("config_tables"), "lucy_ops_connection_tables", {
        connectionId: "conn_a"
      })
    ).resolves.toEqual({ allowed: true });

    const sourceImport = await allowedToolNames(identity("config_source_import"));
    expect(sourceImport).toContain("lucy_ops_source_import");
    expect(sourceImport).not.toContain("gov_connection_tables_apply");

    const manifest = await allowedToolNames(identity("config_manifest"));
    expect(manifest).toContain("gov_schema_manifest_apply");

    const wiki = await allowedToolNames(identity("config_wiki"));
    expect(wiki).toContain("gov_wiki_content_apply");

    const read = await allowedToolNames(identity("config_semantic_get"));
    expect(read).toContain("gov_source_semantic_get");
  });
});

describe("REQ-0375 B2 派生谓词单一实现", () => {
  it("有已配置连接才成立；直接列名/只读范围/Wiki 无目标范围均不成立", async () => {
    const { normalizeOpsGrant, hasConfigPrepareSurface } = await import(
      "../ops/ops-grants.js"
    );
    const grant = (raw: Record<string, unknown>) => {
      const normalized = normalizeOpsGrant(raw);
      expect(normalized.ok).toBe(true);
      if (!normalized.ok) throw new Error("fixture grant invalid");
      return normalized.value;
    };

    const tables = grant({
      tools: ["lucy_ops_connection_tables"],
      asset_kinds: ["governance"],
      connections: ["conn_a"]
    });
    expect(hasConfigPrepareSurface([tables], ["conn_a"])).toBe(true);
    expect(hasConfigPrepareSurface([tables], ["conn_b"])).toBe(false);
    expect(hasConfigPrepareSurface([tables], [])).toBe(false);

    const direct = grant({
      tools: ["gov_config_prepare"],
      asset_kinds: ["governance"],
      connections: ["conn_a"]
    });
    expect(hasConfigPrepareSurface([direct], ["conn_a"])).toBe(false);

    const readOnlyTables = grant({
      tools: ["lucy_ops_connection_tables"],
      asset_kinds: ["governance"],
      connections: ["conn_a"],
      instance_scope: "read_only"
    });
    expect(hasConfigPrepareSurface([readOnlyTables], ["conn_a"])).toBe(false);

    const wikiNoScope = grant({
      tools: ["gov_wiki_content_apply"],
      asset_kinds: ["wiki"]
    });
    expect(hasConfigPrepareSurface([wikiNoScope], [])).toBe(false);

    const wikiPrefix = grant({
      tools: ["gov_wiki_content_apply"],
      asset_kinds: ["wiki"],
      wiki_path_prefixes: ["sales"]
    });
    expect(hasConfigPrepareSurface([wikiPrefix], [])).toBe(true);

    const semanticGet = grant({
      tools: ["gov_source_semantic_get"],
      asset_kinds: ["semantic"],
      connections: ["conn_a"]
    });
    expect(hasConfigPrepareSurface([semanticGet], ["conn_a"])).toBe(true);
  });

  it("控制面登记表：derived 标记、不可直接授予名称集合、分类可识别", async () => {
    const { getOpsToolSpec, isControlPlaneTool, CONTROL_PLANE_TOOL_NAMES, DERIVED_CONTROL_PLANE_TOOL_NAMES } =
      await import("../ops/control-plane.js");
    const spec = getOpsToolSpec("gov_config_prepare");
    expect(spec).toBeDefined();
    expect(spec).toMatchObject({
      name: "gov_config_prepare",
      write: false,
      connectionScoped: false,
      derived: true
    });
    expect(isControlPlaneTool("gov_config_prepare")).toBe(true);
    expect(CONTROL_PLANE_TOOL_NAMES).not.toContain("gov_config_prepare");
    expect(DERIVED_CONTROL_PLANE_TOOL_NAMES).toEqual(["gov_config_prepare"]);
  });
});
