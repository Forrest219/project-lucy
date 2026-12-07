import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerManifestParseOutcome } from "../yaml-parse-async";

/**
 * REQ-0171 D171-06 / SC-08 — cold-start batching, event-loop yielding and
 * pre-listen peak reduction on a 10k-table catalog.
 *
 * Asserted behaviour (not function existence):
 *  - a cold large manifest is scanned in the YAML Worker without retaining its
 *    full AST in the catalog cache, while counters and warning order stay
 *    exactly those of the historical two-pass implementation;
 *  - the reload yields to the event loop between connections / manifests;
 *  - the iterative deep freeze keeps rejecting non-plain YAML values;
 *  - an idle YAML Worker can be released immediately and later parses still work;
 *  - a wide scoped Role (more tables than one compile slice) compiles to the
 *    same per-source grants.
 */

const saved = { root: process.env.KTX_PROJECT_ROOT, content: process.env.LUCY_CONTENT_ROOT };
let root: string;

beforeEach(async () => {
  vi.resetModules();
  vi.doUnmock("../yaml-parse-async");
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-d171-06-"));
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  vi.doUnmock("../yaml-parse-async");
  vi.restoreAllMocks();
  for (const [key, value] of [["KTX_PROJECT_ROOT", saved.root], ["LUCY_CONTENT_ROOT", saved.content]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true });
});

function schemaDir(conn: string): string {
  return path.join(root, "semantic-layer", conn, "_schema");
}

function manifestText(schema: string, tableCount: number): string {
  const lines = ["tables:"];
  for (let i = 0; i < tableCount; i += 1) {
    lines.push(`  t${i}:`, `    table: ${schema}.t${i}`, "    columns:", "      - name: id", "      - name: region");
  }
  return `${lines.join("\n")}\n`;
}

describe("D171-06 catalog-yaml-cache iterative freeze", () => {
  it("deep-freezes plain documents and still refuses non-plain YAML values", async () => {
    await writeFile(path.join(root, "plain.yaml"), "a:\n  b: [1, {c: 2}]\n");
    await writeFile(path.join(root, "stamp.yaml"), "when: !!timestamp 2026-12-07\nnested: {x: [1]}\n");
    const { readCatalogYaml } = await import("../catalog-yaml-cache");

    const plain = (await readCatalogYaml(path.join(root, "plain.yaml"))) as { a: { b: [number, { c: number }] } };
    expect(Object.isFrozen(plain)).toBe(true);
    expect(Object.isFrozen(plain.a)).toBe(true);
    expect(Object.isFrozen(plain.a.b)).toBe(true);
    expect(Object.isFrozen(plain.a.b[1])).toBe(true);

    const stamped = (await readCatalogYaml(path.join(root, "stamp.yaml"))) as { when: unknown };
    expect(Object.isFrozen(stamped)).toBe(false);
    expect(Object.isFrozen(stamped.when)).toBe(false);
  });
});

describe("D171-06 idle YAML Worker release", () => {
  it("is a no-op without a Worker and leaves later parses working", async () => {
    const { terminateIdleYamlParseWorker, parseYamlOffMainThread, parseManifestOffMainThread } = await import("../yaml-parse-async");
    await expect(terminateIdleYamlParseWorker()).resolves.toBeUndefined();

    expect(await parseYamlOffMainThread("a: 1\n")).toEqual({ a: 1 });
    await expect(terminateIdleYamlParseWorker()).resolves.toBeUndefined();
    // A fresh Worker is spawned on demand after the release.
    expect(await parseYamlOffMainThread("b: 2\n")).toEqual({ b: 2 });

    // Scalar entries under `tables` are excluded from `objectTableNames` while preserved in `tableNames`.
    const scalarManifest = await parseManifestOffMainThread("tables:\n  scalar_bad: not_an_object\n  valid_tbl:\n    table: s.valid_tbl\n");
    expect(scalarManifest).toMatchObject({
      status: "ok",
      tableNames: ["scalar_bad", "valid_tbl"],
      objectTableNames: ["valid_tbl"],
      tableEntries: { valid_tbl: { table: "s.valid_tbl" } }
    });
    await terminateIdleYamlParseWorker();
  });
});

