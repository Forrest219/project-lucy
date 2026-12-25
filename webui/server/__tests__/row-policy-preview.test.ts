import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeCandidateDigest } from "../config-digest";
import { buildServer } from "../index";
import type { AccessConfig } from "../proxy/identity";
import type { RowGrant } from "../proxy/row-policy";

/**
 * Lucy v0.25 — L25-14 R2 最终行约束预览 (§3.2 / §5.2 / §5.3, V08–V13).
 *
 * Under test:
 *  - the union across Roles keeps the DNF shape (OR-of-AND) and is never flattened;
 *  - two restricted Roles preview as TWO OR branches, never as 「行权限：全部行」;
 *  - one 「全部行」 Role makes the union 「全部行」;
 *  - an Agent with personal row limits yields the AND result next to the union;
 *  - the preview never touches the disk;
 *  - the preview is bound to a candidate digest and reports the baseline version.
 */

import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

/**
 * REQ-0172 W2a evidence — passthrough wrappers over `node:fs/promises` counting
 * the REAL underlying probes (`readFile` content read, `readdir` listing,
 * `stat` metadata touch), so the scale test can assert them truthfully instead
 * of reasoning about intermediate caches. Every call delegates to the actual
 * implementation unchanged.
 */
const fsProbeCounts = { readFile: 0, readdir: 0, stat: 0 };

function resetFsProbeCounts(): void {
  fsProbeCounts.readFile = 0;
  fsProbeCounts.readdir = 0;
  fsProbeCounts.stat = 0;
}

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: (...args: Parameters<typeof actual.readFile>) => {
      fsProbeCounts.readFile += 1;
      return actual.readFile(...args);
    },
    readdir: (...args: Parameters<typeof actual.readdir>) => {
      fsProbeCounts.readdir += 1;
      return actual.readdir(...args);
    },
    stat: (...args: Parameters<typeof actual.stat>) => {
      fsProbeCounts.stat += 1;
      return actual.stat(...args);
    }
  };
});

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
      - name: category
`;

const FIN_LEDGER_OVERLAY_YAML = `columns:
  - name: region
measures:
  - name: total_sales
`;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`;

const TOOLS = `      tools:
        - lucy_query`;

function scopedRole(roleId: string, value: string): string {
  return `  ${roleId}:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: ${value}
${TOOLS}`;
}

function allRowsRole(roleId: string): string {
  return `  ${roleId}:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          row_access: all
${TOOLS}`;
}

function accessYaml(rolesBlock: string, usersBlock: string): string {
  return `roles:
${rolesBlock}
users:
${usersBlock}
defaults:
  deny_tools: []
`;
}

const TWO_RESTRICTED_ROLES = accessYaml(
  `${scopedRole("east_role", "East")}\n${scopedRole("west_role", "West")}`,
  `  - id: or_agent
    roles: [east_role, west_role]
    enabled: true
    tokens: []
  - id: constrained_agent
    role: east_role
    enabled: true
    constraints:
      sources:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          predicates:
            - field: region
              op: eq
              value: East
    tokens: []
`
);

const ONE_ALL_ROWS_ROLE = accessYaml(
  `${scopedRole("east_role", "East")}\n${allRowsRole("all_role")}`,
  `  - id: all_wins_agent
    roles: [east_role, all_role]
    enabled: true
    tokens: []
`
);

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(accessYamlText: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-preview-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYamlText, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    FIN_SCHEMA_YAML,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "fin_ledger.yaml"),
    FIN_LEDGER_OVERLAY_YAML,
    "utf8"
  );
  return root;
}

async function loadPreview() {
  vi.resetModules();
  const preview = await import("../proxy/row-policy-preview");
  const rowPolicy = await import("../proxy/row-policy");
  rowPolicy.resetRowPolicyCatalogCacheForTests();
  return preview;
}

const TABLE = { connection: "warehouse", schema: "fin", name: "fin_ledger" };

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

