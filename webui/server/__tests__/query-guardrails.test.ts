/**
 * WO-202610-15 T1 / T2 — measures, disambiguation, and aliases on the call path.
 *
 * Fixtures stand in for a published semantic layer. The proxy source assertion
 * checks that the guard runs before lucy_query is rewritten for forwarding.
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applyLucyCallGuard,
  buildVisibleSourceGrant,
  countWithoutSourceBeforeAcl,
  loadAmbiguityCatalogFromDir,
  queryGuardrailsEnabled,
  readAmbiguityScanCounters,
  resetAmbiguityScanCounters,
  type AmbiguityCatalog
} from "../proxy/query-guardrails.js";
import {
  buildCatalogFactIndex,
  indexedAmbiguousFieldHint,
  type AmbiguityCandidateInput,
  type VisibleSourceGrant
} from "../proxy/source-ambiguity.js";

const AD_SOURCES: AmbiguityCandidateInput[] = [
  {
    connectionId: "demo-mysql",
    schema: "ads",
    sourceName: "ad_cost_daily",
    columns: [{ name: "date" }, { name: "campaign_id" }],
    measures: [{ name: "total_spend" }]
  },
  {
    connectionId: "demo-mysql",
    schema: "ads",
    sourceName: "ad_revenue_daily",
    columns: [{ name: "date" }, { name: "campaign_id" }],
    measures: [{ name: "total_revenue" }]
  },
  {
    connectionId: "demo-mysql",
    schema: "ads",
    sourceName: "ad_secret_daily",
    columns: [{ name: "campaign_id" }],
    measures: []
  }
];

const CATALOG: AmbiguityCatalog = {
  sources: AD_SOURCES,
  aliases: [
    { physicalTable: "ads.ai_ad_cost_daily", sourceName: "ad_cost_daily", connectionId: "demo-mysql", schema: "ads" }
  ],
  aggregatedMeasures: [{ source: "ad_cost_daily", name: "total_spend" }]
};

const READABLE = new Set(["ad_cost_daily", "ad_revenue_daily"]);

describe("lucy_query measure guard (SC-15)", () => {
  it("stops count(*) when no source is named", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { measures: ["count(*)"] },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(guard.action).toBe("stop");
    if (guard.action !== "stop") return;
    expect(guard.reason).toBe("count_without_source");
    expect(guard.failureDimension).toBe("用法与语义");
    expect(guard.repair).toContain("row_count");
  });

  it("allows count(*) once a source is named", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { sourceName: "ad_cost_daily", measures: ["count(*)"] },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(guard.action).toBe("allow");
  });

  it("stops a literal sum(sum()) and a sum over an already aggregated measure", () => {
    const literal = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { sourceName: "ad_cost_daily", measures: ["sum(sum(amount))"] },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(literal.action).toBe("stop");
    if (literal.action === "stop") {
      expect(literal.reason).toBe("aggregate_of_aggregate");
      expect(literal.repair).not.toContain("sum(sum");
    }

    const named = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { sourceName: "ad_cost_daily", measures: ["sum(total_spend)"] },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(named.action).toBe("stop");
    if (named.action === "stop") expect(named.reason).toBe("aggregate_of_aggregate");
  });

  it("stops completeness when no denominator is declared", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { sourceName: "ad_cost_daily", measures: ["completeness"] },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(guard.action).toBe("stop");
    if (guard.action !== "stop") return;
    expect(guard.reason).toBe("completeness_denominator_required");
  });
});

describe("lucy_query disambiguation and lucy_read_source aliases (SC-23)", () => {
  it("preserves lexical precedence and rejects a changed warm file during a mixed scan", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "req0310-order-"));
    try {
      const dir = path.join(root, "demo");
      await mkdir(dir);
      const warm = path.join(dir, "z.yaml");
      await writeFile(warm, "name: last\n");
      await loadAmbiguityCatalogFromDir(root);
      await writeFile(path.join(dir, "a.yaml"), "name: first\n");
      const catalog = await loadAmbiguityCatalogFromDir(root);
      expect(catalog.sources.map(source => source.sourceName)).toEqual(["first", "last"]);
      await writeFile(warm, "name: [");
      await expect(loadAmbiguityCatalogFromDir(root)).rejects.toThrow("catalog_partial_load_error:demo/z.yaml");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps sorted catalog order across batches and fails closed on multiple bad files", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "req0310-batches-"));
    try {
      const dir = path.join(root, "demo");
      await mkdir(dir);
      const names = Array.from({ length: 67 }, (_, i) => "src" + String(i).padStart(2, "0"));
      const file = (name: string) => path.join(dir, name + ".yaml");
      await Promise.all(names.map(name => writeFile(file(name), "name: " + name + "\n")));
      const read = async () => (await loadAmbiguityCatalogFromDir(root)).sources.map(x => x.sourceName);
      expect(await read()).toEqual(names);
      await Promise.all(["src39", "src38"].map(name => writeFile(file(name), "name: [")));
      await expect(read()).rejects.toThrow("catalog_partial_load_error:demo/src38.yaml");
      await Promise.all(["src39", "src38"].map(name => writeFile(file(name), "name: " + name + "\n")));
      expect(await read()).toEqual(names);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("returns ACL-scoped qualified names and does not generate a join", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { dimensions: [{ field: "campaign_id" }] },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(guard.action).toBe("stop");
    if (guard.action !== "stop") return;
    expect(guard.reason).toBe("ambiguous_field");
    expect(guard.repair).toContain("ad_cost_daily.campaign_id");
    expect(guard.repair).toContain("ad_revenue_daily.campaign_id");
    expect(guard.repair).not.toContain("ad_secret_daily");
    expect(guard.repair).not.toMatch(/\bjoin\b/i);
  });

  it("skips disambiguation when permissions are unknown and still runs the measure guard", () => {
    const ambiguous = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { dimensions: [{ field: "campaign_id" }] },
      readableSourceNames: null,
      catalog: CATALOG
    });
    expect(ambiguous.action).toBe("allow");

    const measure = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { measures: ["count(*)"] },
      readableSourceNames: null,
      catalog: CATALOG
    });
    expect(measure.action).toBe("stop");
  });

  it("allows a readable source name and rewrites a published physical alias", () => {
    const direct = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ad_cost_daily" },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    // REQ-0282 — even a readable semantic name is normalized to the catalog's
    // canonical identity (connection + schema) before forwarding.
    expect(direct).toEqual({
      action: "allow",
      args: { sourceName: "ad_cost_daily", connectionId: "demo-mysql", schema: "ads" }
    });

    const aliased = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ads.ai_ad_cost_daily" },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(aliased.action).toBe("allow");
    if (aliased.action !== "allow") return;
    expect(aliased.args.sourceName).toBe("ad_cost_daily");
    expect(aliased.args.connectionId).toBe("demo-mysql");
  });

  it("returns source not found with a repair hint when no alias is published", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ads.never_published_table" },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(guard.action).toBe("stop");
    if (guard.action !== "stop") return;
    expect(guard.reason).toBe("source_not_found");
    // REQ-0282 §3.5 — unauthorized and nonexistent are indistinguishable: the
    // public repair never echoes the requested name.
    expect(guard.repair).toContain("lucy_catalog");
    expect(guard.repair).not.toContain("never_published_table");
  });
});

describe("published catalog loader", () => {
  it("reads aggregated measures and physical aliases from the demo semantic layer", async () => {
    const semanticLayer = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../semantic-layer");
    const catalog = await loadAmbiguityCatalogFromDir(semanticLayer);
    expect(catalog.aggregatedMeasures).toEqual(
      expect.arrayContaining([{ source: "superstore_orders", name: "total_sales" }])
    );
    expect(catalog.aliases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          physicalTable: "dataforai.superstore_orders",
          sourceName: "superstore_orders"
        })
      ])
    );
    expect(catalog.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceName: "superstore_orders",
          columns: expect.arrayContaining([{ name: "region" }])
        }),
        expect.objectContaining({
          sourceName: "superstore_people",
          columns: expect.arrayContaining([{ name: "region" }])
        })
      ])
    );
  });

  it("loads column names from schema manifests and still reads overlay yaml", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-ambiguity-manifest-"));
    try {
      const schemaDir = path.join(root, "demo", "_schema");
      await mkdir(schemaDir, { recursive: true });
      await writeFile(path.join(schemaDir, "orders.yaml"), `
tables:
  orders:
    table: demo.orders
    columns:
      - name: region
      - name: order_id
  secret_payroll:
    table: demo.secret_payroll
    columns:
      - name: region
`, "utf8");
      await writeFile(path.join(schemaDir, "people.yaml"), `
tables:
  people:
    table: demo.people
    columns:
      - name: region
        type: string
      - name: manager
`, "utf8");
      await writeFile(path.join(root, "demo", "budget.yaml"), `
name: budget_daily
columns:
  - name: overlay_only
measures:
  - name: total_spend
    expr: sum(spend)
`, "utf8");

      const catalog = await loadAmbiguityCatalogFromDir(root);
      expect(catalog.aliases).toEqual(expect.arrayContaining([
        expect.objectContaining({ physicalTable: "demo.orders", sourceName: "orders", schema: "orders" }),
        expect.objectContaining({ physicalTable: "demo.people", sourceName: "people", schema: "people" })
      ]));
      expect(catalog.sources).toEqual(expect.arrayContaining([
        expect.objectContaining({
          sourceName: "orders",
          columns: expect.arrayContaining([{ name: "region" }, { name: "order_id" }])
        }),
        expect.objectContaining({
          sourceName: "people",
          columns: expect.arrayContaining([{ name: "region" }, { name: "manager" }])
        }),
        expect.objectContaining({
          sourceName: "budget_daily",
          columns: [{ name: "overlay_only" }]
        })
      ]));
      expect(catalog.aggregatedMeasures).toEqual(
        expect.arrayContaining([{ source: "budget_daily", name: "total_spend" }])
      );

      const readable = new Set(["orders", "people"]);
      const ambiguous = applyLucyCallGuard({
        toolName: "lucy_query",
        args: { dimensions: [{ field: "region" }] },
        readableSourceNames: readable,
        catalog
      });
      expect(ambiguous.action).toBe("stop");
      if (ambiguous.action !== "stop") return;
      expect(ambiguous.reason).toBe("ambiguous_field");
      expect(ambiguous.repair).toContain("orders.region");
      expect(ambiguous.repair).toContain("people.region");
      expect(ambiguous.repair).not.toContain("secret_payroll");
      expect(ambiguous.repair).not.toMatch(/\bjoin\b/i);

      const unique = applyLucyCallGuard({
        toolName: "lucy_query",
        args: { dimensions: [{ field: "order_id" }] },
        readableSourceNames: readable,
        catalog
      });
      expect(unique.action).toBe("allow");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("count(*) before the empty-source ACL deny", () => {
  it("returns the row_count repair only when no source is present", () => {
    for (const measure of ["count(*)", "count(1)", "COUNT(*)", "count *"]) {
      const stop = countWithoutSourceBeforeAcl("lucy_query", { measures: [measure] });
      expect(stop?.reason).toBe("count_without_source");
      expect(stop?.repair).toContain("row_count");
    }

    expect(countWithoutSourceBeforeAcl("lucy_query", {
      sourceName: "orders",
      measures: ["count(*)"]
    })).toBeNull();
    expect(countWithoutSourceBeforeAcl("lucy_query", {
      table: "secret_payroll",
      measures: ["count(*)"]
    })).toBeNull();
    expect(countWithoutSourceBeforeAcl("lucy_read_source", {
      measures: ["count(*)"]
    })).toBeNull();
  });

  it("leaves sum(already aggregated measure) to the later guard instead of sum(sum())", () => {
    expect(countWithoutSourceBeforeAcl("lucy_query", {
      sourceName: "ad_cost_daily",
      measures: ["sum(total_spend)"]
    })).toBeNull();
    expect(countWithoutSourceBeforeAcl("lucy_query", {
      measures: ["sum(sum(amount))"]
    })).toBeNull();

    const named = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { sourceName: "ad_cost_daily", measures: ["sum(total_spend)"] },
      readableSourceNames: READABLE,
      catalog: CATALOG
    });
    expect(named.action).toBe("stop");
    if (named.action === "stop") {
      expect(named.reason).toBe("aggregate_of_aggregate");
      expect(named.repair).not.toContain("sum(sum");
    }
  });
});

describe("proxy call order", () => {
  it("runs the guard before lucy_query is rewritten for forwarding", async () => {
    const source = await readFile(new URL("../proxy/mcp-proxy.ts", import.meta.url), "utf8");
    const guardAt = source.indexOf("applyLucyCallGuard({");
    const forwardAt = source.indexOf("lucyQueryUpstreamArgs(toolArgs, identity.workloadClass)");
    const budgetAt = source.indexOf("questionBudget.consumePersisted(");
    // P1-74 / D7：逃生工具可达时代理跳过 aclCheck（三元分支），锚点保持「调用本身」。
    const aclAt = source.indexOf("await aclCheck(identity, toolName, toolArgs, bindMcpAuthorizationRefs)");
    const earlyAt = source.lastIndexOf("countWithoutSourceBeforeAcl(", aclAt);
    expect(guardAt).toBeGreaterThan(0);
    expect(forwardAt).toBeGreaterThan(guardAt);
    // REQ-0122 D2：主路径先 ACL／guardrails，再在转发前消费预算（旁路入口另有早段 consume）。
    expect(guardAt).toBeLessThan(budgetAt);
    expect(earlyAt).toBeGreaterThan(0);
    expect(aclAt).toBeGreaterThan(earlyAt);
    expect(source.slice(Math.max(0, earlyAt - 240), earlyAt)).toContain("queryGuardrailsEnabled()");
    expect(source).toContain("questionBudget.ensureTurn");
    expect(source).toContain("queryGuardrailsEnabled()");
    const previous = process.env.LUCY_QUERY_GUARDRAILS;
    process.env.LUCY_QUERY_GUARDRAILS = "off";
    expect(queryGuardrailsEnabled()).toBe(false);
    delete process.env.LUCY_QUERY_GUARDRAILS;
    expect(queryGuardrailsEnabled()).toBe(true);
    if (previous !== undefined) process.env.LUCY_QUERY_GUARDRAILS = previous;
  });
});

/**
 * REQ-0173 T01 — normalized per-request grants over canonical
 * (connection, schema, source) keys, indexed candidate sets, and the
 * closed bare-name scope expansion across connections / schemas.
 * B-2 immutable proofs are out of scope: all inputs are strict current reads.
 */
