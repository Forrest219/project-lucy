/**
 * REQ-0161 §5.1/§5.2（共同提交窗口内的 Agent 生命周期 owner 门禁与首次授予吊销不变量）。
 *
 * 覆盖（全部定向、夹具纯本地）：
 * - 凭据先提交 ⇒ 首次授予拒绝，吊销完成后可重提（token-first → grant rejected → grant）。
 * - 授予先存在 ⇒ Agent 停用／启用／删除按最新 ACL 要求 owner（grant-first owner gating），
 *   owner 生命周期操作（含失权前已持 W-A 的停用再启用）不受首次授予核对阻断。
 * - Role 级变更对多个绑定 Agent 原子核对，任一未满足即整笔拒绝。
 * - 已过期 Token、停用 Agent 的 Token 与在线 Token 同等阻断（expired / disabled parity）。
 * - 吊销持久查询失败 ⇒ fail-closed，不得写入或记录成功审计。
 * - 失权后重新授予按同一不变量核对；既有普通问数 Agent 的 operator 路径保持可用。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubAuditStatement } from "./helpers/audit-db-stub.js";

const auditControl = vi.hoisted(() => ({
  revokedThrow: false,
  revoked: [] as Array<{ token_hash: string }>,
  record: vi.fn(async (_input: unknown) => 1)
}));

const ownerGate = vi.hoisted(() => ({ denyOwner: false }));

vi.mock("../auth/guard.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../auth/guard.js")>();
  return {
    ...actual,
    // 与 row-policy-setup-wizard 测试同一模式：denyOwner 视为 operator 会话；
    // 窗口内二次重挂管理员上下文会覆盖请求级注入（requireWebuiAuthHook 重核验）。
    requireOwnerForOps: vi.fn(async (request, reply, message) => {
      if (!ownerGate.denyOwner) return actual.requireOwnerForOps(request, reply, message);
      await reply.status(403).send({
        ok: false,
        error: { code: "OWNER_REQUIRED", message: message ?? "仅所有者可操作" }
      });
      return false;
    })
  };
});

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(async () => ({
    prepare: (sql: string) => {
      if (sql.includes("revoked_tokens") && auditControl.revokedThrow) {
        return {
          get: () => {
            throw new Error("revoked_tokens unavailable");
          },
          run: () => {
            throw new Error("revoked_tokens unavailable");
          }
        };
      }
      if (sql.includes("INSERT OR REPLACE INTO revoked_tokens")) {
        return {
          run: (hash: string) => {
            auditControl.revoked.push({ token_hash: hash });
            return { lastInsertRowid: auditControl.revoked.length };
          }
        };
      }
      if (sql.includes("SELECT 1 AS hit FROM revoked_tokens")) {
        return {
          get: (hash: string) =>
            auditControl.revoked.some((row) => row.token_hash === hash) ? { hit: 1 } : undefined
        };
      }
      return stubAuditStatement(sql);
    },
    exec: vi.fn(),
    pragma: vi.fn(),
    transaction: (fn: (...args: unknown[]) => unknown) => fn
  })),
  recordConfigChange: (input: unknown) => auditControl.record(input),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

import { buildServer } from "../index";
import type { FastifyInstance } from "fastify";
import {
  enforceFirstGrantRevocationInvariant,
  isFirstControlPlaneWriteGrantTransition,
  roleSetHasControlPlaneWriteBinding
} from "../admin/req0161-first-grant.js";

const OPS_WRITER_CONFIG = {
  roles: {
    ops_writer: {
      allow: {
        ops: [
          {
            tools: ["lucy_ops_connection_tables"],
            asset_kinds: ["governance"],
            connections: ["demo-mysql"]
          }
        ]
      }
    }
  }
};

describe("first-grant transition semantics (helper, §5.2.1 unified write predicate)", () => {
  it("detects first grant only when the candidate newly covers an effective control-plane write tool", () => {
    // 数据面角色 → Wave-1 写角色：转换。
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: [],
        candidateConfig: OPS_WRITER_CONFIG,
        candidateRoleIds: ["ops_writer"]
      })
    ).toBe(true);
    // 前后同为 Wave-1 写：不是转换（授权期间新增的控制面凭据不触发核对）。
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: OPS_WRITER_CONFIG,
        previousRoleIds: ["ops_writer"],
        candidateConfig: OPS_WRITER_CONFIG,
        candidateRoleIds: ["ops_writer"]
      })
    ).toBe(false);
    // 休眠声明域同样计为绑定（复审 1）：授权声明的连接不在 ktx.yaml 也不能绕开
    // 首次授予核对——连接新增不经 ACL 发布窗口，事后激活必须被提前拦截。
    expect(roleSetHasControlPlaneWriteBinding(OPS_WRITER_CONFIG, ["ops_writer"])).toBe(true);
    // 空连接清单的 grant 不是结构精确写授权：无法被任何连接新增激活。
    const emptyScope = {
      roles: {
        r: {
          allow: {
            ops: [
              { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: [] }
            ]
          }
        }
      }
    };
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: [],
        candidateConfig: emptyScope,
        candidateRoleIds: ["r"]
      })
    ).toBe(false);
  });

  it("read-only instance scope and read-only concept tools never imply write access; concept write and Wave-1 share one predicate", () => {
    const readOnly = {
      roles: {
        r: {
          allow: {
            ops: [
              {
                tools: ["lucy_ops_connection_tables"],
                asset_kinds: ["governance"],
                connections: ["demo-mysql"],
                instance_scope: "read_only"
              }
            ]
          }
        }
      }
    };
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: [],
        candidateConfig: readOnly,
        candidateRoleIds: ["r"]
      })
    ).toBe(false);
    const conceptReadOnly = {
      roles: {
        r: {
          allow: {
            ops: [
              {
                tools: ["lucy_ops_concept_list", "lucy_ops_concept_show", "lucy_ops_concept_summary"],
                asset_kinds: ["governance"]
              }
            ]
          }
        }
      }
    };
    expect(roleSetHasControlPlaneWriteBinding(conceptReadOnly, ["r"])).toBe(false);
    // 仅概念只读 → 首次加 Wave-1 写：必须判定为首次转换。
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: conceptReadOnly,
        previousRoleIds: ["r"],
        candidateConfig: OPS_WRITER_CONFIG,
        candidateRoleIds: ["ops_writer"]
      })
    ).toBe(true);
    const conceptWrite = {
      roles: {
        r: {
          allow: {
            ops: [
              {
                tools: ["lucy_ops_concept_set_canonical"],
                asset_kinds: ["governance"]
              }
            ]
          }
        }
      }
    };
    // REQ-0161 §5.2.1／REQ-0170 SC-21：统一写权谓词下，仅概念写也是首次获写。
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: {},
        previousRoleIds: [],
        candidateConfig: conceptWrite,
        candidateRoleIds: ["r"]
      })
    ).toBe(true);
    // 已有概念写 → 再加 Wave-1：扩权，不重复整钥吊销。
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: conceptWrite,
        previousRoleIds: ["r"],
        candidateConfig: {
          roles: {
            r: {
              allow: {
                ops: [
                  { tools: ["lucy_ops_concept_set_canonical"], asset_kinds: ["governance"] },
                  {
                    tools: ["lucy_ops_connection_tables"],
                    asset_kinds: ["governance"],
                    connections: ["demo-mysql"]
                  }
                ]
              }
            }
          }
        },
        candidateRoleIds: ["r"]
      })
    ).toBe(false);
    // 反向扩权：已有 Wave-1 → 再加概念写：扩权，不重复整钥吊销。
    expect(
      isFirstControlPlaneWriteGrantTransition({
        previousConfig: OPS_WRITER_CONFIG,
        previousRoleIds: ["ops_writer"],
        candidateConfig: {
          roles: {
            ops_writer: OPS_WRITER_CONFIG.roles.ops_writer,
            r: conceptWrite.roles.r
          }
        },
        candidateRoleIds: ["ops_writer", "r"]
      })
    ).toBe(false);
  });

  it("passes grant verification for agents with no credential history", async () => {
    const verdict = await enforceFirstGrantRevocationInvariant({
      previousConfig: {},
      candidateConfig: OPS_WRITER_CONFIG,
      agents: [
        {
          agentId: "new_agent",
          previousRoleIds: [],
          candidateRoleIds: ["ops_writer"],
          tokens: []
        }
      ]
    });
    expect(verdict).toEqual({ ok: true, transitioningAgents: ["new_agent"] });
  });
});


const KTX_YAML = `connections:
  demo-mysql:
    driver: duckdb
    schemas:
      - app
    enabled_tables:
      - app.orders
      # REQ-0177 S3：手工 tableSelectors 仅覆盖部分已启用表，plain_data 才是真正的
      # 「普通问数」（非等价全集宽包），运维签发路径对照仍然成立。
      - app.customers
`;

/** 只有 Wave-1 写工具的精确连接 grant 才构成 W-A 写授权。 */
const OPS_WRITER_GRANT = `
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - demo-mysql
`;

