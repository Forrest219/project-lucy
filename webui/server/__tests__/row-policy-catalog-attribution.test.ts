import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lucy v0.25 — L25-14 R5 行级条件字段可诊断 (§3.5 / §5.5, V20 / V21).
 *
 * Three-way attribution, all fail-closed:
 *  - 字段不存在  → `row_policy_field_unknown`   (only with a reliably loaded catalog)
 *  - 清单不可用  → `row_policy_catalog_unavailable` (+ the failing stage)
 *  - 目录能力未知 → `row_policy_catalog_capability_unknown`
 *
 * The G5 / D-03 boundary is asserted explicitly: on a case-sensitive filesystem a
 * disk file `BIDM.yaml` is NOT reachable as `bidm.yaml`, and the failure must be
 * attributed to 「清单不可用」(operations) — never to 「字段不存在」.
 */

const fsState = vi.hoisted(() => ({ caseSensitive: false, unreadable: false }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: async (file: unknown, options?: unknown) => {
      const asPath = typeof file === "string" ? file : file instanceof URL ? file.pathname : "";
      const isSchemaManifest = asPath.includes(`${path.sep}_schema${path.sep}`) && asPath.endsWith(".yaml");
      if (fsState.caseSensitive && isSchemaManifest) {
        // Case-sensitive filesystem semantics: the EXACT file name must exist.
        const dir = path.dirname(asPath);
        const base = path.basename(asPath);
        const entries = await actual.readdir(dir);
        if (!entries.includes(base)) {
          const error = new Error(`ENOENT: no such file or directory, open '${asPath}'`) as NodeJS.ErrnoException;
          error.code = "ENOENT";
          throw error;
        }
      }
      if (fsState.unreadable && isSchemaManifest) {
        // The file EXISTS but cannot be read — a READ failure, not a RESOLUTION one.
        const error = new Error(`EACCES: permission denied, open '${asPath}'`) as NodeJS.ErrnoException;
        error.code = "EACCES";
        throw error;
      }
      return actual.readFile(file as never, options as never);
    }
  };
});

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => ({
    prepare: vi.fn(() => ({ get: vi.fn(() => undefined), all: vi.fn(() => []), run: vi.fn() })),
    exec: vi.fn(),
    pragma: vi.fn()
  })),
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

/**
 * A SQL Server connection whose Schema Manifest is on disk under an UPPERCASE
 * file name. The customer scenario (D-03 / G5) is a registered connection whose
 * manifest file keeps its original case, so the fixture must register the
 * connection AND put the manifest under that connection's directory.
 */