describe("R2 computeFinalRowsForTable — union keeps the DNF shape", () => {
  it("two restricted Roles preview as TWO OR branches, never as 全部行", async () => {
    const { computeFinalRowsForTable } = await loadPreview();
    const computed = computeFinalRowsForTable(
      { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" },
      [
        {
          roleId: "east_role",
          grant: {
            kind: "scoped",
            digest: "east",
            predicates: [{ field: "region", sourceName: "fin_ledger", op: "eq", value: "East" }],
            orArms: [[{ field: "region", sourceName: "fin_ledger", op: "eq", value: "East" }]]
          }
        },
        {
          roleId: "west_role",
          grant: {
            kind: "scoped",
            digest: "west",
            predicates: [{ field: "region", sourceName: "fin_ledger", op: "eq", value: "West" }],
            orArms: [[{ field: "region", sourceName: "fin_ledger", op: "eq", value: "West" }]]
          }
        }
      ],
      []
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    expect(computed.preview.effectiveRowGrant.kind).toBe("scoped");
    if (computed.preview.effectiveRowGrant.kind !== "scoped") return;
    // Two OR branches — NOT flattened into one AND, NOT 全部行.
    expect(computed.preview.effectiveRowGrant.orArms).toHaveLength(2);
    expect(computed.preview.roleIds).toEqual(["east_role", "west_role"]);
    expect(computed.preview.displayShape).toBe("OR-of-AND");
  });

  it("one 全部行 Role makes the union 全部行", async () => {
    const { computeFinalRowsForTable } = await loadPreview();
    const computed = computeFinalRowsForTable(
      { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" },
      [
        {
          roleId: "east_role",
          grant: {
            kind: "scoped",
            digest: "east",
            predicates: [{ field: "region", sourceName: "fin_ledger", op: "eq", value: "East" }],
            orArms: [[{ field: "region", sourceName: "fin_ledger", op: "eq", value: "East" }]]
          }
        },
        { roleId: "all_role", grant: { kind: "all" } }
      ],
      []
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    expect(computed.preview.effectiveRowGrant).toEqual({ kind: "all" });
  });

  it("no applicable grant is NOT 全部行", async () => {
    const { computeFinalRowsForTable } = await loadPreview();
    const computed = computeFinalRowsForTable(
      { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" },
      [],
      []
    );
    expect(computed.ok).toBe(false);
    if (computed.ok) return;
    expect(computed.reason).toBe("row_policy_no_applicable_grant");
  });

  it("an Agent missing this table's FinalRows fails closed and does not inherit the global union", async () => {
    const { computeFinalRowsForTable } = await loadPreview();
    const grant = {
      kind: "scoped" as const,
      digest: "east",
      predicates: [{ field: "region", sourceName: "fin_ledger", op: "eq" as const, value: "East" }],
      orArms: [[{ field: "region", sourceName: "fin_ledger", op: "eq" as const, value: "East" }]]
    };
    const computed = computeFinalRowsForTable(
      { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" },
      [{ roleId: "east_role", grant }],
      [{ agentId: "agent-without-key", finalRowsBySource: {} }]
    );
    expect(computed.ok).toBe(false);
    if (computed.ok) return;
    expect(computed.reason).toBe("row_policy_no_applicable_grant");
  });
});

describe("R2 previewRowPolicyDraft — the in-memory candidate", () => {
  it("keeps policy_compile maxSliceMs under 50ms for a scoped role preview", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft, readLastCompileSliceMaxMs } = await loadPreview();
    let maxDelayMs = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      maxDelayMs = Math.max(maxDelayMs, now - last - 10);
      last = now;
    }, 10);
    try {
      const outcome = await previewRowPolicyDraft({
        roleId: "east_role",
        role: {
          permission_model_version: 2,
          allow: {
            connections: ["warehouse"],
            tableSelectors: [
              {
                connection: "warehouse",
                schema: "fin",
                names: ["fin_ledger"],
                row_access: "scoped",
                row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
              }
            ],
            tools: ["lucy_query"]
          }
        },
        tables: [TABLE]
      });
      expect(outcome.ok).toBe(true);
    } finally {
      clearInterval(timer);
    }
    expect(readLastCompileSliceMaxMs()).toBeGreaterThan(0);
    expect(readLastCompileSliceMaxMs()).toBeLessThan(50);
    expect(maxDelayMs).toBeLessThan(50);
  });

  it("previews the union across Roles and the AND result of an Agent with personal row limits", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft } = await loadPreview();

    const outcome = await previewRowPolicyDraft({
      roleId: "east_role",
      role: {
        permission_model_version: 2,
        allow: {
          connections: ["warehouse"],
          tableSelectors: [
            {
              connection: "warehouse",
              schema: "fin",
              names: ["fin_ledger"],
              row_access: "scoped",
              row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
            }
          ],
          tools: ["lucy_query"]
        }
      },
      tables: [TABLE]
    });

    expect(outcome.ok).toBe(true);
    const table = outcome.tables[0]!;
    expect(table.error).toBeUndefined();
    expect(table.preview).toBeDefined();
    if (!table.preview) return;

    // The union across the two restricted Roles keeps two OR branches.
    expect(table.preview.effectiveRowGrant.kind).toBe("scoped");
    if (table.preview.effectiveRowGrant.kind !== "scoped") return;
    expect(table.preview.effectiveRowGrant.orArms).toHaveLength(2);

    // The Agent with personal row limits shows the AND result next to the union.
    const constrained = table.preview.finalRowsByAgent.find((item) => item.agentId === "constrained_agent");
    expect(constrained).toBeDefined();
    if (!constrained) return;
    expect(constrained.finalRows.kind).toBe("scoped");
    if (constrained.finalRows.kind !== "scoped") return;
    // (region=East) ∧ (region=East) OR (region=West) ∧ (region=East) → the second arm is pruned.
    expect(constrained.finalRows.orArms).toHaveLength(1);
    expect(constrained.finalRows.orArms[0]).toHaveLength(2);
  });

  it("one 全部行 Role makes the previewed union 全部行", async () => {
    projectRoot = await makeProject(ONE_ALL_ROWS_ROLE);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft } = await loadPreview();

    const outcome = await previewRowPolicyDraft({ roleId: "east_role", tables: [TABLE] });
    expect(outcome.ok).toBe(true);
    const table = outcome.tables[0]!;
    expect(table.preview?.effectiveRowGrant).toEqual({ kind: "all" });
  });

  it("shares only eligible peers with the same Role Set and preserves the constrained Agent's rows", async () => {
    const users = `  - id: plain_a
    roles: [east_role, west_role]
    enabled: true
    tokens: []
  - id: limited
    roles: [east_role, west_role]
    enabled: true
    constraints:
      sources:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          predicates:
            - field: region
              op: eq
              value: East
    tokens: []
  - id: plain_b
    roles: [east_role, west_role]
    enabled: true
    tokens: []`;
    projectRoot = await makeProject(accessYaml(`${scopedRole("east_role", "East")}\n${scopedRole("west_role", "West")}`, users));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview, acl } = await loadPreviewModules();
    const before = acl.previewFinalRowsOnlyResolutionCountForTests();
    const outcome = await preview.previewRowPolicyDraft({ roleId: "east_role", tables: [TABLE] });

    expect(outcome.ok).toBe(true);
    expect(outcome.confirmation).toBeDefined();
    expect(acl.previewFinalRowsOnlyResolutionCountForTests() - before).toBe(2);
    const rows = outcome.tables[0]?.preview?.finalRowsByAgent;
    expect(rows?.map((entry) => entry.agentId)).toEqual(["plain_a", "limited", "plain_b"]);
    expect(rows?.[0]?.finalRows).toMatchObject({ kind: "scoped", orArms: [expect.any(Array), expect.any(Array)] });
    expect(rows?.[2]?.finalRows).toEqual(rows?.[0]?.finalRows);
    expect(rows?.[1]?.finalRows).toMatchObject({
      kind: "scoped",
      orArms: [[expect.objectContaining({ value: "East" }), expect.objectContaining({ value: "East" })]]
    });
  });

  it("leaves the disk unchanged", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft } = await loadPreview();

    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    const before = await readFile(accessPath, "utf8");
    const schemaBefore = await readFile(
      path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
      "utf8"
    );

    await previewRowPolicyDraft({
      roleId: "east_role",
      role: {
        permission_model_version: 2,
        allow: {
          connections: ["warehouse"],
          tableSelectors: [
            {
              connection: "warehouse",
              schema: "fin",
              names: ["fin_ledger"],
              row_access: "scoped",
              row_policy: { predicates: [{ field: "region", op: "eq", value: "North" }] }
            }
          ],
          tools: ["lucy_query"]
        }
      },
      tables: [TABLE]
    });

    expect(await readFile(accessPath, "utf8")).toBe(before);
    expect(
      await readFile(path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), "utf8")
    ).toBe(schemaBefore);
  });

  it("binds the result to a candidate digest and reports the baseline policy version", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft } = await loadPreview();

    const raw = await readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    const currentConfig = parse(raw) as Record<string, unknown>;
    const draftRole = {
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["fin_ledger"],
            row_access: "scoped",
            row_policy: { predicates: [{ field: "region", op: "eq", value: "North" }] }
          }
        ],
        tools: ["lucy_query"]
      }
    };
    // REQ-0260 HWS-02 — the digest binds THIS Role's candidate, not the whole
    // document, so an unrelated Role's concurrent write cannot invalidate it.
    const expectedCandidateDigest = computeCandidateDigest({
      roleId: "east_role",
      role: draftRole
    });

    const outcome = await previewRowPolicyDraft({
      roleId: "east_role",
      role: draftRole,
      tables: [TABLE]
    });

    expect(outcome.candidateDigest).toBe(expectedCandidateDigest);
    expect(outcome.candidateDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(outcome.basePolicyVersion).toMatch(/^[0-9a-f]{64}$/);

    // A different draft ⇒ a different candidate digest ⇒ the previous preview is stale.
    const other = await previewRowPolicyDraft({
      roleId: "east_role",
      role: {
        ...draftRole,
        allow: {
          ...draftRole.allow,
          tableSelectors: [
            {
              ...draftRole.allow.tableSelectors[0]!,
              row_policy: { predicates: [{ field: "region", op: "eq", value: "South" }] }
            }
          ]
        }
      },
      tables: [TABLE]
    });
    expect(other.candidateDigest).not.toBe(outcome.candidateDigest);
  });

  it("requestedOnly catalogs and returns only the asked table, and does not sign a confirmation", async () => {
    projectRoot = await makeProject(accessYaml(
      `  wide_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin_ledger, fin_budget]
          row_access: all
      tools:
        - lucy_query`,
      `  - id: reader
    roles: [wide_role]
    enabled: true
    tokens: []
`
    ));
    await writeFile(path.join(projectRoot, "ktx.yaml"), `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
      - fin.fin_budget
`, "utf8");
    await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"), `tables:
  fin_ledger:
    table: fin.fin_ledger
    columns:
      - name: region
  fin_budget:
    table: fin.fin_budget
    columns:
      - name: region
`, "utf8");
    await writeFile(path.join(projectRoot, "semantic-layer", "warehouse", "fin_budget.yaml"), `columns:
  - name: region
`, "utf8");
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft, createRowPolicyPreviewWindow } = await loadPreview();

    const fullWindow = createRowPolicyPreviewWindow();
    const full = await previewRowPolicyDraft({
      roleId: "wide_role",
      tables: [TABLE],
      window: fullWindow
    });
    expect(full.tables.map((table) => table.requested.name).sort()).toEqual(["fin_budget", "fin_ledger"]);
    expect(full.confirmation).toBeDefined();
    expect(fullWindow.counts.fieldCatalogReads).toBeGreaterThanOrEqual(2);

    const displayWindow = createRowPolicyPreviewWindow();
    const display = await previewRowPolicyDraft({
      roleId: "wide_role",
      tables: [TABLE],
      requestedOnly: true,
      window: displayWindow
    });
    expect(display.tables).toHaveLength(1);
    expect(display.tables[0]?.requested.name).toBe("fin_ledger");
    expect(display.confirmation).toBeUndefined();
    expect(displayWindow.counts.fieldCatalogReads).toBe(1);
    expect(displayWindow.counts.fieldCatalogReads).toBeLessThan(fullWindow.counts.fieldCatalogReads);

    const saveWindow = createRowPolicyPreviewWindow();
    const save = await previewRowPolicyDraft({
      roleId: "wide_role",
      tables: [TABLE],
      requestedOnly: true,
      confirmationOnly: true,
      window: saveWindow
    });
    expect(save.tables).toEqual([]);
    expect(save.confirmation).toBeDefined();
    expect(save.confirmation?.affectedTables.map((table) => table.sourceName).sort()).toEqual(["fin_budget", "fin_ledger"]);
    // Catalog reads dedupe by (connection, schema) file, not per table.
    expect(saveWindow.counts.fieldCatalogReads).toBe(1);
  });

  it("requestedOnly resolves a physical alias onto the runtime table and echoes the asked name", async () => {
    projectRoot = await makeProject(accessYaml(
      `  alias_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [fin.fin_ledger]
          row_access: all
      tools:
        - lucy_query`,
      `  - id: reader
    roles: [alias_role]
    enabled: true
    tokens: []
`
    ));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft, createRowPolicyPreviewWindow } = await loadPreview();

    const window = createRowPolicyPreviewWindow();
    const asked = { connection: "warehouse", schema: "Fin", name: "fin.fin_ledger" };
    const display = await previewRowPolicyDraft({
      roleId: "alias_role",
      tables: [asked],
      requestedOnly: true,
      window
    });
    expect(display.ok).toBe(true);
    expect(display.confirmation).toBeUndefined();
    expect(display.tables).toHaveLength(1);
    expect(display.tables[0]?.tableKey).toMatchObject({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger"
    });
    expect(display.tables[0]?.requested).toEqual(asked);
    expect(window.counts.fieldCatalogReads).toBe(1);

    const missWindow = createRowPolicyPreviewWindow();
    const miss = await previewRowPolicyDraft({
      roleId: "alias_role",
      tables: [{ connection: "warehouse", schema: "fin", name: "not_in_role" }],
      requestedOnly: true,
      window: missWindow
    });
    expect(miss.ok).toBe(false);
    expect(miss.confirmation).toBeUndefined();
    expect(miss.tables).toHaveLength(1);
    expect(miss.tables[0]?.requested.name).toBe("not_in_role");
    expect(miss.tables[0]?.error?.reason).toBe("row_policy_no_applicable_grant");
    expect(missWindow.counts.fieldCatalogReads).toBe(0);
  });

  it("requestedOnly with an operation does not mint a confirmation or a preview proof", async () => {
    projectRoot = await makeProject(ONE_ALL_ROWS_ROLE);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    vi.resetModules();
    const rowPolicy = await import("../proxy/row-policy");
    rowPolicy.resetRowPolicyCatalogCacheForTests();
    const { sharedPreviewProofLifecycle } = await import("../admin/row-policy-confirmation.js");
    const mint = vi.spyOn(sharedPreviewProofLifecycle, "mint");
    const { previewRowPolicyDraft } = await import("../proxy/row-policy-preview");
    try {
      const proof = {
        projectId: projectRoot,
        actorAccountId: "acct",
        actorIdentityId: "actor"
      };
      const patched = await previewRowPolicyDraft({
        roleId: "all_role",
        tables: [TABLE],
        requestedOnly: true,
        proof: { ...proof, operation: "role.patch" }
      });
      const copied = await previewRowPolicyDraft({
        roleId: "copy_target",
        tables: [TABLE],
        requestedOnly: true,
        proof: { ...proof, operation: "role.copy", copySourceRoleId: "all_role" }
      });
      expect(patched.confirmation).toBeUndefined();
      expect(copied.confirmation).toBeUndefined();
      expect(mint).not.toHaveBeenCalled();
    } finally {
      mint.mockRestore();
    }
  });

  it("reports the catalog provenance for the previewed table", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { previewRowPolicyDraft } = await loadPreview();

    const outcome = await previewRowPolicyDraft({ roleId: "east_role", tables: [TABLE] });
    const table = outcome.tables[0]!;
    expect(table.catalog.status).toBe("loaded");
    expect(table.catalog.catalogLoaded).toBe(true);
    expect(table.catalog.manifestPathDigest).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("R2 preview route — POST /api/admin/roles/preview-row-policy", () => {
  it("returns the preview, the candidate digest and the baseline version", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";

    const app = buildServer();
    // `buildServer()` already wires `registerRowPolicyRoutes` (the route is
    // registered in `webui/server/index.ts`); registering it again here would
    // declare the same method+path twice.
    await app.ready();

    const res = await request(app.server)
      .post("/api/admin/roles/preview-row-policy")
      .send({ roleId: "east_role", tables: [TABLE] })
      .expect(200);

    expect(res.body.data.ok).toBe(true);
    expect(res.body.data.candidateDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.data.basePolicyVersion).toMatch(/^[0-9a-f]{64}$/);
    const table = res.body.data.tables[0];
    expect(table.preview.effectiveRowGrant.kind).toBe("scoped");
    expect(table.preview.effectiveRowGrant.orArms).toHaveLength(2);
    expect(table.catalog.status).toBe("loaded");
  });

  it("rejects a malformed request", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";

    const app = buildServer();
    await app.ready();

    await request(app.server)
      .post("/api/admin/roles/preview-row-policy")
      .send({ tables: [TABLE] })
      .expect(400);
    await request(app.server)
      .post("/api/admin/roles/preview-row-policy")
      .send({ roleId: "east_role", tables: [] })
      .expect(400);
  });

  it("does not mint a preview proof when the display request carries an operation", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { sharedPreviewProofLifecycle } = await import("../admin/row-policy-confirmation.js");
    const mint = vi.spyOn(sharedPreviewProofLifecycle, "mint");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .post("/api/admin/roles/preview-row-policy")
        .send({ roleId: "east_role", tables: [TABLE], requestedOnly: true, operation: "role.patch" })
        .expect(200);
      expect(res.body.data.confirmation).toBeUndefined();
      expect(mint).not.toHaveBeenCalled();
    } finally {
      mint.mockRestore();
      await app.close();
    }
  });
});

// ─── REQ-0172 W2a — request-scoped strict preview memo ──────────────────────────
//
// Focused evidence for the Wave 2a contract:
// - 200 tables × 500 same-Role Agents (each with DIFFERENT personal constraints):
//   the shared Role compiles exactly ONCE per phase; every canonical source's
//   field catalog and every connection's capability are read AT MOST once per
//   phase through the session window, which backs BOTH the compile-inputs digest
//   and the per-table preview (matching provenance);
// - equal preview/strict: the strict recompute of the SAME candidate succeeds,
//   produces the identical outcome and re-reads within ITS OWN fresh window —
//   while drift drafts / baselines keep their exact mismatch diagnostics;
// - output ordering: tables in canonical order, Agents in configuration order;
// - disabled / unsatisfiable-denial / absent-Role semantics stay per-Agent and
//   never merge across identities.

const WIDE_TABLE_COUNT = 200;
const WIDE_AGENT_COUNT = 500;

function wideTableName(index: number): string {
  return `t${String(index).padStart(3, "0")}`;
}

function wideAgentId(index: number): string {
  return `agent_${String(index).padStart(3, "0")}`;
}

function wideSchemaYaml(): string {
  const lines = ["tables:"];
  for (let index = 1; index <= WIDE_TABLE_COUNT; index += 1) {
    lines.push(`  ${wideTableName(index)}:`);
    lines.push(`    table: fin.${wideTableName(index)}`);
    lines.push(`    columns:`);
    lines.push(`      - name: region`);
  }
  return `${lines.join("\n")}\n`;
}

function wideKtxYaml(): string {
  const names = Array.from({ length: WIDE_TABLE_COUNT }, (_, index) => wideTableName(index + 1));
  return `connections:\n  warehouse:\n    driver: mysql\n    enabled_tables:\n${names
    .map((name) => `      - fin.${name}`)
    .join("\n")}\n`;
}

function wideAccessYaml(): string {
  const names = Array.from({ length: WIDE_TABLE_COUNT }, (_, index) => wideTableName(index + 1));
  // Selector names are REVERSED on purpose: the impact surface must still come
  // out in canonical (sorted) order.
  const roleBlock = `  wide_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [${[...names].reverse().join(", ")}]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_query`;
  const userLines: string[] = [];
  // Agents are registered in DESCENDING id order on purpose: the preview must
  // report them in CONFIGURATION order, not sorted order.
  for (let index = WIDE_AGENT_COUNT; index >= 1; index -= 1) {
    userLines.push(`  - id: ${wideAgentId(index)}`);
    userLines.push(`    roles: [wide_role]`);
    userLines.push(`    enabled: true`);
    userLines.push(`    constraints:`);
    userLines.push(`      sources:`);
    userLines.push(`        - connection: warehouse`);
    userLines.push(`          schema: fin`);
    userLines.push(`          names: [${wideTableName(1)}]`);
    userLines.push(`          predicates:`);
    userLines.push(`            - field: region`);
    userLines.push(`              op: in`);
    userLines.push(`              values: ["East", "extra_${index}"]`);
    userLines.push(`    tokens: []`);
  }
  return `roles:\n${roleBlock}\nusers:\n${userLines.join("\n")}\ndefaults:\n  deny_tools: []\n`;
}

async function makeWideProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-preview-wide-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), wideKtxYaml(), "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), wideAccessYaml(), "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    wideSchemaYaml(),
    "utf8"
  );
  return root;
}

async function loadPreviewModules() {
  vi.resetModules();
  const preview = await import("../proxy/row-policy-preview");
  const rowPolicy = await import("../proxy/row-policy");
  rowPolicy.resetRowPolicyCatalogCacheForTests();
  const acl = await import("../proxy/acl.js");
  const { getAccessConfig } = await import("../proxy/identity.js");
  const { readAccessYamlVersion } = await import("../admin/access-config.js");
  return { preview, acl, getAccessConfig, readAccessYamlVersion };
}

// ─── twin same-named-table fixture ──────────────────────────────────────────────
//
// The source map keys sources by (connection, sourceName), so ONE connection
// can never declare the same source name under two schemas. The cross-schema
// same-name surface therefore materializes as the same `ledger` source under
// different schema/connection pairs: primary/fin/ledger, mirror/fin/ledger and
// archive/dw/ledger. Each gets its OWN Role and Agents; the attribution must
// keep them independent by canonical (connection, schema, name) identity.

const TWIN_KTX_YAML = `connections:
  primary:
    driver: mysql
    enabled_tables:
      - fin.ledger
  mirror:
    driver: mysql
    enabled_tables:
      - fin.ledger
  archive:
    driver: mysql
    enabled_tables:
      - dw.ledger
`;

function twinSchemaYaml(physical: string): string {
  return `tables:
  ledger:
    table: ${physical}
    columns:
      - name: region
`;
}

function twinRole(roleId: string, connection: string, schema: string, value: string): string {
  return `  ${roleId}:
    permission_model_version: 2
    allow:
      connections: [${connection}]
      tableSelectors:
        - connection: ${connection}
          schema: ${schema}
          names: [ledger]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: ${value}
      tools:
        - lucy_query`;
}

const TWIN_ACCESS_YAML = accessYaml(
  `${twinRole("primary_fin_role", "primary", "fin", "East")}\n${twinRole(
    "mirror_fin_role",
    "mirror",
    "fin",
    "West"
  )}\n${twinRole("archive_dw_role", "archive", "dw", "North")}`,
  `  - id: agent_primary
    roles: [primary_fin_role]
    enabled: true
    tokens: []
  - id: agent_mirror
    roles: [mirror_fin_role]
    enabled: true
    tokens: []
  - id: agent_archive
    roles: [archive_dw_role]
    enabled: true
    tokens: []
  - id: agent_dual
    roles: [primary_fin_role, mirror_fin_role]
    enabled: true
    tokens: []
`
);

async function makeTwinProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-preview-twin-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "primary", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mirror", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "archive", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), TWIN_KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), TWIN_ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "primary", "_schema", "fin.yaml"), twinSchemaYaml("fin.ledger"), "utf8");
  await writeFile(path.join(root, "semantic-layer", "mirror", "_schema", "fin.yaml"), twinSchemaYaml("fin.ledger"), "utf8");
  await writeFile(path.join(root, "semantic-layer", "archive", "_schema", "dw.yaml"), twinSchemaYaml("dw.ledger"), "utf8");
  return root;
}

describe("REQ-0172 W2a — request-scoped strict preview memo", () => {
  it(
    "200 tables × 500 same-Role Agents: one role compile, one catalog read per source, ordered per-Agent output",
    { timeout: 120_000 },
    async () => {
      projectRoot = await makeWideProject();
      process.env.KTX_PROJECT_ROOT = projectRoot;
      process.env.LUCY_CONTENT_ROOT = ".";
      const { preview, acl, getAccessConfig, readAccessYamlVersion } = await loadPreviewModules();

      const baseConfig = await getAccessConfig({ fresh: true });
      const baseVersion = await readAccessYamlVersion(projectRoot);

      // Underlying-probe evidence: every readFile / readdir / stat from here on
      // is attributed to the preview phase under measurement.
      resetFsProbeCounts();
      const session = await preview.buildRowPolicyPreviewSession({
        roleId: "wide_role",
        baseConfig,
        baseAccessVersion: baseVersion.version
      });
      const buildProbes = { ...fsProbeCounts };

      // The COMPLETE impact surface: 200 tables × all 500 Agents.
      expect(session.impact.tables).toHaveLength(WIDE_TABLE_COUNT);
      expect(session.impact.agentIds).toHaveLength(WIDE_AGENT_COUNT);

      // Session build: one capability read for the single connection and one
      // field-catalog read per canonical source for the compile-inputs digest.
      expect(session.window.counts).toEqual({ capabilityReads: 1, fieldCatalogReads: 1 });
      // Exactly ONE shared Role exists: ONE truthful compile for the whole phase.
      expect(session.window.roleCompileMemo.compileCount()).toBe(1);
      expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);

      resetFsProbeCounts();
      const outcomes = await preview.previewSessionTables(session);
      const tableProbes = { ...fsProbeCounts };

      // 200 tables × 500 Agents later: still exactly one role compile and no
      // second round of per-table catalog / capability reads.
      expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
      expect(session.window.roleCompileMemo.compileCount()).toBe(1);
      expect(session.window.counts).toEqual({ capabilityReads: 1, fieldCatalogReads: WIDE_TABLE_COUNT });

      // TRUE underlying probes of the warm per-table phase (200 tables × 500
      // Agents, measured via the fs/promises probe wrappers above):
      // - readFile = 0 — ZERO content re-reads: every window hit and every
      //   phase-catalog hit serves from memory;
      // - readdir = 0, stat = 0 — since the Day-0 follow-up phase memo, the
      //   per-Agent constraint bindings hit the PHASE's per-source entries
      //   (fresh phase facts); no per-binding stat/epoch signature
      //   revalidation against the process-global display cache at all.
      //   Residual work is O(1) memo lookups, never O(tables × Agents).
      expect(tableProbes.readFile).toBe(0);
      expect(tableProbes.readdir).toBe(0);
      expect(tableProbes.stat).toBe(0);

      // The build phase reads field content AT MOST once per canonical source
      // (measured after the phase memo: ~211 readFile = 1 shared manifest
      // read/parse + 200 overlay-attempts + ~10 config/infra; ~200 readdir =
      // one resolve-Manifest scan per source; ~0 stat — the strict phase no
      // longer performs per-source signature revalidation).
      expect(buildProbes.readFile).toBeLessThanOrEqual(2 * WIDE_TABLE_COUNT + 16);
      expect(buildProbes.readdir).toBeLessThanOrEqual(3 * WIDE_TABLE_COUNT);

      // Every table produced its constraints.
      expect(outcomes).toHaveLength(WIDE_TABLE_COUNT);
      for (const outcome of outcomes) {
        expect(outcome.error).toBeUndefined();
        expect(outcome.preview).toBeDefined();
      }

      // Output ordering — tables in canonical order (YAML order was reversed),
      // Agents in configuration order (ids were registered descending).
      expect(outcomes.map((outcome) => outcome.tableKey.sourceName)).toEqual(
        Array.from({ length: WIDE_TABLE_COUNT }, (_, index) => wideTableName(index + 1))
      );
      const constrainedTable = outcomes[0]!;
      expect(constrainedTable.tableKey.sourceName).toBe(wideTableName(1));
      const agentOrder = constrainedTable.preview!.finalRowsByAgent.map((entry) => entry.agentId);
      expect(agentOrder).toEqual(
        Array.from({ length: WIDE_AGENT_COUNT }, (_, index) => wideAgentId(WIDE_AGENT_COUNT - index))
      );

      // Per-Agent independence on the constrained table: every Agent's final
      // rows carry THEIR OWN constraint values and never a neighbour's.
      for (const index of [WIDE_AGENT_COUNT, WIDE_AGENT_COUNT - 1, 1]) {
        const entry = constrainedTable.preview!.finalRowsByAgent.find(
          (item) => item.agentId === wideAgentId(index)
        );
        expect(entry).toBeDefined();
        expect(entry!.finalRows.kind).toBe("scoped");
        if (entry!.finalRows.kind !== "scoped") continue;
        expect(entry!.finalRows.orArms).toHaveLength(1);
        const ownConstraint = entry!.finalRows.orArms[0]!.find((pred) => pred.op === "in");
        expect(ownConstraint?.values).toEqual(["East", `extra_${index}`]);
      }

      // An unconstrained table keeps exactly the Role's grant for every Agent.
      const plainTable = outcomes.find((outcome) => outcome.tableKey.sourceName === wideTableName(2))!;
      for (const entry of plainTable.preview!.finalRowsByAgent) {
        expect(entry.finalRows.kind).toBe("scoped");
        if (entry.finalRows.kind !== "scoped") continue;
        expect(entry.finalRows.orArms).toEqual([
          [expect.objectContaining({ field: "region", sourceName: wideTableName(2), op: "eq", value: "East" })]
        ]);
      }
    }
  );

  it("equal preview/strict: the SAME candidate verifies byte-identically; drift keeps exact diagnostics", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview, acl, readAccessYamlVersion } = await loadPreviewModules();

    const draftWest = {
      permission_model_version: 2,
      allow: {
        connections: ["warehouse"],
        tableSelectors: [
          {
            connection: "warehouse",
            schema: "fin",
            names: ["fin_ledger"],
            row_access: "scoped",
            row_policy: { predicates: [{ field: "region", op: "in", values: ["West", "WestExcluded"] }] }
          }
        ],
        tools: ["lucy_query"]
      }
    };

    const previewOutcome = await preview.previewRowPolicyDraft({
      roleId: "west_role",
      role: draftWest,
      tables: [TABLE]
    });
    expect(previewOutcome.ok).toBe(true);
    expect(previewOutcome.confirmation).toBeDefined();
    // Phase 1 compiled each candidate Role exactly once (east + west).
    const compilesAfterPreview = acl.policyRoleCompileInvocationsForTests();
    expect(compilesAfterPreview).toBe(2);

    const fresh = await readAccessYamlVersion(projectRoot);
    const freshConfig = parse(fresh.raw) as AccessConfig;

    // The strict recompute of the SAME candidate.
    const verification = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "west_role",
      role: draftWest,
      confirmation: previewOutcome.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    expect(verification.ok).toBe(true);
    expect(verification.session?.candidateDigest).toBe(previewOutcome.candidateDigest);
    expect(JSON.parse(JSON.stringify(verification.outcomes))).toEqual(
      JSON.parse(JSON.stringify(previewOutcome.tables))
    );
    // Phase independence: the strict window re-read (1 catalog + 1 capability)
    // and re-compiled (2 roles) with ITS OWN fresh window — no cross-phase reuse.
    expect(verification.session?.window.counts).toEqual({ capabilityReads: 1, fieldCatalogReads: 1 });
    expect(verification.session?.window.roleCompileMemo.compileCount()).toBe(2);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(compilesAfterPreview + 2);

    // A drifted draft keeps the exact candidate-mismatch diagnostic.
    const drifted = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "west_role",
      role: {
        ...draftWest,
        allow: {
          ...draftWest.allow,
          tableSelectors: [
            {
              ...draftWest.allow.tableSelectors[0]!,
              row_policy: { predicates: [{ field: "region", op: "eq", value: "South" }] }
            }
          ]
        }
      },
      confirmation: previewOutcome.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    expect(drifted.ok).toBe(false);
    expect(drifted.reason).toBe("candidate_mismatch");

    // REQ-0260 HWS-02 — a stale GLOBAL baseline from an UNRELATED Role does
    // not invalidate this confirmation: the strict recompute above (compile
    // inputs / impact / candidate digests) is the real fence.
    const staleBaseline = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "west_role",
      role: draftWest,
      confirmation: previewOutcome.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: "not-the-current-version"
    });
    expect(staleBaseline.ok).toBe(true);
  });

  it("per-Agent semantics stay independent: disabled skipped with disclosure / unsatisfiable denial / absent Role", async () => {
    // A) REQ-0294: a disabled Agent is skipped at the source with explicit disclosure
    // across display / confirmationOnly / requestedOnly, and does NOT block enabled peers.
    projectRoot = await makeProject(
      accessYaml(
        `${scopedRole("east_role", "East")}\n${scopedRole("west_role", "West")}`,
        `  - id: disabled_z
    name: 停用代理Z
    role: east_role
    enabled: false
    tokens: []
  - id: disabled_a
    role: east_role
    enabled: false
    tokens: []
  - id: ok_agent
    role: east_role
    enabled: true
    tokens: []
`
      )
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const first = await loadPreviewModules();
    const displayOutcome = await first.preview.previewRowPolicyDraft({ roleId: "east_role", tables: [TABLE] });
    expect(displayOutcome.ok).toBe(true);
    expect(displayOutcome.confirmation).toBeDefined();
    expect(displayOutcome.disabledSkippedCount).toBe(2);
    expect(displayOutcome.disabledSkippedAgents).toEqual([
      { agentId: "disabled_a", agentName: "disabled_a" },
      { agentId: "disabled_z", agentName: "停用代理Z" }
    ]);
    const displayTable = displayOutcome.tables.find((table) => table.tableKey.sourceName === "fin_ledger");
    expect(displayTable?.error).toBeUndefined();
    expect(displayTable?.preview?.finalRowsByAgent?.map((a) => a.agentId)).toEqual(["ok_agent"]);

    const confirmOnlyOutcome = await first.preview.previewRowPolicyDraft({
      roleId: "east_role",
      tables: [TABLE],
      confirmationOnly: true
    });
    expect(confirmOnlyOutcome.ok).toBe(true);
    expect(confirmOnlyOutcome.confirmation).toBeDefined();
    expect(confirmOnlyOutcome.disabledSkippedCount).toBe(2);
    expect(confirmOnlyOutcome.disabledSkippedAgents).toEqual([
      { agentId: "disabled_a", agentName: "disabled_a" },
      { agentId: "disabled_z", agentName: "停用代理Z" }
    ]);

    const requestedOnlyOutcome = await first.preview.previewRowPolicyDraft({
      roleId: "east_role",
      tables: [TABLE],
      requestedOnly: true
    });
    expect(requestedOnlyOutcome.ok).toBe(true);
    expect(requestedOnlyOutcome.disabledSkippedCount).toBe(2);
    expect(requestedOnlyOutcome.disabledSkippedAgents).toEqual([
      { agentId: "disabled_a", agentName: "disabled_a" },
      { agentId: "disabled_z", agentName: "停用代理Z" }
    ]);
    await rm(projectRoot, { recursive: true, force: true });

    // A2) REQ-0294 SC-02: Role bound ONLY to disabled Agents still succeeds and mints confirmation.
    projectRoot = await makeProject(
      accessYaml(
        `${scopedRole("east_role", "East")}\n${scopedRole("west_role", "West")}`,
        `  - id: only_disabled
    name: 仅停用代理
    role: east_role
    enabled: false
    tokens: []
`
      )
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const onlyDisabledMod = await loadPreviewModules();
    const onlyDisabledOutcome = await onlyDisabledMod.preview.previewRowPolicyDraft({
      roleId: "east_role",
      tables: [TABLE]
    });
    expect(onlyDisabledOutcome.ok).toBe(true);
    expect(onlyDisabledOutcome.confirmation).toBeDefined();
    expect(onlyDisabledOutcome.disabledSkippedCount).toBe(1);
    expect(onlyDisabledOutcome.disabledSkippedAgents).toEqual([
      { agentId: "only_disabled", agentName: "仅停用代理" }
    ]);
    await rm(projectRoot, { recursive: true, force: true });

    // B) an unsatisfiable personal constraint fails closed with its own reason.
    projectRoot = await makeProject(
      accessYaml(
        `${scopedRole("east_role", "East")}\n${scopedRole("west_role", "West")}`,
        `  - id: unsat_agent
    role: east_role
    enabled: true
    constraints:
      sources:
        - connection: warehouse
          schema: fin
          names: [fin_ledger]
          predicates:
            - field: region
              op: eq
              value: West
    tokens: []
  - id: ok_agent
    role: east_role
    enabled: true
    tokens: []
`
      )
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const second = await loadPreviewModules();
    const deniedOutcome = await second.preview.previewRowPolicyDraft({ roleId: "east_role", tables: [TABLE] });
    expect(deniedOutcome.ok).toBe(false);
    const deniedTable = deniedOutcome.tables.find((table) => table.tableKey.sourceName === "fin_ledger");
    expect(deniedTable?.error?.code).toBe("ROW_POLICY_PREVIEW_FAILED");
    expect(deniedTable?.error?.reason).toBe("final_rows_unsatisfiable");
    await rm(projectRoot, { recursive: true, force: true });

    // C) an Agent whose only Roles are ABSENT from the config never enters the surface.
    projectRoot = await makeProject(
      accessYaml(
        `${scopedRole("east_role", "East")}\n${scopedRole("west_role", "West")}`,
        `  - id: ghost_agent
    roles: [ghost_role]
    enabled: true
    tokens: []
  - id: ok_agent
    role: east_role
    enabled: true
    tokens: []
`
      )
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const third = await loadPreviewModules();
    const absentOutcome = await third.preview.previewRowPolicyDraft({ roleId: "east_role", tables: [TABLE] });
    expect(absentOutcome.ok).toBe(true);
    const absentTable = absentOutcome.tables.find((table) => table.tableKey.sourceName === "fin_ledger");
    expect(absentTable?.preview?.finalRowsByAgent.map((entry) => entry.agentId)).toEqual(["ok_agent"]);
  });

  it("same-named tables in two schemas/connections keep independent Role/Agent attribution; both preview paths succeed", async () => {
    projectRoot = await makeTwinProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview, getAccessConfig, readAccessYamlVersion } = await loadPreviewModules();
    const baseConfig = await getAccessConfig({ fresh: true });
    const baseVersion = await readAccessYamlVersion(projectRoot);

    const expectSingleScopedArm = (grant: RowGrant | undefined, value: string): void => {
      expect(grant?.kind).toBe("scoped");
      if (grant?.kind !== "scoped") return;
      expect(grant.orArms).toHaveLength(1);
      expect(grant.orArms[0]).toEqual([
        expect.objectContaining({ field: "region", sourceName: "ledger", op: "eq", value })
      ]);
    };

    // Change mirror_fin_role: agent_dual ALSO reaches primary/fin/ledger through
    // its other Role, so the complete impact covers the two same-named
    // fin.ledger twins — while the same-named archive/dw/ledger is untouched.
    const session = await preview.buildRowPolicyPreviewSession({
      roleId: "mirror_fin_role",
      baseConfig,
      baseAccessVersion: baseVersion.version
    });
    expect(session.impact.tables).toEqual([
      { connectionId: "mirror", schema: "fin", sourceName: "ledger" },
      { connectionId: "primary", schema: "fin", sourceName: "ledger" }
    ]);
    // Schema-aware attribution: archive_dw_role's same-named table is NOT among
    // the affected, so agent_archive must NOT enter the affected Agent set.
    expect(session.impact.agentIds).toEqual(["agent_dual", "agent_mirror", "agent_primary"]);

    const outcomes = await preview.previewSessionTables(session);
    expect(outcomes).toHaveLength(2);
    for (const outcome of outcomes) {
      expect(outcome.error).toBeUndefined();
      expect(outcome.preview).toBeDefined();
    }

    const primaryOutcome = outcomes.find((outcome) => outcome.tableKey.connectionId === "primary")!;
    const mirrorOutcome = outcomes.find((outcome) => outcome.tableKey.connectionId === "mirror")!;

    // Each twin is granted by exactly ITS OWN Role and reached by exactly the
    // Agents holding that Role — no cross-twin attribution.
    expect(primaryOutcome.preview!.roleIds).toEqual(["primary_fin_role"]);
    expect(primaryOutcome.preview!.finalRowsByAgent.map((entry) => entry.agentId)).toEqual([
      "agent_primary",
      "agent_dual"
    ]);
    expect(mirrorOutcome.preview!.roleIds).toEqual(["mirror_fin_role"]);
    expect(mirrorOutcome.preview!.finalRowsByAgent.map((entry) => entry.agentId)).toEqual([
      "agent_mirror",
      "agent_dual"
    ]);

    // The union carries exactly ONE branch — the owning Role's own value; the
    // twin's branch never bleeds across the (connection, schema, name) identity,
    // and agent_dual's per-table FinalRows keep THEIR OWN branch per twin.
    expectSingleScopedArm(primaryOutcome.preview!.effectiveRowGrant, "East");
    expectSingleScopedArm(mirrorOutcome.preview!.effectiveRowGrant, "West");
    for (const entry of primaryOutcome.preview!.finalRowsByAgent) {
      expectSingleScopedArm(entry.finalRows, "East");
    }
    for (const entry of mirrorOutcome.preview!.finalRowsByAgent) {
      expectSingleScopedArm(entry.finalRows, "West");
    }

    // The window read each affected connection/source exactly once for BOTH the
    // compile-inputs digest and the per-table preview; `archive` was never
    // touched, and the TWO Roles reaching an affected table compiled exactly
    // once for the phase (the relevance filter provably excludes `archive`).
    expect(session.window.counts).toEqual({ capabilityReads: 2, fieldCatalogReads: 2 });
    expect(session.window.roleCompileMemo.compileCount()).toBe(2);

    // The third same-named table previews on its OWN identity too.
    const archiveSession = await preview.buildRowPolicyPreviewSession({
      roleId: "archive_dw_role",
      baseConfig,
      baseAccessVersion: baseVersion.version
    });
    expect(archiveSession.impact.tables).toEqual([{ connectionId: "archive", schema: "dw", sourceName: "ledger" }]);
    expect(archiveSession.impact.agentIds).toEqual(["agent_archive"]);
    const archiveOutcomes = await preview.previewSessionTables(archiveSession);
    expect(archiveOutcomes).toHaveLength(1);
    expect(archiveOutcomes[0]!.error).toBeUndefined();
    expect(archiveOutcomes[0]!.preview!.roleIds).toEqual(["archive_dw_role"]);
    expect(archiveOutcomes[0]!.preview!.finalRowsByAgent.map((entry) => entry.agentId)).toEqual(["agent_archive"]);
    expectSingleScopedArm(archiveOutcomes[0]!.preview!.effectiveRowGrant, "North");

    // Both legitimate paths: the standalone preview signs a confirmation and the
    // strict pre-save recompute of the SAME candidate verifies it byte-identical.
    const draftOutcome = await preview.previewRowPolicyDraft({
      roleId: "mirror_fin_role",
      tables: [
        { connection: "mirror", schema: "fin", name: "ledger" },
        { connection: "primary", schema: "fin", name: "ledger" }
      ]
    });
    expect(draftOutcome.ok).toBe(true);
    expect(draftOutcome.confirmation).toBeDefined();

    const fresh = await readAccessYamlVersion(projectRoot);
    const freshConfig = parse(fresh.raw) as AccessConfig;
    const verification = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "mirror_fin_role",
      confirmation: draftOutcome.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    expect(verification.ok).toBe(true);
    expect(JSON.parse(JSON.stringify(verification.outcomes))).toEqual(
      JSON.parse(JSON.stringify(draftOutcome.tables))
    );
  });
});
