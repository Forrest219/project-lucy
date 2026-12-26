import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCompileSliceYieldHook, yieldToEventLoop } from "../admin/yield-slices.js";

const savedRoot = process.env.KTX_PROJECT_ROOT;
const savedContent = process.env.LUCY_CONTENT_ROOT;
const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  if (savedRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = savedRoot;
  if (savedContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = savedContent;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function writeBulkRowPolicyProject(
  description: (index: number) => string,
  options: { referenceAllRoles?: boolean } = {}
): Promise<string> {
  const roles: string[] = [];
  for (let i = 0; i < 500; i += 1) {
    roles.push(`  uat0316_r${String(i).padStart(3, "0")}:
    description: ${description(i)}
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
                value: East
      tools: [lucy_query]`);
  }
  const roleIds = Array.from({ length: 500 }, (_, index) => `uat0316_r${String(index).padStart(3, "0")}`);
  const usersYaml = options.referenceAllRoles
    ? `  - id: uat0316_batch_agent\n    roles: [${roleIds.join(", ")}]\n    enabled: true\n    tokens: []`
    : "  - id: or_agent\n    roles: [uat0316_r000]\n    enabled: true\n    tokens: []";
  const accessYaml = `roles:\n${roles.join("\n")}\nusers:\n${usersYaml}\ndefaults:\n  deny_tools: []\n`;
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-0316-compile-slice-"));
  tempDirs.push(root);
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections:\n  warehouse:\n    driver: mysql\n    enabled_tables:\n      - fin.fin_ledger\n", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), "tables:\n  fin_ledger:\n    table: fin.fin_ledger\n    columns:\n      - name: region\n      - name: category\n", "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "fin_ledger.yaml"), "columns:\n  - name: region\nmeasures:\n  - name: total_sales\n", "utf8");
  return root;
}

const PREVIEW_ROLE = {
  description: "REQ-0316 UAT bulk row policy",
  permission_model_version: 2,
  allow: {
    connections: ["warehouse"],
    tableSelectors: [{
      connection: "warehouse",
      schema: "fin",
      names: ["fin_ledger"],
      row_access: "scoped",
      row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
    }],
    tools: ["lucy_query"]
  }
} satisfies Record<string, unknown>;

async function measurePreview(roleDescription: (index: number) => string) {
  const root = await writeBulkRowPolicyProject(roleDescription);
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  const preview = await import("../proxy/row-policy-preview.js");
  const acl = await import("../proxy/acl.js");
  let maxDelayMs = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    maxDelayMs = Math.max(maxDelayMs, now - last - 10);
    last = now;
  }, 10);
  const compilesBefore = acl.policyRoleCompileInvocationsForTests();
  try {
    const outcome = await preview.previewRowPolicyDraft({
      roleId: "uat0316_new",
      role: PREVIEW_ROLE,
      tables: [{ connection: "warehouse", schema: "fin", name: "fin_ledger" }]
    });
    expect(outcome.ok).toBe(true);
  } finally {
    clearInterval(timer);
  }
  return {
    maxDelayMs,
    maxSliceMs: preview.readLastCompileSliceMaxMs(),
    compileInvocations: acl.policyRoleCompileInvocationsForTests() - compilesBefore
  };
}

function compiledRoleProjection(role: {
  dataPlaneTools: readonly string[];
  metaTools: readonly string[];
  deniedTools: readonly string[];
  opsTools: readonly string[];
  opsGrants: readonly unknown[];
  sources: readonly unknown[];
  sourceGrants: ReadonlyMap<string, unknown>;
  declaredConnections: readonly string[];
  hasSelectors: boolean;
}) {
  return {
    dataPlaneTools: [...role.dataPlaneTools],
    metaTools: [...role.metaTools],
    deniedTools: [...role.deniedTools],
    opsTools: [...role.opsTools],
    opsGrants: [...role.opsGrants],
    sources: [...role.sources],
    sourceGrants: [...role.sourceGrants.entries()],
    declaredConnections: [...role.declaredConnections],
    hasSelectors: role.hasSelectors
  };
}

