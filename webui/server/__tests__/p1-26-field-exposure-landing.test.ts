/**
 * P1-26 (REQ-030-047) — Field exposure ledger landing fix (SC-01..SC-06).
 *
 * Verifies:
 * - D1 / SC-01 / SC-02: authoritative ledger lands in `<contentRoot>/exposure/<conn>/<source>.yaml`,
 *   NOT under `semantic-layer/<conn>/_exposure/`; publish succeeds (`reindex ok`, `activationStatus=confirmed`)
 *   and serving generation contains the ledger.
 * - D2: `exposure/` is a first-class non-KTX content directory — never mirrored to
 *   `<projectRoot>/exposure/`, never copied to `<projectRoot>/semantic-layer/`, never enters
 *   `changedSources` or KTX staging.
 * - D3 / SC-06: misplaced `semantic-layer/<conn>/_exposure/<source>.yaml` is NOT recognized
 *   as authoritative `field_exposure` by `isFieldExposureLogicalPath`, `kindForLogicalPath`,
 *   or `scanPublishContent`.
 * - D4: legacy `<contentRoot>/semantic-layer/<conn>/_exposure/*.yaml` is migrated once to
 *   `<contentRoot>/exposure/<conn>/` (without overwriting existing authoritative ledgers) and
 *   cleaned up before KTX runs.
 * - D5 / D6 / SC-03 / SC-04: trimmed ledger blocks excluded column (`field_not_exposed`) while
 *   allowing valid columns; restoring (`excluded_columns: []`) re-exposes the column cleanly.
 */
import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncContentToProjectRoot, isExposureLedgerRelPath } from "../content-mirror.js";
import { migrateLegacyExposureLedgers } from "../exposure-migration.js";
import {
  EXPOSURE_DIR_NAME,
  exposurePath,
  invalidateContentPathsCache,
  resolveContentPaths
} from "../paths.js";
import {
  FIELD_NOT_EXPOSED,
  isFieldExposureLogicalPath,
  ledgerAbsolutePath,
  ledgerRelPath,
  loadServingGeneration,
  resetFieldExposureRuntimeForTests,
  sourceKey,
  validateQueryFieldsAgainstExposure,
  type SourceMapLookup
} from "../proxy/field-exposure.js";
import {
  kindForLogicalPath,
  readPublishPendingSnapshot,
  scanPublishContent
} from "../publish-workbench-state.js";

const CONNECTION = "demo-mysql";
const SCHEMA = "dataforai";
const SOURCE = "orders";

async function exists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

function ledgerYaml(excludedColumns: string[]): string {
  const lines = [
    "version: 1",
    "source:",
    `  connectionId: ${CONNECTION}`,
    `  schema: ${SCHEMA}`,
    `  sourceName: ${SOURCE}`
  ];
  if (excludedColumns.length === 0) {
    lines.push("excluded_columns: []");
  } else {
    lines.push("excluded_columns:");
    for (const col of excludedColumns) lines.push(`  - ${col}`);
  }
  lines.push("updated_at: 2026-12-24T00:00:00.000Z", "");
  return lines.join("\n");
}

