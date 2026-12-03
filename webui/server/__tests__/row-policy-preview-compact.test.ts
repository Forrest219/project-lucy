import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessConfig } from "../proxy/identity";
import {
  normalizeAffectedAgentIds,
  normalizeAffectedTables
} from "../admin/row-policy-confirmation";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";

/**
 * REQ-0172 Day-0 continuation — the preview's COMPACT (retention-bounded) paths.
 *
 * Under test (equivalence against the historical full-retention paths):
 *  - `observeSessionTables` runs the SAME complete traversal as
 *    `previewSessionTables`: every affected table and reachable Agent is
 *    validated in the same order, and the aggregated observation (table keys
 *    in traversal order, unique Agent ids, acceptance under the legacy
 *    removeRole rule, first rejection) equals the display mode's products
 *    after the SAME canonical normalize;
 *  - `verifyRowPolicyPreviewConfirmation` with `retention: "compact"` reaches
 *    the same ok / reason / message / detail verdicts as the default full
 *    mode — complete coverage succeeds, a missing permission fails CLOSED
 *    with the identical preview_failed snapshot;
 *  - `previewRowPolicyDraft` with `confirmationOnly` keeps the wire-relevant
 *    head (ok / digests / confirmation incl. a minted proof) byte-equal to
 *    the display mode while returning `tables: []`;
 *  - the legacy Role removal acceptance (a grant-less table accepts a
 *    Role deletion) holds identically in the compact mode.
 */

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => {}),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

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
      tools:
        - lucy_query`;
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

const SINGLE_GRANTING_ROLE = accessYaml(
  scopedRole("east_role", "East"),
  `  - id: or_agent
    roles: [east_role]
    enabled: true
    tokens: []