describe("REQ-0316 compile slice budget", () => {
  it("restarts the slice clock after yielding to the event loop", async () => {
    const events: string[] = [];
    setCompileSliceYieldHook(() => events.push("close"), () => events.push("resume"));
    try {
      await yieldToEventLoop();
    } finally {
      setCompileSliceYieldHook(null);
    }
    expect(events).toEqual(["close", "resume"]);
  });

  it("keeps compileRole maxSliceMs under 50ms with 500 row-level policies", async () => {
    const result = await measurePreview(() => "REQ-0316 UAT bulk row policy");
    expect(result.maxSliceMs).toBeGreaterThan(0);
    expect(result.maxSliceMs).toBeLessThan(50);
    expect(result.maxDelayMs).toBeLessThan(50);
  }, 30_000);

  it("reuses the definition cache and keeps maxSliceMs under 50ms when 500 roles carry distinct descriptions", async () => {
    const result = await measurePreview(
      (index) => `REQ-0316 UAT bulk row policy #${String(index).padStart(3, "0")}`
    );
    expect(result.maxSliceMs).toBeGreaterThan(0);
    expect(result.maxSliceMs).toBeLessThan(50);
    expect(result.maxDelayMs).toBeLessThan(50);
    // Without the semantic definition key the 500 roles each miss the cache
    // (500+ compileRole invocations). Only the changed role and the first
    // cached definition compile; every peer hits the definition cache.
    expect(result.compileInvocations).toBeLessThan(10);
  }, 30_000);

  it("keeps commitEffectivePolicy maxSliceMs under 50ms with 500 distinct-description roles", async () => {
    const root = await writeBulkRowPolicyProject(
      (index) => `REQ-0316 UAT bulk row policy #${String(index).padStart(3, "0")}`,
      { referenceAllRoles: true }
    );
    process.env.KTX_PROJECT_ROOT = root;
    process.env.LUCY_CONTENT_ROOT = ".";
    const acl = await import("../proxy/acl.js");

    let maxDelayMs = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      maxDelayMs = Math.max(maxDelayMs, now - last - 10);
      last = now;
    }, 10);
    const diagnostics = await import("../runtime/causal-diagnostics.js");
    vi.stubEnv("LUCY_OPS_STEP_UAT", "1");
    let status: Awaited<ReturnType<typeof acl.commitEffectivePolicy>>;
    try {
      status = await acl.commitEffectivePolicy();
    } finally {
      clearInterval(timer);
    }
    expect(status.degradedGlobal).toBe(false);
    const identity = acl.readCommittedCompileIdentity();
    expect(identity.policyVersion).toBe(status.policyVersion);
    expect(identity.compileGeneration).toBeGreaterThan(0);
    await diagnostics.flushCausalDiagnosticsForTests();
    const { entries } = await diagnostics.readCausalDiagnostics({ projectRoot: root, kind: "policy_compile" });
    const current = entries.filter(e => e.origin === "commitEffectivePolicy" &&
      e.processRunId === diagnostics.PROCESS_RUN_ID && e.evidence?.compileGeneration === identity.compileGeneration);
    expect(current).toHaveLength(1);
    expect(current[0].evidence).toMatchObject({ policyVersion: status.policyVersion, rowPolicyCount: 500 });
    expect(current[0].timingsMs?.maxSliceMs).toBeGreaterThan(0);
    expect(current[0].timingsMs?.maxSliceMs).toBeLessThan(50);
    expect(maxDelayMs).toBeLessThan(50);
    expect(acl.readLastCompileSliceMaxMs()).toBeGreaterThan(0);
    expect(acl.readLastCompileSliceMaxMs()).toBeLessThan(50);
    // Definition-level dedupe: 500 distinct-description Roles sharing one
    // semantic definition are logically resolved 500 times but physically
    // compiled once on the commit pass.
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(500);
    expect(acl.policyRoleCompilePhysicalExecutionsForTests()).toBeLessThan(10);

    const index = acl.policyRoleIndexForTests();
    expect(index?.size).toBe(500);
    const parsedConfig = await (await import("../yaml-parse-async.js")).parseAccessYamlDocument(
      await readFile(path.join(root, "webui", "config", "access.yaml"), "utf8")
    ) as Parameters<typeof acl.buildAdminPermissionContext>[0];
    const context = await acl.buildAdminPermissionContext(parsedConfig);
    const reference = await acl.compileRoleForPreview(
      "uat0316_r000",
      context,
      acl.createPreviewRoleCompileMemo()
    );
    expect(reference.compiled.ok).toBe(true);
    if (!reference.compiled.ok) return;
    const referenceProjection = compiledRoleProjection(reference.compiled.role);
    for (const [roleId, entry] of index ?? []) {
      expect(entry.artifact.ok).toBe(true);
      if (!entry.artifact.ok) continue;
      expect(entry.artifact.role.roleId).toBe(roleId);
      expect(compiledRoleProjection(entry.artifact.role)).toEqual(referenceProjection);
      for (const trace of entry.artifact.selectorTraces) {
        expect(trace.roleId).toBe(roleId);
      }
    }

    // Request-time resolution reuses the committed per-role artifacts from the
    // same-generation memo without recompiling any of the 500 Roles.
    const compilesBeforeResolve = acl.policyRoleCompileInvocationsForTests();
    const resolved = await acl.effectivePermissions({
      userId: "uat0316_batch_agent",
      tokenLabel: "policy-compile-test",
      tokenHashPrefix: "policy-compile-test"
    });
    expect(resolved.ok).toBe(true);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(compilesBeforeResolve);
  }, 30_000);
});

