/**
 * REQ-0148 / SC-07 — SEMANTIC_EXECUTION_STALE must fire on lucy_query /
 * lucy_read_source after a failed settle arms the gate.
 *
 * Regression: extractTables yields physical tables (schema.table); the ACL
 * stale gate used to resolve only by logical sourceName, so armed sources
 * fell through to KTX measure errors / row_policy denials.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "../proxy/identity";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => ({
    prepare: vi.fn(() => ({ get: vi.fn(() => undefined), all: vi.fn(() => []), run: vi.fn() })),
    exec: vi.fn(),
    pragma: vi.fn()
  })),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const ACCESS_YAML = `roles:
  wide_query:
    description: Wide agent for SPX-07 stale gate
    allow:
      connections:
        - uat_t3m_scale
      tableSelectors:
        - connection: uat_t3m_scale
          schema: uat_scale_mysql
          names:
            - t_00022
            - t_00001
      tools:
        - lucy_query
        - lucy_read_source
users:
  - id: wide_agent
    name: Wide Agent
    enabled: true
    role: wide_query
    tokens: []
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  t_00022:
    table: uat_scale_mysql.t_00022
  t_00001:
    table: uat_scale_mysql.t_00001
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-sem-stale-acl-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "uat_t3m_scale", "_schema"), { recursive: true });
  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  uat_t3m_scale:
    driver: mysql
    enabled_tables:
      - uat_scale_mysql.t_00022
      - uat_scale_mysql.t_00001
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "uat_t3m_scale", "_schema", "uat_scale_mysql.yaml"),
    SCHEMA_YAML,
    "utf8"
  );
  return root;
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  vi.resetModules();
});

afterEach(async () => {
  const { resetSemanticExecutionGateForTests } = await import("../semantic-execution-settle.js");
  resetSemanticExecutionGateForTests();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0148 SEMANTIC_EXECUTION_STALE ACL gate", () => {
  it("denies lucy_query when extractTables yields physical table for an armed source", async () => {
    const { armSemanticExecutionStale, SEMANTIC_EXECUTION_STALE_REASON, resetSemanticExecutionGateForTests } =
      await import("../semantic-execution-settle.js");
    resetSemanticExecutionGateForTests();
    await armSemanticExecutionStale(projectRoot, "rel_spx07", ["uat_t3m_scale/t_00022"]);

    const { authorizeAndRewrite } = await import("../proxy/acl.js");
    await expect(
      authorizeAndRewrite(identity("wide_agent"), "lucy_query", {
        connectionId: "uat_t3m_scale",
        measures: ["t_00022.uat_spx_manifest_only"]
      })
    ).resolves.toEqual({ allowed: false, reason: SEMANTIC_EXECUTION_STALE_REASON });
  });

  it("denies lucy_read_source on an armed source (before row_policy / upstream)", async () => {
    const { armSemanticExecutionStale, SEMANTIC_EXECUTION_STALE_REASON, resetSemanticExecutionGateForTests } =
      await import("../semantic-execution-settle.js");
    resetSemanticExecutionGateForTests();
    await armSemanticExecutionStale(projectRoot, "rel_spx07", ["uat_t3m_scale/t_00022"]);

    const { authorizeAndRewrite } = await import("../proxy/acl.js");
    await expect(
      authorizeAndRewrite(identity("wide_agent"), "lucy_read_source", {
        connectionId: "uat_t3m_scale",
        sourceName: "t_00022"
      })
    ).resolves.toEqual({ allowed: false, reason: SEMANTIC_EXECUTION_STALE_REASON });
  });

  it("still allows query on an unchanged source while another is armed", async () => {
    const { armSemanticExecutionStale, resetSemanticExecutionGateForTests } = await import(
      "../semantic-execution-settle.js"
    );
    resetSemanticExecutionGateForTests();
    await armSemanticExecutionStale(projectRoot, "rel_spx07", ["uat_t3m_scale/t_00022"]);

    const { authorizeAndRewrite } = await import("../proxy/acl.js");
    await expect(
      authorizeAndRewrite(identity("wide_agent"), "lucy_query", {
        connectionId: "uat_t3m_scale",
        measures: ["t_00001.c0"]
      })
    ).resolves.toEqual({ allowed: true });
  });
});
