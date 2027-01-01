/**
 * REQ-0389 SC-04 — 混合角色（合法已授工具 + 历史未分类工具）ACL 编译边界回归。
 *
 * SC-04 实测原版行为：角色 `allow.tools` 同时含合法已授工具与历史未分类工具
 * `unknown_custom_x` 时，`compileRole` 整角色失败，导致原凭据的合法 `lucy_query`
 * 调用也被 403（`role_resolution_failed:*`）。本条要求：
 *   - 混合角色中历史未分类工具在编译期被跳过（永不进入有效授权面），合法已授
 *     工具照常可用；纯 MCP 调用 `unknown_custom_x` 仍被 `tool_unclassified:*` 拒绝；
 *   - 只含未知工具的角色、未知角色、绝对禁止、通配、控制面混入、已分类但不在
 *     策略已知列表、无效声明与旧直配回退边界均保持原整角色拒绝；
 *   - 显式权限边界（未授权表、未授权工具、绝对禁止工具）不放宽。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity";
import { resolveToolOrAlias } from "../mcp/tool-registry";

const ACCESS_YAML = `roles:
  legacy_mixed:
    description: 混合角色（合法已授工具 + 历史未分类工具）
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
        - unknown_custom_x
  only_unknown:
    description: 仅含历史未分类工具的角色
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - unknown_custom_x
  absolute_deny_mix:
    description: 合法工具混入绝对禁止工具
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
        - sql_execution
  wildcard_tools:
    description: 通配工具授权
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools: ["*"]
  control_plane_mix:
    description: 控制面工具混入 allow.tools
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
        - lucy_ops_concept_list
  classified_not_known:
    description: 已分类但不在策略已知列表的工具（注册表旧别名，未进入 acl knownTools）
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
        - ops_role_apply
  unknown_plus_ops:
    description: 历史未分类工具 + 控制面授权（无合法数据工具）
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - unknown_custom_x
      ops:
        - tools:
            - gov_semantic_publish
          asset_kinds:
            - semantic
            - publish
          connections:
            - warehouse
  pure_ops:
    description: 纯控制面角色（无 allow.tools）
    permission_model_version: 2
    allow:
      ops:
        - tools:
            - gov_semantic_publish
          asset_kinds:
            - semantic
            - publish
          connections:
            - warehouse
  invalid_no_allow:
    description: 缺少 allow 的无效声明
  invalid_empty_allow:
    description: 空授权声明
    allow:
      connections:
        - warehouse
  invalid_model_version:
    description: 非法 permission_model_version
    permission_model_version: 99
    allow:
      connections:
        - warehouse
      tools:
        - lucy_query
users:
  - id: mixed_agent
    name: Mixed Agent
    enabled: true
    role: legacy_mixed
    tokens: []
  - id: only_unknown_agent
    name: Only Unknown Agent
    enabled: true
    role: only_unknown
    tokens: []
  - id: missing_role_agent
    name: Missing Role Agent
    enabled: true
    role: missing_role
    tokens: []
  - id: absolute_deny_agent
    name: Absolute Deny Agent
    enabled: true
    role: absolute_deny_mix
    tokens: []
  - id: wildcard_agent
    name: Wildcard Agent
    enabled: true
    role: wildcard_tools
    tokens: []
  - id: control_plane_mix_agent
    name: Control Plane Mix Agent
    enabled: true
    role: control_plane_mix
    tokens: []
  - id: classified_not_known_agent
    name: Classified Not Known Agent
    enabled: true
    role: classified_not_known
    tokens: []
  - id: unknown_plus_ops_agent
    name: Unknown Plus Ops Agent
    enabled: true
    role: unknown_plus_ops
    tokens: []
  - id: pure_ops_agent
    name: Pure Ops Agent
    enabled: true
    role: pure_ops
    tokens: []
  - id: invalid_no_allow_agent
    name: Invalid No Allow Agent
    enabled: true
    role: invalid_no_allow
    tokens: []
  - id: invalid_empty_allow_agent
    name: Invalid Empty Allow Agent
    enabled: true
    role: invalid_empty_allow
    tokens: []
  - id: invalid_model_version_agent
    name: Invalid Model Version Agent
    enabled: true
    role: invalid_model_version
    tokens: []
  - id: legacy_fallback_wildcard_agent
    name: Legacy Fallback Wildcard Agent
    enabled: true
    role: wildcard_tools
    tokens: []
    allow:
      connections:
        - warehouse
      tables:
        - fin.fin_ledger
      tools:
        - lucy_query
  - id: legacy_fallback_only_unknown_agent
    name: Legacy Fallback Only Unknown Agent
    enabled: true
    role: only_unknown
    tokens: []
    allow:
      connections:
        - warehouse
      tables:
        - fin.fin_ledger
      tools:
        - lucy_query
  - id: legacy_fallback_missing_role_agent
    name: Legacy Fallback Missing Role Agent
    enabled: true
    role: missing_role
    tokens: []
    allow:
      connections:
        - warehouse
      tables:
        - fin.fin_ledger
      tools:
        - lucy_query
  - id: pure_legacy_agent
    name: Pure Legacy Agent
    enabled: true
    tokens: []
    allow:
      connections:
        - warehouse
      tables:
        - fin.fin_ledger
      tools:
        - lucy_query
defaults:
  deny_tools: []
`;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
      - fin.fin_budget
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
  fin_budget:
    table: fin.fin_budget
`;

const LEDGER_QUERY = { connectionId: "warehouse", measures: ["fin_ledger.amount"] };

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-req0389-mixed-acl-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  return root;
}

async function loadAcl() {
  vi.resetModules();
  return import("../proxy/acl");
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0389 SC-04 混合角色 ACL 编译边界", () => {
  it("混合角色：合法已授工具可用，历史未分类工具仍拒绝且不出现在 tools/list", async () => {
    const { allowedToolNames, check } = await loadAcl();

    await expect(check(identity("mixed_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: true });

    // 历史未分类工具无论无参还是带合法数据面参数都保持 tool_unclassified 拒绝。
    await expect(check(identity("mixed_agent"), "unknown_custom_x", {}))
      .resolves.toEqual({ allowed: false, reason: "tool_unclassified:unknown_custom_x" });
    await expect(check(identity("mixed_agent"), "unknown_custom_x", {
      connectionId: "warehouse",
      sourceName: "fin_ledger"
    })).resolves.toEqual({ allowed: false, reason: "tool_unclassified:unknown_custom_x" });

    const visible = await allowedToolNames(identity("mixed_agent"));
    expect(visible).toContain("lucy_query");
    expect(visible).not.toContain("unknown_custom_x");
  });

  it("历史未分类工具登记在 defaults.known_tools 时，混合角色仍保持合法工具可用、未知工具拒绝", async () => {
    const withKnown = ACCESS_YAML.replace(
      "defaults:\n  deny_tools: []",
      "defaults:\n  deny_tools: []\n  known_tools:\n    - unknown_custom_x"
    );
    expect(withKnown).not.toBe(ACCESS_YAML);
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), withKnown, "utf8");
    const { check } = await loadAcl();

    await expect(check(identity("mixed_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: true });
    await expect(check(identity("mixed_agent"), "unknown_custom_x", {}))
      .resolves.toEqual({ allowed: false, reason: "tool_unclassified:unknown_custom_x" });
  });

  it("混合角色的显式权限边界不放宽：未授权表、未授权工具与绝对禁止工具仍拒绝", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("mixed_agent"), "lucy_query", {
      connectionId: "warehouse",
      measures: ["fin_budget.amount"]
    })).resolves.toEqual({ allowed: false, reason: "table_forbidden:fin.fin_budget" });

    await expect(check(identity("mixed_agent"), "lucy_read_source", {
      connectionId: "warehouse",
      sourceName: "fin_ledger"
    })).resolves.toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });

    await expect(check(identity("mixed_agent"), "sql_execution", {
      connectionId: "warehouse",
      query: "select * from fin.fin_ledger limit 1"
    })).resolves.toEqual({ allowed: false, reason: "tool_absolute_deny:sql_execution" });
  });

  it("只含未知工具的角色保持整角色拒绝", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("only_unknown_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:only_unknown" });
    await expect(check(identity("only_unknown_agent"), "unknown_custom_x", {}))
      .resolves.toEqual({ allowed: false, reason: "tool_unclassified:unknown_custom_x" });
  });

  it("未知角色引用保持整角色拒绝", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("missing_role_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:missing_role" });
  });

  it("绝对禁止工具混入保持整角色拒绝", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("absolute_deny_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({
        allowed: false,
        reason: "role_resolution_failed:absolute_deny_mix:tool_absolute_deny:sql_execution"
      });
  });

  it("通配工具授权保持整角色拒绝", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("wildcard_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:wildcard_tools" });
  });

  it("控制面工具混入 allow.tools 保持整角色拒绝", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("control_plane_mix_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({
        allowed: false,
        reason: "role_resolution_failed:control_plane_mix:control_plane_tool_in_allow_tools"
      });
  });

  it("已分类但不在策略已知列表的工具保持整角色拒绝", async () => {
    // `ops_role_apply` 是 TOOL_REGISTRY 中 gov_role_apply 的 legacy 别名（已分类为
    // ControlPlane），但从未进入 acl 的 DEFAULT_KNOWN_TOOLS / 策略 knownTools。
    // 它不属于「历史未分类工具」，不能借 SC-04 的容忍通道被跳过。
    expect(resolveToolOrAlias("ops_role_apply")?.entry.toolClass).toBe("ControlPlane");
    const { check } = await loadAcl();

    const decision = await check(identity("classified_not_known_agent"), "lucy_query", LEDGER_QUERY);
    expect(decision).toMatchObject({ allowed: false });
    expect(decision.reason).toMatch(/^role_resolution_failed:classified_not_known(?::|$)/);
  });

  it("未知工具与控制面授权混合且无合法数据工具时保持整角色拒绝", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("unknown_plus_ops_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:unknown_plus_ops" });
  });

  it("无 allow.tools 的纯控制面角色保持合法", async () => {
    const { allowedToolNames } = await loadAcl();

    await expect(allowedToolNames(identity("pure_ops_agent")))
      .resolves.toContain("ops_semantic_publish");
  });

  it("无效角色声明保持整角色拒绝", async () => {
    const { check } = await loadAcl();

    for (const [agent, reason] of [
      ["invalid_no_allow_agent", "role_resolution_failed:invalid_no_allow"],
      ["invalid_empty_allow_agent", "role_resolution_failed:invalid_empty_allow"],
      ["invalid_model_version_agent", "role_resolution_failed:invalid_model_version:invalid_permission_model_version"]
    ] as const) {
      await expect(check(identity(agent), "lucy_query", LEDGER_QUERY))
        .resolves.toEqual({ allowed: false, reason });
    }
  });

  it("无效正式角色不回退旧直配 allow；合法旧直配本身仍可用", async () => {
    const { check } = await loadAcl();

    await expect(check(identity("pure_legacy_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: true });
    await expect(check(identity("legacy_fallback_wildcard_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:wildcard_tools" });
    await expect(check(identity("legacy_fallback_only_unknown_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:only_unknown" });
    await expect(check(identity("legacy_fallback_missing_role_agent"), "lucy_query", LEDGER_QUERY))
      .resolves.toEqual({ allowed: false, reason: "role_resolution_failed:missing_role" });
  });
});
