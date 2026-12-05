import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessConfig } from "../proxy/identity";

/**
 * REQ-0172 Day-0 follow-up — phase-owned Schema Manifest read/parse memo.
 *
 * Under test (the wide-Role phase contract that unblocked ≈2,800 tables ×
 * ≈500 Agents previews/saves):
 *  - ONE physical read + parse per resolved manifest file per window, no
 *    matter how many table names share the file; the recorded digest is the
 *    SHA-256 of the ACTUAL content bytes, never a stat signature;
 *  - the normalized-name fallback keeps the exact historical first-wins
 *    lookup (a direct exact-case key still wins over the normalized index);
 *  - the NEXT window (e.g. the strict save recompute) reads FRESH bytes even
 *    when the file length AND mtime are unchanged — no stat/epoch-trusted
 *    answer — and a phase never persists its fresh facts into the
 *    process-global per-source display cache;
 *  - the row proof is unchanged: a legitimate confirmation still verifies
 *    against a fresh window, and a same-length content drift is still caught
 *    (`compile_inputs_changed`) by the strict recompute.
 */

let root = "";
let prevRoot: string | undefined;
let prevContent: string | undefined;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.alpha
      - fin.beta
`;

const MIXED_CASE_MANIFEST = `tables:
  Alpha:
    table: fin.alpha
    columns:
      - name: region
      - name: category
  beta:
    table: fin.beta
    columns:
      - name: region
  Fin_Dup:
    table: fin.dup_a
    columns:
      - name: x1
  fin_dup:
    table: fin.dup_b
    columns:
      - name: x2
`;

const sessionManifest = (marker: string, betaColumn: string) => `tables:
  # manifest pack ${marker}
  alpha:
    table: fin.alpha
    columns:
      - name: region
      - name: category
  beta:
    table: fin.beta
    columns:
      - name: ${betaColumn}
