import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerMetricRoutes } from "../metrics.js";
import { invalidateContentPathsCache } from "../paths.js";

describe("metrics API (REQ-0241 SC-01, SC-05, SC-06, SC-07)", () => {
  let tmpRoot: string;
  let origProjectRoot: string | undefined;
  let origContentRoot: string | undefined;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-metrics-api-"));
    origProjectRoot = process.env.KTX_PROJECT_ROOT;
    origContentRoot = process.env.LUCY_CONTENT_ROOT;
    process.env.KTX_PROJECT_ROOT = tmpRoot;
    delete process.env.LUCY_CONTENT_ROOT;
    invalidateContentPathsCache();
    await writeFile(path.join(tmpRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  });

  afterEach(async () => {
    if (origProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = origProjectRoot;
    if (origContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = origContentRoot;
    invalidateContentPathsCache();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  function createTestApp(role: "open" | "owner" | "operator" = "open") {
    const app = Fastify();
    app.addHook("onRequest", async (request) => {
      if (role === "open") {
        request.lucyAdmin = { session: null, admin: null, stateUnavailable: false, authMode: "open" };
      } else {
        request.lucyAdmin = {
          session: null,
          admin: {
            id: role === "owner" ? "admin-1" : "ops-1",
            display_name: role === "owner" ? "Owner" : "Ops",
            role,
            enabled: true,
            password_hash: "",
            created_at: new Date().toISOString()
          },
          stateUnavailable: false,
          authMode: "required"
        };
      }
    });
    registerMetricRoutes(app);
    return app;
  }

  it("supports full CRUD, filtering, and retains empty domain file on delete", async () => {
    const app = createTestApp("open");

    const emptyRes = await app.inject({ method: "GET", url: "/api/metrics" });
    expect(emptyRes.statusCode).toBe(200);
    expect(emptyRes.json().data.items).toEqual([]);
    expect(emptyRes.json().data.counts).toEqual({ total: 0, certified: 0, bound: 0 });

    const createRes = await app.inject({
      method: "POST",
      url: "/api/metrics",
      payload: {
        name: "gmv",
        display_name: "成交总额",
        domain: "ecommerce",
        domain_display_name: "电商交易",
        synonyms: ["GMV", "交易额"],
        description: "已完成支付的订单总额",
        governance: { status: "certified", owner: "张敏" },
        binding: {
          status: "bound",
          connection: "pg_prod",
          source: "public.orders",
          measure_ref: "total_gmv"
        }
      }
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().data.item.id).toBe("ecommerce.gmv");

    // Duplicate -> 409
    const dupRes = await app.inject({
      method: "POST",
      url: "/api/metrics",
      payload: {
        name: "gmv",
        display_name: "重复",
        domain: "ecommerce",
        description: "dup",
        governance: { status: "draft", owner: "张敏" }
      }
    });
    expect(dupRes.statusCode).toBe(409);

    // Filter by query
    const searchRes = await app.inject({
      method: "GET",
      url: "/api/metrics?q=%E4%BA%A4%E6%98%93%E9%A2%9D&status=certified&bindingStatus=bound"
    });
    expect(searchRes.statusCode).toBe(200);
    expect(searchRes.json().data.items).toHaveLength(1);
    expect(searchRes.json().data.counts).toEqual({ total: 1, certified: 1, bound: 1 });

    // GET by id
    const getRes = await app.inject({ method: "GET", url: "/api/metrics/ecommerce.gmv" });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().data.item.display_name).toBe("成交总额");

    // PUT update
    const putRes = await app.inject({
      method: "PUT",
      url: "/api/metrics/ecommerce.gmv",
      payload: {
        name: "gmv",
        display_name: "成交总额（含税）",
        domain: "ecommerce",
        synonyms: ["GMV"],
        description: "更新后的口径说明",
        governance: { status: "certified", owner: "张敏" },
        binding: {
          status: "bound",
          connection: "pg_prod",
          source: "public.orders",
          measure_ref: "total_gmv"
        }
      }
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().data.item.display_name).toBe("成交总额（含税）");

    // DELETE
    const delRes = await app.inject({ method: "DELETE", url: "/api/metrics/ecommerce.gmv" });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().data).toEqual({ deleted: true, id: "ecommerce.gmv" });

    const afterDel = await app.inject({ method: "GET", url: "/api/metrics" });
    expect(afterDel.json().data.items).toEqual([]);
    expect(afterDel.json().data.domains).toEqual([
      { domain: "ecommerce", display_name: "电商交易", count: 0 }
    ]);

    await app.close();
  });

  it("enforces Ops read-only vs Owner read-write (Spec 02 O2 = A)", async () => {
    const opsApp = createTestApp("operator");

    expect((await opsApp.inject({ method: "GET", url: "/api/metrics" })).statusCode).toBe(200);
    expect((await opsApp.inject({ method: "GET", url: "/api/metrics/binding-options" })).statusCode).toBe(200);

    const postRes = await opsApp.inject({
      method: "POST",
      url: "/api/metrics",
      payload: {
        name: "gmv",
        display_name: "成交额",
        domain: "sales",
        description: "desc",
        governance: { status: "draft", owner: "ops" }
      }
    });
    expect(postRes.statusCode).toBe(403);
    expect(postRes.json().error.code).toBe("OWNER_REQUIRED");

    const csvRes = await opsApp.inject({
      method: "POST",
      url: "/api/metrics/import-csv",
      payload: { csv: "指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人\nA,a,sales,,desc,,owner", dryRun: true }
    });
    expect(csvRes.statusCode).toBe(403);

    await opsApp.close();
  });

  it("supports CSV import with UTF-8 BOM, dryRun, certified protection, and 500-row cap", async () => {
    const app = createTestApp("owner");

    // Seed a certified metric
    await app.inject({
      method: "POST",
      url: "/api/metrics",
      payload: {
        name: "gmv",
        display_name: "权威 GMV",
        domain: "sales",
        description: "权威口径",
        governance: { status: "certified", owner: "王总监" }
      }
    });

    const csv =
      "\uFEFF指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人\n" +
      "覆盖尝试,gmv,sales,交易额,不应覆盖,,小张\n" +
      "复购率,repurchase_rate,sales,回购率、二次购买率,周期内复购用户占比,复购用户/总用户,小张\n";

    const dryRes = await app.inject({
      method: "POST",
      url: "/api/metrics/import-csv",
      payload: { csv, dryRun: true, conflictPolicy: "overwrite_draft_only" }
    });
    expect(dryRes.statusCode).toBe(200);
    expect(dryRes.json().data.summary).toEqual({
      total: 2,
      created: 1,
      overwritten: 0,
      skipped: 0,
      protected: 1,
      invalid: 0
    });

    const commitRes = await app.inject({
      method: "POST",
      url: "/api/metrics/import-csv",
      payload: { csv, dryRun: false, conflictPolicy: "overwrite_draft_only" }
    });
    expect(commitRes.statusCode).toBe(200);
    expect(commitRes.json().data.summary.created).toBe(1);

    const listRes = await app.inject({ method: "GET", url: "/api/metrics" });
    const items = listRes.json().data.items;
    expect(items.find((i: { id: string }) => i.id === "sales.gmv").display_name).toBe("权威 GMV");
    const rep = items.find((i: { id: string }) => i.id === "sales.repurchase_rate");
    expect(rep.synonyms).toEqual(["回购率", "二次购买率"]);
    expect(rep.governance.status).toBe("draft");
    expect(rep.binding.status).toBe("unbound");

    // >500 rows -> 413
    const header = "指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人";
    const bigRows = Array.from({ length: 501 }, (_, idx) => `指标${idx},m_${idx},sales,,desc,,owner`);
    const tooManyRes = await app.inject({
      method: "POST",
      url: "/api/metrics/import-csv",
      payload: { csv: [header, ...bigRows].join("\n"), dryRun: true }
    });
    expect(tooManyRes.statusCode).toBe(413);
    expect(tooManyRes.json().error.code).toBe("METRIC_CSV_TOO_MANY_ROWS");

    await app.close();
  });

  it("reads semantic-layer binding options read-only without mutating files", async () => {
    const schemaDir = path.join(tmpRoot, "config", "semantic-layer", "pg_prod", "_schema");
    await mkdir(schemaDir, { recursive: true });
    await writeFile(
      path.join(schemaDir, "public.yaml"),
      [
        "tables:",
        "  orders:",
        "    table: public.orders",
        "    columns:",
        "      - name: order_date",
        "        type: time",
        "      - name: region",
        "        type: string",
        "      - name: amount",
        "        type: number"
      ].join("\n"),
      "utf8"
    );
    await writeFile(
      path.join(tmpRoot, "config", "semantic-layer", "pg_prod", "orders.yaml"),
      [
        "measures:",
        "  - name: total_gmv",
        "    expr: SUM(amount)",
        "    description: 总成交额",
        "segments:",
        "  - name: paid_orders",
        "    expr: status = 'paid'",
        "    description: 已支付订单"
      ].join("\n"),
      "utf8"
    );

    const app = createTestApp("open");
    const res = await app.inject({ method: "GET", url: "/api/metrics/binding-options" });
    expect(res.statusCode).toBe(200);
    const body = res.json().data;
    expect(body.degraded).toBe(false);
    expect(body.connections).toHaveLength(1);
    expect(body.connections[0].connection).toBe("pg_prod");
    expect(body.connections[0].sources[0]).toEqual({
      source: "public.orders",
      schema: "public",
      table: "orders",
      measures: [{ name: "total_gmv", expr: "SUM(amount)", description: "总成交额" }],
      dimensions: ["order_date", "region", "amount"],
      timeDimensions: ["order_date"],
      segments: [{ name: "paid_orders", description: "已支付订单" }]
    });

    await app.close();
  });

  function importRow(name: string, overrides: Record<string, unknown> = {}) {
    return { display_name: `指标 ${name}`, name, domain: "sales", synonyms: "同义词一；同义词二",
      description: "合法业务口径", business_formula: "=SUM(amount)", owner: "治理人员", ...overrides };
  }

  it("SC-13/14: retains source positions, blocks all writes on row errors by default, and requires explicit fresh partial import", async () => {
    const app = createTestApp("owner");
    const rows = [importRow("valid"), importRow("bad", { domain: "", source: {
      sheet: "旧字典", row: 19, columns: { domain: { column: 3, address: "C19" } }
    } })];
    const preview = (await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows, dryRun: true } })).json().data;
    expect(preview.blocked).toBe(true);
    expect(preview.summary).toMatchObject({ created: 1, invalid: 1 });
    expect(preview.rowErrors).toContainEqual(expect.objectContaining({ sheet: "旧字典", row: 19, column: 3, address: "C19", field: "domain" }));
    expect((await app.inject({ method: "GET", url: "/api/metrics" })).json().data.items).toEqual([]);
    const commit = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows, dryRun: false, previewToken: preview.previewToken } });
    expect(commit.statusCode).toBe(400);
    expect(commit.json().error.code).toBe("METRIC_IMPORT_ROWS_INVALID");
    expect((await app.inject({ method: "GET", url: "/api/metrics" })).json().data.items).toEqual([]);
    const changedPolicy = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows, dryRun: false, allowPartial: true, previewToken: preview.previewToken } });
    expect(changedPolicy.statusCode).toBe(409);
    const partialPreview = (await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows, dryRun: true, allowPartial: true } })).json().data;
    expect(partialPreview.blocked).toBe(false);
    const partialCommit = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows, dryRun: false, allowPartial: true, previewToken: partialPreview.previewToken } });
    expect(partialCommit.statusCode).toBe(200);
    expect(partialCommit.json().data.summary).toMatchObject({ created: 1, invalid: 1 });
    const saved = (await app.inject({ method: "GET", url: "/api/metrics" })).json().data.items;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ id: "sales.valid", governance: { status: "draft" }, binding: { status: "unbound" }, business_formula: "=SUM(amount)" });
    await app.close();
  });

  it("SC-13: rejects injected fields and non-text cells, and marks every duplicate row invalid", async () => {
    const app = createTestApp("owner");
    const rows = [importRow("one", { governance: { status: "certified" }, binding: { status: "bound" } }),
      importRow("two", { owner: 123 }), importRow("duplicate"), importRow("duplicate"), importRow("valid")];
    const preview = (await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows, dryRun: true, allowPartial: true } })).json().data;
    expect(preview.summary).toMatchObject({ invalid: 4, created: 1 });
    expect(preview.rowErrors).toContainEqual(expect.objectContaining({ code: "METRIC_IMPORT_CELL_TYPE", field: "owner" }));
    expect(preview.rowErrors.filter((issue: { code: string }) => issue.code === "METRIC_ID_DUPLICATE")).toHaveLength(2);
    const commit = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows, dryRun: false, allowPartial: true, previewToken: preview.previewToken } });
    expect(commit.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/metrics" })).json().data.items.map((item: { id: string }) => item.id)).toEqual(["sales.valid"]);
    await app.close();
  });

  it("SC-13: invalidates old previews on concurrent certification and keeps certified/deprecated skips separate from row errors", async () => {
    const app = createTestApp("owner");
    const seed = async (name: string, status: string) => app.inject({ method: "POST", url: "/api/metrics", payload: {
      name, display_name: name, domain: "sales", description: "现有口径", governance: { owner: "原维护人", status }
    } });
    await seed("draft", "draft");
    await seed("retired", "deprecated");
    const rows = [importRow("draft"), importRow("retired"), importRow("new_metric")];
    const payload = { rows, conflictPolicy: "overwrite_draft_only" };
    const oldPreview = (await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, dryRun: true } })).json().data;
    expect(oldPreview.summary).toMatchObject({ created: 1, overwritten: 1, protected: 1, invalid: 0 });
    await app.inject({ method: "PUT", url: "/api/metrics/sales.draft", payload: {
      name: "draft", display_name: "已认证权威口径", domain: "sales", description: "不得覆盖", governance: { owner: "审核人", status: "certified" }
    } });
    const stale = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, dryRun: false, previewToken: oldPreview.previewToken } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("METRIC_IMPORT_PREVIEW_STALE");
    expect((await app.inject({ method: "GET", url: "/api/metrics/sales.new_metric" })).statusCode).toBe(404);
    const fresh = (await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, dryRun: true } })).json().data;
    expect(fresh.rowErrors).toEqual([]);
    expect(fresh.blocked).toBe(false);
    expect(fresh.summary.protected).toBe(2);
    const committed = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, dryRun: false, previewToken: fresh.previewToken } });
    expect(committed.statusCode).toBe(200);
    expect(committed.json().data.summary).toMatchObject({ created: 1, protected: 2, invalid: 0 });
    expect((await app.inject({ method: "GET", url: "/api/metrics/sales.draft" })).json().data.item.display_name).toBe("已认证权威口径");
    await app.close();
  });

  it("SC-13: binds preflight to content, context and conflict policy, and requires a preview for normalized commits", async () => {
    const app = createTestApp("owner");
    const payload = { rows: [importRow("a")], contextFingerprint: "file-sheet-map-one", conflictPolicy: "skip" };
    const preview = (await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, dryRun: true } })).json().data;
    for (const change of [{ contextFingerprint: "different-file-map" }, { conflictPolicy: "overwrite_draft_only" }, { rows: [importRow("b")] }]) {
      const response = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, ...change, dryRun: false, previewToken: preview.previewToken } });
      expect(response.statusCode).toBe(409);
    }
    const withoutPreview = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows: payload.rows, dryRun: false } });
    expect(withoutPreview.statusCode).toBe(409);
    expect((await app.inject({ method: "GET", url: "/api/metrics" })).json().data.items).toEqual([]);
    await app.close();
  });

  it("SC-13: detects an edited draft even when the final action would still be overwrite", async () => {
    const app = createTestApp("owner");
    const existing = { name: "draft", display_name: "旧草稿", domain: "sales", description: "原口径", governance: { owner: "治理方", status: "draft" } };
    await app.inject({ method: "POST", url: "/api/metrics", payload: existing });
    const payload = { rows: [importRow("draft")], conflictPolicy: "overwrite_draft_only" };
    const preview = (await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, dryRun: true } })).json().data;
    await app.inject({ method: "PUT", url: "/api/metrics/sales.draft", payload: { ...existing, description: "另一个管理员刚修改的口径" } });
    const stale = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { ...payload, dryRun: false, previewToken: preview.previewToken } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.detail.report.results[0].action).toBe("overwrite");
    expect((await app.inject({ method: "GET", url: "/api/metrics/sales.draft" })).json().data.item.description).toBe("另一个管理员刚修改的口径");
    await app.close();
  });

  it("SC-14: keeps CSV physical record positions, rejects duplicate mappings and enforces JSON cap with a stable envelope", async () => {
    const app = createTestApp("owner");
    const header = "指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人";
    const blankSource = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { csv: `${header}\n,,,,,,\n坏域,bad,财务,,口径,,治理方`, dryRun: true } });
    expect(blankSource.json().data.rowErrors[0]).toMatchObject({ row: 3, address: "C3", field: "domain" });
    const duplicateHeader = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { csv: `${header},domain\n指标,a,sales,,口径,,负责人,sales`, dryRun: true } });
    expect(duplicateHeader.statusCode).toBe(400);
    const excessiveBlankRows = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { csv: `${header}\n${"\n".repeat(10000)}`, dryRun: true } });
    expect(excessiveBlankRows.statusCode).toBe(413);
    const tooLarge = await app.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows: [importRow("huge", { description: "x".repeat(2 * 1024 * 1024) })], dryRun: true } });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.json()).toMatchObject({ ok: false, error: { code: "METRIC_IMPORT_LIMIT_EXCEEDED", detail: { limitKind: "jsonBytes" } } });
    const malformed = await app.inject({ method: "POST", url: "/api/metrics/import-csv", headers: { "content-type": "application/json" }, payload: "{" });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toMatchObject({ ok: false, error: { code: "METRIC_SCHEMA_INVALID" } });
    const denied = createTestApp("operator");
    const unauthorisedLarge = await denied.inject({ method: "POST", url: "/api/metrics/import-csv", payload: { rows: [importRow("huge", { description: "x".repeat(2 * 1024 * 1024) })] } });
    expect(unauthorisedLarge.statusCode).toBe(403);
    await denied.close();
    await app.close();
  });

  it("REQ-0253: excludes internal telemetry connections from binding options and validates optional metric context", async () => {
    const makeConn = async (connId: string, schema: string, table: string) => {
      const dir = path.join(tmpRoot, "config", "semantic-layer", connId, "_schema");
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, `${schema}.yaml`),
        [
          "tables:",
          `  ${table}:`,
          "    columns:",
          "      - name: created_at",
          "        type: time",
          "      - name: amount",
          "        type: number"
        ].join("\n"),
        "utf8"
      );
    };
    await makeConn("pg_prod", "public", "orders");
    await makeConn("lucy-ops", "public", "ops_calls");
    await makeConn("platform-telemetry", "public", "telemetry_events");

    const app = createTestApp("open");

    // Legacy callers that omit every parameter still work.
    const legacy = await app.inject({ method: "GET", url: "/api/metrics/binding-options" });
    expect(legacy.statusCode).toBe(200);
    expect(legacy.json().data.connections.map((c: { connection: string }) => c.connection)).toEqual(["pg_prod"]);

    // Valid metric context is accepted.
    const validContext = await app.inject({
      method: "GET",
      url: "/api/metrics/binding-options?metricId=sales.gmv&targetDomain=sales&targetName=gmv"
    });
    expect(validContext.statusCode).toBe(200);
    expect(validContext.json().data.connections.map((c: { connection: string }) => c.connection)).toEqual(["pg_prod"]);

    // Traversal / separator / percent / control characters are rejected with 400.
    for (const url of [
      "/api/metrics/binding-options?metricId=..%2Fevil",
      "/api/metrics/binding-options?metricId=../evil",
      "/api/metrics/binding-options?targetDomain=sales%2F..",
      "/api/metrics/binding-options?targetDomain=a%5Cb",
      "/api/metrics/binding-options?targetName=bad%25name",
      "/api/metrics/binding-options?targetName=has..dots",
      "/api/metrics/binding-options?targetDomain=sales%00x"
    ]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(400);
      expect(res.json().ok).toBe(false);
    }
    // Structurally invalid (but traversal-free) identifiers are also 400.
    for (const url of [
      "/api/metrics/binding-options?metricId=not-a-metric-id",
      "/api/metrics/binding-options?targetDomain=BadDomain",
      "/api/metrics/binding-options?targetName=BadName"
    ]) {
      expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(400);
    }
    await app.close();
  });
});
