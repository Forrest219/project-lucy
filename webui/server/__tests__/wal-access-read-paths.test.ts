/**
 * REQ-0171/0172 — WAL 权威下的只读 Admin 剖面：访问关系图＋授权摘要。
 *
 * 路由级集成测试（真实 Fastify app＋`app.inject`，无 listen）：
 *  - `snapshotSource` 由夹具内存「WAL 投影」供货（模拟同一份
 *    `AccessDataPlaneReader` 的已验证冷读）；盘上 access.yaml **刻意陈旧**，
 *    任何 YAML 回读都会立刻暴露为错误身份或缺失的授权；
 *  - 访问关系图：一次请求一份快照，同一份快照决定缓存键身份与构图授权面；
 *    WAL 修订推进 → 键身份变 → 缓存失效 → 响应数据更新；
 *  - 权威不可用 → 安全降级（`unavailable`），不捏造授权，也不把降级态进缓存；
 *  - 授权摘要：已提交读取与草稿预览叠加都只消费注入快照，绝不回落 YAML。
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { stringifySafe } from "../yaml-safe.js";
import type { YamlAccessConfig } from "../admin/access-config.js";
import {
  makeWALAccessSnapshot,
  unavailableWALAccessSnapshot,
  type AccessSnapshot
} from "../admin/permission-display.js";
import { contentVersionOf } from "../admin/snapshot-identity.js";
import { registerAccessMapRoutes } from "../admin/routes/access-map.js";
import { registerAuthorizationSummaryRoutes } from "../admin/routes/authorization-summary.js";
import { invalidateAccessConfigCache, parseAccessConfigText } from "../proxy/identity.js";
import { invalidateContentPathsCache } from "../paths.js";
import { commitSplitReadOnlyPolicy, resetEffectivePolicyForTests } from "../proxy/acl.js";

// 访问面（审计库）不属于本剖面：空库 stub 即可，授权面由 WAL 快照独供。
vi.mock("../admin/audit.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../admin/audit.js")>();
  return { ...actual, getAuditDb: vi.fn(async () => createEmptyAuditDbStub()) };
});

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
    columns:
      - name: id
        type: number
  fin_budget:
    table: fin.fin_budget
    columns:
      - name: id
        type: number
`;

/** 内存 WAL 投影：analyst 精确授予 names 内的表。 */
function walDocument(tables: string[]): YamlAccessConfig {
  return {
    defaults: { deny_tools: [] },
    roles: {
      analyst: {
        permission_model_version: 2,
        allow: {
          connections: ["warehouse"],
          tableSelectors: [{ connection: "warehouse", schema: "fin", names: tables, row_access: "all" }],
          tools: ["lucy_query"]
        }
      }
    },
    users: [{ id: "agent-1", name: "Agent One", enabled: true, roles: ["analyst"], tokens: [] }]
  };
}

/** 刻意陈旧的盘上 YAML：同 Agent 同 Role 但**没有任何表授权**——回读即露馅。 */
function staleYamlDocument(): YamlAccessConfig {
  const doc = walDocument([]);
  doc.roles = { analyst: { description: "YAML stale", allow: { tools: ["lucy_query"] } } };
  return doc;
}

function walSnapshot(config: YamlAccessConfig, rev: number): AccessSnapshot {
  const raw = stringifySafe(config, { lineWidth: 0 });
  return makeWALAccessSnapshot({ raw, version: `wal-${rev}-${contentVersionOf(raw)}` });
}

let projectRoot: string;
let current: AccessSnapshot | null;
const savedEnv = { root: process.env.KTX_PROJECT_ROOT, content: process.env.LUCY_CONTENT_ROOT };

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-wal-read-paths-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    stringifySafe(staleYamlDocument(), { lineWidth: 0 }),
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    FIN_SCHEMA_YAML,
    "utf8"
  );
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
  invalidateAccessConfigCache();
  resetEffectivePolicyForTests();
  const initial = walDocument(["fin_ledger"]);
  current = walSnapshot(initial, 1);
  // 运行面按已确认只读剖面提交同一份 WAL 内容（与快照同源），policy 代际真实非空。
  await commitSplitReadOnlyPolicy(stringifySafe(initial, { lineWidth: 0 }));
});

