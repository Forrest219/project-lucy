import { describe, expect, it } from "vitest";
import { validateRoleShape } from "../../admin/roles.js";
import { hasEffectiveControlPlaneWriteGrant } from "../ops-grants.js";
import type { SemanticAssetReleaseRecord } from "../../semantic-assets.js";
import { publishInput, publishTool, releaseOutcome } from "../ops-semantic-plan-adapter.js";

describe("W-B single operation and honest receipt", () => {
  const target = { connection_id: "warehouse", schema: "main", table: "orders" };
  const grant = { tools: ["gov_semantic_publish"], asset_kinds: ["semantic", "publish"], connections: ["warehouse"] };
  it("authorizes either name in a single explicitly scoped owner-issued write role", () => {
    for (const name of [publishTool, "gov_semantic_publish"]) {
      const role = validateRoleShape({ allow: { ops: [{ ...grant, tools: [name] }] } });
      expect(role.ok).toBe(true);
      if (!role.ok) throw Error(role.reason);
      expect(role.value.allow?.ops?.[0].tools).toEqual([publishTool]);
      const access = { roles: { pub: role.value } };
      expect(hasEffectiveControlPlaneWriteGrant(access, ["pub"], ["warehouse"])).toBe(true);
      expect(hasEffectiveControlPlaneWriteGrant(access, ["pub"], ["other"])).toBe(false);
    }
    for (const change of [{ connections: undefined }, { connections: ["*"] }, { asset_kinds: ["publish"] },
      { asset_kinds: ["semantic"] }, { instance_scope: "read_only" }])
      expect(validateRoleShape({ allow: { ops: [{ ...grant, ...change }] } }).ok).toBe(false);
  });
  it("disallows commit without confirmation and rejects injected actor or instance", () => {
    const preview = { targets: [target], validation_id: "val_1" };
    expect(publishInput.safeParse(preview).success).toBe(true);
    for (const args of [{ actor: "owner" }, { dry_run: false }, { instanceId: "X" }, { tokenHash: "Y" },
      { targets: [] }, { targets: [{ ...target, path: "override" }] }])
      expect(publishInput.safeParse({ ...preview, ...args }).success).toBe(false);
  });
  it("preserves recovery before activation, with independent execution status", () => {
    const published = { id: "original", status: "published", activationStatus: "confirmed",
      recoveryRequired: false, semanticExecutionStatus: "failed" } as SemanticAssetReleaseRecord;
    expect(releaseOutcome(published)).toMatchObject({ kind: "succeeded", ok: true, execution: "failed" });
    expect(releaseOutcome({ ...published, recoveryRequired: true })).toMatchObject({
      kind: "recovery_required", ok: null, activation: "confirmed", release: { id: "original" }
    });
    for (const status of ["reindex_failed", "reindexing"] as const)
      expect(releaseOutcome({ ...published, status, activationStatus: "unconfirmed" })).toMatchObject({
        kind: "pending_activation", ok: null, activation: "unconfirmed", release: { id: "original" }
      });
    expect(releaseOutcome({ ...published, terminalAuditPending: true })).toMatchObject({ kind: "pending_activation", ok: null });
  });
});