const SQL_SERVER_KTX_YAML = `connections:
  sql_server:
    driver: sqlserver
    enabled_tables:
      - BIDM.hs_sy_bu_metric
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject(options: {
  schemaFileName?: string;
  schemaYaml?: string;
  overlayName?: string;
  overlayYaml?: string;
  /** The connection the semantic layer belongs to. Defaults to `warehouse`. */
  connectionId?: string;
  driver?: string;
}): Promise<string> {
  const connectionId = options.connectionId ?? "warehouse";
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-r5-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", connectionId, "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    connectionId === "warehouse"
      ? KTX_YAML
      : `connections:\n  ${connectionId}:\n    driver: ${options.driver ?? "sqlserver"}\n`,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", connectionId, "_schema", options.schemaFileName ?? "fin.yaml"),
    options.schemaYaml ?? FIN_SCHEMA_YAML,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", connectionId, options.overlayName ?? "fin_ledger.yaml"),
    options.overlayYaml ?? FIN_LEDGER_OVERLAY_YAML,
    "utf8"
  );
  return root;
}

async function loadRowPolicy() {
  vi.resetModules();
  const rowPolicy = await import("../proxy/row-policy");
  const catalog = await import("../proxy/row-policy-catalog");
  rowPolicy.resetRowPolicyCatalogCacheForTests();
  return { rowPolicy, catalog };
}

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  fsState.caseSensitive = false;
  fsState.unreadable = false;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

describe("R5 行级条件字段可诊断 — three-way attribution", () => {
  it("字段不存在: a reliably loaded catalog attributes the missing field with the four-tuple", async () => {
    projectRoot = await makeProject({});
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy, catalog } = await loadRowPolicy();

    const loaded = await catalog.loadSourceFieldCatalogWithProvenance({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger"
    });
    expect(loaded.status).toBe("loaded");
    expect(loaded.catalogLoaded).toBe(true);

    const bound = rowPolicy.bindRowPolicyField(
      "not_a_column",
      "fin_ledger",
      loaded.catalog,
      {
        connectionId: "warehouse",
        schema: "fin",
        catalogStatus: loaded.status,
        catalogStage: loaded.status === "manifest_unavailable" ? loaded.stage : undefined
      }
    );
    expect(bound.ok).toBe(false);
    if (bound.ok) return;
    // The machine reason code is unchanged.
    expect(bound.reason).toBe("row_policy_field_unresolved:unknown");
    expect(bound.attribution).toMatchObject({
      code: "row_policy_field_unknown",
      stage: "row_grant",
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger",
      field: "not_a_column"
    });
  });

  it("清单不可用: an unresolvable manifest is attributed to operations with the failing stage", async () => {
    projectRoot = await makeProject({ schemaFileName: "missing.yaml" });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy, catalog } = await loadRowPolicy();

    const result = await catalog.loadSourceFieldCatalogWithProvenance({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger"
    });
    expect(result.status).toBe("manifest_unavailable");
    if (result.status !== "manifest_unavailable") {
      throw new Error(`expected manifest_unavailable, got ${result.status}`);
    }
    expect(result.catalogLoaded).toBe(false);
    expect(result.stage).toBe("resolve");

    const bound = rowPolicy.bindRowPolicyField("region", "fin_ledger", result.catalog, {
      connectionId: "warehouse",
      schema: "fin",
      catalogStatus: result.status,
      catalogStage: result.stage
    });
    expect(bound.ok).toBe(false);
    if (bound.ok) return;
    expect(bound.attribution).toMatchObject({
      code: "row_policy_catalog_unavailable",
      catalogStage: "resolve",
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger",
      field: "region"
    });
  });

  it("清单不可用: an unparsable manifest is attributed to the parse stage", async () => {
    projectRoot = await makeProject({ schemaYaml: "tables:\n  fin_ledger:\n   - [unbalanced\n" });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { catalog } = await loadRowPolicy();

    const result = await catalog.loadSourceFieldCatalogWithProvenance({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger"
    });
    expect(result.status).toBe("manifest_unavailable");
    if (result.status !== "manifest_unavailable") {
      throw new Error(`expected manifest_unavailable, got ${result.status}`);
    }
    expect(result.stage).toBe("parse");
  });

  it("清单不可用: a manifest that exists but cannot be read is attributed to the read stage", async () => {
    projectRoot = await makeProject({});
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    // The file is there, but reading it is denied — a READ failure, not a RESOLUTION one.
    fsState.unreadable = true;
    const { catalog } = await loadRowPolicy();

    const result = await catalog.loadSourceFieldCatalogWithProvenance({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger"
    });
    expect(result.status).toBe("manifest_unavailable");
    if (result.status !== "manifest_unavailable") {
      throw new Error(`expected manifest_unavailable, got ${result.status}`);
    }
    // The stage distinguishes 「读不到」from 「找不到」— both are operations-side faults.
    expect(result.stage).toBe("read");
  });

  it("清单不可用: a structurally invalid manifest is attributed to the catalog stage", async () => {
    // Parseable YAML, but the manifest root has no `tables` block — the catalog
    // cannot be built from it, so it must NOT be reported as 「字段不存在」.
    projectRoot = await makeProject({ schemaYaml: "not_tables:\n  fin_ledger: {}\n" });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy, catalog } = await loadRowPolicy();

    const result = await catalog.loadSourceFieldCatalogWithProvenance({
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger"
    });
    expect(result.status).toBe("manifest_unavailable");
    if (result.status !== "manifest_unavailable") {
      throw new Error(`expected manifest_unavailable, got ${result.status}`);
    }
    expect(["catalog", "parse"]).toContain(result.stage);

    const bound = rowPolicy.bindRowPolicyField("region", "fin_ledger", result.catalog, {
      connectionId: "warehouse",
      schema: "fin",
      catalogStatus: result.status,
      catalogStage: result.stage
    });
    expect(bound.ok).toBe(false);
    if (bound.ok) return;
    expect(bound.attribution?.code).toBe("row_policy_catalog_unavailable");
    expect(bound.attribution?.code).not.toBe("row_policy_field_unknown");
  });

  it("目录能力未知: an adapter that cannot prove catalog availability is attributed to the capability boundary", async () => {
    projectRoot = await makeProject({});
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy, catalog } = await loadRowPolicy();

    const result = await catalog.loadSourceFieldCatalogWithProvenance(
      { connectionId: "warehouse", schema: "fin", sourceName: "fin_ledger" },
      { schemaManifestCatalogProven: false }
    );
    expect(result.status).toBe("catalog_capability_unknown");
    expect(result.catalogLoaded).toBe(false);

    const bound = rowPolicy.bindRowPolicyField("region", "fin_ledger", result.catalog, {
      connectionId: "warehouse",
      schema: "fin",
      catalogStatus: result.status
    });
    expect(bound.ok).toBe(false);
    if (bound.ok) return;
    expect(bound.attribution).toMatchObject({
      code: "row_policy_catalog_capability_unknown",
      connectionId: "warehouse",
      schema: "fin",
      sourceName: "fin_ledger",
      field: "region"
    });
  });

  it("fails closed: no attribution ever yields a grant", async () => {
    projectRoot = await makeProject({ schemaFileName: "missing.yaml" });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();

    const compiled = await rowPolicy.compileScopedRowGrant(
      { predicates: [{ field: "region", op: "eq", value: "East" }] },
      [{ connectionId: "warehouse", sourceName: "fin_ledger", schema: "fin" }]
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.attribution?.code).toBe("row_policy_catalog_unavailable");
  });

  it("目录能力未知 fails closed through the compile path as well", async () => {
    projectRoot = await makeProject({});
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();

    const compiled = await rowPolicy.compileScopedRowGrant(
      { predicates: [{ field: "region", op: "eq", value: "East" }] },
      [{ connectionId: "warehouse", sourceName: "fin_ledger", schema: "fin" }],
      { adapterCapabilities: { schemaManifestCatalogProven: false } }
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.reason).toMatch(/^row_policy_field_unresolved:/);
    expect(compiled.attribution?.code).toBe("row_policy_catalog_capability_unknown");
  });
});

describe("R5 — G5 / D-03 resolution (case-sensitive manifest path)", () => {
  it("磁盘 BIDM.yaml + 请求 bidm.yaml → 大小写不敏感解析命中，字段正常绑定", async () => {
    projectRoot = await makeProject({
      connectionId: "sql_server",
      driver: "sqlserver",
      schemaFileName: "BIDM.yaml",
      schemaYaml: `tables:
  hs_sy_bu_metric:
    table: BIDM.hs_sy_bu_metric
    columns:
      - name: hs_manage_bu_l2
