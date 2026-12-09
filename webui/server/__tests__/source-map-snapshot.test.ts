import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { invalidateContentPathsCache } from "../paths";
import { buildSourceMapFromDisk, loadSourceMapSnapshot } from "../proxy/acl";
import { readEntryPerfCounters, resetEntryPerfCounters } from "../entry-performance-timing";

let contentRoot = "";
let previousContentRoot: string | undefined;

async function writeManifest(connId: string, schema: string, tables: Record<string, string>): Promise<void> {
  const dir = path.join(contentRoot, "semantic-layer", connId, "_schema");
  await mkdir(dir, { recursive: true });
  const lines = Object.entries(tables)
    .map(([sourceName, physical]) => `  ${sourceName}:\n    table: ${physical}`)
    .join("\n");
  await writeFile(path.join(dir, `${schema}.yaml`), `tables:\n${lines}\n`, "utf8");
}

/** 旧算法（全量物化）复刻，用于钉住流式摘要的字节级一致。 */
function legacyDigest(
  forward: Map<string, {
    physicalTable: string;
    connectionId: string;
    schema: string;
    sourceName: string;
    hivePartition?: unknown;
  }>
): string {
  const entries = [...forward.entries()];
  return createHash("sha256")
    .update(JSON.stringify(
      entries
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [
          key,
          {
            physicalTable: entry.physicalTable,
            connectionId: entry.connectionId,
            schema: entry.schema,
            sourceName: entry.sourceName,
            ...(entry.hivePartition ? { hivePartition: entry.hivePartition } : {})
          }
        ])
    ))
    .digest("hex")
    .slice(0, 16);
}

describe("loadSourceMapSnapshot fingerprint reuse (REQ-0173)", () => {
  beforeEach(async () => {
    previousContentRoot = process.env.LUCY_CONTENT_ROOT;
    contentRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-srcmap-"));
    process.env.LUCY_CONTENT_ROOT = contentRoot;
    invalidateContentPathsCache();
    resetEntryPerfCounters();
  });

  afterEach(async () => {
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    invalidateContentPathsCache();
    await rm(contentRoot, { recursive: true, force: true });
  });

  it("streaming digest stays byte-identical with the full-materialization digest", async () => {
    await writeManifest("conn_a", "main", { alpha: "db.main.alpha", beta: "db.main.beta" });
    const state = await buildSourceMapFromDisk(Date.now());
    expect(state).not.toBeNull();
    expect(state!.version).toBe(legacyDigest(state!.forward));
  });

  it("reuses the compiled map when the manifest tree fingerprint is unchanged", async () => {
    await writeManifest("conn_a", "main", { alpha: "db.main.alpha" });
    const first = await loadSourceMapSnapshot({ fresh: true });
    expect(first.forward.size).toBe(1);
    expect(readEntryPerfCounters().sourceMapBuilds).toBe(1);

    const second = await loadSourceMapSnapshot({ fresh: true });
    expect(second.version).toBe(first.version);
    expect(readEntryPerfCounters().sourceMapBuilds).toBe(1);
  });

  it("rebuilds when a manifest file is added", async () => {
    await writeManifest("conn_a", "main", { alpha: "db.main.alpha" });
    const first = await loadSourceMapSnapshot({ fresh: true });
    expect(readEntryPerfCounters().sourceMapBuilds).toBe(1);

    await writeManifest("conn_a", "sales", { orders: "db.sales.orders" });
    const second = await loadSourceMapSnapshot({ fresh: true });
    expect(second.forward.size).toBe(2);
    expect(second.version).not.toBe(first.version);
    expect(readEntryPerfCounters().sourceMapBuilds).toBe(2);
  });
});