function accessYaml(): string {
  return `roles:
  ops_writer:
    description: control-plane writer
    allow:
      tools: []
      connections: []
      tableSelectors: []${OPS_WRITER_GRANT}
  plain_data:
    description: data plane
    allow:
      tools:
        - lucy_query
      connections:
        - demo-mysql
      tableSelectors:
        - connection: demo-mysql
          schema: app
          names:
            - orders
  ghost_writer:
    description: dormant writer (connection absent from ktx.yaml)
    allow:
      tools: []
      connections: []
      tableSelectors: []
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - ghost-conn
  concepts_writer:
    description: concepts write only (governance, non-connection-scoped)
    allow:
      tools: []
      connections: []
      tableSelectors: []
      ops:
        - tools:
            - lucy_ops_concept_scan
            - lucy_ops_concept_set_canonical
            - lucy_ops_concept_reject
          asset_kinds:
            - governance
  concepts_reader:
    description: concepts read-only (write=false)
    allow:
      tools: []
      connections: []
      tableSelectors: []
      ops:
        - tools:
            - lucy_ops_concept_list
            - lucy_ops_concept_show
            - lucy_ops_concept_summary
          asset_kinds:
            - governance
users:
  - id: wa_clean
    name: W-A clean agent
    enabled: true
    roles:
      - ops_writer
    tokens: []
  - id: wa_with_token
    name: W-A agent with active token
    enabled: true
    roles:
      - ops_writer
    tokens:
      - hash: "sha256:4444444444444444dddd"
        label: wa-key
        created: 2026-06-18
  - id: concept_writer_agent
    name: concept write agent with active token
    enabled: true
    roles:
      - concepts_writer
    tokens:
      - hash: "sha256:5555555555555555eeee"
        label: concept-write-key
        created: 2026-06-18
  - id: concept_reader_agent
    name: concept read-only agent with active token
    enabled: true
    roles:
      - concepts_reader
    tokens:
      - hash: "sha256:6666666666666666ffff"
        label: concept-read-key
        created: 2026-06-18
  - id: wa_disabled
    name: disabled W-A agent
    enabled: false
    roles:
      - ops_writer
    tokens: []
  - id: ghost_agent
    name: dormant-scope W-A agent
    enabled: true
    roles:
      - ghost_writer
    tokens: []
  - id: plain_a
    name: plain with live token
    enabled: true
    roles:
      - plain_data
    tokens:
      - hash: "sha256:1111111111111111aaaa"
        label: legacy-key
        created: 2026-06-18
  - id: plain_b
    name: plain without tokens
    enabled: true
    roles:
      - plain_data
    tokens: []
  - id: expired_a
    name: plain with expired token
    enabled: true
    roles:
      - plain_data
    tokens:
      - hash: "sha256:2222222222222222bbbb"
        label: expired-key
        created: 2026-01-01
        expires_at: "2020-01-01T00:00:00.000Z"
  - id: disabled_a
    name: disabled plain with token
    enabled: false
    roles:
      - plain_data
    tokens:
      - hash: "sha256:3333333333333333cccc"
        label: disabled-key
        created: 2026-06-18
defaults:
  deny_tools: []
`;
}