`,
      overlayName: "hs_sy_bu_metric.yaml",
      overlayYaml: `columns:
  - name: hs_manage_bu_l2
`
    });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    // A case-sensitive filesystem: `bidm.yaml` does not exist on disk, only `BIDM.yaml`.
    fsState.caseSensitive = true;

    const { rowPolicy, catalog } = await loadRowPolicy();

    const result = await catalog.loadSourceFieldCatalogWithProvenance({
      connectionId: "sql_server",
      schema: "bidm",
      sourceName: "hs_sy_bu_metric"
    });
    // D-03 fixed: the manifest is resolved case-insensitively, so the catalog loads.
    expect(result.status).toBe("loaded");
    if (result.status !== "loaded") {
      throw new Error(`expected loaded, got ${result.status}`);
    }
    expect(result.catalogLoaded).toBe(true);
    // The reported path is the REAL disk file, not the requested lower-cased one.
    expect(result.manifestPath).toBe("sql_server/_schema/BIDM.yaml");

    const bound = rowPolicy.bindRowPolicyField("hs_manage_bu_l2", "hs_sy_bu_metric", result.catalog, {
      connectionId: "sql_server",
      schema: "bidm",
      catalogStatus: result.status
    });
    expect(bound.ok).toBe(true);
  });

  it("the compile path binds the legal column on the upper-case schema table", async () => {
    projectRoot = await makeProject({
      connectionId: "sql_server",
      driver: "sqlserver",
      schemaFileName: "BIDM.yaml",
      schemaYaml: `tables:
  hs_sy_bu_metric:
    table: BIDM.hs_sy_bu_metric
    columns:
      - name: hs_manage_bu_l2