afterEach(async () => {
  for (const [key, value] of [
    ["KTX_PROJECT_ROOT", savedEnv.root],
    ["LUCY_CONTENT_ROOT", savedEnv.content]
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  invalidateContentPathsCache();
  invalidateAccessConfigCache();
  resetEffectivePolicyForTests();
  await rm(projectRoot, { recursive: true, force: true });
});

const snapshotSource = async (): Promise<AccessSnapshot | null> => current;

async function mapOf(app: FastifyInstance): Promise<{ status: number; body: any }> {
  const res = await app.inject({ method: "GET", url: "/api/admin/access-map" });
  return { status: res.statusCode, body: res.json() };
}

describe("REQ-0171/0172 访问关系图 · WAL 快照剖面（真实路由）", () => {
  it("图上授权来自已验证 WAL 快照，陈旧盘上 YAML 不参与", async () => {
    const app = Fastify();
    registerAccessMapRoutes(app, undefined, { snapshotSource });
    const { status, body } = await mapOf(app);
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.meta.grant.state).toBe("ok");
    const rev1Raw = stringifySafe(walDocument(["fin_ledger"]), { lineWidth: 0 });
    expect(body.data.meta.grant.accessConfigVersion).toBe(contentVersionOf(rev1Raw));
    expect(body.data.meta.counts.tables).toBe(1);
    expect(body.data.meta.counts.grantPaths).toBe(1);
    expect(
      body.data.nodes.some((node: { kind: string; id: string }) => node.kind === "table" && node.id.includes("fin_ledger"))
    ).toBe(true);
    // 陈旧 YAML 里不含任何表授权：若回读 YAML，tables 会是 0。
    expect(JSON.stringify(body.data.nodes)).not.toContain("fin_budget");
    await app.close();
  });

  it("WAL 修订推进 → 缓存键身份变化 → 同查询串不再命中旧图", async () => {
    const app = Fastify();
    registerAccessMapRoutes(app, undefined, { snapshotSource });
    const first = await mapOf(app);
    expect(first.body.data.meta.counts.tables).toBe(1);
    // 另一写者推进权威：analyst 增授 fin_budget。
    current = walSnapshot(walDocument(["fin_ledger", "fin_budget"]), 2);
    const second = await mapOf(app);
    expect(second.body.data.meta.grant.state).toBe("ok");
    expect(second.body.data.meta.counts.tables).toBe(2);
    expect(second.body.data.meta.counts.grantPaths).toBe(2);
    expect(second.body.data.meta.grant.accessConfigVersion).not.toBe(first.body.data.meta.grant.accessConfigVersion);
    expect(second.body.data.meta.grant.accessConfigVersion).toBe(
      contentVersionOf(stringifySafe(walDocument(["fin_ledger", "fin_budget"]), { lineWidth: 0 }))
    );
    expect(JSON.stringify(second.body.data.nodes)).toContain("fin_budget");
    await app.close();
  });

  it("权威查阅失败 → grant 安全不可用、零捏造授权，且恢复后不被旧故障图锁死", async () => {
    const app = Fastify();
    registerAccessMapRoutes(app, undefined, { snapshotSource });
    current = null;
    // 接线方抛错同样只表现为权威不可用，不打穿成 500。
    const { status: thrownStatus, body: thrownBody } = await (async () => {
      const throwing = Fastify();
      registerAccessMapRoutes(throwing, undefined, {
        snapshotSource: async () => {
          throw new Error("wal read failed");
        }
      });
      const res = await throwing.inject({ method: "GET", url: "/api/admin/access-map" });
      await throwing.close();
      return { status: res.statusCode, body: res.json() };
    })();
    expect(thrownStatus).toBe(200);
    expect(thrownBody.data.meta.grant.state).toBe("unavailable");

    current = null;
    const down = await mapOf(app);
    expect(down.status).toBe(200);
    expect(down.body.ok).toBe(true);
    expect(down.body.data.meta.grant.state).toBe("unavailable");
    expect(down.body.data.meta.grant.problem).toBe("access_unreadable");
    // 无任何「-」式负向授权产物：不可用就必须是空的＋显式不可用，不是 ok 的零授权。
    expect(down.body.data.nodes).toEqual([]);
    expect(down.body.data.edges).toEqual([]);
    expect(down.body.data.meta.counts.grantPaths).toBe(0);
    // 权威恢复后立刻读到当前快照（降级响应不进缓存）。
    current = walSnapshot(walDocument(["fin_ledger"]), 3);
    const recovered = await mapOf(app);
    expect(recovered.body.data.meta.grant.state).toBe("ok");
    expect(recovered.body.data.meta.counts.tables).toBe(1);
    await app.close();
  });
});

describe("REQ-0171/0172 授权摘要 · WAL 快照剖面（真实路由）", () => {
  const agentUrl = "/api/admin/authorization-summary/agent/agent-1";
  const roleUrl = "/api/admin/authorization-summary/role/analyst";

  it("已提交摘要与草稿预览叠加都只消费注入快照", async () => {
    const app = Fastify();
    registerAuthorizationSummaryRoutes(app, { snapshotSource });
    const rev1Raw = stringifySafe(walDocument(["fin_ledger"]), { lineWidth: 0 });

    const committed = await app.inject({ method: "GET", url: agentUrl });
    expect(committed.statusCode).toBe(200);
    const committedBody = committed.json();
    expect(committedBody.ok).toBe(true);
    expect(committedBody.data.summary.summaryContext.state).toBe("ok");
    expect(committedBody.data.summary.summaryContext.configVersion).toBe(contentVersionOf(rev1Raw));
    expect(JSON.stringify(committedBody.data.summary.resources)).toContain("fin_ledger");
    expect(JSON.stringify(committedBody.data.summary.resources)).not.toContain("fin_budget");

    const roleCommitted = await app.inject({ method: "GET", url: roleUrl });
    expect(roleCommitted.statusCode).toBe(200);
    expect(roleCommitted.json().data.summary.summaryContext.configVersion).toBe(contentVersionOf(rev1Raw));

    // 预览叠加在 WAL 已提交配置上（内存叠加，不落盘）；候选摘要同样带 fin_ledger。
    const preview = await app.inject({
      method: "POST",
      url: `${agentUrl}/preview`,
      payload: { roles: ["analyst"] }
    });
    expect(preview.statusCode).toBe(200);
    const previewBody = preview.json();
    expect(previewBody.ok).toBe(true);
    expect(typeof previewBody.data.candidateDigest).toBe("string");
    expect(previewBody.data.summary.summaryContext.configVersion).toBe(contentVersionOf(rev1Raw));
    expect(JSON.stringify(previewBody.data.summary.resources)).toContain("fin_ledger");

    const rolePreview = await app.inject({
      method: "POST",
      url: `${roleUrl}/preview`,
      payload: {
        role: {
          permission_model_version: 2,
          allow: {
            connections: ["warehouse"],
            tableSelectors: [{ connection: "warehouse", schema: "fin", names: ["fin_budget"], row_access: "all" }],
            tools: ["lucy_query"]
          }
        }
      }
    });
    expect(rolePreview.statusCode).toBe(200);
    expect(JSON.stringify(rolePreview.json().data.summary.resources)).toContain("fin_budget");
    await app.close();
  });

  it("权威查阅失败时，已提交和预览摘要均明确不可用", async () => {
    const app = Fastify();
    registerAuthorizationSummaryRoutes(app, { snapshotSource });
    current = null;
    const preview = await app.inject({ method: "POST", url: `${agentUrl}/preview`, payload: { roles: ["analyst"] } });
    expect(preview.statusCode).toBe(200);
    const body = preview.json();
    expect(body.ok).toBe(true);
    expect(body.data.summary.summaryContext.state).toBe("unavailable");
    expect(body.data.summary.summaryContext.problem).toBe("access_unreadable");
    expect(body.data.candidateDigest).toBeNull();
    for (const url of [agentUrl, roleUrl]) {
      const committed = await app.inject({ method: "GET", url });
      expect(committed.statusCode).toBe(200);
      expect(committed.json().data.summary.summaryContext.state).toBe("unavailable");
    }
    await app.close();
  });
});

describe("makeWALAccessSnapshot 构造器", () => {
  it("raw+version 形：现场解析规范字节；config 形：直传同一冷读的解析结果", () => {
    const raw = stringifySafe(walDocument(["fin_ledger"]), { lineWidth: 0 });
    const fromRaw = makeWALAccessSnapshot({ raw, version: "wal-7-x" });
    expect(fromRaw.version).toBe("wal-7-x");
    expect(fromRaw.runtimeConfig?.users?.[0]?.id).toBe("agent-1");
    expect(fromRaw.problem).toBeUndefined();
    const parsed = parseAccessConfigText(raw);
    const fromConfig = makeWALAccessSnapshot({ raw, version: "wal-7-x", config: parsed });
    expect(fromConfig.runtimeConfig).toBe(parsed);
    expect(fromConfig.raw).toBe(raw);
  });

  it("非法字节 → access_invalid；权威不可用快照显式 access_unreadable", () => {
    const invalid = makeWALAccessSnapshot({ raw: "just a string", version: "wal-8-x" });
    expect(invalid.runtimeConfig).toBeNull();
    expect(invalid.problem).toBe("access_invalid");
    const down = unavailableWALAccessSnapshot();
    expect(down.runtimeConfig).toBeNull();
    expect(down.problem).toBe("access_unreadable");
    expect(down.raw).toBe("");
  });
});
