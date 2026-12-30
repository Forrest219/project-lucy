/**
 * REQ-0282 — `lucy_read_source` authorized physical-name alias resolution.
 *
 * SC-01 coherent bundle + partial-read fail-closed + concurrent publish fence;
 * SC-02 name forms (`conn.source`, SQL Server 3-part, brackets); SC-03
 * `nameKind` escape and combination collisions; SC-04 invisible candidates and
 * snapshot unavailability; SC-05 argument validation + whitelist execution
 * arguments + redacted public failures.
 */
import { mkdtemp, mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bootstrapEmptyServingGeneration } from "../proxy/field-exposure.js";
import { acquireMcpReloadWindow } from "../runtime/mcp-process-work.js";
import type { Identity } from "../proxy/identity.js";
import type { AclDecision, RoleResolutionResult } from "../proxy/acl.js";
import {
  acquireCoherentReadSourceBundle,
  renderReadSourceFailure,
  readSourceBundleTestHooks,
  resolveReadSourceRequest,
  validateAndNormalizeReadSourceInput,
  type ResolveReadSourceDeps
} from "../proxy/read-source-resolution.js";
import { collectReadSourceCandidates } from "../proxy/source-ambiguity.js";
import { buildCatalogFactIndex } from "../proxy/source-ambiguity.js";
import type { AmbiguityCatalog } from "../proxy/query-guardrails.js";
import {
  armSemanticExecutionStale,
  resetSemanticExecutionGateForTests
} from "../semantic-execution-settle.js";

const IDENTITY = { userId: "u-0282" } as Identity;
const TEMP_ROOTS: string[] = [];

afterEach(async () => {
  resetSemanticExecutionGateForTests();
  readSourceBundleTestHooks.afterRead = undefined;
  readSourceBundleTestHooks.beforeFenceRecheck = undefined;
  while (TEMP_ROOTS.length > 0) {
    await rm(TEMP_ROOTS.pop()!, { recursive: true, force: true });
  }
});

async function fixture(options: {
  manifests?: Record<string, string>;
  overlays?: Record<string, string>;
  ktx?: string;
} = {}): Promise<{ projectRoot: string; semanticLayerDir: string }> {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0282-"));
  TEMP_ROOTS.push(projectRoot);
  const semanticLayerDir = path.join(projectRoot, "semantic-layer");
  const manifests = options.manifests ?? {
    "conn-a/_schema/ads.yaml": `
tables:
  daily:
    table: ads.daily_tbl
    columns:
      - name: region
  daily_mirror:
    table: ads.daily_tbl
    columns:
      - name: region
  orders:
    table: ads.orders
    columns:
      - name: order_id
`
  };
  for (const [relative, text] of Object.entries(manifests)) {
    const absolute = path.join(semanticLayerDir, relative);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, text, "utf8");
  }
  for (const [relative, text] of Object.entries(options.overlays ?? {})) {
    const absolute = path.join(semanticLayerDir, relative);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, text, "utf8");
  }
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    options.ktx ?? `connections:\n  conn-a:\n    query_guard:\n      mode: require\n      required_filter_columns:\n        - dt\n`,
    "utf8"
  );
  return { projectRoot, semanticLayerDir };
}

function permissionsOk(sources: Array<{ connectionId: string; schema: string; sourceName: string; table: string }>): RoleResolutionResult {
  return {
    ok: true,
    permissions: {
      roleIds: ["r1"],
      tools: ["lucy_read_source"],
      tables: sources.map((source) => source.table),
      connections: [...new Set(sources.map((source) => source.connectionId))],
      sources,
      capabilities: sources.map((source) => ({
        tool: "lucy_read_source",
        ...source,
        physicalTable: source.table,
        rowGrant: { kind: "all" as const }
      })),
      metaTools: [],
      opsTools: [],
      opsGrants: [],
      capabilityDigest: "cap",
      sourceMapVersion: "v1",
      snapshotHash: "snap",
      rolesJson: {},
      resolvedJson: {},
      legacyAllow: false
    },
    diagnostic: {
      declaredRoleIds: ["r1"],
      steps: [],
      contentRoot: "test",
      contentRootSource: "test",
      sourceMapVersion: "v1"
    }
  };
}

