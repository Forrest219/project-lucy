import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessConfig } from "../proxy/identity";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

/**
 * REQ-0213 SC-09 / REQ-0172 — preview summarization and slice yielding:
 *  - two Agents sharing one Role Set cost ONE lean resolution and ONE Role compile;
 *  - the per-table loop yields the event loop (setImmediate) while a multi-table
 *    preview runs, so a concurrent setImmediate counter advances;
 *  - the roleId -> members index gives the same impact as the historical scan.
 */

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const TABLE_COUNT = 20;
const tableNames = Array.from({ length: TABLE_COUNT }, (_, i) => `t_${String(i).padStart(2, "0")}`);

const SCHEMA_YAML = `tables:\n${tableNames
  .map((name) => `  ${name}:\n    table: fin.${name}\n    columns:\n      - name: region\n`)
  .join("")}`;
const OVERLAY_YAML = `columns:\n  - name: region\nmeasures:\n  - name: total\n`;
const KTX_YAML = `connections:\n  warehouse:\n    driver: mysql\n    enabled_tables:\n${tableNames
  .map((name) => `      - fin.${name}`)
  .join("\n")}\n`;

function roleBlock(roleId: string, value: string): string {
  return `  ${roleId}:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [${tableNames.join(", ")}]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: ${value}
      tools:
        - lucy_query`;
}

const ACCESS_YAML = `roles:
${roleBlock("east_role", "East")}
${roleBlock("other_role", "West")}
users:
  - id: agent_a
    roles: [east_role]
    enabled: true
    tokens: []
  - id: agent_b
    roles: [east_role]
    enabled: true
    tokens: []
  - id: agent_c
    roles: [other_role]
    enabled: true
    tokens: []
defaults:
  deny_tools: []
`;

const DRAFT = {
  permission_model_version: 2,
  allow: {
    connections: ["warehouse"],
    tableSelectors: [
      {
        connection: "warehouse",
        schema: "fin",
        names: tableNames,
        row_access: "scoped",
        row_policy: { predicates: [{ field: "region", op: "in", values: ["East", "North"] }] }
      }
    ],
    tools: ["lucy_query"]
  }
};

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

async function setup() {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-slices-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), SCHEMA_YAML, "utf8");
  for (const name of tableNames) {
    await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", `${name}.yaml`), OVERLAY_YAML, "utf8");
  }
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  vi.resetModules();
  const preview = await import("../proxy/row-policy-preview");
  const rowPolicy = await import("../proxy/row-policy");
  rowPolicy.resetRowPolicyCatalogCacheForTests();
  const acl = await import("../proxy/acl");
  const { readAccessYamlVersion } = await import("../admin/access-config.js");
  const fresh = await readAccessYamlVersion(projectRoot);
  const session = await preview.buildRowPolicyPreviewSession({
    roleId: "east_role",
    role: DRAFT,
    baseConfig: parse(fresh.raw) as AccessConfig,
    baseAccessVersion: fresh.version
  });
  return { preview, acl, session };
}

describe("row-policy preview — summarization and slice yielding (SC-09)", () => {
  it("impact covers every Agent that reaches an affected table", async () => {
    const { session } = await setup();
    expect(session.impact.tables.length).toBe(TABLE_COUNT);
    expect(session.impact.agentIds).toEqual(["agent_a", "agent_b", "agent_c"]);
  });

  it("two Agents with the same Role Set share one resolution and one Role compile", async () => {
    const { preview, acl, session } = await setup();
    const resolutionsBefore = acl.previewFinalRowsOnlyResolutionCountForTests();
    const compilesBefore = acl.policyRoleCompileInvocationsForTests();
    const outcomes = await preview.previewSessionTables(session);
    expect(outcomes.length).toBe(TABLE_COUNT);
    for (const outcome of outcomes) {
      expect((outcome.preview?.finalRowsByAgent ?? []).map((entry) => entry.agentId)).toEqual(["agent_a", "agent_b", "agent_c"]);
    }
    expect(acl.previewFinalRowsOnlyResolutionCountForTests() - resolutionsBefore).toBe(2);
    // Distinct Role combinations: [east_role] (agent_a + agent_b share) and
    // [other_role] (agent_c) -> at most one compile per combination.
    expect(acl.policyRoleCompileInvocationsForTests() - compilesBefore).toBeLessThanOrEqual(2);
  });

  it("the per-table loop yields the event loop while a multi-table preview runs", async () => {
    const { preview, session } = await setup();
    let ticks = 0;
    let running = true;
    const pump = (): void => {
      if (!running) return;
      ticks += 1;
      setImmediate(pump);
    };
    setImmediate(pump);
    const outcomes = await preview.previewSessionTables(session);
    running = false;
    expect(outcomes.length).toBe(TABLE_COUNT);
    expect(ticks).toBeGreaterThanOrEqual(Math.floor(TABLE_COUNT / 8));
  });
});