`,
      overlayName: "hs_sy_bu_metric.yaml",
      overlayYaml: `columns:
  - name: hs_manage_bu_l2
`
    });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    fsState.caseSensitive = true;

    const { rowPolicy } = await loadRowPolicy();
    const compiled = await rowPolicy.compileScopedRowGrant(
      { predicates: [{ field: "hs_manage_bu_l2", op: "eq", value: "CDN产品" }] },
      [{ connectionId: "sql_server", sourceName: "hs_sy_bu_metric", schema: "bidm" }]
    );
    // D-03 fixed: the G5 symptom (a legal column judged 「字段不存在」) is gone.
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.grant.kind).toBe("scoped");
  });
});

describe("L25-14 §14.4.1 — the capability fixture cannot force proven", () => {
  const previous = process.env.LUCY_ROW_POLICY_CATALOG_CAPABILITY;

  afterEach(() => {
    if (previous === undefined) delete process.env.LUCY_ROW_POLICY_CATALOG_CAPABILITY;
    else process.env.LUCY_ROW_POLICY_CATALOG_CAPABILITY = previous;
  });

  it("proven and proven:<id> fall through to the adapter contract", async () => {
    const capability = await import("../proxy/row-policy-capability.js");
    capability.resetRowPolicyCapabilityCacheForTests();
    const deployment = {
      form: "test",
      schemaManifestCatalogSupported: true,
      semanticLayerRoot: ".",
      reason: "test"
    };
    for (const fixture of ["proven", "proven:c1"]) {
      process.env.LUCY_ROW_POLICY_CATALOG_CAPABILITY = fixture;
      const resolved = await capability.resolveSchemaManifestCatalogCapability(
        { id: "c1", driver: "not-a-driver" },
        deployment
      );
      expect(resolved.status).toBe("unknown");
      expect(resolved.reason.startsWith("deployment_fixture:proven")).toBe(false);
    }
  });
});

// ─── REQ-0172 SC-01 — 编译一次分桶与精确去重（宽角色共享谓词） ────────────────

function wideSchemaYaml(tableCount: number): string {
  const lines: string[] = ["tables:"];
  for (let i = 0; i < tableCount; i += 1) {
    const name = `wide_t${String(i).padStart(3, "0")}`;
    lines.push(`  ${name}:`, `    table: wide.${name}`, "    columns:", "      - name: region", "      - name: flag");
  }
  return `${lines.join("\n")}\n`;
}

async function makeWideProject(options: {
  schemaYaml: string;
  schemaFileName?: string;
  ktxYaml?: string;
  extraFiles?: Array<{ rel: string; content: string }>;
}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-row-policy-sc01-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), options.ktxYaml ?? KTX_YAML, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "_schema", options.schemaFileName ?? "wide.yaml"),
    options.schemaYaml,
    "utf8"
  );
  for (const file of options.extraFiles ?? []) {
    const abs = path.join(root, file.rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, file.content, "utf8");
  }
  return root;
}

describe("REQ-0172 SC-01 — 编译一次分桶与精确去重（宽角色共享谓词）", () => {
  it("200 表共享 1 条谓词：逐表各绑定一次，分桶按规范源键成表", async () => {
    projectRoot = await makeWideProject({ schemaYaml: wideSchemaYaml(200) });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();

    const sources = Array.from({ length: 200 }, (_, i) => ({
      connectionId: "warehouse",
      sourceName: `wide_t${String(i).padStart(3, "0")}`,
      schema: "wide"
    }));
    const compiled = await rowPolicy.compileScopedRowGrant(
      { predicates: [{ field: "region", op: "eq", value: "East" }] },
      sources
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    if (compiled.grant.kind !== "scoped") {
      throw new Error(`expected a scoped grant, got kind=${compiled.grant.kind}`);
    }
    const grant = compiled.grant;
    // 200 个规范源 × 1 条共享谓词：扁平列表、digest 形态与 orArms 维度照旧。
    expect(grant.predicates).toHaveLength(200);
    expect(grant.orArms).toHaveLength(1);
    expect(grant.digest).toMatch(/^[0-9a-f]{16}$/);
    // 一次分桶：200 个规范源键，每桶恰为该源的 AND 谓词。
    expect(grant.bySource?.size).toBe(200);
    for (const [key, arm] of grant.bySource ?? []) {
      expect(key.split("\0")).toEqual(["warehouse", "wide", arm[0]?.sourceName ?? ""]);
      expect(arm).toHaveLength(1);
    }
  }, 30000);

  it("200 表共享 5 条谓词：逐字重复折叠，标量类型与 in 原序保持独立", async () => {
    projectRoot = await makeWideProject({ schemaYaml: wideSchemaYaml(200) });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();

    const five = [
      { field: "region", op: "eq", value: "1" },
      { field: "region", op: "eq", value: 1 },
      { field: "flag", op: "eq", value: true },
      { field: "region", op: "in", values: [1, "1"] },
      { field: "region", op: "in", values: ["1", 1] }
    ];
    const sources = Array.from({ length: 200 }, (_, i) => ({
      connectionId: "warehouse",
      sourceName: `wide_t${String(i).padStart(3, "0")}`,
      schema: "wide"
    }));
    // 旧序列化扇出会整组复制一次；精确去重应折叠回 5 条。
    const compiled = await rowPolicy.compileScopedRowGrant({ predicates: [...five, ...five] }, sources);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    if (compiled.grant.kind !== "scoped") {
      throw new Error(`expected a scoped grant, got kind=${compiled.grant.kind}`);
    }
    const grant = compiled.grant;
    // 200 次×5 条字段绑定（而非 200×10）。
    expect(grant.predicates).toHaveLength(1000);
    expect(grant.bySource?.size).toBe(200);
    for (const arm of grant.bySource?.values() ?? []) {
      expect(arm).toHaveLength(5);
    }
    const arm = [...(grant.bySource?.values() ?? [])][0];
    if (!arm) throw new Error("missing first bucket arm");
    // `1`(number) / `"1"`(string) / true(boolean) 分开保留；in 的两种原序也分开。
    expect(arm[0]).toMatchObject({ field: "region", op: "eq", value: "1" });
    expect(typeof arm[0]?.value).toBe("string");
    expect(arm[1]).toMatchObject({ field: "region", op: "eq", value: 1 });
    expect(typeof arm[1]?.value).toBe("number");
    expect(arm[2]).toMatchObject({ field: "flag", op: "eq", value: true });
    expect(arm[3]?.values).toEqual([1, "1"]);
    expect(arm[4]?.values).toEqual(["1", 1]);
  }, 30000);

  it("数值标量精确键：NaN/±Infinity/±0 互不混淆，逐字重复仍折叠", async () => {
    projectRoot = await makeWideProject({ schemaYaml: wideSchemaYaml(2) });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();

    const distinct = [
      { field: "region", op: "eq", value: Number.NaN },
      { field: "region", op: "eq", value: Number.POSITIVE_INFINITY },
      { field: "region", op: "eq", value: Number.NEGATIVE_INFINITY },
      { field: "region", op: "eq", value: 0 },
      { field: "region", op: "eq", value: -0 }
    ];
    const compiled = await rowPolicy.compileScopedRowGrant(
      { predicates: [...distinct, ...distinct] },
      [
        { connectionId: "warehouse", sourceName: "wide_t000", schema: "wide" },
        { connectionId: "warehouse", sourceName: "wide_t001", schema: "wide" }
      ]
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    if (compiled.grant.kind !== "scoped") {
      throw new Error(`expected a scoped grant, got kind=${compiled.grant.kind}`);
    }
    const grant = compiled.grant;
    // Parser 照旧接受这五个值；旧键把 NaN/±Infinity 序列化成 null、-0 成 0，
    // 10 条会坍缩成 2 条。精确键必须保留 5 条并折叠逐字重复。
    expect(grant.predicates).toHaveLength(10);
    expect(grant.bySource?.size).toBe(2);
    const arm = [...(grant.bySource?.values() ?? [])][0];
    if (!arm) throw new Error("missing first bucket arm");
    expect(arm).toHaveLength(5);
    expect(arm[0]?.value).toBe(Number.NaN);
    expect(arm[1]?.value).toBe(Number.POSITIVE_INFINITY);
    expect(arm[2]?.value).toBe(Number.NEGATIVE_INFINITY);
    expect(arm[3]?.value).toBe(0);
    expect(arm[4]?.value).toBe(-0);
  });

  it("绑定后按返回串精确去重：region/REGION 均保留，限定名与短名折叠", async () => {
    projectRoot = await makeWideProject({ schemaYaml: wideSchemaYaml(1) });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();

    const compiled = await rowPolicy.compileScopedRowGrant(
      {
        predicates: [
          { field: "region", op: "eq", value: "East" },
          { field: "REGION", op: "eq", value: "East" },
          { field: "wide_t000.region", op: "eq", value: "East" }
        ]
      },
      [{ connectionId: "warehouse", sourceName: "wide_t000", schema: "wide" }]
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    if (compiled.grant.kind !== "scoped") {
      throw new Error(`expected a scoped grant, got kind=${compiled.grant.kind}`);
    }
    const grant = compiled.grant;
    expect(grant.bySource?.size).toBe(1);
    // 绑定器按入参拼写返回 field，forced_filters 原样转发：REGION 绑定成功但
    // 返回串与 region 不同，两条都必须保留——折叠即静默丢一条已授予的限制；
    // 限定名 wide_t000.region 绑定后返回 "region"，与短名拼写折叠。
    expect(grant.predicates).toHaveLength(2);
    expect(grant.predicates[0]).toMatchObject({ field: "region", op: "eq", value: "East" });
    expect(grant.predicates[1]).toMatchObject({ field: "REGION", op: "eq", value: "East" });
    const arm = [...(grant.bySource?.values() ?? [])][0];
    expect(arm).toEqual(grant.predicates);
  });

  it("跨 Schema / 跨连接同名表不混：分桶键含规范 connection/schema/source", async () => {
    const dupSchemaYaml = (physical: string) =>
      `tables:\n  orders:\n    table: ${physical}\n    columns:\n      - name: region\n`;
    projectRoot = await makeWideProject({
      schemaFileName: "s_a.yaml",
      schemaYaml: dupSchemaYaml("s_a.orders"),
      ktxYaml:
        "connections:\n" +
        "  warehouse:\n    driver: mysql\n    enabled_tables:\n      - s_a.orders\n      - s_b.orders\n" +
        "  backup:\n    driver: mysql\n    enabled_tables:\n      - s_a.orders\n",
      extraFiles: [
        {
          rel: path.join("semantic-layer", "warehouse", "_schema", "s_b.yaml"),
          content: dupSchemaYaml("s_b.orders")
        },
        {
          rel: path.join("semantic-layer", "backup", "_schema", "s_a.yaml"),
          content: dupSchemaYaml("s_a.orders")
        }
      ]
    });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();
    const acl = await import("../proxy/acl");

    const sources = [
      { connectionId: "warehouse", schema: "s_a", sourceName: "orders" },
      { connectionId: "warehouse", schema: "s_b", sourceName: "orders" },
      { connectionId: "backup", schema: "s_a", sourceName: "orders" }
    ];
    const compiled = await rowPolicy.compileScopedRowGrant(
      { predicates: [{ field: "region", op: "eq", value: "East" }] },
      sources
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    if (compiled.grant.kind !== "scoped") {
      throw new Error(`expected a scoped grant, got kind=${compiled.grant.kind}`);
    }
    // 三张 orders 分别落在三个规范桶；旧实现只有 sourceName 一个维度。
    expect(compiled.grant.bySource?.size).toBe(3);
    for (const source of sources) {
      const picked = acl.scopedGrantForSource(compiled.grant, source);
      if (picked.kind !== "scoped") throw new Error("expected a scoped per-source grant");
      // 旧实现按 sourceName 重扫会把三张同名表的 3 条谓词混进同一条 grant。
      expect(picked.predicates).toHaveLength(1);
      expect(picked.orArms).toEqual([picked.predicates]);
      expect(picked.digest).toBe(rowPolicy.rowGrantDigest(picked.predicates));
    }
  });

  it("宽表清单上的绑定失败仍将错误归因到具体连接/Schema/表/字段", async () => {
    projectRoot = await makeWideProject({
      schemaYaml:
        `${wideSchemaYaml(3)}  wide_bad:\n    table: wide.wide_bad\n    columns:\n      - name: sku\n`
    });
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();

    const compiled = await rowPolicy.compileScopedRowGrant(
      { predicates: [{ field: "region", op: "eq", value: "East" }] },
      [
        { connectionId: "warehouse", sourceName: "wide_t000", schema: "wide" },
        { connectionId: "warehouse", sourceName: "wide_t001", schema: "wide" },
        { connectionId: "warehouse", sourceName: "wide_bad", schema: "wide" }
      ]
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.reason).toBe("row_policy_field_unresolved:unknown");
    expect(compiled.attribution).toMatchObject({
      code: "row_policy_field_unknown",
      stage: "row_grant",
      connectionId: "warehouse",
      schema: "wide",
      sourceName: "wide_bad",
      field: "region"
    });
  });

  it("scopedGrantForSource 桶命中零整体重扫；旧式无桶 grant 保留兼容过滤", async () => {
    projectRoot = await makeProject({});
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();
    const acl = await import("../proxy/acl");

    const armA = [{ field: "region", sourceName: "orders", op: "eq" as const, value: "East" }];
    const armB = [{ field: "channel", sourceName: "orders", op: "eq" as const, value: "web" }];
    const flat = [...armA, ...armB];
    const bySource = new Map([
      [rowPolicy.rowGrantSourceScopeKey("warehouse", "s_a", "orders"), armA],
      [rowPolicy.rowGrantSourceScopeKey("warehouse", "s_b", "orders"), armB]
    ]);
    const multiScoped = {
      kind: "scoped" as const,
      digest: rowPolicy.rowGrantDigest(flat),
      predicates: flat,
      orArms: [flat],
      bySource
    };
    // 计数器挂在扁平谓词数组上：任何「整体重扫」（filter）都会被数到。
    let filterCalls = 0;
    const originalFilter = flat.filter;
    Object.defineProperty(flat, "filter", {
      configurable: true,
      value: (...args: unknown[]) => {
        filterCalls += 1;
        return Reflect.apply(originalFilter, flat, args);
      }
    });

    // 200 次取桶（对应 200 张匹配表的编译循环）：每次只按规范源键命中一次。
    for (let i = 0; i < 200; i += 1) {
      const grant = acl.scopedGrantForSource(multiScoped, {
        connectionId: "warehouse",
        schema: "s_a",
        sourceName: "orders"
      });
      if (grant.kind !== "scoped") throw new Error("expected a scoped per-source grant");
      expect(grant.predicates).toBe(armA);
      expect(grant.orArms).toEqual([armA]);
      expect(grant.digest).toBe(rowPolicy.rowGrantDigest(armA));
    }
    expect(filterCalls).toBe(0);

    // 旧式 grant（无 bySource，如 mergeRowGrants 产物）保留原 sourceName 过滤兼容路径。
    const legacy = acl.scopedGrantForSource(
      {
        kind: "scoped" as const,
        digest: rowPolicy.rowGrantDigest(flat),
        predicates: flat,
        orArms: [flat]
      },
      { connectionId: "warehouse", schema: "s_a", sourceName: "orders" }
    );
    if (legacy.kind !== "scoped") throw new Error("expected a scoped per-source grant");
    expect(filterCalls).toBe(1);
    expect(legacy.predicates).toEqual(flat);
  });

  it("分桶未命中不得解释成全行：空 DNF 在注入点与个人约束合成两侧均 fail-closed", async () => {
    projectRoot = await makeProject({});
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const { rowPolicy } = await loadRowPolicy();
    const acl = await import("../proxy/acl");
    const constraints = await import("../proxy/agent-constraints");

    const armA = [{ field: "region", sourceName: "orders", op: "eq" as const, value: "East" }];
    const multiScoped = {
      kind: "scoped" as const,
      digest: rowPolicy.rowGrantDigest(armA),
      predicates: armA,
      orArms: [armA],
      bySource: new Map([[rowPolicy.rowGrantSourceScopeKey("warehouse", "s_a", "orders"), armA]])
    };

    const miss = acl.scopedGrantForSource(multiScoped, {
      connectionId: "warehouse",
      schema: "other",
      sourceName: "orders"
    });
    expect(miss.kind).toBe("scoped");
    if (miss.kind !== "scoped") throw new Error("an empty DNF must stay scoped, never kind=all");
    expect(miss.predicates).toHaveLength(0);
    expect(miss.orArms).toHaveLength(0);
    // 注入点：空 payload → row_policy_forced_filters_empty（拒绝），不放行全行。
    expect(rowPolicy.buildForcedFiltersPayload(miss, "orders")).toBeUndefined();
    // 个人约束 AND 合成：空角色分支 ⇒ unsatisfiable（拒绝），不放行全行。
    const synthesized = constraints.synthesizeFinalRows(miss, armA);
    expect(synthesized.ok).toBe(false);
  });
});