`
);

const TABLE = { connection: "warehouse", schema: "fin", name: "fin_ledger" };

/** A draft that still grants fin_ledger (scoped). */
const GRANTING_DRAFT = {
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

/** A draft whose Role grants NOTHING — the affected table loses every grant. */
const GRANTLESS_DRAFT = {
  permission_model_version: 2,
  allow: {
    connections: ["warehouse"],
    tableSelectors: [],
    tools: ["lucy_query"]
  }
};

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(accessYamlText: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-compact-"));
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

async function loadPreviewModules() {
  vi.resetModules();
  const preview = await import("../proxy/row-policy-preview");
  const rowPolicy = await import("../proxy/row-policy");
  rowPolicy.resetRowPolicyCatalogCacheForTests();
  const { readAccessYamlVersion } = await import("../admin/access-config.js");
  return { preview, readAccessYamlVersion };
}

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

describe("row-policy preview — compact (retention-bounded) traversal", () => {
  it("complete coverage: the compact observation equals the display mode's products and the confirmation", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview, readAccessYamlVersion } = await loadPreviewModules();

    // Display mode (historical) vs confirmation-only mode: identical head.
    const full = await preview.previewRowPolicyDraft({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      tables: [TABLE]
    });
    expect(full.ok).toBe(true);
    expect(full.confirmation).toBeDefined();
    expect(full.tables.length).toBeGreaterThan(0);

    const compact = await preview.previewRowPolicyDraft({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      tables: [TABLE],
      confirmationOnly: true
    });
    expect(compact.ok).toBe(true);
    expect(compact.tables).toEqual([]);
    expect(compact.failure).toBeUndefined();
    expect(compact.candidateDigest).toBe(full.candidateDigest);
    expect(compact.basePolicyVersion).toBe(full.basePolicyVersion);
    // No operation declared → no random proof bytes: the WHOLE confirmation is identical.
    expect(compact.confirmation).toEqual(full.confirmation);

    // With an operation, the compact mode mints a proof exactly like the
    // display mode (random bytes differ; every bound digest is identical).
    const proofInput = {
      operation: "role.patch" as const,
      projectId: projectRoot,
      actorAccountId: "acct-1",
      actorIdentityId: "ident-1"
    };
    const fullProven = await preview.previewRowPolicyDraft({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      tables: [TABLE],
      proof: proofInput
    });
    const compactProven = await preview.previewRowPolicyDraft({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      tables: [TABLE],
      confirmationOnly: true,
      proof: proofInput
    });
    expect(fullProven.confirmation?.previewProof).toBeDefined();
    expect(compactProven.confirmation?.previewProof).toBeDefined();
    const { previewProof: _fullProof, ...fullRest } = fullProven.confirmation!;
    const { previewProof: _compactProof, ...compactRest } = compactProven.confirmation!;
    expect(compactRest).toEqual(fullRest);

    // The SAME session, both sinks: coverage products agree exactly.
    const fresh = await readAccessYamlVersion(projectRoot);
    const freshConfig = parse(fresh.raw) as AccessConfig;
    const session = await preview.buildRowPolicyPreviewSession({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    const display = await preview.previewSessionTables(session);
    const observation = await preview.observeSessionTables(session, { removeRole: false });
    expect(observation.acceptsConfirmation).toBe(true);
    expect(observation.firstRejection).toBeUndefined();
    // Every affected table is observed, in the same order.
    expect(
      observation.tableKeys.map((key) => ({
        connectionId: key.connectionId,
        schema: key.schema,
        sourceName: key.sourceName
      }))
    ).toEqual(
      display.map((outcome) => ({
        connectionId: outcome.tableKey.connectionId,
        schema: outcome.tableKey.schema,
        sourceName: outcome.tableKey.sourceName
      }))
    );
    // Normalized coverage == the session's impact surface == the confirmation's sets.
    expect(normalizeAffectedTables(observation.tableKeys)).toEqual(session.impact.tables);
    expect(normalizeAffectedTables(observation.tableKeys)).toEqual(full.confirmation!.affectedTables);
    const displayAgentIds = display.flatMap((outcome) =>
      (outcome.preview?.finalRowsByAgent ?? []).map((entry) => entry.agentId)
    );
    expect(normalizeAffectedAgentIds(observation.agentIds)).toEqual(
      normalizeAffectedAgentIds(displayAgentIds)
    );
    // No Agent was skipped by the compact path.
    expect(normalizeAffectedAgentIds(observation.agentIds)).toEqual(session.impact.agentIds);
    expect(normalizeAffectedAgentIds(observation.agentIds)).toEqual(full.confirmation!.affectedAgentIds);

    // Strict recompute: default (full) vs compact reach the same verdict.
    const verifyFull = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      confirmation: full.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    expect(verifyFull.ok).toBe(true);
    expect(verifyFull.outcomes).toBeDefined();
    expect(verifyFull.observation).toBeUndefined();

    const verifyCompact = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      confirmation: full.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version,
      retention: "compact"
    });
    expect(verifyCompact.ok).toBe(true);
    expect(verifyCompact.outcomes).toBeUndefined();
    expect(verifyCompact.observation?.acceptsConfirmation).toBe(true);
    expect(verifyCompact.session?.candidateDigest).toBe(verifyFull.session?.candidateDigest);
    expect(normalizeAffectedTables(verifyCompact.observation!.tableKeys)).toEqual(
      full.confirmation!.affectedTables
    );
    expect(normalizeAffectedAgentIds(verifyCompact.observation!.agentIds)).toEqual(
      full.confirmation!.affectedAgentIds
    );
  });

  it("missing permission: the compact path fails CLOSED with the identical snapshot", async () => {
    projectRoot = await makeProject(SINGLE_GRANTING_ROLE);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview, readAccessYamlVersion } = await loadPreviewModules();

    // The affected table (from the committed grant) loses EVERY grant in the
    // candidate → row_policy_no_applicable_grant, never 「全部行」.
    const full = await preview.previewRowPolicyDraft({
      roleId: "east_role",
      role: GRANTLESS_DRAFT,
      tables: [TABLE]
    });
    expect(full.ok).toBe(false);
    expect(full.confirmation).toBeUndefined();
    expect(full.tables[0]!.error?.reason).toBe("row_policy_no_applicable_grant");

    const compact = await preview.previewRowPolicyDraft({
      roleId: "east_role",
      role: GRANTLESS_DRAFT,
      tables: [TABLE],
      confirmationOnly: true
    });
    expect(compact.ok).toBe(false);
    expect(compact.confirmation).toBeUndefined();
    expect(compact.tables).toEqual([]);
    expect(compact.failure).toEqual({
      table: { connection: "warehouse", schema: "fin", name: "fin_ledger" },
      error: {
        code: "ROW_POLICY_NO_APPLICABLE_GRANT",
        message: "row_policy_no_applicable_grant",
        reason: "row_policy_no_applicable_grant"
      }
    });
    expect(compact.candidateDigest).toBe(full.candidateDigest);

    // The observation records the same first rejection as the display mode.
    const fresh = await readAccessYamlVersion(projectRoot);
    const freshConfig = parse(fresh.raw) as AccessConfig;
    const session = await preview.buildRowPolicyPreviewSession({
      roleId: "east_role",
      role: GRANTLESS_DRAFT,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    const display = await preview.previewSessionTables(session);
    const observation = await preview.observeSessionTables(session, { removeRole: false });
    const firstFailing = display.find((outcome) => outcome.error);
    expect(observation.acceptsConfirmation).toBe(false);
    expect(observation.firstRejection?.requested).toEqual(firstFailing!.requested);
    expect(observation.firstRejection?.error).toEqual(firstFailing!.error);
    expect(observation.firstRejection?.error.reason).toBe("row_policy_no_applicable_grant");
    // The complete affected surface is still traversed (no table skipped).
    expect(observation.tableKeys).toHaveLength(session.impact.tables.length);

    // Strict recompute of a drifted candidate: both retentions reject with
    // the identical preview_failed verdict and snapshot — fail CLOSED.
    const goodPreview = await preview.previewRowPolicyDraft({
      roleId: "east_role",
      role: GRANTING_DRAFT,
      tables: [TABLE]
    });
    expect(goodPreview.ok).toBe(true);

    const verifyFull = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "east_role",
      role: GRANTLESS_DRAFT,
      confirmation: goodPreview.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    expect(verifyFull.ok).toBe(false);
    expect(verifyFull.reason).toBe("preview_failed");
    expect(verifyFull.outcomes).toBeDefined();

    const verifyCompact = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "east_role",
      role: GRANTLESS_DRAFT,
      confirmation: goodPreview.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version,
      retention: "compact"
    });
    expect(verifyCompact.ok).toBe(false);
    expect(verifyCompact.reason).toBe("preview_failed");
    expect(verifyCompact.message).toBe(verifyFull.message);
    expect(verifyCompact.detail).toEqual(verifyFull.detail);
    expect(verifyCompact.outcomes).toBeUndefined();
    expect(verifyCompact.observation?.acceptsConfirmation).toBe(false);
    expect(verifyCompact.observation?.firstRejection?.error.reason).toBe(
      "row_policy_no_applicable_grant"
    );
  });

  it("legacy Role removal: a grant-less table still accepts the deletion in the compact path", async () => {
    projectRoot = await makeProject(SINGLE_GRANTING_ROLE);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview, readAccessYamlVersion } = await loadPreviewModules();

    // Removing the Role leaves fin_ledger without any grant: that is the
    // successful description of the deletion (NOT 「全部行」), in both modes.
    const full = await preview.previewRowPolicyDraft({
      roleId: "east_role",
      removeRole: true,
      tables: [TABLE]
    });
    expect(full.ok).toBe(true);
    expect(full.confirmation).toBeDefined();
    expect(full.tables[0]!.error?.reason).toBe("row_policy_no_applicable_grant");

    const compact = await preview.previewRowPolicyDraft({
      roleId: "east_role",
      removeRole: true,
      tables: [TABLE],
      confirmationOnly: true
    });
    expect(compact.ok).toBe(true);
    expect(compact.tables).toEqual([]);
    expect(compact.failure).toBeUndefined();
    expect(compact.confirmation).toEqual(full.confirmation);

    const fresh = await readAccessYamlVersion(projectRoot);
    const freshConfig = parse(fresh.raw) as AccessConfig;

    const verifyFull = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "east_role",
      removeRole: true,
      confirmation: full.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    expect(verifyFull.ok).toBe(true);

    const verifyCompact = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "east_role",
      removeRole: true,
      confirmation: full.confirmation,
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version,
      retention: "compact"
    });
    expect(verifyCompact.ok).toBe(true);
    expect(verifyCompact.observation?.acceptsConfirmation).toBe(true);
    expect(normalizeAffectedTables(verifyCompact.observation!.tableKeys)).toEqual(
      full.confirmation!.affectedTables
    );
    expect(normalizeAffectedAgentIds(verifyCompact.observation!.agentIds)).toEqual(
      full.confirmation!.affectedAgentIds
    );
  });
});

describe("row-policy preview — Batch-0 wide-Role memory shape (no Tools×Sources)", () => {
  it("compileCandidateRoles retains one sourceRef per source, not tools × sources", async () => {
    const multiToolRole = `  wide_role:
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
      tools:
        - lucy_query
        - lucy_read_source
        - lucy_catalog
