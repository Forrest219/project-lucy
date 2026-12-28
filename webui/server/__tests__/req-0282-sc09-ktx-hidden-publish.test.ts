/**
 * REQ-0282 SC-09 — KTX hidden-column arm via official validate + publish path.
 *
 * Verifies end-to-end in-process against the real demo `superstore_orders`
 * overlay & schema manifest:
 * 1. B1 negative control: hiding join-referenced `region` is rejected.
 * 2. Official `validateSemanticAssets` + `publishSemanticAssets` for
 *    unreferenced `customer_name` promotes `exposure/demo-mysql/superstore_orders.yaml`,
 *    confirms a new `ServingGeneration` (`OPEN`), and strips `customer_name` +
 *    samples/enums under `rowPolicyScopedReadSource: true` across KTX payloads.
 * 3. Official restore (`excluded_columns: []`) restores `customer_name`.
 */
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateContentPathsCache } from "../paths.js";
import {
  loadServingGeneration,
  resetFieldExposureRuntimeForTests
} from "../proxy/field-exposure.js";
import { trimDiscoveryPayload } from "../proxy/field-exposure-discovery.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
);
const DEMO_TEMPLATE = path.join(
  REPO_ROOT,
  "examples/docker-demo/project-template"
);

const CONNECTION = "demo-mysql";
const SCHEMA = "dataforai";
const SOURCE = "superstore_orders";

function buildLedgerYaml(excludedColumns: string[]): string {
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
  lines.push(`updated_at: ${new Date().toISOString()}`, "");
  return lines.join("\n");
}

// A confirmed record precedes closing the journal, writing consumption
// evidence and releasing the coordinator. Read both locks from the same
// module instance as the publisher (beforeEach resets the module cache).
async function waitForPublishDrain(projectRoot: string, releaseId?: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  const { readPublishCoordinatorLock, currentProcessPublishHolder } = await import("../publish-coordinator");
  const read = releaseId ? (await import("../semantic-assets")).readSemanticAssetRelease : null;
  for (;;) {
    const inProcess = currentProcessPublishHolder();
    // The publisher rewrites its lock file in place on phase changes.
    // Avoid parsing a transient partial payload while it owns the window.
    if (inProcess && Date.now() < deadline) {
      await delay(40);
      continue;
    }
    const lock = await readPublishCoordinatorLock(projectRoot);
    const record = read && releaseId ? await read(projectRoot, releaseId) : null;
    const confirmed = record?.status === "published" && record.activationStatus === "confirmed"
      && record.terminalAuditPending === false;
    const failed = record?.status === "blocked" || record?.status === "promote_failed"
      || record?.status === "reindex_failed";
    if (!lock && !inProcess && (!releaseId || confirmed || failed)) return record;
    if (Date.now() >= deadline) {
      const entries: string[] = await readdir(path.join(projectRoot, ".ktx-ui/publish-workbench"))
        .catch(() => []);
      const categories = ["attempts", "baseline.json", "blobs"].filter(name => entries.includes(name));
      throw new Error("SC09 publish drain timeout " + JSON.stringify({
        status: record?.status, activation: record?.activationStatus, auditPending: record?.terminalAuditPending,
        fileLocked: !!lock, processLocked: !!inProcess, categories, other: entries.length - categories.length
      }));
    }
    await delay(40);
  }
}