describe("D171-06 reloadCatalog cold scan", () => {
  async function mockOffThread() {
    const terminate = vi.fn(async () => undefined);
    const parseManifest = vi.fn(async (text: string): Promise<WorkerManifestParseOutcome> => {
      const doc = parse(text) as { tables?: Record<string, { table?: string }> };
      const tableEntries: Record<string, { table: string }> = {};
      for (const [name, def] of Object.entries(doc.tables ?? {})) {
        if (def && typeof def.table === "string") tableEntries[name] = { table: def.table };
      }
      return { status: "ok" as const, overlayKey: null, tableNames: Object.keys(doc.tables ?? {}), tableEntries };
    });
    vi.doMock("../yaml-parse-async", () => ({
      OFF_THREAD_YAML_THRESHOLD_BYTES: 1,
      shouldOffloadYamlParse: () => true,
      parseYamlOffMainThread: async (text: string) => parse(text),
      parseManifestOffMainThread: parseManifest,
      terminateIdleYamlParseWorker: terminate
    }));
    return { terminate, parseManifest };
  }

  it("extracts large cold manifests off-thread without retaining their parse, then frees the Worker", async () => {
    await mkdir(schemaDir("demo"), { recursive: true });
    const text = manifestText("s1", 200);
    const file = path.join(schemaDir("demo"), "s1.yaml");
    await writeFile(file, text);
    await writeFile(
      path.join(root, "ktx.yaml"),
      "connections:\n  demo:\n    schemas: [s1]\n    enabled_tables: [s1.t0, s1.missing]\n"
    );
    const { terminate, parseManifest } = await mockOffThread();
    const { reloadCatalog } = await import("../catalog-reload");
    const { residentCatalogYamlByDigest } = await import("../catalog-yaml-cache");

    const run = await reloadCatalog(root);

    expect(parseManifest).toHaveBeenCalledTimes(1);
    expect(run.tables).toBe(200);
    expect(run.manifestSchemas).toBe(1);
    expect(run.enabledTables).toBe(2);
    expect(run.warnings.map((w) => `${w.code}:${w.table ?? ""}`)).toEqual(["ENABLED_TABLE_NOT_SCANNED:s1.missing"]);
    // Not retained: the policy phase would otherwise inherit ~180 MiB of column ASTs.
    const digest = createHash("sha256").update(text).digest("hex");
    expect(await residentCatalogYamlByDigest(file, digest)).toBeUndefined();
    expect(terminate).toHaveBeenCalled();
  });

  it("reports a Worker YAML error as a parse failure and keeps going", async () => {
    await mkdir(schemaDir("demo"), { recursive: true });
    await writeFile(path.join(schemaDir("demo"), "bad.yaml"), "tables: [\n");
    await writeFile(path.join(schemaDir("demo"), "ok.yaml"), manifestText("ok", 3));
    await writeFile(path.join(root, "ktx.yaml"), "connections:\n  demo:\n    schemas: [bad, ok]\n    enabled_tables: []\n");
    const { parseManifest } = await mockOffThread();
    parseManifest.mockImplementationOnce(async () => ({ status: "yaml_error", message: "boom", name: "YAMLParseError" }));
    const { reloadCatalog } = await import("../catalog-reload");

    const run = await reloadCatalog(root);

    expect(run.tables).toBe(3);
    expect(run.warnings.map((w) => `${w.code}:${w.schema}`)).toEqual(["MANIFEST_PARSE_FAILED:bad"]);
  });

  it("keeps the two-pass warning order across connections", async () => {
    for (const conn of ["a", "b"]) await mkdir(schemaDir(conn), { recursive: true });
    await writeFile(path.join(schemaDir("a"), "s1.yaml"), manifestText("s1", 2));
    await writeFile(path.join(schemaDir("a"), "empty.yaml"), "# nothing\n");
    await writeFile(path.join(schemaDir("b"), "s2.yaml"), "");
    await writeFile(
      path.join(root, "ktx.yaml"),
      [
        "connections:",
        "  a:",
        "    schemas: [s1, gone_a]",
        "    enabled_tables: [s1.nope]",
        "  b:",
        "    schemas: [s2, gone_b]",
        "    enabled_tables: []",
        ""
      ].join("\n")
    );
    const { readCatalogYaml } = await import("../catalog-yaml-cache");
    await readCatalogYaml(path.join(schemaDir("a"), "s1.yaml"));
    const { reloadCatalog } = await import("../catalog-reload");

    const run = await reloadCatalog(root);

    expect(run.connectionIds).toEqual(["a", "b"]);
    expect(run.configuredSchemas).toBe(4);
    expect(run.manifestSchemas).toBe(3);
    expect(run.tables).toBe(2);
    expect(run.warnings.map((w) => `${w.code}:${w.connectionId}:${w.schema ?? w.table}`)).toEqual([
      "SCHEMA_MANIFEST_EMPTY:a:empty",
      "MANIFEST_PARSE_FAILED:b:s2",
      "SCHEMA_MANIFEST_MISSING:a:gone_a",
      "ENABLED_TABLE_NOT_SCANNED:a:s1.nope",
      "SCHEMA_MANIFEST_MISSING:b:gone_b"
    ]);
  });

  it("yields to the event loop between connections and manifests", async () => {
    const lines = ["connections:"];
    for (let c = 0; c < 4; c += 1) {
      await mkdir(schemaDir(`c${c}`), { recursive: true });
      await writeFile(path.join(schemaDir(`c${c}`), "s.yaml"), manifestText("s", 5));
      lines.push(`  c${c}:`, "    schemas: [s]", "    enabled_tables: []");
    }
    await writeFile(path.join(root, "ktx.yaml"), `${lines.join("\n")}\n`);
    const { reloadCatalog } = await import("../catalog-reload");
    const immediate = vi.spyOn(globalThis, "setImmediate");

    const run = await reloadCatalog(root);

    expect(run.tables).toBe(20);
    expect(run.connections).toBe(4);
    expect(immediate.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});

describe("D171-06 wide scoped Role compile", () => {
  it("compiles a Role wider than one compile slice into per-source scoped grants", async () => {
    const tableCount = 150;
    const names = Array.from({ length: tableCount }, (_, i) => `t${i}`);
    await mkdir(path.join(root, "webui", "config"), { recursive: true });
    await mkdir(schemaDir("warehouse"), { recursive: true });
    await writeFile(
      path.join(root, "ktx.yaml"),
      `connections:\n  warehouse:\n    driver: mysql\n    enabled_tables:\n${names.map((n) => `      - fin.${n}`).join("\n")}\n`
    );
    await writeFile(path.join(schemaDir("warehouse"), "fin.yaml"), manifestText("fin", tableCount));
    for (const name of names) {
      await writeFile(
        path.join(root, "semantic-layer", "warehouse", `${name}.yaml`),
        "columns:\n  - name: id\n  - name: region\nmeasures:\n  - name: total\n"
      );
    }
    const accessYaml = `roles:
  wide_role:
    permission_model_version: 2
    allow:
      connections: [warehouse]
      tableSelectors:
        - connection: warehouse
          schema: fin
          names: [${names.join(", ")}]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools:
        - lucy_query
users:
  - id: agent_a
    name: Agent A
    roles: [wide_role]
    enabled: true
    tokens: []
defaults:
  deny_tools: []
`;
    await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml);
    const acl = await import("../proxy/acl");
    const context = await acl.buildAdminPermissionContext(parse(accessYaml) as never);

    const compiled = await acl.compileRoleForAdmin("wide_role", context);

    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const capabilities = (compiled.capabilities ?? []).filter((cap) => cap.rowGrant.kind === "scoped");
    expect(new Set(capabilities.map((cap) => cap.sourceName)).size).toBe(tableCount);
    for (const cap of capabilities) {
      if (cap.rowGrant.kind !== "scoped") continue;
      expect(cap.rowGrant.predicates).toHaveLength(1);
      expect(cap.rowGrant.predicates[0]).toMatchObject({ field: "region", sourceName: cap.sourceName, op: "eq", value: "East" });
    }
  });
});