function resolverDeps(
  root: { projectRoot: string; semanticLayerDir: string },
  overrides: Partial<ResolveReadSourceDeps> = {}
): ResolveReadSourceDeps {
  const allow: AclDecision = { allowed: true };
  return {
    identity: IDENTITY,
    rawArgs: { connectionId: "conn-a", sourceName: "ads.daily_tbl" },
    projectRoot: root.projectRoot,
    semanticLayerDir: root.semanticLayerDir,
    loadPermissions: async () => permissionsOk([
      { connectionId: "conn-a", schema: "ads", sourceName: "daily", table: "ads.daily_tbl" },
      { connectionId: "conn-a", schema: "ads", sourceName: "daily_mirror", table: "ads.daily_tbl" }
    ]),
    authorizeCandidate: async () => allow,
    ...overrides
  };
}

describe("REQ-0282 SC-05 argument validation", () => {
  it("rejects blanks, nulls, non-strings, conflicting aliases and bad nameKind", () => {
    const cases: Array<[unknown, string]> = [
      [{ sourceName: "daily" }, "invalid_arguments:lucy_read_source:connection_required"],
      [{ connectionId: "conn-a" }, "invalid_arguments:lucy_read_source:source_required"],
      [{ connectionId: 7, sourceName: "daily" }, "invalid_arguments:lucy_read_source:invalid_argument_type"],
      [{ connectionId: "conn-a", sourceName: "   " }, "invalid_arguments:lucy_read_source:invalid_argument_type"],
      [{ connectionId: "conn-a", source_name: null, sourceName: "daily" }, "invalid_arguments:lucy_read_source:invalid_argument_type"],
      [
        { connectionId: "conn-a", connection_id: "conn-b", sourceName: "daily" },
        "invalid_arguments:lucy_read_source:conflicting_connection_aliases"
      ],
      [
        { connectionId: "conn-a", sourceName: "daily", table: "ads.other" },
        "invalid_arguments:lucy_read_source:conflicting_source_aliases"
      ],
      [
        { connectionId: "conn-a", sourceName: "daily", nameKind: "physical" },
        "invalid_arguments:lucy_read_source:invalid_name_kind"
      ]
    ];
    for (const [args, reason] of cases) {
      const validation = validateAndNormalizeReadSourceInput(args);
      expect(validation.ok).toBe(false);
      if (!validation.ok) expect(validation.reason).toBe(reason);
    }
  });

  it("accepts equivalent alias keys and normalizes nameKind", () => {
    const validation = validateAndNormalizeReadSourceInput({
      connection_id: " Conn-A ",
      table: "ads.daily_tbl",
      schema: " Ads ",
      nameKind: "table"
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.input).toMatchObject({
      connectionId: "Conn-A",
      sourceName: "ads.daily_tbl",
      schema: "Ads",
      nameKind: "table"
    });
  });
});

describe("REQ-0282 SC-01 coherent same-generation bundle", () => {
  it("derives all five components from one in-memory batch", async () => {
    const root = await fixture();
    const outcome = await acquireCoherentReadSourceBundle({ ...root, connectionId: "conn-a" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.bundle.sourceMap.forward.size).toBe(3);
    expect(outcome.bundle.sourceMap.compileError).toBeUndefined();
    expect([...outcome.bundle.catalogIndex.publishedBySourceName.keys()]).toEqual(
      expect.arrayContaining(["conn-a\0daily", "conn-a\0orders"])
    );
    expect(outcome.bundle.semanticYamlSnapshot.size).toBe(3);
    expect(outcome.bundle.queryGuardSnapshot).toMatchObject({ mode: "require" });
    expect(outcome.bundle.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it("routes by UTF-8 bytes on both sides of 128 KiB, including the exact threshold", async () => {
    const parser = await import("../yaml-parse-async.js");
    const parse = vi.spyOn(parser, "parseYamlOffMainThread");
    const threshold = parser.OFF_THREAD_YAML_THRESHOLD_BYTES;
    const padded = (size: number, text: string) => {
      const base = "#清单\n" + text;
      return "#" + "x".repeat(size - Buffer.byteLength(base) - 2) + "\n" + base;
    };
    const manifest = padded(threshold, "tables:\n  daily:\n    table: ads.daily_tbl\n");
    const overlay = padded(threshold + 1, "name: daily\n");
    const root = await fixture({
      manifests: { "conn-a/_schema/ads.yaml": manifest },
      overlays: { "conn-a/daily.yaml": overlay },
      ktx: padded(threshold - 1, "connections: {}\n")
    });
    try {
      expect((await acquireCoherentReadSourceBundle(root)).ok).toBe(true);
      expect(parse.mock.calls.map(([text]) => Buffer.byteLength(text))).toEqual([threshold, threshold + 1]);
    } finally {
      parse.mockRestore();
    }
  });

  it("keeps large document parsing off the main thread and fails closed on worker errors", async () => {
    const parser = await import("../yaml-parse-async.js");
    const parse = vi.spyOn(parser, "parseYamlOffMainThread");
    const padding = "#" + "大".repeat(45_000) + "\n";
    const manifest = padding + "tables:\n  daily:\n    table: ads.daily_tbl\n";
    const ktx = padding + "connections: {}\n";
    const root = await fixture({ manifests: { "conn-a/_schema/ads.yaml": manifest }, ktx });
    try {
      const result = await acquireCoherentReadSourceBundle(root);
      expect(result.ok && result.bundle.sourceMap.forward.size).toBe(1);
      expect(parse.mock.calls.map(([text]) => text === manifest ? "manifest" : text === ktx ? "ktx" : "other"))
        .toEqual(["manifest", "ktx"]);
      parse.mockRejectedValueOnce(new Error("worker failure"));
      expect(await acquireCoherentReadSourceBundle(root)).toEqual({
        ok: false, reason: "catalog_partial_load_error:conn-a/_schema/ads.yaml"
      });
    } finally {
      parse.mockRestore();
    }
  });

  it("reuses only matching plain manifest bytes and still rejects a changing file set", async () => {
    const { configureCompiledManifestStore } = await import("../compiled-manifest-store.js");
    const { readdir } = await import("node:fs/promises");
    const parser = await import("../yaml-parse-async.js");
    const cache = await import("../catalog-yaml-cache.js");
    const pad = "#" + "x".repeat(parser.OFF_THREAD_YAML_THRESHOLD_BYTES) + "\n";
    const manifest = pad + "tables:\n  daily:\n    table: ads.daily_tbl\n";
    const relative = "conn-a/_schema/ads.yaml";
    const root = await fixture({
      manifests: { [relative]: manifest },
      overlays: { "conn-a/daily.yaml": pad + "name: daily\n" },
      ktx: pad + "connections: {}\n"
    });
    const file = path.join(root.semanticLayerDir, relative);
    const compiled = vi.spyOn(parser, "parseYamlOffMainThreadCompiled");
    const load = vi.spyOn(await import("../compiled-manifest-store.js"), "loadCompiledManifest");
    try {
      expect(await configureCompiledManifestStore(root.projectRoot)).toBe(true);
      const cold = await acquireCoherentReadSourceBundle(root);
      expect(cold.ok).toBe(true);
      expect(compiled).toHaveBeenCalledTimes(1);
      expect(compiled.mock.calls[0][0] === manifest).toBe(true);
      const files = await readdir(path.join(root.projectRoot, ".lucy-access/compiled-manifests"));
      expect(files).toHaveLength(1);
      expect(files[0]).toMatch(/\.plain\.json$/);
      const warm = await acquireCoherentReadSourceBundle(root);
      expect(warm.ok && warm.bundle.fingerprint).toBe(cold.ok && cold.bundle.fingerprint);
      expect(compiled).toHaveBeenCalledTimes(1);
      await cache.readCatalogYaml(file);
      load.mockClear();
      expect((await acquireCoherentReadSourceBundle(root)).ok).toBe(true);
      expect(load).not.toHaveBeenCalled();
      // Same path and length, different bytes. A resident parse must not mask an error.
      await writeFile(file, manifest.replace("tables:", "x: [   "));
      expect(await acquireCoherentReadSourceBundle(root)).toEqual({
        ok: false, reason: "catalog_partial_load_error:" + relative
      });
      await writeFile(file, manifest);
      let edits = 0;
      readSourceBundleTestHooks.beforeFenceRecheck = async () => {
        await writeFile(path.join(root.semanticLayerDir, "conn-a", "added" + ++edits + ".yaml"), "name: added\n");
      };
      expect(await acquireCoherentReadSourceBundle(root)).toEqual({
        ok: false, reason: "bundle_build_fence_mismatch"
      });
    } finally {
      load.mockRestore();
      compiled.mockRestore();
      await configureCompiledManifestStore(null);
    }
  });

  it.each(["manifest", "ktx"])("rechecks %s bytes even when size and mtime are restored", async kind => {
    const root = await fixture();
    const file = kind === "manifest"
      ? path.join(root.semanticLayerDir, "conn-a/_schema/ads.yaml")
      : path.join(root.projectRoot, "ktx.yaml");
    const original = await readFile(file, "utf8");
    const changed = original.replace(kind === "manifest" ? "daily_tbl" : "- dt", kind === "manifest" ? "other_tbl" : "- ts");
    const stamp = new Date(1700000000000);
    await utimes(file, stamp, stamp);
    const initial = await acquireCoherentReadSourceBundle(root);
    let writes = 0;
    readSourceBundleTestHooks.beforeFenceRecheck = async () => {
      if (++writes !== 1) return;
      await writeFile(file, changed);
      await utimes(file, stamp, stamp);
    };
    const next = await acquireCoherentReadSourceBundle(root);
    expect(writes).toBe(2);
    expect(initial.ok && next.ok && next.bundle.fingerprint !== initial.bundle.fingerprint).toBe(true);
    readSourceBundleTestHooks.beforeFenceRecheck = async () => {
      await writeFile(file, ++writes % 2 ? original : changed);
      await utimes(file, stamp, stamp);
    };
    expect(await acquireCoherentReadSourceBundle(root)).toEqual({ ok: false, reason: "bundle_build_fence_mismatch" });
  });

  it("bounds both catalog reads, preserves fingerprint order and drains on abort", async () => {
    const root = await fixture({ manifests: Object.fromEntries(Array.from({ length: 24 }, (_, i) =>
      [`conn-a/_schema/${i}.yaml`, `tables: { t${i}: { table: t${i}, columns: [] } }\n`])) });
    const baseline = await acquireCoherentReadSourceBundle(root);
    expect(baseline.ok).toBe(true);
    const cancel = new AbortController();
    let active = 0, calls = 0, abort = false;
    const peaks = [0, 0];
    const readFileImpl = (async (file: Parameters<typeof readFile>[0]) => {
      if (String(file).endsWith("ktx.yaml")) return readFile(file);
      const pass = Math.floor(calls++ / 24);
      peaks[pass] = Math.max(peaks[pass], ++active);
      try {
        await new Promise(resolve => setTimeout(resolve, String(file).endsWith("/0.yaml") ? 8 : 1));
        if (abort) cancel.abort();
        return await readFile(file);
      } finally { active--; }
    }) as typeof readFile;
    const outcome = await acquireCoherentReadSourceBundle({ ...root, readFileImpl });
    expect(outcome.ok && outcome.bundle.fingerprint).toEqual(baseline.ok && baseline.bundle.fingerprint);
    expect(calls).toBe(48);
    for (const peak of peaks) {
      expect(peak).toBeGreaterThan(1);
      expect(peak).toBeLessThanOrEqual(8);
    }
    calls = 0;
    abort = true;
    expect(await acquireCoherentReadSourceBundle({ ...root, readFileImpl, signal: cancel.signal }))
      .toEqual({ ok: false, reason: "request_aborted" });
    expect(active).toBe(0);
    expect(calls).toBeLessThanOrEqual(8);
  });

  it("isolates large reads and waits for siblings when a small read fails", async () => {
    const root = await fixture({ manifests: {
      "conn-a/_schema/a.yaml": "tables: {}",
      "conn-a/_schema/b.yaml": "#" + "x".repeat(128 * 1024) + "\ntables: {}",
      "conn-a/_schema/c.yaml": "tables: {}",
      "conn-a/_schema/d.yaml": "tables: {}"
    } });
    let active = 0, large = false, mixed = false, drained = false;
    const readFileImpl = (async (file: Parameters<typeof readFile>[0]) => {
      const big = String(file).endsWith("/b.yaml");
      if ((big && active) || large) mixed = true;
      active++;
      if (big) large = true;
      try {
        if (String(file).endsWith("/c.yaml")) throw new Error("unreadable");
        if (String(file).endsWith("/d.yaml")) {
          await new Promise(resolve => setTimeout(resolve, 10));
          drained = true;
        }
        return await readFile(file);
      } finally {
        if (big) large = false;
        active--;
      }
    }) as typeof readFile;
    expect(await acquireCoherentReadSourceBundle({ ...root, readFileImpl }))
      .toEqual({ ok: false, reason: "catalog_partial_load_error:conn-a/_schema/c.yaml" });
    expect({ active, mixed, drained }).toEqual({ active: 0, mixed: false, drained: true });
  });

  it.each([1, 2])("stops before reading ktx.yaml when cancelled inside catalog pass %i", async pass => {
    const root = await fixture();
    const cancel = new AbortController();
    let catalogReads = 0, configReads = 0, exposures = 0;
    const outcome = await acquireCoherentReadSourceBundle({
      ...root, signal: cancel.signal,
      loadFieldExposure: async () => { exposures++; return bootstrapEmptyServingGeneration(); },
      readFileImpl: (async (file: Parameters<typeof readFile>[0]) => {
        const bytes = await readFile(file);
        if (String(file).endsWith("ktx.yaml")) configReads++;
        else if (++catalogReads === pass) cancel.abort();
        return bytes;
      }) as typeof readFile
    });
    expect(outcome).toEqual({ ok: false, reason: "request_aborted" });
    expect({ catalogReads, configReads, exposures }).toEqual({ catalogReads: pass, configReads: pass - 1, exposures: 1 });
  });

  it("rejects a disappearing ktx.yaml even if the same file is back at the post fence", async () => {
    const root = await fixture();
    const outcome = await acquireCoherentReadSourceBundle({
      ...root,
      readFileImpl: (async (file: Parameters<typeof readFile>[0]) => {
        if (String(file).endsWith("ktx.yaml")) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        return readFile(file);
      }) as typeof readFile
    });
    expect(outcome).toEqual({ ok: false, reason: "catalog_partial_load_error:ktx.yaml" });
  });

  it("rejects exposure generation drift, STOP and changes of a pinned ledger", async () => {
    const root = await fixture();
    let generation = 0;
    const loadFieldExposure = async () => bootstrapEmptyServingGeneration(String(generation));
    readSourceBundleTestHooks.beforeFenceRecheck = async () => { generation++; };
    expect((await acquireCoherentReadSourceBundle({ ...root, loadFieldExposure })).ok).toBe(false);
    const snapshot = bootstrapEmptyServingGeneration();
    readSourceBundleTestHooks.beforeFenceRecheck = async () => {
      snapshot.exposureLedgersBySource.set("source", String(++generation));
    };
    expect((await acquireCoherentReadSourceBundle({ ...root, loadFieldExposure: async () => snapshot })).ok).toBe(false);
    snapshot.admissionMode = "STOP_ADMISSION";
    readSourceBundleTestHooks.beforeFenceRecheck = undefined;
    expect((await acquireCoherentReadSourceBundle({ ...root, loadFieldExposure: async () => snapshot })).ok).toBe(false);
  });

  it.each(["publish-workbench/baseline.json", "field-exposure/serving-generation.json", "field-exposure/expected-ledgers.json"])(
    "rejects a durable %s change even if both YAML files and cached references are stable",
    async relative => {
      const root = await fixture();
      const file = path.join(root.projectRoot, ".ktx-ui", relative);
      await mkdir(path.dirname(file), { recursive: true });
      let generation = 0;
      readSourceBundleTestHooks.beforeFenceRecheck = async () => {
        await writeFile(file, JSON.stringify({ generation: ++generation }));
      };
      expect((await acquireCoherentReadSourceBundle(root)).ok).toBe(false);
    }
  );

  it("detects a reload that both starts and finishes within one read", async () => {
    const root = await fixture();
    readSourceBundleTestHooks.beforeFenceRecheck = async () => {
      acquireMcpReloadWindow("test-read", Date.now() + 1000).release();
    };
    expect(await acquireCoherentReadSourceBundle(root)).toEqual({ ok: false, reason: "bundle_build_fence_mismatch" });
  });

  it("stops before using the bundle when cancelled during validation", async () => {
    const root = await fixture();
    const controller = new AbortController();
    readSourceBundleTestHooks.beforeFenceRecheck = async () => { controller.abort(); };
    expect(await acquireCoherentReadSourceBundle({ ...root, signal: controller.signal }))
      .toEqual({ ok: false, reason: "request_aborted" });
  });

  it("never publishes candidate details after the permission revision changes", async () => {
    const root = await fixture();
    let revision = 0;
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      loadPermissions: async () => {
        const snapshot = permissionsOk([]);
        if (snapshot.ok) snapshot.permissions.snapshotHash = String(revision);
        return snapshot;
      },
      authorizeCandidate: async () => { revision++; return { allowed: true }; }
    }));
    expect(resolution.status).toBe("authorization_snapshot_unavailable");
  });

  it("fails closed on a single unreadable manifest (no silent skip)", async () => {
    const root = await fixture();
    const outcome = await acquireCoherentReadSourceBundle({
      ...root,
      connectionId: "conn-a",
      readFileImpl: (async (file: Parameters<typeof readFile>[0]) => {
        if (String(file).endsWith("ads.yaml")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        return readFile(file);
      }) as typeof readFile
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("catalog_partial_load_error:conn-a/_schema/ads.yaml");
  });

  it("fails closed when one sourceName is declared in two schemas", async () => {
    const root = await fixture({
      manifests: {
        "conn-a/_schema/ads.yaml": "tables:\n  daily:\n    table: ads.daily_tbl\n    columns:\n      - name: region\n",
        "conn-a/_schema/ops.yaml": "tables:\n  daily:\n    table: ops.daily_tbl\n    columns:\n      - name: region\n"
      }
    });
    const outcome = await acquireCoherentReadSourceBundle({ ...root, connectionId: "conn-a" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toContain("duplicate_source_name:conn-a:daily");
  });

  it("fails closed when a publish lands inside the read window", async () => {
    const root = await fixture();
    let publishCount = 0;
    readSourceBundleTestHooks.afterRead = async () => {
      publishCount += 1;
      await writeFile(
        path.join(root.semanticLayerDir, `conn-a/_schema/late_${publishCount}.yaml`),
        `tables:\n  late_${publishCount}:\n    table: ads.late_${publishCount}\n    columns:\n      - name: id\n`,
        "utf8"
      );
    };
    const outcome = await acquireCoherentReadSourceBundle({ ...root, connectionId: "conn-a" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("bundle_build_fence_mismatch");
  });

  it("fails closed on an invalid ktx.yaml queryGuard", async () => {
    const root = await fixture({
      ktx: "connections:\n  conn-a:\n    query_guard:\n      mode: bogus\n"
    });
    const outcome = await acquireCoherentReadSourceBundle({ ...root, connectionId: "conn-a" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("catalog_partial_read_error:ktx.yaml#query_guard".replace("read", "load"));
  });
});

describe("REQ-0282 SC-02/SC-03 nameKind-constrained candidates", () => {
  const catalog: AmbiguityCatalog = {
    sources: [
      { connectionId: "conn-a", schema: "ads", sourceName: "daily", physicalTable: "ads.daily_tbl", columns: [{ name: "region" }], measures: [] },
      { connectionId: "conn-a", schema: "ads", sourceName: "daily_mirror", physicalTable: "ads.daily_tbl", columns: [{ name: "region" }], measures: [] },
      { connectionId: "conn-b", schema: "ads", sourceName: "daily", physicalTable: "ads.daily_tbl", columns: [{ name: "region" }], measures: [] },
      { connectionId: "erp", schema: "dbo", sourceName: "orders", physicalTable: "erp_db.dbo.orders", columns: [{ name: "id" }], measures: [] },
      { connectionId: "conn-a", schema: "ads", sourceName: "c.x", physicalTable: "ads.cx", columns: [{ name: "id" }], measures: [] }
    ],
    aliases: [
      { physicalTable: "ads.daily_tbl", sourceName: "daily", connectionId: "conn-a", schema: "ads" },
      { physicalTable: "ads.daily_tbl", sourceName: "daily_mirror", connectionId: "conn-a", schema: "ads" },
      { physicalTable: "ads.daily_tbl", sourceName: "daily", connectionId: "conn-b", schema: "ads" },
      { physicalTable: "erp_db.dbo.orders", sourceName: "orders", connectionId: "erp", schema: "dbo" },
      { physicalTable: "c.x", sourceName: "x", connectionId: "c", schema: "ads" },
      { physicalTable: "c.x", sourceName: "c.x", connectionId: "c", schema: "ads" }
    ],
    aggregatedMeasures: []
  };
  const index = buildCatalogFactIndex(catalog);

  it("nameKind=source matches only the exact semantic name", () => {
    const candidates = collectReadSourceCandidates({
      connectionId: "conn-a",
      requested: "daily",
      nameKind: "source",
      index
    });
    expect(candidates.map((candidate) => candidate.sourceName)).toEqual(["daily"]);
  });

  it("nameKind=table matches only the physical table within the connection", () => {
    const candidates = collectReadSourceCandidates({
      connectionId: "conn-a",
      requested: "ads.daily_tbl",
      nameKind: "table",
      index
    });
    expect(candidates.map((candidate) => candidate.sourceName).sort()).toEqual(["daily", "daily_mirror"]);
  });

  it("default resolution covers categories 1/2/3 and strict schema binding", () => {
    const dotted = collectReadSourceCandidates({
      connectionId: "conn-a",
      requested: "conn-a.daily",
      nameKind: undefined,
      index
    });
    expect(dotted.map((candidate) => candidate.sourceName)).toEqual(["daily"]);

    const schemaMiss = collectReadSourceCandidates({
      connectionId: "conn-a",
      schema: "ops",
      requested: "daily",
      nameKind: undefined,
      index
    });
    expect(schemaMiss).toEqual([]);
  });

  it("resolves SQL Server three-part names and keeps brackets unmatched", () => {
    const threePart = collectReadSourceCandidates({
      connectionId: "erp",
      requested: "erp_db.dbo.orders",
      nameKind: undefined,
      index
    });
    expect(threePart.map((candidate) => candidate.sourceName)).toEqual(["orders"]);

    const bracketed = collectReadSourceCandidates({
      connectionId: "erp",
      requested: "[erp_db].[dbo].[orders]",
      nameKind: undefined,
      index
    });
    expect(bracketed).toEqual([]);
  });
});

describe("REQ-0282 SC-03/SC-04 decision + escape", () => {
  it("returns ambiguous_source with a 100% unique nameKind=source escape per target", async () => {
    const root = await fixture();
    const resolution = await resolveReadSourceRequest(resolverDeps(root));
    expect(resolution.status).toBe("ambiguous_source");
    if (resolution.status !== "ambiguous_source") return;
    expect(resolution.hints).toHaveLength(2);

    for (const hint of resolution.hints) {
      const unique = await resolveReadSourceRequest(resolverDeps(root, {
        rawArgs: hint,
        loadPermissions: async () => permissionsOk([
          { connectionId: "conn-a", schema: "ads", sourceName: "daily", table: "ads.daily_tbl" },
          { connectionId: "conn-a", schema: "ads", sourceName: "daily_mirror", table: "ads.daily_tbl" }
        ])
      }));
      expect(unique.status).toBe("resolved");
      if (unique.status === "resolved") expect(unique.target.execArgs.sourceName).toBe(hint.sourceName);
    }
  });

  it("drops hidden candidates instead of triggering ambiguity", async () => {
    const root = await fixture();
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      authorizeCandidate: async (_identity, _tool, args) => {
        const record = args as { sourceName?: string };
        return record.sourceName === "daily" ? { allowed: true } : { allowed: false, reason: "table_forbidden:ads.daily_tbl" };
      }
    }));
    expect(resolution.status).toBe("resolved");
    if (resolution.status === "resolved") expect(resolution.target.execArgs.sourceName).toBe("daily");
  });

  it("returns the indistinguishable not-found when every candidate is denied", async () => {
    const root = await fixture();
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      authorizeCandidate: async () => ({ allowed: false, reason: "table_forbidden:ads.daily_tbl" })
    }));
    expect(resolution.status).toBe("source_not_found");
    const failure = renderReadSourceFailure(resolution);
    expect(failure.reason).toBe("source_not_found");
    expect(failure.repair).not.toContain("daily");
    expect(failure.repair).not.toContain("conn-a");
  });

  it("fails closed when the permission snapshot is unavailable", async () => {
    const root = await fixture();
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      loadPermissions: async () => ({ ok: false, reason: "agent_unresolved", diagnostic: {
        declaredRoleIds: [], steps: [], contentRoot: "test", contentRootSource: "test", sourceMapVersion: "v1"
      } })
    }));
    expect(resolution.status).toBe("authorization_snapshot_unavailable");
    expect(renderReadSourceFailure(resolution).reason).toBe("authorization_snapshot_unavailable");
  });

  it("redacts internal catalog reasons from the public failure", () => {
    const failure = renderReadSourceFailure({
      status: "bundle_unavailable",
      reason: "duplicate_source_name:conn-a:daily"
    });
    expect(failure.reason).toBe("semantic_catalog_unavailable");
    expect(failure.repair).not.toContain("conn-a");
    expect(failure.repair).not.toContain("daily");
  });
});

describe("REQ-0282 SC-05 whitelist execution arguments", () => {
  it("always builds { connectionId, sourceName, schema? } with no alias keys", async () => {
    const root = await fixture();
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      rawArgs: {
        connectionId: "conn-a",
        sourceName: "daily",
        source_name: "daily",
        schema: "ads",
        nameKind: "source",
        table: "daily"
      }
    }));
    expect(resolution.status).toBe("resolved");
    if (resolution.status !== "resolved") return;
    expect(resolution.target.execArgs).toEqual({
      connectionId: "conn-a",
      sourceName: "daily",
      schema: "ads"
    });
  });
});