describe("REQ-0282 SC-09 KTX hidden-column official validate+publish path", () => {
  let projectRoot = "";
  let prevProjectRoot: string | undefined;
  let prevContentRoot: string | undefined;

  beforeEach(async () => {
    vi.resetModules();
    prevProjectRoot = process.env.KTX_PROJECT_ROOT;
    prevContentRoot = process.env.LUCY_CONTENT_ROOT;
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0282-sc09-ktx-"));
    await mkdir(path.join(projectRoot, "semantic-layer", CONNECTION, "_schema"), {
      recursive: true
    });
    await cp(
      path.join(DEMO_TEMPLATE, "semantic-layer", CONNECTION, "_schema", "dataforai.yaml"),
      path.join(projectRoot, "semantic-layer", CONNECTION, "_schema", "dataforai.yaml")
    );
    await cp(
      path.join(DEMO_TEMPLATE, "semantic-layer", CONNECTION, "superstore_orders.yaml"),
      path.join(projectRoot, "semantic-layer", CONNECTION, "superstore_orders.yaml")
    );
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      [
        "connections:",
        `  ${CONNECTION}:`,
        "    driver: mysql",
        "    host: 127.0.0.1",
        "    port: 3306",
        "    database: dataforai",
        "    username: lucy",
        "    password: dummy",
        "    schemas:",
        `      - ${SCHEMA}`,
        "    enabled_tables:",
        `      - ${SCHEMA}.${SOURCE}`,
        ""
      ].join("\n"),
      "utf8"
    );
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    invalidateContentPathsCache();
    resetFieldExposureRuntimeForTests();

    vi.doMock("../ktx", async () => {
      const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
      return {
        ...actual,
        reindexProject: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }))
      };
    });
  });

  afterEach(async () => {
    // An assertion may fail immediately after the asynchronous publish was
    // accepted. Keep its mocks, environment and fixture intact until unlock.
    if (projectRoot) await waitForPublishDrain(projectRoot);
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
  }, 15_000);

  it("rejects hiding join-referenced column `region` via B1 gate", async () => {
    const { validateSemanticAssets, publishSemanticAssets } = await import("../semantic-assets");
    const validated = await validateSemanticAssets(projectRoot, {
      defaultConnectionId: CONNECTION,
      files: [
        {
          filename: `${SOURCE}.yaml`,
          content: buildLedgerYaml(["region"])
        }
      ]
    });
    expect(validated.valid).toBe(false);
    expect(validated.errors).toEqual([
      expect.objectContaining({
        code: "CONTRACT_VIOLATION",
        filePath: "semantic-layer/demo-mysql/superstore_orders.yaml",
        message: expect.stringContaining("join superstore_people 引用了未暴露列 superstore_orders.region")
      })
    ]);
    expect(validated.validationId).toBeTruthy();

    await expect(
      publishSemanticAssets(projectRoot, {
        validationId: validated.validationId!,
        confirmOverwrite: true
      })
    ).rejects.toThrow();
  });

  it("blocks both the next publish and teardown while a confirmed release still owns the lock", async () => {
    const { validateSemanticAssets, publishSemanticAssets, readSemanticAssetRelease } = await import("../semantic-assets");
    const validated = await validateSemanticAssets(projectRoot, {
      defaultConnectionId: CONNECTION,
      files: [{ filename: `${SOURCE}.yaml`, content: buildLedgerYaml(["customer_name"]) }]
    });
    expect(validated.valid).toBe(true);
    let unlock!: () => void;
    const held = new Promise<void>(resolve => { unlock = resolve; });
    let atUnlock = false;
    const { release } = await publishSemanticAssets(projectRoot, {
      validationId: validated.validationId!, confirmOverwrite: true
    }, {
      beforeLockRelease: () => { atUnlock = true; return held; }
    });
    try {
      await vi.waitFor(() => expect(atUnlock).toBe(true), { timeout: 10_000 });
      expect(await readSemanticAssetRelease(projectRoot, release.id)).toMatchObject({
        status: "published", activationStatus: "confirmed", terminalAuditPending: false
      });
      // Zero budget permits exactly one observation. The same checks must
      // fail with the gate closed and succeed immediately once drained.
      const busy = /SC09 publish drain timeout .*"fileLocked":true,"processLocked":true/;
      await expect(waitForPublishDrain(projectRoot, release.id, 0)).rejects.toThrow(busy);
      await expect(waitForPublishDrain(projectRoot, undefined, 0)).rejects.toThrow(busy);
    } finally {
      unlock();
    }
    await waitForPublishDrain(projectRoot, release.id);
    await expect(waitForPublishDrain(projectRoot, release.id, 0)).resolves.toMatchObject({
      status: "published", activationStatus: "confirmed", terminalAuditPending: false
    });
    await expect(waitForPublishDrain(projectRoot, undefined, 0)).resolves.toBeNull();
  }, 30_000);

  it("publishes unreferenced hidden column `customer_name`, strips it under scoped KTX projection, and restores cleanly", async () => {
    const { validateSemanticAssets, publishSemanticAssets } = await import("../semantic-assets");

    const validated = await validateSemanticAssets(projectRoot, {
      defaultConnectionId: CONNECTION,
      files: [
        {
          filename: `${SOURCE}.yaml`,
          content: buildLedgerYaml(["customer_name"])
        }
      ]
    });
    expect(validated.errors).toEqual([]);
    expect(validated.valid).toBe(true);

    const published = await publishSemanticAssets(projectRoot, {
      validationId: validated.validationId!,
      confirmOverwrite: true
    });
    expect(published.accepted).toBe(true);
    const terminal = await waitForPublishDrain(projectRoot, published.release.id);
    expect(terminal?.status).toBe("published");
    expect(terminal?.activationStatus).toBe("confirmed");
    expect(terminal?.terminalAuditPending).toBe(false);

    const ledgerOnDisk = await readFile(
      path.join(projectRoot, "exposure", CONNECTION, `${SOURCE}.yaml`),
      "utf8"
    );
    expect(ledgerOnDisk).toContain("customer_name");

    const activeSnapshot = await loadServingGeneration({ projectRoot, forceReload: true });
    expect(activeSnapshot.admissionMode).toBe("OPEN");
    expect(activeSnapshot.generationId).toBe(`gen-${published.release.id}`);

    // Build a REAL KTX 0.16.0 `{ sourceName, yaml }` carrier (matching both
    // `content[0].text` and `structuredContent` emitted by `sl_read_source`),
    // merging the actual demo `dataforai.yaml` + `superstore_orders.yaml` plus
    // injected sample/enum fields to prove recursive stripping.
    const schemaYaml = await readFile(
      path.join(projectRoot, "semantic-layer", CONNECTION, "_schema", "dataforai.yaml"),
      "utf8"
    );
    const overlayYaml = await readFile(
      path.join(projectRoot, "semantic-layer", CONNECTION, `${SOURCE}.yaml`),
      "utf8"
    );
    const { parse: parseYaml, stringify: stringifyYaml } = await import("yaml");
    const schemaDoc = parseYaml(schemaYaml) as { tables: Record<string, { table: string; columns: Array<Record<string, unknown>> }> };
    const overlayDoc = parseYaml(overlayYaml) as Record<string, unknown>;
    const mergedColumns = [
      ...schemaDoc.tables[SOURCE]!.columns.map((col) =>
        col.name === "customer_name"
          ? { ...col, sample_values: ["Alice", "Bob"] }
          : col.name === "region"
            ? { ...col, enum_values: ["East", "West"] }
            : col
      ),
      ...((overlayDoc.columns as Array<Record<string, unknown>>) ?? [])
    ];
    const ktxMergedYaml = stringifyYaml({
      name: SOURCE,
      table: `${SCHEMA}.${SOURCE}`,
      grain: overlayDoc.grain,
      columns: mergedColumns,
      measures: overlayDoc.measures,
      segments: overlayDoc.segments,
      joins: overlayDoc.joins
    });
    const ktxCarrier = { sourceName: SOURCE, yaml: ktxMergedYaml };
    const upstreamKtxEnvelope = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify(ktxCarrier) }],
        structuredContent: structuredClone(ktxCarrier)
      }
    };

    const trimmed = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: structuredClone(upstreamKtxEnvelope),
      connectionId: CONNECTION,
      schema: SCHEMA,
      sourceName: SOURCE,
      carrierKind: "read_source_columns",
      engine: "mysql",
      rowPolicyScopedReadSource: true,
      snapshot: activeSnapshot
    });
    expect(trimmed.ok).toBe(true);
    if (!trimmed.ok) throw new Error(trimmed.reason);

    const projectedResult = (trimmed.payload as {
      result: { content: Array<{ text: string }>; structuredContent: { columns: Array<{ name: string }> } };
    }).result;
    const textPayload = JSON.parse(projectedResult.content[0]!.text) as { columns: Array<{ name: string }> };
    expect(textPayload.columns.length).toBe(mergedColumns.length - 1);
    expect(projectedResult.structuredContent.columns.length).toBe(mergedColumns.length - 1);

    const serialized = JSON.stringify(trimmed.payload);
    expect(serialized).not.toContain("customer_name");
    expect(serialized).not.toContain("sample_values");
    expect(serialized).not.toContain("enum_values");
    expect(serialized).not.toContain("Alice");
    expect(serialized).toContain("order_id");
    expect(serialized).toContain("region");

    // Smuggled banned row-data key inside KTX `yaml` string must fail closed.
    const smuggledYaml = stringifyYaml({
      name: SOURCE,
      columns: [{ name: "order_id", type: "string" }],
      rows: [{ order_id: "SECRET-ROW-1" }]
    });
    const smuggledEnvelope = {
      jsonrpc: "2.0",
      id: 2,
      result: {
        content: [{ type: "text", text: JSON.stringify({ sourceName: SOURCE, yaml: smuggledYaml }) }]
      }
    };
    const smuggledRes = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: smuggledEnvelope,
      connectionId: CONNECTION,
      schema: SCHEMA,
      sourceName: SOURCE,
      carrierKind: "read_source_columns",
      engine: "mysql",
      rowPolicyScopedReadSource: true,
      snapshot: activeSnapshot
    });
    expect(smuggledRes.ok).toBe(false);

    // Official cleanup: publish empty excluded_columns ledger.
    const restoreValidated = await validateSemanticAssets(projectRoot, {
      defaultConnectionId: CONNECTION,
      files: [
        {
          filename: `${SOURCE}.yaml`,
          content: buildLedgerYaml([])
        }
      ]
    });
    expect(restoreValidated.errors).toEqual([]);
    expect(restoreValidated.valid).toBe(true);
    const restorePublished = await publishSemanticAssets(projectRoot, {
      validationId: restoreValidated.validationId!,
      confirmOverwrite: true
    });
    const restoreTerminal = await waitForPublishDrain(projectRoot, restorePublished.release.id);
    expect(restoreTerminal?.status).toBe("published");
    expect(restoreTerminal?.activationStatus).toBe("confirmed");
    expect(restoreTerminal?.terminalAuditPending).toBe(false);

    const restoredSnapshot = await loadServingGeneration({ projectRoot, forceReload: true });
    const restored = await trimDiscoveryPayload({
      toolName: "lucy_read_source",
      payload: structuredClone(upstreamKtxEnvelope),
      connectionId: CONNECTION,
      schema: SCHEMA,
      sourceName: SOURCE,
      carrierKind: "read_source_columns",
      engine: "mysql",
      rowPolicyScopedReadSource: true,
      snapshot: restoredSnapshot
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.reason);
    const restoredCols = JSON.parse(
      (restored.payload as { result: { content: Array<{ text: string }> } }).result.content[0]!.text
    ).columns as Array<{ name: string }>;
    expect(restoredCols.length).toBe(mergedColumns.length);
    expect(restoredCols.some((c) => c.name === "customer_name")).toBe(true);
  }, 30_000);
});
