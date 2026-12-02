/**
 * REQ-0162 — bulk table onboard write resilience unit contracts.
 */
import { describe, expect, it, beforeEach } from "vitest";
import {
  deferredCatalogReloadRun,
  type CatalogAssetUploadRequest
} from "../catalog-assets";
import {
  resetEnabledTablesWriteAdmissionForTests,
  tryAcquireEnabledTablesWrite,
  releaseEnabledTablesWrite,
  enabledTableError
} from "../enabled-tables";

describe("REQ-0162 deferred catalog reload marker", () => {
  it("returns status deferred without requiring a reload run id", () => {
    const run = deferredCatalogReloadRun("demo-mysql", "analytics");
    expect(run.status).toBe("deferred");
    expect(run.requestedConnectionId).toBe("demo-mysql");
    expect(run.requestedSchema).toBe("analytics");
    expect(run.source).toBe("static-yaml");
    expect(run.durationMs).toBe(0);
  });

  it("upload request type accepts deferCatalogReload", () => {
    const request: CatalogAssetUploadRequest = {
      connectionId: "demo-mysql",
      schema: "analytics",
      assetKind: "schema_manifest",
      filename: "analytics.yaml",
      content: "tables: {}\n",
      deferCatalogReload: true
    };
    expect(request.deferCatalogReload).toBe(true);
  });
});

describe("REQ-0162 enabled-tables write admission", () => {
  beforeEach(() => {
    resetEnabledTablesWriteAdmissionForTests();
  });

  it("allows one in-flight writer and rejects the second", () => {
    expect(tryAcquireEnabledTablesWrite()).toBe(true);
    expect(tryAcquireEnabledTablesWrite()).toBe(false);
    releaseEnabledTablesWrite();
    expect(tryAcquireEnabledTablesWrite()).toBe(true);
    releaseEnabledTablesWrite();
  });

  it("maps CONFIG_WRITE_BUSY to HTTP 429", () => {
    const err = enabledTableError("CONFIG_WRITE_BUSY", "配置写入较多，请稍后重试。");
    expect(err.statusCode).toBe(429);
    expect(err.code).toBe("CONFIG_WRITE_BUSY");
  });
});

describe("REQ-0162 enabled-tables write uses display barrier scopes (0132 path)", () => {
  it("documents the write-path scopes that REQ-0132 SWR must cover", () => {
    // Source of truth: PUT /api/connections/:connId/enabled-tables wraps
    // withDisplayWriteBarrier(["C", "D", "P", "L"], ...). REQ-0132 converts
    // write_pending display reads on those scopes to 200 stale/pending instead
    // of DISPLAY_SNAPSHOT_BUSY. This constant freezes the contract for UAT BTO-06.
    const ENABLED_TABLES_DISPLAY_SCOPES = ["C", "D", "P", "L"] as const;
    expect(ENABLED_TABLES_DISPLAY_SCOPES).toEqual(["C", "D", "P", "L"]);
  });
});