let projectRoot: string;
let prevRoot: string | undefined;
let prevAuth: string | undefined;

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0161-first-grant-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml(), "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "demo-mysql", "_schema", "app.yaml"),
    "tables:\n  orders:\n    table: app.orders\n",
    "utf8"
  );
  return root;
}

async function yamlNow(): Promise<string> {
  return readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
}

type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

/** 沙箱禁止本地监听端口；用 Fastify inject 取代 supertest，保持同一条路由管道。 */
async function call(app: FastifyInstance, method: HttpMethod, url: string, payload?: Record<string, unknown>) {
  return app.inject({ method, url, ...(payload !== undefined ? { payload } : {}) });
}

async function startApp(role?: "owner" | "operator"): Promise<FastifyInstance> {
  ownerGate.denyOwner = role === "operator";
  const app = buildServer();
  await app.ready();
  return app;
}

function changeAudits(): Array<{ changeType?: string; targetId?: string }> {
  return auditControl.record.mock.calls.map((call) => (call[0] ?? {}) as { changeType?: string; targetId?: string });
}

beforeEach(async () => {
  projectRoot = await makeProject();
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevAuth = process.env.LUCY_WEBUI_AUTH;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_WEBUI_AUTH = "off";
  auditControl.revokedThrow = false;
  auditControl.revoked.length = 0;
  auditControl.record.mockReset();
  auditControl.record.mockResolvedValue(1);
  ownerGate.denyOwner = false;
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
  else process.env.LUCY_WEBUI_AUTH = prevAuth;
  vi.restoreAllMocks();
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0161 §5.2 — token-first ordering blocks the first W-A grant", () => {
  it("treats a dormant exact declared scope as bound: granting it with live tokens must fail", async () => {
    // 复审 1：ghost-conn 不在 ktx.yaml，但声明域结构精确即计为 W-A 绑定；
    // 若此处放行，连接新增（不经 ACL 发布窗口）会让未吊销凭据获得写权。
    const app = await startApp("owner");
    const before = await yamlNow();
    const denied = await call(app, "PATCH", "/api/admin/agents/plain_a", {
      dryRun: false,
      patch: { roles: ["ghost_writer"] }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");
    expect(await yamlNow()).toBe(before);

    auditControl.revoked.push({ token_hash: "sha256:1111111111111111aaaa" });
    const granted = await call(app, "PATCH", "/api/admin/agents/plain_a", {
      dryRun: false,
      patch: { roles: ["ghost_writer"] }
    });
    expect(granted.statusCode).toBe(200);
    expect(granted.json().data.written).toBe(true);
    await app.close();
  });

  it("rejects the grant while any preexisting token is not durably revoked, then allows after revoke", async () => {
    const app = await startApp("owner");
    const before = await yamlNow();

    const denied = await call(app, "PATCH", "/api/admin/agents/plain_a", {
      dryRun: false,
      patch: { roles: ["ops_writer"] }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");
    expect(denied.json().error.detail.blockingAgents).toEqual([
      { agentId: "plain_a", hashPrefixes: ["sha256:1111111111111111aaaa".slice(0, 19)] }
    ]);
    expect(await yamlNow()).toBe(before);
    expect(changeAudits().some((entry) => entry.changeType === "agent_patch")).toBe(false);

    auditControl.revoked.push({ token_hash: "sha256:1111111111111111aaaa" });
    const granted = await call(app, "PATCH", "/api/admin/agents/plain_a", {
      dryRun: false,
      patch: { roles: ["ops_writer"] }
    });
    expect(granted.statusCode).toBe(200);
    expect(granted.json().data.written).toBe(true);
    expect(await yamlNow()).toContain("ops_writer");
    await app.close();
  });

  it("rejects an ordinary credential issued before the grant until it is revoked (LCR-07A)", async () => {
    const app = await startApp("owner");
    // 普通凭据写入先提交（operator 对普通问数 Agent 的既有两步路径照常可用）。
    const issued = await call(app, "POST", "/api/admin/agents/plain_b/tokens", {
      label: "late-key",
      expires_at: new Date(Date.now() + 30 * 86400_000).toISOString()
    });
    expect(issued.statusCode).toBe(200);
    const issuedHash = issued.json().data.hash as string;

    const denied = await call(app, "PATCH", "/api/admin/agents/plain_b", {
      dryRun: false,
      patch: { roles: ["plain_data", "ops_writer"] }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");

    // 在现有入口完成吊销后可重提。
    const revokedRes = await call(app, "DELETE", "/api/admin/agents/plain_b/tokens/late-key");
    expect(revokedRes.statusCode).toBe(200);
    expect(auditControl.revoked.some((row) => row.token_hash === issuedHash)).toBe(true);
    const granted = await call(app, "PATCH", "/api/admin/agents/plain_b", {
      dryRun: false,
      patch: { roles: ["plain_data", "ops_writer"] }
    });
    expect(granted.statusCode).toBe(200);
    expect(granted.json().data.written).toBe(true);
    await app.close();
  });

  it("treats re-grant after losing write access as a first grant again", async () => {
    const app = await startApp("owner");
    // 先失权（W-A → 普通角色）。
    const demote = await call(app, "PATCH", "/api/admin/agents/wa_clean", {
      dryRun: false,
      patch: { roles: ["plain_data"] }
    });
    expect(demote.statusCode).toBe(200);
    // 失权期间出现新凭据。
    const issued = await call(app, "POST", "/api/admin/agents/wa_clean/tokens", {
      label: "after-loss",
      expires_at: new Date(Date.now() + 30 * 86400_000).toISOString()
    });
    expect(issued.statusCode).toBe(200);
    const denied = await call(app, "PATCH", "/api/admin/agents/wa_clean", {
      dryRun: false,
      patch: { roles: ["ops_writer"] }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");
    await app.close();
  });
});

describe("REQ-0161 §5.2 — expired and disabled parity", () => {
  it("an expired preexisting token blocks the first grant identically", async () => {
    const app = await startApp("owner");
    const before = await yamlNow();
    const denied = await call(app, "PATCH", "/api/admin/agents/expired_a", {
      dryRun: false,
      patch: { roles: ["ops_writer"] }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");
    expect(await yamlNow()).toBe(before);

    auditControl.revoked.push({ token_hash: "sha256:2222222222222222bbbb" });
    const granted = await call(app, "PATCH", "/api/admin/agents/expired_a", {
      dryRun: false,
      patch: { roles: ["ops_writer"] }
    });
    expect(granted.statusCode).toBe(200);
    await app.close();
  });

  it("a token on a disabled agent blocks the first grant identically", async () => {
    const app = await startApp("owner");
    const denied = await call(app, "PATCH", "/api/admin/agents/disabled_a", {
      dryRun: false,
      patch: { roles: ["ops_writer"] }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");
    await app.close();
  });

  it("fails closed when the durable revocation lookup is unavailable", async () => {
    auditControl.revokedThrow = true;
    const app = await startApp("owner");
    const before = await yamlNow();
    const denied = await call(app, "PATCH", "/api/admin/agents/plain_a", {
      dryRun: false,
      patch: { roles: ["ops_writer"] }
    });
    expect(denied.statusCode).toBe(503);
    expect(denied.json().error.code).toBe("FIRST_GRANT_REVOCATION_LOOKUP_FAILED");
    expect(await yamlNow()).toBe(before);
    expect(changeAudits().some((entry) => entry.changeType === "agent_patch")).toBe(false);
    await app.close();
  });
});

describe("REQ-0161 §5.2 — role-wide changes are atomic across all bound agents", () => {
  it("rejects the whole role patch when any bound agent has un-revoked tokens", async () => {
    const app = await startApp("owner");
    const before = await yamlNow();
    const res = await call(app, "PATCH", "/api/admin/roles/plain_data", {
      dryRun: false,
      patch: {
        allow: {
          tools: ["lucy_query"],
          connections: ["demo-mysql"],
          tableSelectors: [{ connection: "demo-mysql", schema: "app", names: ["orders"] }],
          ops: [
            {
              tools: ["lucy_ops_connection_tables"],
              asset_kinds: ["governance"],
              connections: ["demo-mysql"]
            }
          ]
        }
      }
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");
    // plain_a 与 expired_a / disabled_a 均绑定 plain_data；未吊销主体全部在清单中，
    // 无 token 的 plain_b 不阻断。
    const blocking = (res.json().error.detail.blockingAgents as Array<{ agentId: string }>).map((a) => a.agentId).sort();
    expect(blocking).toEqual(["disabled_a", "expired_a", "plain_a"]);
    expect(await yamlNow()).toBe(before);
  });

  it("allows the same role patch once every bound agent's tokens are durably revoked", async () => {
    const app = await startApp("owner");
    auditControl.revoked.push(
      { token_hash: "sha256:1111111111111111aaaa" },
      { token_hash: "sha256:2222222222222222bbbb" },
      { token_hash: "sha256:3333333333333333cccc" }
    );
    const res = await call(app, "PATCH", "/api/admin/roles/plain_data", {
      dryRun: false,
      patch: {
        allow: {
          tools: ["lucy_query"],
          connections: ["demo-mysql"],
          tableSelectors: [{ connection: "demo-mysql", schema: "app", names: ["orders"] }],
          ops: [
            {
              tools: ["lucy_ops_connection_tables"],
              asset_kinds: ["governance"],
              connections: ["demo-mysql"]
            }
          ]
        }
      }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.written).toBe(true);
    expect(await yamlNow()).toContain("lucy_ops_connection_tables");
    await app.close();
  });

  it("a role patch that removes the grant is not a first grant", async () => {
    const app = await startApp("owner");
    const res = await call(app, "PATCH", "/api/admin/roles/ops_writer", {
      dryRun: false,
      patch: {
        allow: {
          tools: ["lucy_query"],
          ops: [],
          connections: ["demo-mysql"],
          tableSelectors: [{ connection: "demo-mysql", schema: "app", names: ["orders"] }]
        }
      }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.written).toBe(true);
    const yaml = await yamlNow();
    expect(yaml).toContain("ops_writer");
    const parsed = (await import("yaml")).parse(yaml) as {
      roles?: Record<string, { allow?: { ops?: unknown } }>;
    };
    expect(parsed.roles?.ops_writer?.allow?.ops ?? []).toEqual([]);
    await app.close();
  });
});

describe("REQ-0161 §5.1 — lifecycle owner gate for W-A-bound agents (grant-first ordering)", () => {
  it("rejects operator disable/enable on W-A-bound agents with 403 OWNER_REQUIRED", async () => {
    const app = await startApp("operator");
    const before = await yamlNow();

    const disableDenied = await call(app, "PATCH", "/api/admin/agents/wa_clean", {
      dryRun: false,
      patch: { enabled: false }
    });
    expect(disableDenied.statusCode).toBe(403);
    expect(disableDenied.json().error.code).toBe("OWNER_REQUIRED");

    const enableDenied = await call(app, "PATCH", "/api/admin/agents/wa_disabled", {
      dryRun: false,
      patch: { enabled: true }
    });
    expect(enableDenied.statusCode).toBe(403);
    expect(enableDenied.json().error.code).toBe("OWNER_REQUIRED");
    // 休眠声明域同样收紧生命周期（复审 1）。
    const dormantDenied = await call(app, "PATCH", "/api/admin/agents/ghost_agent", {
      dryRun: false,
      patch: { enabled: false }
    });
    expect(dormantDenied.statusCode).toBe(403);
    expect(dormantDenied.json().error.code).toBe("OWNER_REQUIRED");
    expect(await yamlNow()).toBe(before);
    await app.close();
  });

  it("lets the owner disable and re-enable a W-A-bound agent without token churn", async () => {
    const app = await startApp("owner");
    const disableRes = await call(app, "PATCH", "/api/admin/agents/wa_clean", {
      dryRun: false,
      patch: { enabled: false }
    });
    expect(disableRes.statusCode).toBe(200);
    // 停用再启用不触发首次授予核对（授予轴未变化），无需吊销任何凭据。
    const enableRes = await call(app, "PATCH", "/api/admin/agents/wa_clean", {
      dryRun: false,
      patch: { enabled: true }
    });
    expect(enableRes.statusCode).toBe(200);
    await app.close();
  });

  it("rejects operator delete of a W-A-bound agent and lets the owner delete", async () => {
    const before = await yamlNow();
    const operator = await startApp("operator");
    const denied = await call(operator, "DELETE", "/api/admin/agents/wa_clean", {});
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("OWNER_REQUIRED");
    expect(await yamlNow()).toBe(before);
    await operator.close();

    const owner = await startApp("owner");
    const deleted = await call(owner, "DELETE", "/api/admin/agents/wa_clean", {});
    expect(deleted.statusCode).toBe(200);
    expect(await yamlNow()).not.toContain("wa_clean");
    await owner.close();
  });

  it("keeps the ordinary operator path working on plain inquiry agents", async () => {
    const app = await startApp("operator");
    const renamed = await call(app, "PATCH", "/api/admin/agents/plain_a", {
      dryRun: false,
      patch: { name: "renamed" }
    });
    expect(renamed.statusCode).toBe(200);
    const issued = await call(app, "POST", "/api/admin/agents/plain_a/tokens", {
      label: "op-key",
      expires_at: new Date(Date.now() + 30 * 86400_000).toISOString()
    });
    expect(issued.statusCode).toBe(200);
    expect(issued.json().data.written).toBe(true);
    const disabled = await call(app, "PATCH", "/api/admin/agents/plain_a", {
      dryRun: false,
      patch: { enabled: false }
    });
    expect(disabled.statusCode).toBe(200);
    await app.close();
  });
});

describe("REQ-0161 §5.2.1 / LCR-07C — unified control-plane write predicate across routes", () => {
  it("concept-write → Wave-1 expansion (agent bind + role patch): owner succeeds without token revocation; operator is rejected", async () => {
    const operator = await startApp("operator");
    const before = await yamlNow();
    const opDenied = await call(operator, "PATCH", "/api/admin/agents/concept_writer_agent", {
      dryRun: false,
      patch: { roles: ["concepts_writer", "ops_writer"] }
    });
    expect(opDenied.statusCode).toBe(403);
    expect(opDenied.json().error.code).toBe("OWNER_REQUIRED");
    expect(await yamlNow()).toBe(before);
    await operator.close();

    // Owner 扩权（概念写 → 概念写 + Wave-1）：属扩权非首次，原 Token 保留且不触发整钥吊销。
    const owner = await startApp("owner");
    const expanded = await call(owner, "PATCH", "/api/admin/agents/concept_writer_agent", {
      dryRun: false,
      patch: { roles: ["concepts_writer", "ops_writer"] }
    });
    expect(expanded.statusCode).toBe(200);
    expect(expanded.json().data.written).toBe(true);
    expect(auditControl.revoked).toEqual([]);
    expect(await yamlNow()).toContain("sha256:5555555555555555eeee");

    // 同一 Role 级扩权：在 concepts_writer 上直接新增 Wave-1 grant，同样不触发整钥吊销。
    const roleExpanded = await call(owner, "PATCH", "/api/admin/roles/concepts_writer", {
      dryRun: false,
      patch: {
        allow: {
          ops: [
            {
              tools: ["lucy_ops_concept_scan", "lucy_ops_concept_set_canonical", "lucy_ops_concept_reject"],
              asset_kinds: ["governance"]
            },
            {
              tools: ["lucy_ops_source_import"],
              asset_kinds: ["semantic"],
              connections: ["demo-mysql"]
            }
          ]
        }
      }
    });
    expect(roleExpanded.statusCode).toBe(200);
    expect(roleExpanded.json().data.written).toBe(true);
    expect(auditControl.revoked).toEqual([]);
    await owner.close();
  });

  it("Wave-1 → concept-write reverse expansion: owner succeeds without token revocation", async () => {
    const owner = await startApp("owner");
    const expanded = await call(owner, "PATCH", "/api/admin/agents/wa_with_token", {
      dryRun: false,
      patch: { roles: ["ops_writer", "concepts_writer"] }
    });
    expect(expanded.statusCode).toBe(200);
    expect(expanded.json().data.written).toBe(true);
    expect(auditControl.revoked).toEqual([]);
    expect(await yamlNow()).toContain("sha256:4444444444444444dddd");
    await owner.close();
  });

  it("concept read-only → Wave-1 first grant (LCR-07C control): blocks until preexisting token is durably revoked", async () => {
    const owner = await startApp("owner");
    const before = await yamlNow();
    const denied = await call(owner, "PATCH", "/api/admin/agents/concept_reader_agent", {
      dryRun: false,
      patch: { roles: ["concepts_reader", "ops_writer"] }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");
    expect(denied.json().error.detail.blockingAgents).toEqual([
      { agentId: "concept_reader_agent", hashPrefixes: ["sha256:6666666666666666ffff".slice(0, 19)] }
    ]);
    expect(await yamlNow()).toBe(before);

    auditControl.revoked.push({ token_hash: "sha256:6666666666666666ffff" });
    const granted = await call(owner, "PATCH", "/api/admin/agents/concept_reader_agent", {
      dryRun: false,
      patch: { roles: ["concepts_reader", "ops_writer"] }
    });
    expect(granted.statusCode).toBe(200);
    expect(granted.json().data.written).toBe(true);
    await owner.close();
  });

  it("losing all control-plane write access and re-granting concept-write triggers first-grant revocation again", async () => {
    const owner = await startApp("owner");
    const demote = await call(owner, "PATCH", "/api/admin/agents/concept_writer_agent", {
      dryRun: false,
      patch: { roles: ["plain_data"] }
    });
    expect(demote.statusCode).toBe(200);

    const regrantDenied = await call(owner, "PATCH", "/api/admin/agents/concept_writer_agent", {
      dryRun: false,
      patch: { roles: ["concepts_writer"] }
    });
    expect(regrantDenied.statusCode).toBe(409);
    expect(regrantDenied.json().error.code).toBe("FIRST_GRANT_TOKENS_NOT_REVOKED");

    auditControl.revoked.push({ token_hash: "sha256:5555555555555555eeee" });
    const regranted = await call(owner, "PATCH", "/api/admin/agents/concept_writer_agent", {
      dryRun: false,
      patch: { roles: ["concepts_writer"] }
    });
    expect(regranted.statusCode).toBe(200);
    await owner.close();
  });

  it("enforces owner gate on token issue/revoke and lifecycle for concept-write agents", async () => {
    const operator = await startApp("operator");
    const before = await yamlNow();

    const issueDenied = await call(operator, "POST", "/api/admin/agents/concept_writer_agent/tokens", {
      label: "op-attempt",
      expires_at: new Date(Date.now() + 30 * 86400_000).toISOString()
    });
    expect(issueDenied.statusCode).toBe(403);
    expect(issueDenied.json().error.code).toBe("OWNER_REQUIRED");

    const disableDenied = await call(operator, "PATCH", "/api/admin/agents/concept_writer_agent", {
      dryRun: false,
      patch: { enabled: false }
    });
    expect(disableDenied.statusCode).toBe(403);
    expect(disableDenied.json().error.code).toBe("OWNER_REQUIRED");

    const deleteDenied = await call(operator, "DELETE", "/api/admin/agents/concept_writer_agent", {});
    expect(deleteDenied.statusCode).toBe(403);
    expect(deleteDenied.json().error.code).toBe("OWNER_REQUIRED");
    expect(await yamlNow()).toBe(before);
    await operator.close();
  });
});