`;

const FIXED_MTIME = new Date("2026-12-03T00:00:00.000Z");

async function makeProject(manifest: string): Promise<void> {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-catalog-phase-"));
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  const file = path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml");
  await writeFile(file, manifest, "utf8");
  await utimes(file, FIXED_MTIME, FIXED_MTIME);
}

function manifestPath(): string {
  return path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml");
}

function contentDigestOf(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 32);
}

async function loadModules() {
  vi.resetModules();
  const preview = await import("../proxy/row-policy-preview.js");
  const catalog = await import("../proxy/row-policy-catalog.js");
  const capability = await import("../proxy/row-policy-capability.js");
  const rowPolicy = await import("../proxy/row-policy.js");
  catalog.resetRowPolicyCatalogCacheForTests();
  capability.resetRowPolicyCapabilityCacheForTests();
  return { preview, catalog, capability, rowPolicy };
}

beforeEach(() => {
  prevRoot = process.env.KTX_PROJECT_ROOT;
  prevContent = process.env.LUCY_CONTENT_ROOT;
});

afterEach(async () => {
  if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = prevRoot;
  if (prevContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = prevContent;
  if (root) await rm(root, { recursive: true, force: true });
});

async function useProject(manifest: string): Promise<ReturnType<typeof loadModules>> {
  await makeProject(manifest);
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  return loadModules();
}

describe("REQ-0172 Day-0 follow-up — window manifest read/parse memo", () => {
  it("many table names sharing one manifest: ONE physical read/parse per window", async () => {
    const { preview } = await useProject(MIXED_CASE_MANIFEST);
    const window = preview.createRowPolicyPreviewWindow();

    const identity = (sourceName: string) => ({
      connectionId: "warehouse",
      schema: "fin",
      sourceName
    });
    // Normalized fallback through the first-wins index (`Alpha` on disk).
    const alpha = await window.fieldCatalogFor(identity("alpha"));
    expect(alpha.status).toBe("loaded");
    if (alpha.status !== "loaded") throw new Error("unreachable");
    expect([...(alpha.catalog?.columns ?? [])].sort()).toEqual(["category", "region"]);
    // The digest is the SHA-256 of the ACTUAL content — not a stat signature.
    expect(alpha.manifestContentDigest).toBe(contentDigestOf(MIXED_CASE_MANIFEST));
    expect(alpha.manifestPath).toBe("warehouse/_schema/fin.yaml");

    // Direct exact-case hit.
    const beta = await window.fieldCatalogFor(identity("beta"));
    expect(beta.status).toBe("loaded");

    // First-wins on a duplicated normalized name: the FIRST entry whose key
    // normalizes to `fin_dup` wins — exactly the historical find() outcome.
    const dup = await window.fieldCatalogFor(identity("FIN_DUP"));
    expect(dup.status).toBe("loaded");
    if (dup.status !== "loaded") throw new Error("unreachable");
    expect([...(dup.catalog?.columns ?? [])]).toEqual(["x1"]);
    // …while an exact-case key still beats the normalized index.
    const dupExact = await window.fieldCatalogFor(identity("fin_dup"));
    expect(dupExact.status).toBe("loaded");
    if (dupExact.status !== "loaded") throw new Error("unreachable");
    expect([...(dupExact.catalog?.columns ?? [])]).toEqual(["x2"]);

    // ONE physical read/parse backed all four table lookups of this phase.
    expect(window.catalogPhase.manifestFileReads).toBe(1);
    expect(window.counts).toEqual({ capabilityReads: 1, fieldCatalogReads: 4 });
  });

  it("the next/strict window reads FRESH bytes (same length, same mtime) and never poisons the global cache", async () => {
    const v1 = sessionManifest("aaaa", "region");
    const v2 = sessionManifest("aaaa", "sector");
    expect(v2.length).toBe(v1.length);
    const { preview, rowPolicy } = await useProject(v1);

    const firstWindow = preview.createRowPolicyPreviewWindow();
    const first = await firstWindow.fieldCatalogFor({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "beta"
    });
    if (first.status !== "loaded") throw new Error("unreachable");
    expect([...(first.catalog?.columns ?? [])]).toEqual(["region"]);
    expect(first.manifestContentDigest).toBe(contentDigestOf(v1));
    expect(firstWindow.catalogPhase.manifestFileReads).toBe(1);

    // Rewrite DIFFERENT content of the SAME length at the SAME mtime: the
    // process-global stat signature (mtime+size+ino) is now identical, so any
    // stat/epoch-trusted answer would serve the stale columns/digest.
    await writeFile(manifestPath(), v2, "utf8");
    await utimes(manifestPath(), FIXED_MTIME, FIXED_MTIME);

    const nextWindow = preview.createRowPolicyPreviewWindow();
    const fresh = await nextWindow.fieldCatalogFor({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "beta"
    });
    if (fresh.status !== "loaded") throw new Error("unreachable");
    expect([...(fresh.catalog?.columns ?? [])]).toEqual(["sector"]);
    expect(fresh.manifestContentDigest).toBe(contentDigestOf(v2));
    expect(nextWindow.catalogPhase.manifestFileReads).toBe(1);

    // Phase-internal stability: the FIRST window still reports ITS OWN fresh
    // facts (one read per phase, never re-read mid-phase).
    const firstAgain = await firstWindow.fieldCatalogFor({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "beta"
    });
    if (firstAgain.status !== "loaded") throw new Error("unreachable");
    expect([...(firstAgain.catalog?.columns ?? [])]).toEqual(["region"]);
    expect(firstWindow.catalogPhase.manifestFileReads).toBe(1);

    // No poisoning: the process-global display cache holds NO phase facts.
    // With an identical stat signature, a persisted phase entry would HIT and
    // serve the stale `region`; a clean global cache reads the CURRENT bytes.
    const legacy = await rowPolicy.loadSourceFieldCatalog("warehouse", "beta", "fin");
    expect([...(legacy?.columns ?? [])]).toEqual(["sector"]);
  });
});

describe("REQ-0172 Day-0 follow-up — strict row proof unchanged", () => {
  const DRAFT_ROLE = {
    permission_model_version: 2,
    allow: {
      connections: ["warehouse"],
      tableSelectors: [
        {
          connection: "warehouse",
          schema: "fin",
          names: ["beta", "alpha"],
          row_access: "scoped",
          row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
        }
      ],
      tools: ["lucy_query"]
    }
  };

  const BASE_CONFIG = {
    roles: { wide_role: DRAFT_ROLE },
    users: [
      { id: "agent_plain", name: "Plain agent", enabled: true, role: "wide_role", tokens: [] },
      {
        id: "agent_constrained",
        name: "Constrained agent",
        enabled: true,
        role: "wide_role",
        constraints: {
          sources: [
            {
              connection: "warehouse",
              schema: "fin",
              names: ["alpha"],
              predicates: [{ field: "category", op: "eq", value: "A" }]
            }
          ]
        },
        tokens: []
      }
    ],
    defaults: { deny_tools: [] }
  } as unknown as AccessConfig;

  it("preview + strict save share ONE read per phase; same-length drift still rejects", async () => {
    const manifest = sessionManifest("aaaa", "region");
    const { preview } = await useProject(manifest);
    const baseConfig = BASE_CONFIG;

    // ── the standalone preview phase ──────────────────────────────────────
    const previewWindow = preview.createRowPolicyPreviewWindow();
    const session = await preview.buildRowPolicyPreviewSession({
      roleId: "wide_role",
      role: DRAFT_ROLE as never,
      baseConfig,
      baseAccessVersion: "base-v1",
      window: previewWindow
    });
    const outcomes = await preview.previewSessionTables(session);

    // Complete impact surface; every table previews fine.
    expect(session.impact.tables.map((table) => table.sourceName)).toEqual(["alpha", "beta"]);
    expect(session.impact.agentIds).toEqual(["agent_constrained", "agent_plain"]);
    for (const outcome of outcomes) {
      expect(outcome.error).toBeUndefined();
      expect(outcome.preview).toBeDefined();
    }
    // ONE physical manifest read/parse backed the candidate compile, the
    // compile-inputs digest and every per-table catalog read of the phase.
    expect(previewWindow.catalogPhase.manifestFileReads).toBe(1);

    // Per-table provenance: digest of the ACTUAL content.
    for (const outcome of outcomes) {
      expect(outcome.catalog.manifestContentDigest).toBe(contentDigestOf(manifest));
    }
    // Row algebra intact next to the memo: the union is East on both tables;
    // the constrained Agent's alpha rows are narrowed by its OWN constraint.
    const alpha = outcomes.find((outcome) => outcome.tableKey.sourceName === "alpha")!;
    const rowsByAgent = new Map(
      alpha.preview!.finalRowsByAgent.map((entry) => [entry.agentId, entry.finalRows])
    );
    const plainRows = rowsByAgent.get("agent_plain")!;
    expect(plainRows.kind).toBe("scoped");
    if (plainRows.kind !== "scoped") throw new Error("unreachable");
    expect(plainRows.orArms).toEqual([
      [expect.objectContaining({ field: "region", op: "eq", value: "East" })]
    ]);
    const constrainedRows = rowsByAgent.get("agent_constrained")!;
    expect(constrainedRows.kind).toBe("scoped");
    if (constrainedRows.kind !== "scoped") throw new Error("unreachable");
    expect(constrainedRows.orArms).toHaveLength(1);
    expect(constrainedRows.orArms[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "region", op: "eq", value: "East" }),
        expect.objectContaining({ field: "category", op: "eq", value: "A" })
      ])
    );

    const confirmation = preview.makeRowPolicyPreviewConfirmation(session);
    expect(confirmation.compileInputsDigest).toBe(session.compileInputsDigest);

    // ── the strict save phase: a FRESH window recomputes byte-identically ──
    const strictWindow = preview.createRowPolicyPreviewWindow();
    const verification = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "wide_role",
      role: DRAFT_ROLE as never,
      confirmation,
      baseConfig,
      baseAccessVersion: "base-v1",
      window: strictWindow
    });
    expect(verification.ok).toBe(true);
    expect(verification.session?.candidateDigest).toBe(session.candidateDigest);
    expect(verification.session?.compileInputsDigest).toBe(session.compileInputsDigest);
    expect(verification.session?.impactDigest).toBe(session.impactDigest);
    expect(JSON.parse(JSON.stringify(verification.outcomes))).toEqual(
      JSON.parse(JSON.stringify(outcomes))
    );
    // The strict phase performed its OWN fresh physical read — exactly one.
    expect(strictWindow.catalogPhase.manifestFileReads).toBe(1);

    // ── same-length, same-mtime content drift still breaks the confirmation ──
    const drifted = sessionManifest("aaab", "region");
    expect(drifted.length).toBe(manifest.length);
    await writeFile(manifestPath(), drifted, "utf8");
    await utimes(manifestPath(), FIXED_MTIME, FIXED_MTIME);

    const driftWindow = preview.createRowPolicyPreviewWindow();
    const driftedVerification = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "wide_role",
      role: DRAFT_ROLE as never,
      confirmation,
      baseConfig,
      baseAccessVersion: "base-v1",
      window: driftWindow
    });
    expect(driftedVerification.ok).toBe(false);
    expect(driftedVerification.reason).toBe("compile_inputs_changed");
    // Fresh bytes were actually re-read (stat signature was identical).
    expect(driftWindow.catalogPhase.manifestFileReads).toBe(1);
    expect(driftedVerification.session?.compileInputsDigest).not.toBe(session.compileInputsDigest);
  });

  it("REQ-0172 H-01 / B-04 — terminal dispose drops field Sets & parsed Manifests without allowing post-dispose drift", async () => {
    const manifestWithCategory = sessionManifest("aaaa", "region");
    const manifestWithoutCategory = `tables:
  # manifest pack aaaa
  alpha:
    table: fin.alpha
    columns:
      - name: region
  beta:
    table: fin.beta
    columns:
      - name: region
