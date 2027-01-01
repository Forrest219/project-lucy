/**
 * REQ-0375 SC-06 — 起草指引（最终 tools/list）。
 *
 * 2026-12-31 第五次 Docker 复验（B-draft-tx）显示：同一双项草稿原题，Claude 以
 * `intent:"create"` + `materials` 取得双 ready；Codex 误用 `intent:"review"`
 * 搭配 `candidate`/`base_version`，连续得到 ORIGINAL_UNVERIFIED/MISSING_FIELD，
 * 最终自行出稿。本回归锁定最终 tools/list 中 `gov_config_prepare` 及其输入
 * schema、以及读工具实例描述，必须把新草稿（含业务规程、Eval）指引到
 * `intent=create` + `materials`，且明确 review 仅用于复核已有对象或已有候选。
 *
 * 仅使用本地合成夹具与既有 node_modules，不触达外部服务。
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Identity } from "../proxy/identity.js";
import {
  decorateToolsListWithReadDiscovery,
  filterAndAddAllowedTools,
  localToolsListPayload
} from "../proxy/mcp-proxy.js";
import { projectToolsListForProfile, type WireToolDef } from "../mcp/tool-profile.js";

function expectDraftGuidance(tool: WireToolDef | undefined, label: string): void {
  expect(tool, `${label}: 最终 tools/list 应列出 gov_config_prepare`).toBeTruthy();
  const description = String(tool?.description ?? "");
  // 既有冻结边界保持：只准备不提交、不要求点名 Skill、规程与评测仅草稿。
  expect(description, `${label}: 仍声明不提交`).toContain("不提交");
  expect(description, `${label}: 仍声明无需用户点名 Skill`).toMatch(/用户点名 Skill/);
  expect(description, `${label}: 规程和评测仅返回草稿`).toContain("规程和评测仅返回草稿");

  // 起草必须指引 create + materials，review 仅用于复核已有对象。
  expect(description, `${label}: 顶层描述必须指引 intent=create`).toContain("intent=create");
  expect(description, `${label}: 顶层描述必须指引 materials`).toContain("materials");
  expect(description, `${label}: 只读复核已有对象才用 intent=review`).toMatch(
    /只读复核已有对象[^。]*intent=review/
  );
  expect(description, `${label}: 明确不得用 review + candidate/base_version 起草`).toMatch(
    /不得用[^。]*review[^。]*candidate[^。]*base_version[^。]*起草/
  );

  const schema = (tool?.inputSchema ?? {}) as {
    properties?: Record<string, any>;
    required?: string[];
  };
  expect(Object.keys(schema.properties ?? {}).sort(), `${label}: schema 字段不增删`).toEqual([
    "base_version",
    "candidate",
    "intent",
    "materials",
    "targets"
  ]);
  expect(schema.required, `${label}: 必填字段不变`).toEqual(["intent", "targets"]);
  const props = schema.properties ?? {};
  expect(props.intent?.enum, `${label}: intent 枚举不变`).toEqual(["create", "update", "review"]);
  expect(String(props.intent?.description ?? ""), `${label}: intent.create 须指引起草`).toMatch(
    /create[^。]*起草/
  );
  expect(String(props.intent?.description ?? ""), `${label}: intent.review 须限定复核`).toMatch(
    /review[^。]*复核/
  );
  expect(
    String(props.materials?.description ?? ""),
    `${label}: materials 须指引 intent=create`
  ).toContain("intent=create");
  expect(
    String(props.candidate?.description ?? ""),
    `${label}: candidate 须提示起草改用 intent=create`
  ).toMatch(/intent=create/);
  expect(
    String(props.base_version?.description ?? ""),
    `${label}: base_version 须提示起草改用 intent=create`
  ).toMatch(/intent=create/);
}

function expectReadToolCreateHint(tool: WireToolDef | undefined, label: string): void {
  expect(tool, `${label}: 应列出 gov_source_semantic_get`).toBeTruthy();
  const description = String((tool as { description?: unknown } | undefined)?.description ?? "");
  expect(description, `${label}: 读后准备须指引起草 create`).toContain("intent=create");
  expect(description, `${label}: 读后准备须提及 materials`).toContain("materials");
  expect(description, `${label}: 读后准备须区分复核 review`).toContain("intent=review");
  expect(description, `${label}: 保留查看差异才预览的边界`).toContain("准备并预览差异");
}

describe("REQ-0375 SC-06 起草指引（上游合并后的最终 tools/list）", () => {
  it("canonical 与 legacy 的 gov_config_prepare 描述及 schema 均指引起草用 intent=create + materials", () => {
    const visible = new Set([
      "wiki_get",
      "gov_source_semantic_get",
      "gov_schema_manifest_apply",
      "gov_wiki_content_apply",
      "gov_config_prepare",
      "lucy_query"
    ]);
    const payload = {
      jsonrpc: "2.0",
      id: 7,
      result: {
        tools: [
          { name: "wiki_get", description: "wiki", inputSchema: { type: "object", properties: {} } },
          { name: "lucy_query", description: "query", inputSchema: { type: "object", properties: {} } }
        ]
      }
    };
    const merged = filterAndAddAllowedTools(payload, visible, 7, "interactive") as {
      result: { tools: WireToolDef[] };
    };
    for (const profile of ["canonical", "legacy"] as const) {
      const tools = projectToolsListForProfile(merged.result.tools, profile);
      expectDraftGuidance(
        tools.find((tool) => tool.name === "gov_config_prepare"),
        `upstream-merge/${profile}`
      );
    }
    const decorated = decorateToolsListWithReadDiscovery(merged.result.tools, "shop");
    expectReadToolCreateHint(
      decorated.find((tool) => tool.name === "gov_source_semantic_get"),
      "decorated/shop"
    );
  });
});

describe("REQ-0375 SC-06 起草指引（localToolsListPayload 最终列表）", () => {
  const ACCESS_YAML = `roles:
  b_config_read:
    allow:
      tools:
        - lucy_catalog
        - wiki_read
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - shop
        - tools:
            - gov_schema_manifest_apply
          asset_kinds:
            - semantic
          connections:
            - shop
        - tools:
            - gov_wiki_content_apply
          asset_kinds:
            - wiki
          wiki_keys:
            - sales/refund.md
users:
  - id: b_draft_agent
    name: B Draft Agent
    enabled: true
    roles:
      - b_config_read
    tokens: []
defaults:
  deny_tools: []
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

  let root = "";
  let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;

  beforeEach(async () => {
    previousRoot = process.env.KTX_PROJECT_ROOT;
    previousContentRoot = process.env.LUCY_CONTENT_ROOT;
    root = await mkdtemp(path.join(os.tmpdir(), "req0375-sc06-toolslist-"));
    await mkdir(path.join(root, "webui", "config"), { recursive: true });
    await mkdir(path.join(root, "semantic-layer", "shop", "_schema"), { recursive: true });
    await writeFile(
      path.join(root, "ktx.yaml"),
      [
        "connections:",
        "  shop:",
        "    driver: duckdb",
        "    schemas:",
        "      - sales",
        "    enabled_tables:",
        "      - sales.orders",
        ""
      ].join("\n"),
      "utf8"
    );
    await writeFile(
      path.join(root, "semantic-layer", "shop", "_schema", "sales.yaml"),
      [
        "tables:",
        "  sales.orders:",
        "    table: sales.orders",
        "    columns:",
        "      - name: order_id",
        "        type: integer",
        ""
      ].join("\n"),
      "utf8"
    );
    await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
    process.env.KTX_PROJECT_ROOT = root;
    process.env.LUCY_CONTENT_ROOT = ".";
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    if (root) await rm(root, { recursive: true, force: true }).catch(() => undefined);
    root = "";
  });

  it("B 身份在 canonical 与 legacy 的最终 tools/list 均含起草指引与读工具提示", async () => {
    const identity: Identity = {
      userId: "b_draft_agent",
      tokenLabel: "unit-test",
      tokenHashPrefix: "unit-test"
    };
    for (const [profile, requestId] of [
      ["canonical", 11],
      ["legacy", 12]
    ] as const) {
      const payload = (await localToolsListPayload(
        identity,
        requestId,
        null,
        undefined,
        profile
      )) as { result: { tools: WireToolDef[] } };
      expectDraftGuidance(
        payload.result.tools.find((tool) => tool.name === "gov_config_prepare"),
        `localToolsListPayload/${profile}`
      );
      expectReadToolCreateHint(
        payload.result.tools.find((tool) => tool.name === "gov_source_semantic_get"),
        `localToolsListPayload/${profile}`
      );
    }
  });
});
