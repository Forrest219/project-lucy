/**
 * REQ-0171 §4 runtime adoption — `wal-template-rows` over a REAL temporary
 * SQLite authority (writer connection + migration-imported baseline).
 *
 * Covered:
 *  - create / patch / delete commits through the shared commit port with
 *    `updated_template_rev = expected.templateRev + 1` and exact row CAS;
 *  - the committed `access_config_digest` re-proofs from the projected
 *    document (`readWalAccessDocument` → canonical parse → digest);
 *  - stale `expectVersion` / moved baseline refusals (kernel + port);
 *  - the RUNTIME_ACK_PENDING fence and its release via an exact receipt;
 *  - same-operation replay vs an id-fitting conflict.
 *
 * Deliberately NOT covered here (different slices): guard install / release,
 * Role-Agent-token joint invariants, startup wiring (index is untouched).
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import type { WalDataPlaneActivation } from "./guarded-wal-commit.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { readWalAccessDocument } from "./wal-document.js";
import { openPrivateAccessWriter } from "./wal-location.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import type { WalConnection } from "./wal-schema.js";
import {
  createWalTemplateRowsPort,
  prepareWalTemplateRows,
  type WalTemplateRowsBaseline,
  type WalTemplateRowsInput
} from "./wal-template-rows.js";

const SOURCE_DIGEST = "1".repeat(64);
const DEPS = { catalogRev: 0, sourceMapVersion: "sources-v1", enabledTablesDigest: "tables-v1" } as const;

const TEMPLATE_EAST = { description: "East rows only", predicates: [{ field: "region", op: "eq", value: "East" }] };
const TEMPLATE_VIP = { predicates: [{ field: "tier", op: "eq", value: "vip" }] };

const IMPORTED_DOCUMENT = {
  defaults: { deny_tools: [] as string[] },
  roles: { reader: { description: "read only", allow: { tools: ["wiki_search"] } } },
  users: [{ id: "agent-1", name: "Agent One", role: "reader", enabled: true, tokens: [] as unknown[] }],
  row_policy_templates: { "tenant-east": TEMPLATE_EAST }
};

type Context = { root: string; writer: WalConnection };

async function withAuthority(run: (ctx: Context) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-template-rows-"));
  const writer = await openPrivateAccessWriter(root);
  try {
    const accessConfigDigest = computeAccessConfigDigest(
      parseAccessConfigText(stringifySafe(IMPORTED_DOCUMENT, { lineWidth: 0 }))
    );
    const imported = importLegacyMigration(writer, {
      sourceDigest: SOURCE_DIGEST,
      recoveryRequired: false,
      guards: [],
      documentMetadata: { defaults: { deny_tools: [] } },
      roles: [{ id: "reader", enabled: true, spec: IMPORTED_DOCUMENT.roles.reader }],
      agents: [{ id: "agent-1", enabled: true, bindings: { name: "Agent One", role: "reader" } }],
      tokens: [],
      rowPolicyTemplates: [{ id: "tenant-east", name: "tenant-east", spec: TEMPLATE_EAST }],
      revokedTokens: [],
      deps: DEPS
    }, { accessConfigDigest, capabilityDigest: "2".repeat(64) });
    if (imported.status !== "imported") throw new Error(`migration import failed: ${JSON.stringify(imported)}`);
    expect(recordWalRuntimeAck(writer.db, {
      operationId: `migration-import-${SOURCE_DIGEST}`, activePolicyRev: 1
    })).toMatchObject({ runtimeAck: true });
    await run({ root, writer });
  } finally {
    writer.close();
    await rm(root, { recursive: true, force: true });
  }
}

function activation(result: boolean): WalDataPlaneActivation {
  return {
    installGuard: async () => ({ status: "active", mode: "installed" }),
    activatePolicy: async () => result,
    confirmCurrent: async () => result,
    confirmCutoff: async () => true,
    reconcileGuard: async () => undefined
  };
}

function authorityRevisions(writer: WalConnection) {
  return writer.db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev, guard_watermark AS guardWatermark
    FROM authority_metadata WHERE singleton = 1`).get() as {
      policyRev: number; accessCommitRev: number; catalogRev: number; templateRev: number; guardWatermark: number;
    };
}

function templateRow(writer: WalConnection, templateId: string) {
  return writer.db.prepare(`SELECT template_id AS templateId, name, object_version AS objectVersion, spec,
    updated_template_rev AS updatedTemplateRev FROM row_policy_templates WHERE template_id = ?`)
    .get(templateId) as { templateId: string; name: string; objectVersion: number; spec: string; updatedTemplateRev: number } | undefined;
}

function projectedDigest(writer: WalConnection): string {
  return computeAccessConfigDigest(parseAccessConfigText(stringifySafe(readWalAccessDocument(writer.db), { lineWidth: 0 })));
}

function committedRevisionDigest(writer: WalConnection, policyRev: number): string | undefined {
  return writer.db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?")
    .pluck().get(policyRev) as string | undefined;
}

function candidateFrom(baseline: WalTemplateRowsBaseline, mutate: (block: Record<string, unknown>) => void) {
  const before = structuredClone(baseline.config);
  const after = structuredClone(baseline.config);
  const block = { ...(after.row_policy_templates as Record<string, unknown> | undefined) };
  if (Object.keys(block).length > 0) after.row_policy_templates = block; else delete after.row_policy_templates;
  mutate(block);
  if (Object.keys(block).length > 0) after.row_policy_templates = block; else delete after.row_policy_templates;
  return { before, after };
}

let operationCounter = 0;
function operationId(): string {
  operationCounter += 1;
  return `00000000-0000-4000-8000-${String(operationCounter).padStart(12, "0")}`;
}

function persistInput(baseline: WalTemplateRowsBaseline, candidate: { before: Record<string, unknown>; after: Record<string, unknown> }, overrides: Record<string, unknown> = {}) {
  return {
    operationId: operationId(),
    actor: "open:local-admin",
    changeType: "row_policy_template_create",
    targetId: "vip",
    candidateDigest: "preview-digest",
    baselineVersion: baseline.version,
    before: candidate.before,
    after: candidate.after,
    changedRoleIds: ["reader"],
    changedAgentIds: ["agent-1"],
    ...overrides
  };
}

describe("wal-template-rows kernel + port (REQ-0171 §4)", () => {
  it("creates a template through the writer/activation seam with templateRev + 1 and a re-proved digest", async () => {
    await withAuthority(async ({ writer }) => {
      const port = createWalTemplateRowsPort({ writer, activate: activation(true) });
      const baseline = await port.readWholeBaseline();
      expect(baseline).toBeDefined();
      expect(baseline!.version).toMatch(/^wal-1-/);
      expect(baseline!.expected).toMatchObject({ policyRev: 1, templateRev: 1 });

      const candidate = candidateFrom(baseline!, (block) => { block["vip"] = structuredClone(TEMPLATE_VIP); });
      const outcome = await port.persistTemplateOperation(persistInput(baseline!, candidate));
      expect(outcome).toMatchObject({
        kind: "committed", policyRev: 2, runtimeAck: true
      });
      expect((outcome as { version?: string }).version).toMatch(/^wal-2-/);

      const row = templateRow(writer, "vip");
      expect(row).toMatchObject({ name: "vip", objectVersion: 1, updatedTemplateRev: 2 });
      expect(JSON.parse(row!.spec)).toEqual(TEMPLATE_VIP);
      expect(authorityRevisions(writer)).toMatchObject({ policyRev: 2, templateRev: 2 });
      // 提交摘要必须由最终投影文档复算得到（读侧证明口径）。
      expect(committedRevisionDigest(writer, 2)).toBe(projectedDigest(writer));

      const receipt = writer.db.prepare(`SELECT status, persisted, runtime_ack AS runtimeAck
        FROM idempotency_keys WHERE operation_id = ?`).get((outcome as { operationId: string }).operationId) as
        { status: string; persisted: number; runtimeAck: number };
      expect(receipt).toEqual({ status: "committed", persisted: 1, runtimeAck: 1 });
      const roles = writer.db.prepare("SELECT changed_role_ids FROM policy_revisions WHERE policy_rev = 2").pluck().get();
      const agents = writer.db.prepare("SELECT changed_agent_ids FROM policy_revisions WHERE policy_rev = 2").pluck().get();
      expect(JSON.parse(roles as string)).toEqual(["reader"]);
      expect(JSON.parse(agents as string)).toEqual(["agent-1"]);

      const next = await port.readWholeBaseline();
      expect(next!.version).toBe(`wal-2-${committedRevisionDigest(writer, 2)}`);
      expect(next!.config.row_policy_templates).toEqual({ "tenant-east": TEMPLATE_EAST, vip: TEMPLATE_VIP });
    });
  });

  it("patches an existing template in place with object_version + 1 and sealed name", async () => {
    await withAuthority(async ({ writer }) => {
      const port = createWalTemplateRowsPort({ writer, activate: activation(true) });
      const baseline = await port.readWholeBaseline();
      const changed = { ...TEMPLATE_EAST, description: "East only v2" };
      const candidate = candidateFrom(baseline!, (block) => { block["tenant-east"] = changed; });
      const outcome = await port.persistTemplateOperation(persistInput(baseline!, candidate, {
        changeType: "row_policy_template_patch", targetId: "tenant-east"
      }));
      expect(outcome).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: true });
      const row = templateRow(writer, "tenant-east");
      expect(row).toMatchObject({ objectVersion: 2, updatedTemplateRev: 2, name: "tenant-east" });
      expect(JSON.parse(row!.spec)).toEqual(changed);
      expect(authorityRevisions(writer).templateRev).toBe(2);
    });
  });

  it("deletes a template row with object-version CAS", async () => {
    await withAuthority(async ({ writer }) => {
      const port = createWalTemplateRowsPort({ writer, activate: activation(true) });
      const baseline = await port.readWholeBaseline();
      const candidate = candidateFrom(baseline!, (block) => { delete block["tenant-east"]; });
      const outcome = await port.persistTemplateOperation(persistInput(baseline!, candidate, {
        changeType: "row_policy_template_delete", targetId: "tenant-east"
      }));
      expect(outcome).toMatchObject({ kind: "committed", policyRev: 2 });
      expect(templateRow(writer, "tenant-east")).toBeUndefined();
      expect(projectedDigest(writer)).toBe(committedRevisionDigest(writer, 2));
      // 投影文档删空后不再携带 row_policy_templates 键。
      expect(readWalAccessDocument(writer.db)).not.toHaveProperty("row_policy_templates");
    });
  });

  it("KERNEL: refuses a stale expectVersion without touching durable rows", async () => {
    await withAuthority(async ({ writer }) => {
      const outcome = prepareWalTemplateRows(writer, kernelInput(writer, {
        templates: [{ op: "upsert", templateId: "tenant-east", name: "tenant-east", expectVersion: 99, spec: TEMPLATE_VIP }]
      }));
      expect(outcome).toMatchObject({ status: "refused", reason: "object_version_changed" });
      expect(templateRow(writer, "tenant-east")!.objectVersion).toBe(1);
      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(1);

      const occupied = prepareWalTemplateRows(writer, kernelInput(writer, {
        templates: [{ op: "upsert", templateId: "tenant-east", name: "tenant-east", expectVersion: null, spec: TEMPLATE_VIP }]
      }));
      expect(occupied).toMatchObject({ status: "refused", reason: "object_version_changed" });

      const missingDelete = prepareWalTemplateRows(writer, kernelInput(writer, {
        templates: [{ op: "delete", templateId: "ghost", expectVersion: 1 }]
      }));
      expect(missingDelete).toMatchObject({ status: "refused", reason: "object_version_changed" });

      const badName = prepareWalTemplateRows(writer, kernelInput(writer, {
        templates: [{ op: "upsert", templateId: "vip", name: "different", expectVersion: null, spec: TEMPLATE_VIP }]
      }));
      expect(badName).toMatchObject({ status: "refused", reason: "invalid_input" });
    });
  });

  it("KERNEL: refuses a moved authority baseline and a wrong template dependency binding", async () => {
    await withAuthority(async ({ writer }) => {
      const stale = prepareWalTemplateRows(writer, kernelInput(writer, {
        expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 },
        deps: { ...DEPS, rowPolicyTemplateRev: 1 },
        templates: [{ op: "upsert", templateId: "vip", name: "vip", expectVersion: null, spec: TEMPLATE_VIP }]
      }));
      expect(stale).toMatchObject({ status: "refused", reason: "dependencies_changed" });

      const misbound = prepareWalTemplateRows(writer, kernelInput(writer, {
        deps: { ...DEPS, rowPolicyTemplateRev: 7 },
        templates: [{ op: "upsert", templateId: "vip", name: "vip", expectVersion: null, spec: TEMPLATE_VIP }]
      }));
      expect(misbound).toMatchObject({ status: "refused", reason: "dependencies_changed" });
    });
  });

  it("PORT: refuses a stale validated baseline (digest + version recheck) before any claim", async () => {
    await withAuthority(async ({ writer }) => {
      const port = createWalTemplateRowsPort({ writer, activate: activation(true) });
      const first = await port.readWholeBaseline();
      const candidate = candidateFrom(first!, (block) => { block["vip"] = structuredClone(TEMPLATE_VIP); });
      expect((await port.persistTemplateOperation(persistInput(first!, candidate)))).toMatchObject({ kind: "committed", policyRev: 2 });
      // 旧 baseline version + 旧 before 文档：即便 candidate 合法也不允许重放写。
      const retry = await port.persistTemplateOperation(persistInput(first!, candidateFrom(first!, (block) => {
        block["vip2"] = structuredClone(TEMPLATE_VIP);
      }), { targetId: "vip2" }));
      expect(retry).toMatchObject({ kind: "version_conflict" });
      expect(templateRow(writer, "vip2")).toBeUndefined();
      expect(authorityRevisions(writer).policyRev).toBe(2);
    });
  });

  it("fences a fresh template write while the CURRENT revision is runtime-unacknowledged, then releases exactly", async () => {
    await withAuthority(async ({ writer }) => {
      const silent = createWalTemplateRowsPort({ writer, activate: activation(false) });
      const first = await silent.readWholeBaseline();
      const candidate = candidateFrom(first!, (block) => { block["vip"] = structuredClone(TEMPLATE_VIP); });
      const committed = await silent.persistTemplateOperation(persistInput(first!, candidate));
      expect(committed).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: false });

      const second = await silent.readWholeBaseline();
      const follow = candidateFrom(second!, (block) => { block["vip2"] = structuredClone(TEMPLATE_VIP); });
      expect(await silent.persistTemplateOperation(persistInput(second!, follow, { targetId: "vip2" })))
        .toMatchObject({ kind: "runtime_confirmation_pending" });
      expect(templateRow(writer, "vip2")).toBeUndefined();

      // 精确收敛（等价于端上 ack 证明）：当前代次 receipt 被置位后写路径重新放行。
      expect(recordWalRuntimeAck(writer.db, {
        operationId: (committed as { operationId: string }).operationId, activePolicyRev: 2
      })).toMatchObject({ runtimeAck: true });
      const retried = await silent.persistTemplateOperation(persistInput(second!, follow, { targetId: "vip2" }));
      expect(retried).toMatchObject({ kind: "committed", policyRev: 3, runtimeAck: false });
      expect(templateRow(writer, "vip2")).toMatchObject({ objectVersion: 1, updatedTemplateRev: 3 });
      expect(authorityRevisions(writer)).toMatchObject({ policyRev: 3, templateRev: 3 });
    });
  });

  it("replays the same (operationId, actor, evidence) claim and refuses a digest-fitting conflict", async () => {
    await withAuthority(async ({ writer }) => {
      const port = createWalTemplateRowsPort({ writer, activate: activation(true) });
      const baseline = await port.readWholeBaseline();
      const candidate = candidateFrom(baseline!, (block) => { block["vip"] = structuredClone(TEMPLATE_VIP); });
      const input = persistInput(baseline!, candidate);
      const committed = await port.persistTemplateOperation(input);
      expect(committed).toMatchObject({ kind: "committed", policyRev: 2, runtimeAck: true });

      const replay = await port.persistTemplateOperation(input);
      expect(replay).toMatchObject({
        kind: "replayed",
        operationId: input.operationId,
        policyRev: 2,
        runtimeAck: true,
        version: (committed as { version: string }).version
      });
      expect(writer.db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(2);

      const foreign = await port.persistTemplateOperation({ ...input, candidateDigest: "tampered-preview" });
      expect(foreign).toMatchObject({ kind: "operation_conflict" });
      expect(templateRow(writer, "vip")!.objectVersion).toBe(1);
    });
  });
});

function kernelInput(writer: WalConnection, overrides: Partial<WalTemplateRowsInput>): WalTemplateRowsInput {
  const current = authorityRevisions(writer);
  return {
    operationId: operationId(),
    actor: "open:local-admin",
    requestDigest: "kernel-request-digest",
    accessConfigDigest: "kernel-candidate-digest",
    expected: {
      policyRev: current.policyRev,
      accessCommitRev: current.accessCommitRev,
      catalogRev: current.catalogRev,
      templateRev: current.templateRev
    },
    deps: { ...DEPS, rowPolicyTemplateRev: current.templateRev + 1 },
    templates: [],
    ...overrides
  };
}
