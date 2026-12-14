import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { parse as parseYaml } from "yaml";
import { buildServer } from "../index";
import { policyRoleCompileInvocationsForTests } from "../proxy/acl";
import type { RowPolicyPreviewWindow } from "../proxy/row-policy-preview";
import { computeRoleBaseObjectVersion, serializeBaseObjectVersion } from "../admin/access-config";
import { resetRowPolicyCapabilityCacheForTests } from "../proxy/row-policy-capability";
import { resetRowPolicyCatalogCacheForTests } from "../proxy/row-policy";
import { flushCausalDiagnosticsForTests, readCausalDiagnostics } from "../runtime/causal-diagnostics.js";

/**
 * REQ-0172 W2b — the locked Role PATCH phase window (Spec §2 锁内工作复用).
 *
 * Real-route evidence that one PATCH save creates exactly ONE in-window phase
 * (catalog / provenance / capability reads + one role-compile memo) shared by
 * resolveRoleForWrite, verifyRowPolicyPreviewConfirmation, buildRoleGateInput
 * and the RACS compile-inputs digest:
 *
 * - an identical compile identity is compiled AT MOST ONCE per window, keyed
 *   exactly per candidate / base configuration (a wide Role save compiles
 *   its candidate once and its base once — not once per consuming check);
 * - the drifted candidate compiles separately and is rejected by the strict
 *   recompute with the original reason BEFORE the gate/RACS checks run
 *   (decision order and reasons preserved), with zero write;
 * - the unlocked preflight phase keeps its OWN state and is not reused
 *   inside the window (a dryRun preflight compiles independently);
 * - a 200-table shared-predicate save stays legal and round-trips intact.
 */

import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

let observedPatchWindow: RowPolicyPreviewWindow | null = null;
vi.mock("../proxy/row-policy-preview.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../proxy/row-policy-preview.js")>();
  return {
    ...original,
    createRowPolicyPreviewWindow(...args: Parameters<typeof original.createRowPolicyPreviewWindow>) {
      observedPatchWindow = original.createRowPolicyPreviewWindow(...args);
      return observedPatchWindow;
    }
  };
});

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

const TABLE_COUNT = 200;
const TABLE_IDS = Array.from({ length: TABLE_COUNT }, (_, index) => `wide_${String(index).padStart(3, "0")}`);
const TABLE = { connection: "warehouse", schema: "fin", name: "wide_000" };

const FIN_SCHEMA_YAML = `tables:\n${TABLE_IDS.map(
  (id) => `  ${id}:\n    table: fin.${id}\n    columns:\n      - name: region\n      - name: category`
).join("\n")}\n`;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
${TABLE_IDS.map((id) => `      - fin.${id}`).join("\n")}
`;

function allowFor(value: string) {
  return {
    connections: ["warehouse"],
    tableSelectors: [
      {
        connection: "warehouse",
        schema: "fin",
        names: TABLE_IDS,
        row_access: "scoped",
        row_policy: { predicates: [{ field: "region", op: "eq", value }] }
      }
    ],
    tools: ["lucy_query"]
  };
}

const ACCESS_YAML = `roles:
  wide_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [${TABLE_IDS.join(", ")}]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_query
users:
  - id: agent_plain
    name: Plain agent
    enabled: true
    role: wide_role
    tokens: []
  - id: agent_constrained
    name: Constrained agent
    enabled: true
    role: wide_role
    constraints:
      sources:
        - connection: warehouse
          schema: fin
          names: [wide_000]
          predicates:
            - field: category
              op: eq
              value: A
    tokens: []
defaults:
  deny_tools: []
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
const openApps: Array<{ close: () => Promise<unknown> }> = [];

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-w2b-patch-window-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  return root;
}

function useProject(root: string): void {
  projectRoot = root;
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  resetRowPolicyCatalogCacheForTests();
  resetRowPolicyCapabilityCacheForTests();
}

async function accessText(): Promise<string> {
  return readFile(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
}

async function startApp() {
  const app = buildServer();
  await app.ready();
  openApps.push(app);
  return app;
}

// Real Fastify routes over `app.inject` — the full middleware/handler chain
// runs without binding a socket (the sandbox forbids listen()).
async function call(
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: unknown
): Promise<{ status: number; body: Record<string, any> }> {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) });
  return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, any> };
}

async function patchRole(app: FastifyInstance, payload: unknown) {
  observedPatchWindow = null;
  return call(app, "PATCH", "/api/admin/roles/wide_role", payload);
}

async function previewCandidate(app: FastifyInstance, value: string) {
  const preview = await call(app, "POST", "/api/admin/roles/preview-row-policy", {
    roleId: "wide_role",
    role: { permission_model_version: 2, allow: allowFor(value) },
    tables: [TABLE]
  });
  expect(preview.status).toBe(200);
  expect(preview.body.data.ok).toBe(true);
  expect(preview.body.data.confirmation).toBeTruthy();
  return preview;
}

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
});

