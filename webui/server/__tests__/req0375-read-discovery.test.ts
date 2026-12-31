/**
 * REQ-0375 B 零搬运入口 — `gov_source_semantic_get` 实例级描述提示。
 *
 * 仅从身份有效授权快照推导唯一显式可读连接；多连接、通配、工具不可见或
 * 域不匹配一律无提示；不修改入参缓存，避免污染其它会话。
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity.js";
import type { EffectivePermissions } from "../proxy/acl.js";
import type { WireToolDef } from "../mcp/tool-profile.js";
import { normalizeOpsGrant, type OpsGrant } from "../ops/ops-grants.js";

const READ_TOOL = "gov_source_semantic_get";

function grant(raw: Record<string, unknown>): OpsGrant {
  const normalized = normalizeOpsGrant(raw);
  if (!normalized.ok) throw new Error(`fixture grant invalid: ${normalized.reason}`);
  return normalized.value;
}

function semanticGrant(connections: string[], extra: Record<string, unknown> = {}): OpsGrant {
  return grant({
    tools: [READ_TOOL],
    asset_kinds: ["semantic"],
    connections,
    ...extra
  });
}

function permissions(opsGrants: OpsGrant[], opsTools: string[] = [READ_TOOL]): EffectivePermissions {
  return { opsGrants, opsTools } as unknown as EffectivePermissions;
}

function toolsFixture(): WireToolDef[] {
  return [
    { name: READ_TOOL, description: "只读查看授权连接下单表语义资产：list / detail / history / diff", inputSchema: { type: "object" } },
    { name: "gov_config_prepare", description: "准备入口，不提交", inputSchema: { type: "object" } }
  ];
}

describe("REQ-0375 B 读工具实例描述发现提示", () => {
  it("唯一显式连接且工具可见：只在该读工具描述追加提示，入参不被修改", async () => {
    const { resolveReadDiscoveryConnection, decorateToolsListWithReadDiscovery } = await import("../proxy/mcp-proxy.js");
    const perms = permissions([semanticGrant(["shop"])]);
    const visible = new Set([READ_TOOL, "gov_config_prepare"]);
    expect(resolveReadDiscoveryConnection(perms, visible)).toBe("shop");

    const base = toolsFixture();
    const originalRead = base[0]!;
    const originalPrepare = base[1]!;
    const decorated = decorateToolsListWithReadDiscovery(base, "shop");

    expect(decorated).not.toBe(base);
    expect(decorated[0]).not.toBe(originalRead);
    expect(decorated[1]).toBe(originalPrepare);
    expect(originalRead.description).toBe("只读查看授权连接下单表语义资产：list / detail / history / diff");
    expect(decorated[0]!.description).toContain('connection_id="shop"');
    expect(decorated[0]!.description).toContain("view=list");
    expect(decorated[0]!.description).toContain("view=detail");
    expect(decorated[0]!.description).toContain("准备并预览差异");
    expect(decorated[0]!.description).toContain("还需调用 gov_config_prepare");
    expect(decorateToolsListWithReadDiscovery([originalRead], "shop")[0]!.description)
      .not.toContain("gov_config_prepare");
    expect(decorated[1]!.description).toBe(originalPrepare.description);

    // 另一会话无连接提示时，同一基础工具对象保持原样（无缓存污染）。
    const otherSession = decorateToolsListWithReadDiscovery(base, null);
    expect(otherSession).not.toBe(base);
    expect(otherSession[0]!.description).toBe(originalRead.description);
    expect(otherSession[1]).toBe(originalPrepare);
  });

  it("多连接、多 grant、通配均不提示", async () => {
    const { resolveReadDiscoveryConnection } = await import("../proxy/mcp-proxy.js");
    const visible = new Set([READ_TOOL]);
    expect(resolveReadDiscoveryConnection(permissions([semanticGrant(["shop", "other"])]), visible)).toBeNull();
    expect(resolveReadDiscoveryConnection(permissions([semanticGrant(["bad id"])]), visible)).toBeNull();
    expect(
      resolveReadDiscoveryConnection(
        permissions([semanticGrant(["shop"]), semanticGrant(["other"])]),
        visible
      )
    ).toBeNull();
    expect(resolveReadDiscoveryConnection(permissions([semanticGrant(["*"])]), visible)).toBeNull();
    expect(resolveReadDiscoveryConnection(permissions([semanticGrant(["shop*"])]), visible)).toBeNull();
  });

  it("工具不可见、授权快照缺失、工具名或域不匹配均不提示", async () => {
    const { resolveReadDiscoveryConnection } = await import("../proxy/mcp-proxy.js");
    const perms = permissions([semanticGrant(["shop"])]);
    expect(resolveReadDiscoveryConnection(perms, new Set(["gov_config_prepare"]))).toBeNull();
    expect(resolveReadDiscoveryConnection(null, new Set([READ_TOOL]))).toBeNull();
    expect(resolveReadDiscoveryConnection(undefined, new Set([READ_TOOL]))).toBeNull();
    expect(resolveReadDiscoveryConnection(permissions([], []), new Set([READ_TOOL]))).toBeNull();
    expect(
      resolveReadDiscoveryConnection(
        permissions([
          grant({ tools: [READ_TOOL], asset_kinds: ["governance"], connections: ["shop"] })
        ]),
        new Set([READ_TOOL])
      )
    ).toBeNull();
    expect(
      resolveReadDiscoveryConnection(
        permissions([
          grant({ tools: ["gov_config_prepare"], asset_kinds: ["semantic"], connections: ["shop"] })
        ]),
        new Set([READ_TOOL])
      )
    ).toBeNull();
  });
});

describe("REQ-0375 B 真实授权快照派生", () => {
  let projectRoot: string;
  let previousRoot: string | undefined;

  const ACCESS_YAML = `roles:
  semantic_reader:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - shop
  multi_connection:
    allow:
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - shop
            - other
users:
  - id: semantic_reader
    enabled: true
    roles: [semantic_reader]
  - id: multi_connection
    enabled: true
    roles: [multi_connection]
defaults:
  deny_tools: []
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

  beforeEach(async () => {
    previousRoot = process.env.KTX_PROJECT_ROOT;
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "req0375-read-discovery-"));
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "shop", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  shop:
    driver: postgres
    schemas:
      - s1
  other:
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

  function identity(userId: string): Identity {
    return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
  }

  it("单一已配置连接派生提示，多连接不提示", async () => {
    vi.resetModules();
    const acl = await import("../proxy/acl.js");
    const proxy = await import("../proxy/mcp-proxy.js");

    const single = await acl.effectivePermissions(identity("semantic_reader"));
    expect(single.ok).toBe(true);
    if (!single.ok) return;
    const singleVisible = new Set(await acl.allowedToolNames(identity("semantic_reader")));
    expect(singleVisible.has(READ_TOOL)).toBe(true);
    expect(proxy.resolveReadDiscoveryConnection(single.permissions, singleVisible)).toBe("shop");

    const multi = await acl.effectivePermissions(identity("multi_connection"));
    expect(multi.ok).toBe(true);
    if (!multi.ok) return;
    const multiVisible = new Set(await acl.allowedToolNames(identity("multi_connection")));
    expect(multiVisible.has(READ_TOOL)).toBe(true);
    expect(proxy.resolveReadDiscoveryConnection(multi.permissions, multiVisible)).toBeNull();
  });
});