`;
    const { preview } = await useProject(manifestWithCategory);
    const baseConfig = BASE_CONFIG;

    // 1) Internally-owned compact verify disposes catalogPhase.entries & files
    //    at phase exit while preserving truthful manifestFileReads.
    const initialWindow = preview.createRowPolicyPreviewWindow();
    const initialSession = await preview.buildRowPolicyPreviewSession({
      roleId: "wide_role",
      role: DRAFT_ROLE as never,
      baseConfig,
      baseAccessVersion: "base-v1",
      window: initialWindow
    });
    await preview.observeSessionTables(initialSession, { removeRole: false });
    const confirmation = preview.makeRowPolicyPreviewConfirmation(initialSession);
    initialWindow.dispose();
    expect(initialWindow.catalogPhase.disposed).toBe(true);
    expect(initialWindow.catalogPhase.entries.size).toBe(0);
    expect(initialWindow.catalogPhase.files.size).toBe(0);
    expect(initialWindow.catalogPhase.manifestFileReads).toBe(1);
    // Fail-closed guard: accidental post-dispose read throws instead of
    // silently re-reading potentially drifted disk bytes (Codex B-04).
    await expect(
      initialWindow.fieldCatalogFor({ connectionId: "warehouse", schema: "fin", sourceName: "alpha" })
    ).rejects.toThrow("row_policy_catalog_phase_disposed");

    const ownedCompactVerify = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "wide_role",
      role: DRAFT_ROLE as never,
      confirmation,
      baseConfig,
      baseAccessVersion: "base-v1",
      retention: "compact"
    });
    expect(ownedCompactVerify.ok).toBe(true);
    expect(ownedCompactVerify.session?.window.catalogPhase.disposed).toBe(true);
    expect(ownedCompactVerify.session?.window.catalogPhase.entries.size).toBe(0);
    expect(ownedCompactVerify.session?.window.catalogPhase.files.size).toBe(0);
    expect(ownedCompactVerify.session?.window.catalogPhase.manifestFileReads).toBe(1);

    // 2) B-04 regression: seal a caller-owned window, then remove `category`
    //    (needed by agent_constrained's personal constraint) from disk.
    //    Both compact verify and caller-owned confirmationOnly stay on the
    //    sealed snapshot (physical reads === 1) and do NOT dispose the
    //    caller-owned window; a fresh window sees the drift and rejects.
    const sharedWindow = preview.createRowPolicyPreviewWindow();
    const sealed = await sharedWindow.fieldCatalogFor({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "alpha"
    });
    expect(sealed.status).toBe("loaded");
    expect(sharedWindow.catalogPhase.manifestFileReads).toBe(1);

    await writeFile(manifestPath(), manifestWithoutCategory, "utf8");
    await utimes(manifestPath(), FIXED_MTIME, FIXED_MTIME);

    const sharedVerify = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "wide_role",
      role: DRAFT_ROLE as never,
      confirmation,
      baseConfig,
      baseAccessVersion: "base-v1",
      window: sharedWindow,
      retention: "compact"
    });
    expect(sharedVerify.ok).toBe(true);
    expect(sharedWindow.catalogPhase.disposed).toBe(false);
    expect(sharedWindow.catalogPhase.entries.size).toBeGreaterThan(0);
    expect(sharedWindow.catalogPhase.files.size).toBe(1);
    expect(sharedWindow.catalogPhase.manifestFileReads).toBe(1);

    // Caller can still reuse the sealed window after verify, then dispose it.
    const afterVerify = await sharedWindow.fieldCatalogFor({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "alpha"
    });
    expect(afterVerify.status).toBe("loaded");
    if (afterVerify.status === "loaded") {
      expect(afterVerify.catalog?.columns.has("category")).toBe(true);
    }
    expect(sharedWindow.catalogPhase.manifestFileReads).toBe(1);

    sharedWindow.dispose();
    expect(sharedWindow.catalogPhase.disposed).toBe(true);
    expect(sharedWindow.catalogPhase.entries.size).toBe(0);
    expect(sharedWindow.catalogPhase.files.size).toBe(0);

    // A brand-new window reads the mutated disk manifest and fails closed on
    // the missing personal-constraint field `category`.
    const freshVerify = await preview.verifyRowPolicyPreviewConfirmation({
      roleId: "wide_role",
      role: DRAFT_ROLE as never,
      confirmation,
      baseConfig,
      baseAccessVersion: "base-v1",
      retention: "compact"
    });
    expect(freshVerify.ok).toBe(false);
    expect(freshVerify.reason).toBe("preview_failed");
    expect(freshVerify.session?.window.catalogPhase.disposed).toBe(true);
    expect(freshVerify.session?.window.catalogPhase.entries.size).toBe(0);
    expect(freshVerify.session?.window.catalogPhase.files.size).toBe(0);
  });
});