`;
    projectRoot = await makeProject(
      accessYaml(
        multiToolRole,
        `  - id: agent_a
    roles: [wide_role]
    enabled: true
    tokens: []
`
      )
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview, readAccessYamlVersion } = await loadPreviewModules();
    const fresh = await readAccessYamlVersion(projectRoot);
    const freshConfig = parse(fresh.raw) as AccessConfig;
    const session = await preview.buildRowPolicyPreviewSession({
      roleId: "wide_role",
      baseConfig: freshConfig,
      baseAccessVersion: fresh.version
    });
    const compiled = session.compiledRoles.get("wide_role");
    expect(compiled?.error).toBeUndefined();
    expect(compiled?.sourceRefs).toBeDefined();
    // One granted source → exactly one sourceRef (3 tools must NOT multiply).
    expect(compiled!.sourceRefs!.length).toBe(1);
    expect(compiled!.sourceRefs![0]?.sourceName).toBe("fin_ledger");
    expect("capabilities" in (compiled as object)).toBe(false);
  });

  it("confirmationOnly still matches display digests after digest-phase catalog release", async () => {
    projectRoot = await makeProject(TWO_RESTRICTED_ROLES);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { preview } = await loadPreviewModules();

    const full = await preview.previewRowPolicyDraft({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      tables: [TABLE]
    });
    const compact = await preview.previewRowPolicyDraft({
      roleId: "west_role",
      role: GRANTING_DRAFT,
      tables: [TABLE],
      confirmationOnly: true
    });
    expect(compact.ok).toBe(true);
    expect(full.ok).toBe(true);
    expect(compact.confirmation?.candidateDigest).toBe(full.confirmation?.candidateDigest);
    expect(compact.confirmation?.compileInputsDigest).toBe(full.confirmation?.compileInputsDigest);
    expect(compact.confirmation?.impactDigest).toBe(full.confirmation?.impactDigest);
    expect(compact.confirmation?.affectedTables).toEqual(full.confirmation?.affectedTables);
    expect(compact.confirmation?.affectedAgentIds).toEqual(full.confirmation?.affectedAgentIds);
  });
});