afterEach(async () => {
  for (const app of openApps.splice(0)) {
    await app.close();
  }
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0172 W2b — locked Role PATCH phase window", () => {
  it("legacy save: ONE window compiles each identity once, catalog reads stay per source", async () => {
    useProject(await makeProject());
    const app = await startApp();

    // The UNLOCKED preflight keeps its own state: each check compiles
    // independently (candidate resolve 1 + gate old/new 2).
    const beforeDryRun = policyRoleCompileInvocationsForTests();
    const dryRun = await patchRole(app, { dryRun: true, patch: { allow: allowFor("South") } });
    expect(dryRun.status).toBe(200);
    expect(observedPatchWindow).toBeNull();
    const preflightCompiles = policyRoleCompileInvocationsForTests() - beforeDryRun;
    expect(preflightCompiles).toBe(3);

    const preview = await previewCandidate(app, "South");
    // REQ-0172 H-01 — standalone preview route disposes its request-scoped
    // previewWindow before streaming the response.
    expect(observedPatchWindow?.catalogPhase.disposed).toBe(true);
    expect(observedPatchWindow?.catalogPhase.entries.size).toBe(0);
    expect(observedPatchWindow?.catalogPhase.files.size).toBe(0);
    // The two Agents share the Role but keep their OWN personal outcomes:
    // the constrained Agent is narrowed per-agent, never merged globally.
    const wide0 = preview.body.data.tables.find(
      (entry: { tableKey: { sourceName: string } }) => entry.tableKey.sourceName === "wide_000"
    );
    expect(wide0).toBeTruthy();
    const finalRows = Object.fromEntries(
      (wide0.preview.finalRowsByAgent as Array<{ agentId: string; finalRows: unknown }>).map(
        (entry) => [entry.agentId, JSON.stringify(entry.finalRows)]
      )
    );
    expect(Object.keys(finalRows).sort()).toEqual(["agent_constrained", "agent_plain"]);
    expect(finalRows.agent_constrained).not.toBe(finalRows.agent_plain);

    const saved = await patchRole(app, {
      dryRun: false,
      patch: { allow: allowFor("South") },
      rowPolicyConfirmation: preview.body.data.confirmation
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data.written).toBe(true);
    expect(saved.body.data.status).toBe("committed");

    // THE shared window: the candidate compiled once and the base compiled
    // once — NOT once per consuming check (resolve / confirmation / gate).
    // (The global compile counter restarts at each commit, so the window's
    // OWN counters are the exact in-window evidence.)
    const window = observedPatchWindow;
    expect(window).not.toBeNull();
    expect(window!.sourceContext?.sourceMap?.forward.size).toBe(TABLE_COUNT);
    expect(window!.sourceContext?.enabledTables?.get("warehouse")?.size).toBe(TABLE_COUNT);
    expect(window!.roleCompileMemo.compileCount()).toBe(2);
    expect(window!.counts.capabilityReads).toBe(1);
    // Catalog reads dedupe by (connection, schema) file — one file per schema,
    // not one per table (row-policy-preview.ts compile-inputs loop).
    expect(window!.counts.fieldCatalogReads).toBe(1);
    // REQ-0172 H-01 — locked phase window is torn down before commit/reload
    // while keeping truthful counters intact.
    expect(window!.catalogPhase.disposed).toBe(true);
    expect(window!.catalogPhase.entries.size).toBe(0);
    expect(window!.catalogPhase.files.size).toBe(0);
    expect(window!.catalogPhase.manifestFileReads).toBe(1);

    // The legal 200-table save round-trips unmultiplied: ONE selector,
    // ONE predicate, 200 names.
    const written = parseYaml(await accessText()) as {
      roles: { wide_role: { allow: { tableSelectors: Array<{ names: string[]; row_policy: { predicates: unknown[] } }> } } };
    };
    const selectors = written.roles.wide_role.allow.tableSelectors;
    expect(selectors).toHaveLength(1);
    expect(selectors[0].names).toHaveLength(TABLE_COUNT);
    expect(selectors[0].row_policy.predicates).toHaveLength(1);
    expect(JSON.stringify(selectors[0].row_policy.predicates)).toContain("South");
  });

  it("object/RACS save: the RACS compile-inputs digest joins the same window", async () => {
    useProject(await makeProject());
    const app = await startApp();

    const base = computeRoleBaseObjectVersion(
      "wide_role",
      (parseYaml(await accessText()) as { roles: Record<string, never> }).roles.wide_role
    );
    const baseObjectVersion = serializeBaseObjectVersion(base);
    const dryRun = await patchRole(app, { dryRun: true, baseObjectVersion, patch: { allow: allowFor("South") } });
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.data.previewToken).toBeTruthy();
    expect(dryRun.body.data.compileInputsDigest).toMatch(/^[0-9a-f]{64}$/);

    const preview = await previewCandidate(app, "South");
    const saved = await patchRole(app, {
      dryRun: false,
      baseObjectVersion,
      previewToken: dryRun.body.data.previewToken,
      operationId: "6f3f9c1e-2a4b-4c5d-8e6f-7a8b9c0d1e2f",
      patch: { allow: allowFor("South") },
      rowPolicyConfirmation: preview.body.data.confirmation
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.data.written).toBe(true);
    expect(saved.body.data.status).toBe("committed");
    expect(saved.body.data.baseObjectVersion).toBeTruthy();

    // The compatibility carrier reports the same complete fence interval as
    // WAL. Its historical verify/compile slices remain available but must not
    // be mistaken for the full locked confirmation budget.
    await flushCausalDiagnosticsForTests();
    const diagnostic = await readCausalDiagnostics({
      projectRoot, kind: "role_save", operationId: "6f3f9c1e-2a4b-4c5d-8e6f-7a8b9c0d1e2f"
    });
    const timing = diagnostic.entries[0]?.timingsMs;
    expect(timing?.lockedVerifyMs).toEqual(expect.any(Number));
    expect(timing?.publishWaitMs).toEqual(expect.any(Number));
    expect(timing?.lockedRouteVerifyMs).toBeGreaterThanOrEqual((timing?.verifyMs ?? 0) + (timing?.compileMs ?? 0) - 0.2);
    expect(timing?.lockedVerifyMs).toBeGreaterThanOrEqual(timing?.lockedRouteVerifyMs ?? 0);
    expect(timing?.lockedTotalMs).toBeGreaterThanOrEqual(timing?.lockedVerifyMs ?? 0);
    expect(timing?.lockedTotalMs).toBeGreaterThanOrEqual((timing?.lockedRouteVerifyMs ?? 0) + (timing?.commitMs ?? 0) - 0.2);
    expect(diagnostic.entries[0]?.evidence?.lockedVerifyBoundary).toBe("access_recovery_point");

    // Four consumers, ONE window: candidate resolve + strict confirmation
    // + gate + RACS digest compile the candidate once and the base once —
    // the RACS closure adds NO compiles of its own.
    const window = observedPatchWindow;
    expect(window).not.toBeNull();
    expect(window!.sourceContext?.sourceMap?.forward.size).toBe(TABLE_COUNT);
    expect(window!.sourceContext?.enabledTables?.get("warehouse")?.size).toBe(TABLE_COUNT);
    expect(window!.roleCompileMemo.compileCount()).toBe(2);
    expect(window!.counts.capabilityReads).toBe(1);
    // Catalog reads dedupe by (connection, schema) file — one file per schema,
    // not one per table (row-policy-preview.ts compile-inputs loop).
    expect(window!.counts.fieldCatalogReads).toBe(1);
    // REQ-0172 H-01 — locked phase window is torn down before commit/reload
    // while keeping truthful counters intact.
    expect(window!.catalogPhase.disposed).toBe(true);
    expect(window!.catalogPhase.entries.size).toBe(0);
    expect(window!.catalogPhase.files.size).toBe(0);
    expect(window!.catalogPhase.manifestFileReads).toBe(1);

    // The same request retried with the NOW-STALE base object version is
    // refused by the object-baseline check — BEFORE any locked window is
    // even created (evidence stays null), and the first save remains intact.
    const replayed = await patchRole(app, {
      dryRun: false,
      baseObjectVersion,
      previewToken: dryRun.body.data.previewToken,
      operationId: "6f3f9c1e-2a4b-4c5d-8e6f-7a8b9c0d1e2f",
      patch: { allow: allowFor("South") },
      rowPolicyConfirmation: preview.body.data.confirmation
    });
    expect(replayed.status).toBe(409);
    expect(replayed.body.error.code).toBe("VERSION_CONFLICT");
    expect(observedPatchWindow).toBeNull();
  });

  it("dirty candidate drift: exact separate compile, 409 with the original reason, zero write", async () => {
    useProject(await makeProject());
    const app = await startApp();
    const before = await accessText();

    const preview = await previewCandidate(app, "South");
    // The saved payload differs from the confirmed candidate: a DRIFTED
    // (dirty) candidate that must be compiled apart and rejected by the
    // strict recompute — never served from any shared state.
    const rejected = await patchRole(app, {
      dryRun: false,
      patch: { allow: allowFor("West") },
      rowPolicyConfirmation: preview.body.data.confirmation
    });
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe("ROW_POLICY_PREVIEW_REQUIRED");
    expect(rejected.body.error.detail.reason).toBe("candidate_mismatch");

    // The drifted candidate WAS actually compiled in the window (once), and
    // the rejection happened BEFORE the gate/RACS checks could compile the
    // base Role — the decision order is preserved by counters.
    const window = observedPatchWindow;
    expect(window).not.toBeNull();
    expect(window!.roleCompileMemo.compileCount()).toBe(1);
    // Catalog reads dedupe by (connection, schema) file — one file per schema,
    // not one per table (row-policy-preview.ts compile-inputs loop).
    expect(window!.counts.fieldCatalogReads).toBe(1);
    // REQ-0172 H-01 — early 409 rejection also disposes the phase window.
    expect(window!.catalogPhase.disposed).toBe(true);
    expect(window!.catalogPhase.entries.size).toBe(0);
    expect(window!.catalogPhase.files.size).toBe(0);
    expect(window!.catalogPhase.manifestFileReads).toBe(1);

    // Zero configuration write: the file is byte-identical.
    expect(await accessText()).toBe(before);
    expect(before).toContain("value: East");
  });
});