describe("REQ-0173 T01 canonical grants and indexed lookups", () => {
  const grantFor = (
    entries: Array<{ connectionId: string; schema: string; sourceName: string; table: string }>,
    tables: string[] = []
  ): VisibleSourceGrant => buildVisibleSourceGrant({ tables, sources: entries });

  // `daily` exists in conn-a/ads, conn-b/ads and conn-a/ops with the same name.
  const SHARED: AmbiguityCatalog = {
    sources: [
      { connectionId: "conn-a", schema: "ads", sourceName: "daily", columns: [{ name: "region" }], measures: [] },
      { connectionId: "conn-a", schema: "ads", sourceName: "daily_mirror", columns: [{ name: "region" }], measures: [] },
      { connectionId: "conn-b", schema: "ads", sourceName: "daily", columns: [{ name: "region" }], measures: [] },
      { connectionId: "conn-a", schema: "ops", sourceName: "daily", columns: [{ name: "region" }], measures: [] }
    ],
    aliases: [
      { physicalTable: "ads.daily_tbl_b", sourceName: "daily", connectionId: "conn-b", schema: "ads" },
      { physicalTable: "ops.daily_tbl", sourceName: "daily", connectionId: "conn-a", schema: "ops" }
    ],
    aggregatedMeasures: [{ source: "daily", name: "spend" }]
  };
  const GRANT_A = grantFor([{ connectionId: "conn-a", schema: "ads", sourceName: "daily", table: "ads.daily_tbl_a" }]);

  it("builds a normalized grant whose names set preserves every accepted form", () => {
    const grant = buildVisibleSourceGrant({
      tables: ["*"],
      sources: [{ connectionId: "Conn-A", schema: "Ads", sourceName: "daily", table: "ads.daily_tbl" }]
    });
    expect(grant.all).toBe(true);
    expect([...grant.names].sort()).toEqual(["*", "Conn-A.daily", "ads.daily_tbl", "daily"].sort());
    expect(grant.canonical.has("conn-a\0ads\0daily")).toBe(true);
    expect(grant.connectionNames.has("conn-a\0daily")).toBe(true);
    // Structured grants carry no bare-name dimension: that is what prevents
    // a same-named source in another connection or schema from leaking in.
    expect(grant.bareNames.size).toBe(0);
  });

  it("does not resolve an alias that targets a same-named source in another connection", () => {
    const denied = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ads.daily_tbl_b" },
      visibleGrant: GRANT_A,
      catalog: SHARED
    });
    expect(denied.action).toBe("stop");
    if (denied.action !== "stop") return;
    expect(denied.reason).toBe("source_not_found");
    // REQ-0282 §3.5 — zero existence side channel: no requested name, no
    // hidden connection id.
    expect(denied.repair).toContain("无权访问");
    expect(denied.repair).not.toContain("ads.daily_tbl_b");
    expect(denied.repair).not.toContain("conn-b");

    // Grant authorizes conn-b.ads.daily canonically, without carrying the
    // physical table among the accepted name forms, so the alias path decides.
    const grantBForAlias: VisibleSourceGrant = {
      all: false,
      names: new Set(["daily", "conn-b.daily"]),
      canonical: new Set(["conn-b\0ads\0daily"]),
      connectionNames: new Set(["conn-b\0daily"]),
      bareNames: new Set()
    };
    const resolved = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ads.daily_tbl_b" },
      visibleGrant: grantBForAlias,
      catalog: SHARED
    });
    expect(resolved.action).toBe("allow");
    if (resolved.action !== "allow") return;
    expect(resolved.args.sourceName).toBe("daily");
    expect(resolved.args.connectionId).toBe("conn-b");
    expect(resolved.args.schema).toBe("ads");
  });

  it("does not resolve an alias that targets a same-named source in another schema", () => {
    const financeOnly = grantFor([{ connectionId: "conn-a", schema: "finance", sourceName: "daily", table: "finance.daily" }]);
    const denied = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ops.daily_tbl" },
      visibleGrant: financeOnly,
      catalog: SHARED
    });
    expect(denied.action).toBe("stop");
    if (denied.action !== "stop") return;
    expect(denied.reason).toBe("source_not_found");
    expect(denied.repair).toContain("无权访问");
    expect(denied.repair).not.toContain("ops.daily_tbl");

    const opsGranted: VisibleSourceGrant = {
      all: false,
      names: new Set(["daily", "conn-a.daily"]),
      canonical: new Set(["conn-a\0ops\0daily"]),
      connectionNames: new Set(["conn-a\0daily"]),
      bareNames: new Set()
    };
    const resolved = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ops.daily_tbl" },
      visibleGrant: opsGranted,
      catalog: SHARED
    });
    expect(resolved.action).toBe("allow");
  });

  it("keeps name-form acceptance for authorized sources on lucy_read_source", () => {
    for (const sourceName of ["daily", "conn-a.daily"]) {
      const guard = applyLucyCallGuard({
        toolName: "lucy_read_source",
        args: { sourceName },
        visibleGrant: GRANT_A,
        catalog: SHARED
      });
      expect(guard.action).toBe("allow");
    }
    // REQ-0282 — an authorized physical table with no published alias is never
    // forwarded raw (that is the production bug): it resolves to the
    // indistinguishable not-found denial instead.
    const rawPhysical = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "ads.daily_tbl_a" },
      visibleGrant: GRANT_A,
      catalog: SHARED
    });
    expect(rawPhysical.action).toBe("stop");
    if (rawPhysical.action === "stop") expect(rawPhysical.reason).toBe("source_not_found");
  });

  it("filters ambiguity candidates by the current grant, per connection", () => {
    const index = buildCatalogFactIndex(SHARED);
    // Only conn-a/daily authorized: the conn-b fact never surfaces.
    expect(indexedAmbiguousFieldHint({ kind: "column", field: "region", index, grant: GRANT_A })).toBeNull();

    // conn-b/daily + conn-a/daily_mirror authorized: exactly those two surface.
    const mixed = buildVisibleSourceGrant({
      tables: [],
      sources: [
        { connectionId: "conn-b", schema: "ads", sourceName: "daily", table: "ads.daily_tbl_b" },
        { connectionId: "conn-a", schema: "ads", sourceName: "daily_mirror", table: "ads.daily_mirror" }
      ]
    });
    const hint = indexedAmbiguousFieldHint({ kind: "column", field: "region", index, grant: mixed });
    expect(hint).not.toBeNull();
    expect(hint?.candidates.map((candidate) => candidate.name).sort()).toEqual(["daily.region", "daily_mirror.region"]);
    expect(hint?.candidates.find((candidate) => candidate.name === "daily.region")).toMatchObject({
      connectionId: "conn-b",
      schema: "ads"
    });
    expect(hint?.repair).toContain("daily.region");
    expect(hint?.repair).toContain("daily_mirror.region");
  });

  it("produces the same hint for a legacy name set and the equivalent structured grant", () => {
    const legacy = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { dimensions: [{ field: "region" }] },
      readableSourceNames: new Set(["daily", "daily_mirror"]),
      catalog: SHARED
    });
    const structured = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { dimensions: [{ field: "region" }] },
      visibleGrant: buildVisibleSourceGrant({
        tables: [],
        sources: [
          { connectionId: "conn-a", schema: "ads", sourceName: "daily", table: "ads.daily_tbl_a" },
          { connectionId: "conn-a", schema: "ads", sourceName: "daily_mirror", table: "ads.daily_mirror" }
        ]
      }),
      catalog: SHARED
    });
    expect(legacy.action).toBe("stop");
    expect(structured.action).toBe("stop");
    if (legacy.action !== "stop" || structured.action !== "stop") return;
    expect(structured.reason).toBe(legacy.reason);
    expect(structured.repair).toBe(legacy.repair);
  });

  it("keeps schema-less overlay facts visible to their connection grant", () => {
    const overlayMixed: AmbiguityCatalog = {
      sources: [
        { connectionId: "conn-a", sourceName: "oa", columns: [{ name: "f" }], measures: [] },
        { connectionId: "conn-a", schema: "fin", sourceName: "ob", columns: [{ name: "f" }], measures: [] }
      ],
      aliases: [],
      aggregatedMeasures: []
    };
    const bothGrants = buildVisibleSourceGrant({
      tables: [],
      sources: [
        { connectionId: "conn-a", schema: "fin", sourceName: "oa", table: "fin.oa_tbl" },
        { connectionId: "conn-a", schema: "fin", sourceName: "ob", table: "fin.ob_tbl" }
      ]
    });
    const hint = indexedAmbiguousFieldHint({
      kind: "column",
      field: "f",
      index: buildCatalogFactIndex(overlayMixed),
      grant: bothGrants
    });
    expect(hint?.candidates.map((candidate) => candidate.name).sort()).toEqual(["oa.f", "ob.f"]);

    const obOnly = buildVisibleSourceGrant({
      tables: [],
      sources: [{ connectionId: "conn-a", schema: "fin", sourceName: "ob", table: "fin.ob_tbl" }]
    });
    expect(indexedAmbiguousFieldHint({
      kind: "column",
      field: "f",
      index: buildCatalogFactIndex(overlayMixed),
      grant: obOnly
    })).toBeNull();
  });

  it("finds aggregated measures for a qualified source name via the index", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { sourceName: "conn-a.daily", measures: ["sum(spend)"] },
      visibleGrant: GRANT_A,
      catalog: SHARED
    });
    expect(guard.action).toBe("stop");
    if (guard.action !== "stop") return;
    expect(guard.reason).toBe("aggregate_of_aggregate");
  });

  it("never scans non-candidate sources: qualified queries do zero checks, unqualified hit only the candidate set", () => {
    const filler: AmbiguityCandidateInput[] = [];
    for (let index = 0; index < 3_000; index += 1) {
      filler.push({
        connectionId: "conn-x",
        schema: "bulk",
        sourceName: `src_${index}`,
        columns: [{ name: `f_${index}` }],
        measures: []
      });
    }
    const big: AmbiguityCatalog = {
      sources: [
        ...filler,
        { connectionId: "conn-y", schema: "ads", sourceName: "m1", columns: [{ name: "region" }], measures: [] },
        { connectionId: "conn-y", schema: "ads", sourceName: "m2", columns: [{ name: "region" }], measures: [] }
      ],
      aliases: [],
      aggregatedMeasures: []
    };
    const grants = buildVisibleSourceGrant({ tables: ["*"], sources: [] });

    resetAmbiguityScanCounters();
    const qualified = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { sourceName: "m1", measures: ["m1.total"], dimensions: [{ field: "m1.region" }] },
      visibleGrant: grants,
      catalog: big
    });
    expect(qualified.action).toBe("allow");
    expect(readAmbiguityScanCounters()).toMatchObject({ fieldIndexLookups: 0, visibilityChecks: 0 });

    resetAmbiguityScanCounters();
    const hit = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { dimensions: [{ field: "region" }] },
      visibleGrant: grants,
      catalog: big
    });
    expect(hit.action).toBe("stop");
    if (hit.action === "stop") expect(hit.reason).toBe("ambiguous_field");
    expect(readAmbiguityScanCounters()).toMatchObject({ fieldIndexLookups: 1, visibilityChecks: 2 });

    resetAmbiguityScanCounters();
    const miss = applyLucyCallGuard({
      toolName: "lucy_query",
      args: { dimensions: [{ field: "no_such_field" }] },
      visibleGrant: grants,
      catalog: big
    });
    expect(miss.action).toBe("allow");
    expect(readAmbiguityScanCounters()).toMatchObject({ fieldIndexLookups: 1, visibilityChecks: 0 });

    resetAmbiguityScanCounters();
    const limited = buildVisibleSourceGrant({
      tables: [],
      sources: [{ connectionId: "conn-y", schema: "ads", sourceName: "m1", table: "ads.m1" }]
    });
    const aliasMiss = applyLucyCallGuard({
      toolName: "lucy_read_source",
      args: { sourceName: "unpublished_physical_table" },
      visibleGrant: limited,
      catalog: big
    });
    expect(aliasMiss.action).toBe("stop");
    expect(readAmbiguityScanCounters()).toMatchObject({ aliasIndexLookups: 1, visibilityChecks: 0, fieldIndexLookups: 0 });
  });
});