async function waitForReleaseTerminal(
  readRelease: (
    root: string,
    id: string
  ) => Promise<{ status?: string; activationStatus?: string; reindex?: { ok?: boolean } } | null>,
  projectRoot: string,
  releaseId: string
) {
  const { readPublishCoordinatorLock } = await import("../publish-coordinator.js");
  const deadline = Date.now() + 10_000;
  let last = null;
  while (Date.now() < deadline) {
    last = await readRelease(projectRoot, releaseId);
    // Terminal status precedes the journal and consumption receipt. A restore
    // may start only after the previous publisher has finished that work.
    if (last?.status === "published" && last.activationStatus === "confirmed" &&
        await readPublishCoordinatorLock(projectRoot) === null) {
      return last;
    }
    if (last && (last.status === "reindex_failed" || last.status === "promote_failed")) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("Release did not finish and release its publish lock within 10s");
}

describe("P1-26 (REQ-030-047) — field exposure ledger landing under <contentRoot>/exposure/", () => {
  let projectRoot = "";
  let prevProjectRoot: string | undefined;
  let prevContentRoot: string | undefined;

  beforeEach(async () => {
    vi.resetModules();
    prevProjectRoot = process.env.KTX_PROJECT_ROOT;
    prevContentRoot = process.env.LUCY_CONTENT_ROOT;
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-p126-"));
    // Use default split content root (<projectRoot>/config) to verify non-mirror contract (D2).
    delete process.env.LUCY_CONTENT_ROOT;
    process.env.KTX_PROJECT_ROOT = projectRoot;
    invalidateContentPathsCache();
    resetFieldExposureRuntimeForTests();

    const contentRoot = path.join(projectRoot, "config");
    await mkdir(path.join(contentRoot, "semantic-layer", CONNECTION, "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      [
        "connections:",
        `  ${CONNECTION}:`,
        "    driver: mysql",
        "    schemas:",
        `      - ${SCHEMA}`,
        "    enabled_tables:",
        `      - ${SCHEMA}.${SOURCE}`,
        ""
      ].join("\n"),
      "utf8"
    );
    await writeFile(
      path.join(contentRoot, "semantic-layer", CONNECTION, "_schema", `${SCHEMA}.yaml`),
      [
        "tables:",
        `  ${SOURCE}:`,
        `    table: ${SCHEMA}.${SOURCE}`,
        "    columns:",
        "      - name: order_id",
        "      - name: secret_col",
        ""
      ].join("\n"),
      "utf8"
    );
    await writeFile(
      path.join(contentRoot, "semantic-layer", CONNECTION, `${SOURCE}.yaml`),
      [
        `name: ${SOURCE}`,
        `table: ${SCHEMA}.${SOURCE}`,
        "grain:",
        "  - order_id",
        ""
      ].join("\n"),
      "utf8"
    );

    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return {
        ...actual,
        reindexProject: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }))
      };
    });
  });

  afterEach(async () => {
    vi.doUnmock("../ktx");
    resetFieldExposureRuntimeForTests();
    invalidateContentPathsCache();
    if (prevProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevProjectRoot;
    if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
    if (projectRoot) {
      await rm(projectRoot, { recursive: true, force: true });
    }
  });

  it("D1 / D3 / SC-06: path helpers & classifiers accept exposure/<conn>/<source>.yaml and reject semantic-layer/**/_exposure/**", async () => {
    const authoritative = ledgerRelPath(CONNECTION, SOURCE);
    const misplaced = `semantic-layer/${CONNECTION}/_exposure/${SOURCE}.yaml`;

    expect(authoritative).toBe(`${EXPOSURE_DIR_NAME}/${CONNECTION}/${SOURCE}.yaml`);
    expect(isFieldExposureLogicalPath(authoritative)).toBe(true);
    expect(isFieldExposureLogicalPath(misplaced)).toBe(false);

    expect(kindForLogicalPath(authoritative)).toBe("field_exposure");
    expect(kindForLogicalPath(misplaced)).not.toBe("field_exposure");

    const paths = await resolveContentPaths(projectRoot);
    expect(exposurePath(paths)).toBe(path.join(projectRoot, "config", "exposure"));
    expect(await ledgerAbsolutePath(CONNECTION, SOURCE)).toBe(
      path.join(projectRoot, "config", "exposure", CONNECTION, `${SOURCE}.yaml`)
    );

    // SC-06: misplaced file under semantic-layer/<conn>/_exposure/ must NOT be scanned as field_exposure.
    await mkdir(path.join(paths.semanticLayer, CONNECTION, "_exposure"), { recursive: true });
    await writeFile(
      path.join(paths.semanticLayer, CONNECTION, "_exposure", `${SOURCE}.yaml`),
      ledgerYaml(["secret_col"]),
      "utf8"
    );
    const scan = await scanPublishContent(projectRoot, paths, { bypassCache: true });
    const misplacedEntry = scan.files.find((f) => f.logicalPath === misplaced);
    expect(misplacedEntry).toBeUndefined();
    expect(scan.excluded).toContainEqual({ logicalPath: `semantic-layer/${CONNECTION}/_exposure`, reason: "legacy_exposure" });
    for (const bad of ["exposure/x.yaml", "exposure/../x.yaml", "exposure/a/b/c.yaml", "exposure/a/.yaml"]) {
      expect(isFieldExposureLogicalPath(bad)).toBe(false);
      expect(kindForLogicalPath(bad)).not.toBe("field_exposure");
    }

    // Both paths are still skipped by mirror guard.
    expect(isExposureLedgerRelPath(authoritative)).toBe(true);
    expect(isExposureLedgerRelPath(misplaced)).toBe(true);
  });

  it("D1 / D2 / D5 / D6 (SC-01..SC-04): validate + publish trimmed ledger lands in config/exposure, never mirrors to KTX sibling, enforces field_not_exposed, and restores cleanly", async () => {
    const {
      validateSemanticAssets,
      publishSemanticAssets,
      readSemanticAssetRelease
    } = await import("../semantic-assets");

    const validated = await validateSemanticAssets(projectRoot, {
      defaultConnectionId: CONNECTION,
      files: [{ filename: `${SOURCE}.yaml`, content: ledgerYaml(["secret_col"]) }]
    });
    expect(validated.valid).toBe(true);
    expect(validated.errors).toEqual([]);
    expect(validated.changedSources).toEqual([]);
    expect(validated.files[0]?.kind).toBe("fieldExposure");
    expect(validated.files[0]?.targetPath).toBe(`exposure/${CONNECTION}/${SOURCE}.yaml`);

    const published = await publishSemanticAssets(projectRoot, {
      validationId: validated.validationId
    });
    expect(published.accepted).toBe(true);
    const terminal = await waitForReleaseTerminal(
      readSemanticAssetRelease,
      projectRoot,
      published.release.id
    );
    expect(terminal?.status).toBe("published");
    expect(terminal?.activationStatus).toBe("confirmed");
    expect(terminal?.reindex?.ok).toBe(true);

    // D1: authoritative ledger is in <contentRoot>/exposure/<conn>/<source>.yaml.
    const authoritativeAbs = path.join(
      projectRoot,
      "config",
      "exposure",
      CONNECTION,
      `${SOURCE}.yaml`
    );
    expect(await exists(authoritativeAbs)).toBe(true);
    expect(await readFile(authoritativeAbs, "utf8")).toContain("secret_col");

    // D1 / D2: nothing written to semantic-layer/_exposure/ or project-root sibling exposure/.
    expect(
      await exists(path.join(projectRoot, "config", "semantic-layer", CONNECTION, "_exposure"))
    ).toBe(false);
    expect(
      await exists(path.join(projectRoot, "semantic-layer", CONNECTION, "_exposure"))
    ).toBe(false);
    expect(await exists(path.join(projectRoot, "exposure"))).toBe(false);

    // D2: syncContentToProjectRoot does not mirror config/exposure/ to projectRoot/exposure/.
    const mirrorRes = await syncContentToProjectRoot(
      projectRoot,
      await resolveContentPaths(projectRoot)
    );
    expect(mirrorRes.failed).toBe(0);
    expect(await exists(path.join(projectRoot, "exposure"))).toBe(false);

    // D5 / SC-03: serving generation contains the ledger; unexposed column returns field_not_exposed;
    // valid column passes.
    const serving = await loadServingGeneration({ projectRoot, forceReload: true });
    expect(serving.admissionMode).toBe("OPEN");
    expect(serving.exposureLedgersBySource.has(sourceKey(CONNECTION, SCHEMA, SOURCE))).toBe(true);

    const lookup: SourceMapLookup = {
      resolveSource: (name, conn) =>
        name === SOURCE ? { connectionId: conn ?? CONNECTION, schema: SCHEMA, sourceName: SOURCE } : null
    };
    const denied = validateQueryFieldsAgainstExposure(
      { connectionId: CONNECTION, dimensions: [{ field: `${SOURCE}.secret_col` }] },
      lookup,
      serving
    );
    expect(denied.denyReason).toBe(FIELD_NOT_EXPOSED);

    const allowed = validateQueryFieldsAgainstExposure(
      { connectionId: CONNECTION, dimensions: [{ field: `${SOURCE}.order_id` }] },
      lookup,
      serving
    );
    expect(allowed.denyReason).toBeNull();

    // Pending workbench sees exposure/<conn>/<source>.yaml as clean (baseline advanced).
    const pendingAfterPublish = await readPublishPendingSnapshot(projectRoot, undefined, {
      bypassCache: true
    });
    expect(
      pendingAfterPublish.changes.find((c) => c.logicalPath === `exposure/${CONNECTION}/${SOURCE}.yaml`)
    ).toBeUndefined();

    // Bytes-only restoration must not silently split the ledger and serving state.
    const { buildRestorePlan } = await import("../semantic-release-restore");
    await expect(buildRestorePlan(projectRoot, published.release.id))
      .rejects.toMatchObject({ code: "semantic_release_not_restorable", message: expect.stringContaining("excluded_columns") });

    // D6 / SC-05: restore (excluded_columns: []) requires confirmOverwrite since target exists in config/exposure/.
    const restoreValidated = await validateSemanticAssets(projectRoot, {
      defaultConnectionId: CONNECTION,
      files: [{ filename: `${SOURCE}.yaml`, content: ledgerYaml([]) }]
    });
    expect(restoreValidated.valid).toBe(true);
    expect(restoreValidated.files[0]?.exists).toBe(true);

    const restorePublished = await publishSemanticAssets(projectRoot, {
      validationId: restoreValidated.validationId,
      confirmOverwrite: true
    });
    const restoreTerminal = await waitForReleaseTerminal(
      readSemanticAssetRelease,
      projectRoot,
      restorePublished.release.id
    );
    expect(restoreTerminal?.status).toBe("published");
    expect(restoreTerminal?.activationStatus).toBe("confirmed");

    const servingRestored = await loadServingGeneration({ projectRoot, forceReload: true });
    const allowedAfterRestore = validateQueryFieldsAgainstExposure(
      { connectionId: CONNECTION, dimensions: [{ field: `${SOURCE}.secret_col` }] },
      lookup,
      servingRestored
    );
    expect(allowedAfterRestore.denyReason).toBeNull();
  }, 30_000);

  it("D4: migrateLegacyExposureLedgers moves legacy _exposure/*.yaml once without overwriting authoritative exposure/ and removes _exposure/", async () => {
    const paths = await resolveContentPaths(projectRoot);
    const legacyDir = path.join(paths.semanticLayer, CONNECTION, "_exposure");
    await mkdir(legacyDir, { recursive: true });
    await writeFile(path.join(legacyDir, `${SOURCE}.yaml`), ledgerYaml(["secret_col"]), "utf8");
    await writeFile(
      path.join(legacyDir, "other_table.yaml"),
      ledgerYaml(["legacy_col"]).replace(SOURCE, "other_table"),
      "utf8"
    );

    // Pre-seed authoritative ledger for SOURCE to verify no overwrite (no dual-write conflict).
    const authDir = path.join(exposurePath(paths), CONNECTION);
    await mkdir(authDir, { recursive: true });
    await writeFile(path.join(authDir, `${SOURCE}.yaml`), ledgerYaml([]), "utf8");

    await writeFile(path.join(legacyDir, "notes.txt"), "keep");
    await writeFile(path.join(legacyDir, "not_a_ledger.yaml"), "name: x");
    const res = await migrateLegacyExposureLedgers(projectRoot);
    const archive = (await readdir(exposurePath(paths))).find((name) => name.startsWith(".legacy-"))!;
    expect(await readFile(path.join(exposurePath(paths), archive, "notes.txt"), "utf8")).toEqual("keep");
    expect(await readFile(path.join(exposurePath(paths), archive, `${SOURCE}.yaml`), "utf8")).toContain("secret_col");
    expect(await exists(path.join(authDir, "not_a_ledger.yaml"))).toBe(false);
    expect(await migrateLegacyExposureLedgers(projectRoot)).toEqual({ migrated: [], removedDirs: [] });
    expect(res.migrated).toEqual([`exposure/${CONNECTION}/other_table.yaml`]);
    expect(res.removedDirs).toContain(legacyDir);

    // Legacy dir removed.
    expect(await exists(legacyDir)).toBe(false);
    // Authoritative SOURCE ledger kept intact.
    expect(await readFile(path.join(authDir, `${SOURCE}.yaml`), "utf8")).toContain(
      "excluded_columns: []"
    );
    // Missing other_table ledger migrated cleanly.
    expect(await readFile(path.join(authDir, "other_table.yaml"), "utf8")).toContain("legacy_col");
  });

  it("refuses unsafe destination parents without discarding legacy files", async () => {
    const paths = await resolveContentPaths(projectRoot);
    const legacy = path.join(paths.semanticLayer, CONNECTION, "_exposure");
    await mkdir(legacy, { recursive: true });
    await writeFile(path.join(legacy, "orders.yaml"), ledgerYaml(["secret_col"]));
    await mkdir(exposurePath(paths), { recursive: true });
    await symlink(projectRoot, path.join(exposurePath(paths), CONNECTION));
    await expect(migrateLegacyExposureLedgers(projectRoot)).rejects.toThrow("拒绝迁移");
    expect(await exists(path.join(legacy, "orders.yaml"))).toBe(true);
    expect(await exists(path.join(projectRoot, "orders.yaml"))).toBe(false);
  });

  it("requires revalidation of old snapshots and never writes back under _exposure", async () => {
    const { validateSemanticAssets, publishSemanticAssets } = await import("../semantic-assets");
    const result = await validateSemanticAssets(projectRoot, {
      defaultConnectionId: CONNECTION,
      files: [{ filename: "orders.yaml", content: ledgerYaml(["secret_col"]) }]
    });
    const file = path.join(projectRoot, ".ktx-ui", "semantic-asset-snapshots", `${result.validationId}.json`);
    const snapshot = JSON.parse(await readFile(file, "utf8"));
    snapshot.files[0].targetPath = `semantic-layer/${CONNECTION}/_exposure/orders.yaml`;
    await writeFile(file, JSON.stringify(snapshot));
    await expect(publishSemanticAssets(projectRoot, { validationId: result.validationId }))
      .rejects.toMatchObject({ code: "VALIDATION_SNAPSHOT_NOT_FOUND", statusCode: 409 });
    expect(await exists(path.join(projectRoot, "config", snapshot.files[0].targetPath))).toBe(false);
  });

  it("recovers a saved legacy ledger across two boots without declaring activation or requiring a mirror", async () => {
    const { createRecoveryJournal, markRecoveryJournalFilesSaved, recoverPendingRecoveryJournals, readRecoveryJournal } =
      await import("../semantic-recovery-journal");
    const legacy = `semantic-layer/${CONNECTION}/_exposure/orders.yaml`;
    const abs = path.join(projectRoot, "config", legacy);
    const yaml = ledgerYaml(["secret_col"]);
    const journal = await createRecoveryJournal(projectRoot, {
      actor: "local-admin", releaseId: "rel_legacy", operationId: "op_legacy", instanceId: "test",
      targets: [{ targetPath: legacy, newContent: yaml, originalContent: ledgerYaml([]) }]
    });
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, yaml);
    await expect(migrateLegacyExposureLedgers(projectRoot)).rejects.toMatchObject({ code: "semantic_recovery_required" });
    expect(await exists(abs)).toBe(true);
    await markRecoveryJournalFilesSaved(projectRoot, journal.journalId);
    const first = await recoverPendingRecoveryJournals(projectRoot);
    expect(first.activationPending).toEqual([journal.journalId]);
    await migrateLegacyExposureLedgers(projectRoot);
    expect(await exists(abs)).toBe(false);
    const saved = await readRecoveryJournal(projectRoot, journal.journalId);
    expect(saved?.entries[0]).toMatchObject({ migratedFrom: legacy, targetPath: ledgerRelPath(CONNECTION, SOURCE) });
    const second = await recoverPendingRecoveryJournals(projectRoot);
    expect(second.needsRepair).toEqual([]);
    expect(second.activationPending).toEqual([journal.journalId]);
    expect(await exists(path.join(projectRoot, ledgerRelPath(CONNECTION, SOURCE)))).toBe(false);
  });

  it("leaves a pending legacy journal and both files intact when the new ledger conflicts", async () => {
    const { createRecoveryJournal, markRecoveryJournalFilesSaved, readRecoveryJournal } =
      await import("../semantic-recovery-journal");
    const legacy = `semantic-layer/${CONNECTION}/_exposure/orders.yaml`;
    const oldPath = path.join(projectRoot, "config", legacy);
    const newPath = path.join(projectRoot, "config", ledgerRelPath(CONNECTION, SOURCE));
    const journal = await createRecoveryJournal(projectRoot, {
      actor: "local-admin", releaseId: "rel_conflict", operationId: "op_conflict", instanceId: "test",
      targets: [{ targetPath: legacy, newContent: ledgerYaml(["secret_col"]) }]
    });
    await mkdir(path.dirname(oldPath), { recursive: true });
    await writeFile(oldPath, ledgerYaml(["secret_col"]));
    await mkdir(path.dirname(newPath), { recursive: true });
    await writeFile(newPath, ledgerYaml([]));
    await markRecoveryJournalFilesSaved(projectRoot, journal.journalId);
    await expect(migrateLegacyExposureLedgers(projectRoot)).rejects.toThrow("暂缓迁移");
    expect((await readRecoveryJournal(projectRoot, journal.journalId))?.entries[0]?.targetPath).toBe(legacy);
    expect(await readFile(oldPath, "utf8")).toBe(ledgerYaml(["secret_col"]));
    expect(await readFile(newPath, "utf8")).toBe(ledgerYaml([]));
  });

  it("restores mixed releases including deletion after proving separate D6 compensation on disk and in serving", async () => {
    const { createHash } = await import("node:crypto");
    const { withPublishCoordinator } = await import("../publish-coordinator");
    const { openPromotingContentRelease, updateReleaseRecord, validateSemanticAssets, publishSemanticAssets,
      readSemanticAssetRelease } = await import("../semantic-assets");
    const { previewSemanticRestore, submitSemanticRestore } = await import("../semantic-release-restore");
    const exposure = ledgerRelPath(CONNECTION, SOURCE);
    const added = `semantic-layer/${CONNECTION}/new_table.yaml`;
    const newText = "name: new_table\ntable: dataforai.new_table\n";
    const actor = "local-admin";
    const identity = { connectionId: CONNECTION, schema: SCHEMA, table: SOURCE };
    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
    const mixed = await withPublishCoordinator("batch_import", async () => {
      const batch = await openPromotingContentRelease({
        projectRoot, actor, targets: [
          { targetPath: added, expectedNewDigest: digest(newText), identity: { ...identity, table: "new_table" } },
          { targetPath: exposure, expectedNewDigest: digest(ledgerYaml(["secret_col"])), identity }
        ]
      });
      await writeFile(path.join(projectRoot, "config", added), newText);
      await updateReleaseRecord(projectRoot, batch.releaseId, { status: "published", activationStatus: "confirmed" });
      return batch.releaseId;
    }, { projectRoot });
    async function setLedger(columns: string[]) {
      const validated = await validateSemanticAssets(projectRoot, {
        defaultConnectionId: CONNECTION, files: [{ filename: "orders.yaml", content: ledgerYaml(columns) }]
      });
      const result = await publishSemanticAssets(projectRoot, { validationId: validated.validationId, confirmOverwrite: true });
      const state = await waitForReleaseTerminal(readSemanticAssetRelease, projectRoot, result.release.id);
      expect(state?.status).toBe("published");
    }
    await setLedger(["secret_col"]);
    await syncContentToProjectRoot(projectRoot, await resolveContentPaths(projectRoot));
    await expect(previewSemanticRestore(projectRoot, mixed, actor)).rejects.toThrow("excluded_columns");
    await setLedger([]);
    const preview = await previewSemanticRestore(projectRoot, mixed, actor);
    expect(preview.verdict).toBe("ready");
    const input = {
      actor, sourceReleaseId: mixed, previewId: preview.previewId, planDigest: preview.planDigest,
      idempotencyKey: "restore-after-compensation", reindex: async () => ({ ok: true, exitCode: 0 }),
      writeTerminalAudit: async () => undefined
    };
    const authPath = path.join(projectRoot, "config", exposure);
    await writeFile(authPath, ledgerYaml(["secret_col"]));
    await expect(submitSemanticRestore(projectRoot, input)).rejects.toThrow("excluded_columns");
    expect(await exists(path.join(projectRoot, "config", added))).toBe(true);
    await writeFile(authPath, ledgerYaml([]));
    const submitted = await submitSemanticRestore(projectRoot, input);
    expect(submitted.release.status).toBe("published");
    expect(await exists(path.join(projectRoot, "config", added))).toBe(false);
    expect(await exists(path.join(projectRoot, added))).toBe(false);
    expect(await readFile(authPath, "utf8")).toBe(ledgerYaml([]));
    expect(await exists(path.join(projectRoot, exposure))).toBe(false);
    const serving = await loadServingGeneration({ projectRoot, forceReload: true });
    expect(serving.exposureLedgersBySource.get(sourceKey(CONNECTION, SCHEMA, SOURCE))).toBe(ledgerYaml([]));
  }, 30_000);
});