describe("REQ-0363 SC-09 canonical logical source stale gate", () => {
  async function orphanFixture(): Promise<{ projectRoot: string; semanticLayerDir: string }> {
    return fixture({
      manifests: {
        "case-d/_schema/main.yaml": `
tables:
  income:
    table: main.income_dtl
    columns:
      - name: amount
`
      },
      overlays: {
        "case-d/income_dtl.yaml": `
name: income_dtl
columns:
  - name: amount
`
      },
      ktx: "connections:\n  case-d: {}\n"
    });
  }

  const caseDIncome = () => permissionsOk([
    { connectionId: "case-d", schema: "main", sourceName: "income", table: "main.income_dtl" }
  ]);

  it.each(["table: main.payments", "sql: SELECT 1 AS amount"])(
    "keeps independently defined overlays reachable (%s)", async definition => {
      const root = await fixture({ overlays: { "conn-a/payments.yaml": `name: payments\n${definition}\n` } });
      const resolution = await resolveReadSourceRequest(resolverDeps(root, {
        rawArgs: { connectionId: "conn-a", sourceName: "payments", nameKind: "source" }
      }));
      expect(resolution.status).toBe("resolved");
    }
  );

  it("does not infer visibility of a detached overlay from a physical name match", async () => {
    const root = await orphanFixture();
    await armSemanticExecutionStale(root.projectRoot, "rel-sc09", ["case-d/income_dtl"]);
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      rawArgs: { connectionId: "case-d", sourceName: "income_dtl", nameKind: "source" },
      loadPermissions: async () => caseDIncome()
    }));
    expect(resolution.status).toBe("source_not_found");
  });

  it("reports semantic_execution_stale for an authorized unique orphan logical source", async () => {
    const root = await orphanFixture();
    await armSemanticExecutionStale(root.projectRoot, "rel-sc09", ["case-d/income_dtl"]);
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      rawArgs: { connectionId: "case-d", sourceName: "income_dtl", nameKind: "source" },
      loadPermissions: async () => permissionsOk([
        { connectionId: "case-d", schema: "main", sourceName: "income_dtl", table: "main.income_dtl" }
      ])
    }));
    expect(resolution.status).toBe("semantic_execution_stale");
    if (resolution.status !== "semantic_execution_stale") throw new Error("stale gate expected");
    const failure = renderReadSourceFailure(resolution);
    expect(failure.reason).toBe("semantic_execution_stale");
    expect(failure.repair).toContain("装载");
    expect(failure.repair).toContain("重验");
  });

  it("keeps the healthy source reachable by full physical name while the orphan is stale", async () => {
    const root = await orphanFixture();
    await armSemanticExecutionStale(root.projectRoot, "rel-sc09", ["case-d/income_dtl"]);
    const resolution = await resolveReadSourceRequest(resolverDeps(root, {
      rawArgs: { connectionId: "case-d", sourceName: "main.income_dtl" },
      loadPermissions: async () => caseDIncome()
    }));
    expect(resolution.status).toBe("resolved");
    if (resolution.status === "resolved") {
      expect(resolution.target.execArgs).toMatchObject({
        connectionId: "case-d",
        sourceName: "income"
      });
    }
  });

  it("preserves denial and cross-connection behavior instead of leaking stale", async () => {
    const root = await orphanFixture();
    await armSemanticExecutionStale(root.projectRoot, "rel-sc09", ["case-d/income_dtl"]);
    const denied = await resolveReadSourceRequest(resolverDeps(root, {
      rawArgs: { connectionId: "case-d", sourceName: "income_dtl", nameKind: "source" },
      loadPermissions: async () => caseDIncome(),
      authorizeCandidate: async () => ({ allowed: false, reason: "table_forbidden:case-d.income_dtl" })
    }));
    expect(denied.status).toBe("source_not_found");
    const crossConnection = await resolveReadSourceRequest(resolverDeps(root, {
      rawArgs: { connectionId: "case-x", sourceName: "income_dtl", nameKind: "source" },
      loadPermissions: async () => caseDIncome()
    }));
    expect(crossConnection.status).toBe("source_not_found");
  });
});
