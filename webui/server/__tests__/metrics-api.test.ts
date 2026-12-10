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
});
