import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bulkUpsertDraftMetrics,
  createMetric,
  deleteMetric,
  getMetricById,
  loadMetricCatalog,
  METRIC_CATALOG_GENERATION_REL,
  MetricStoreError,
  metricDomainLockPath,
  readMetricCatalogGeneration,
  updateMetric,
  withMetricDomainLock
} from "../metric-store.js";

const importWriteFault = vi.hoisted(() => ({ domain: "" }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, rename: async (from: string, to: string) => {
    if (importWriteFault.domain && to.endsWith(`/${importWriteFault.domain}.yaml`)) {
      throw Object.assign(new Error("injected disk failure"), { code: "EIO" });
    }
    return actual.rename(from, to);
  } };
});

describe("metric-store (REQ-0240 SC-01..SC-08)", () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-metric-store-"));
  });

  afterEach(async () => {
    importWriteFault.domain = "";
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it("SC-01: returns empty catalog with zero errors when metrics/ directory does not exist", async () => {
    const result = await loadMetricCatalog(tmpRoot);
    expect(result).toEqual({ domains: [], metrics: [], errors: [] });
  });

  it("SC-02/SC-03: creates, sorts deterministically, updates, moves cross-domain, and retains empty domain file on delete", async () => {
    await createMetric(
      tmpRoot,
      {
        name: "order_count",
        display_name: "订单数",
        domain: "ecommerce",
        description: "支付成功的订单总数",
        governance: { status: "draft", owner: "张敏" }
      },
      { domainDisplayName: "电商交易", actor: "admin" }
    );

    await createMetric(
      tmpRoot,
      {
        name: "aov",
        display_name: "客单价",
        domain: "ecommerce",
        description: "GMV 除以支付订单数",
        governance: { status: "certified", owner: "张敏" },
        binding: {
          status: "bound",
          connection: "pg_main",
          source: "public.orders",
          measure_ref: "avg_order_value"
        }
      },
      { actor: "admin" }
    );

    // Verify deterministic YAML format: top-level key order & ascending name sort & no aliases
    const rawYaml = await readFile(path.join(tmpRoot, "config", "metrics", "ecommerce.yaml"), "utf8");
    const lines = rawYaml.split("\n");
    expect(lines[0]).toBe('schema_version: "1.0"');
    expect(lines[1]).toBe("domain: ecommerce");
    expect(lines[2]).toBe("display_name: 电商交易");
    expect(lines[3]).toBe("metrics:");
    expect(rawYaml.indexOf("name: aov")).toBeLessThan(rawYaml.indexOf("name: order_count"));
    expect(rawYaml).not.toMatch(/[&*][a-zA-Z0-9_]+/);

    // Cross-domain move: ecommerce.order_count -> finance.order_count
    const moved = await updateMetric(
      tmpRoot,
      "ecommerce.order_count",
      {
        name: "order_count",
        display_name: "财务确认订单数",
        domain: "finance",
        description: "财务确认入账的订单数",
        governance: { status: "draft", owner: "李华" }
      },
      { domainDisplayName: "财务核算", actor: "admin" }
    );
    expect(moved.id).toBe("finance.order_count");
    expect(await getMetricById(tmpRoot, "ecommerce.order_count")).toBeNull();
    expect((await getMetricById(tmpRoot, "finance.order_count"))?.display_name).toBe("财务确认订单数");

    // Delete last metric in finance domain -> retains empty finance.yaml with display_name preserved
    await deleteMetric(tmpRoot, "finance.order_count");
    const financeRaw = await readFile(path.join(tmpRoot, "config", "metrics", "finance.yaml"), "utf8");
    expect(financeRaw).toContain("display_name: 财务核算");
    expect(financeRaw).toContain("metrics: []");

    const catalog = await loadMetricCatalog(tmpRoot);
    expect(catalog.domains).toEqual([
      { domain: "ecommerce", display_name: "电商交易", count: 1 },
      { domain: "finance", display_name: "财务核算", count: 0 }
    ]);
    expect(catalog.metrics.map((m) => m.id)).toEqual(["ecommerce.aov"]);
  });

  it("SC-04/SC-05: rejects path traversal, symlinks, YAML aliases, domain mismatch, and id mismatch", async () => {
    const metricsDir = path.join(tmpRoot, "config", "metrics");
    await mkdir(metricsDir, { recursive: true });

    // Path traversal on create
    await expect(
      createMetric(tmpRoot, {
        name: "gmv",
        display_name: "GMV",
        domain: "../escape",
        description: "desc",
        governance: { status: "draft", owner: "a" }
      })
    ).rejects.toThrow(MetricStoreError);

    // Symlink file inside metrics/
    const outsideFile = path.join(tmpRoot, "outside.yaml");
    await writeFile(outsideFile, 'schema_version: "1.0"\ndomain: evil\ndisplay_name: Evil\nmetrics: []\n');
    await symlink(outsideFile, path.join(metricsDir, "evil.yaml"));

    // YAML alias file
    await writeFile(
      path.join(metricsDir, "alias_domain.yaml"),
      [
        'schema_version: "1.0"',
        "domain: alias_domain",
        "display_name: Alias",
        "metrics:",
        "  - &m1",
        "    id: alias_domain.m1",
        "    name: m1",
        "    display_name: M1",
        "    domain: alias_domain",
        "    description: d1",
        "    governance:",
        "      status: draft",
        "      owner: a",
        "  - *m1"
      ].join("\n")
    );

    // Domain mismatch file
    await writeFile(
      path.join(metricsDir, "wrong_name.yaml"),
      'schema_version: "1.0"\ndomain: other_domain\ndisplay_name: Other\nmetrics: []\n'
    );

    // ID mismatch file
    await writeFile(
      path.join(metricsDir, "bad_id.yaml"),
      [
        'schema_version: "1.0"',
        "domain: bad_id",
        "display_name: Bad ID",
        "metrics:",
        "  - id: bad_id.wrong",
        "    name: actual",
        "    display_name: Actual",
        "    domain: bad_id",
        "    description: desc",
        "    governance:",
        "      status: draft",
        "      owner: a"
      ].join("\n")
    );

    const catalog = await loadMetricCatalog(tmpRoot);
    const byFile = new Map(catalog.errors.map((e) => [e.file, e.code]));
    expect(byFile.get("evil.yaml")).toBe("METRIC_SYMLINK_REJECTED");
    expect(byFile.get("alias_domain.yaml")).toBe("METRIC_YAML_ALIAS_FORBIDDEN");
    expect(byFile.get("wrong_name.yaml")).toBe("METRIC_DOMAIN_MISMATCH");
    expect(byFile.get("bad_id.yaml")).toBe("METRIC_ID_MISMATCH");
  });

  it("SC-06: bulkUpsertDraftMetrics protects certified metrics and respects dryRun & conflictPolicy", async () => {
    await createMetric(tmpRoot, {
      name: "gmv",
      display_name: "已认证 GMV",
      domain: "sales",
      description: "权威口径",
      governance: { status: "certified", owner: "王总监" }
    });
    await createMetric(tmpRoot, {
      name: "refund_rate",
      display_name: "退款率草稿",
      domain: "sales",
      description: "旧草稿",
      governance: { status: "draft", owner: "小李" }
    });

    const rows = [
      {
        row: 2,
        input: {
          name: "gmv",
          display_name: "尝试覆盖 GMV",
          domain: "sales",
          description: "不应覆盖",
          governance: { status: "draft" as const, owner: "导入者" }
        }
      },
      {
        row: 3,
        input: {
          name: "refund_rate",
          display_name: "退款率新版",
          domain: "sales",
          description: "新草稿口径",
          governance: { status: "draft" as const, owner: "导入者" }
        }
      },
      {
        row: 4,
        input: {
          name: "new_users",
          display_name: "新增用户数",
          domain: "growth",
          description: "首次注册用户数",
          governance: { status: "draft" as const, owner: "导入者" }
        }
      }
    ];

    // dryRun does not write
    const preview = await bulkUpsertDraftMetrics(tmpRoot, rows, {
      dryRun: true,
      conflictPolicy: "overwrite_draft_only",
      actor: "admin"
    });
    expect(preview.summary).toEqual({
      total: 3,
      created: 1,
      overwritten: 1,
      skipped: 0,
      protected: 1,
      invalid: 0
    });
    expect(await getMetricById(tmpRoot, "growth.new_users")).toBeNull();

    // Commit write
    const committed = await bulkUpsertDraftMetrics(tmpRoot, rows, {
      dryRun: false,
      conflictPolicy: "overwrite_draft_only",
      actor: "admin"
    });
    expect(committed.summary.created).toBe(1);
    expect(committed.summary.overwritten).toBe(1);
    expect(committed.summary.protected).toBe(1);

    // Certified metric untouched, draft updated, new metric created
    expect((await getMetricById(tmpRoot, "sales.gmv"))?.display_name).toBe("已认证 GMV");
    expect((await getMetricById(tmpRoot, "sales.refund_rate"))?.display_name).toBe("退款率新版");
    expect((await getMetricById(tmpRoot, "growth.new_users"))?.display_name).toBe("新增用户数");
  });

  it("SC-15: reports actually written, failed and pending ids when a later domain cannot be saved", async () => {
    const rows = ["alpha", "beta", "gamma"].map((domain, index) => ({ row: index + 2, input: {
      name: "metric", display_name: domain, domain, description: "合法口径", governance: { owner: "治理方", status: "draft" as const }
    } }));
    const preview = await bulkUpsertDraftMetrics(tmpRoot, rows, { dryRun: true, conflictPolicy: "skip" });
    importWriteFault.domain = "beta";
    const error = await bulkUpsertDraftMetrics(tmpRoot, rows, {
      dryRun: false, conflictPolicy: "skip", previewToken: preview.previewToken
    }).then(() => null, (failure: unknown) => failure);
    expect(error).toBeInstanceOf(MetricStoreError);
    expect(error).toMatchObject({ code: "METRIC_IMPORT_WRITE_FAILED", statusCode: 500, detail: { report: {
      dryRun: false, summary: { created: 1, overwritten: 0 }, receipt: {
        writtenIds: ["alpha.metric"], failedIds: ["beta.metric"], pendingIds: ["gamma.metric"], failedDomain: "beta"
      }
    } } });
    expect((await getMetricById(tmpRoot, "alpha.metric"))?.id).toBe("alpha.metric");
    expect(await getMetricById(tmpRoot, "beta.metric")).toBeNull();
    expect(await getMetricById(tmpRoot, "gamma.metric")).toBeNull();
    importWriteFault.domain = "";
    const recovery = await bulkUpsertDraftMetrics(tmpRoot, rows, { dryRun: true, conflictPolicy: "skip" });
    expect(recovery.summary).toMatchObject({ created: 2, skipped: 1 });
    const recovered = await bulkUpsertDraftMetrics(tmpRoot, rows, { dryRun: false, conflictPolicy: "skip", previewToken: recovery.previewToken });
    expect(recovered.summary).toMatchObject({ created: 2, skipped: 1 });
    expect((await loadMetricCatalog(tmpRoot)).metrics).toHaveLength(3);
  });

  it("SC-01: loads legacy numeric version + inherited domain + nullable governance, then writes canonical version and full fields", async () => {
    const metricsDir = path.join(tmpRoot, "config", "metrics");
    await mkdir(metricsDir, { recursive: true });
    await writeFile(
      path.join(metricsDir, "sales.yaml"),
      [
        "schema_version: 1",
        "domain: sales",
        "display_name: 销售指标",
        "metrics:",
        "  - name: profit_margin",
        "    display_name: 利润率",
        "    description: 利润总额占销售总额的比例",
        "    metric_type: ratio",
        "    datatype: Decimal",
        "    format:",
        "      type: percentage",
        "      decimal_places: 2",
        "      unit: \"%\"",
        "    governance:",
        "      status: certified",
        "      owner: 财务分析组",
        "      deprecated_reason: null",
        "      replaced_by: null",
        "      updated_at: \"2026-12-11\""
      ].join("\n")
    );

    const loaded = await getMetricById(tmpRoot, "sales.profit_margin");
    expect(loaded).toMatchObject({
      id: "sales.profit_margin",
      domain: "sales",
      metric_type: "ratio",
      datatype: "Decimal",
      format: { type: "percentage", decimal_places: 2, unit: "%" },
      governance: { status: "certified", owner: "财务分析组", updated_at: "2026-12-11" }
    });

    await updateMetric(tmpRoot, "sales.profit_margin", {
      name: "profit_margin",
      display_name: "利润率",
      domain: "sales",
      description: "利润总额占销售总额的比例",
      metric_type: "ratio",
      datatype: "Decimal",
      format: { type: "percentage", decimal_places: 2, unit: "%" },
      governance: { status: "certified", owner: "财务分析组", updated_at: "2026-12-11" }
    });

    const raw = await readFile(path.join(metricsDir, "sales.yaml"), "utf8");
    expect(raw).toContain('schema_version: "1.0"');
    expect(raw).toContain("metric_type: ratio");
    expect(raw).toContain("datatype: Decimal");
    expect(raw).toContain("type: percentage");
  });

  it("SC-01: server owns governance.updated_at and canonical item order omits runtime-only fields", async () => {
    await createMetric(tmpRoot, {
      name: "profit_margin",
      display_name: "利润率",
      domain: "sales",
      description: "利润总额占销售总额的比例",
      synonyms: ["毛利率"],
      business_formula: "SUM(profit)/SUM(sales)",
      metric_type: "ratio",
      datatype: "Decimal",
      format: { type: "percentage", decimal_places: 2, unit: "%" },
      governance: { status: "certified", owner: "财务分析组", updated_at: "2020-01-01" },
      binding: { status: "unbound" }
    });

    const loaded = await getMetricById(tmpRoot, "sales.profit_margin");
    expect(loaded?.governance.updated_at).not.toBe("2020-01-01");

    const raw = await readFile(path.join(tmpRoot, "config", "metrics", "sales.yaml"), "utf8");
    const lines = raw.split("\n");
    const order = [
      "id: sales.profit_margin",
      "name: profit_margin",
      "display_name: 利润率",
      "synonyms:",
      "description:",
      "business_formula:",
      "metric_type: ratio",
      "datatype: Decimal",
      "format:",
      "governance:",
      "binding:"
    ].map((marker) =>
      lines.findIndex((line) => line.trim().replace(/^-\s*/, "").startsWith(marker))
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order.every((index, position) => position === 0 || index > order[position - 1]!)).toBe(true);
    expect(raw).not.toContain("updated_by");
    expect(raw).not.toContain("\n    domain: sales");
  });

  it("SC-06: restores both domain files and removes the journal when the second rename fails", async () => {
    await createMetric(tmpRoot, {
      name: "order_count",
      display_name: "订单数",
      domain: "ecommerce",
      description: "订单数",
      governance: { status: "draft", owner: "张敏" }
    });
    await createMetric(tmpRoot, {
      name: "existing",
      display_name: "既有指标",
      domain: "finance",
      description: "既有指标",
      governance: { status: "draft", owner: "李华" }
    });

    const metricsDir = path.join(tmpRoot, "config", "metrics");
    const sourceBefore = await readFile(path.join(metricsDir, "ecommerce.yaml"), "utf8");
    const destBefore = await readFile(path.join(metricsDir, "finance.yaml"), "utf8");

    // First rename (finance) succeeds; the second rename (source ecommerce) fails.
    importWriteFault.domain = "ecommerce";
    const error = await updateMetric(
      tmpRoot,
      "ecommerce.order_count",
      {
        name: "order_count",
        display_name: "财务订单数",
        domain: "finance",
        description: "财务订单数",
        governance: { status: "draft", owner: "李华" }
      }
    ).then(() => null, (failure: unknown) => failure);

    expect(error).toBeInstanceOf(MetricStoreError);
    expect(error).toMatchObject({ code: "METRIC_IMPORT_WRITE_FAILED", statusCode: 500 });
    expect(await readFile(path.join(metricsDir, "ecommerce.yaml"), "utf8")).toBe(sourceBefore);
    expect(await readFile(path.join(metricsDir, "finance.yaml"), "utf8")).toBe(destBefore);
    expect(await getMetricById(tmpRoot, "ecommerce.order_count")).not.toBeNull();
    expect(await getMetricById(tmpRoot, "finance.order_count")).toBeNull();
    expect((await readdir(metricsDir)).filter((name) => name.startsWith(".metric-move-"))).toEqual([]);
  });

  it("SC-06: a committed journal is cleaned without rolling back a successful move", async () => {
    await createMetric(tmpRoot, {
      name: "order_count",
      display_name: "订单数",
      domain: "ecommerce",
      description: "订单数",
      governance: { status: "draft", owner: "张敏" }
    });
    const metricsDir = path.join(tmpRoot, "config", "metrics");
    const beforeSource = await readFile(path.join(metricsDir, "ecommerce.yaml"), "utf8");

    await updateMetric(
      tmpRoot,
      "ecommerce.order_count",
      {
        name: "order_count",
        display_name: "财务订单数",
        domain: "finance",
        description: "财务订单数",
        governance: { status: "draft", owner: "李华" }
      }
    );

    const staleJournal = path.join(metricsDir, ".metric-move-stale-committed.json");
    await writeFile(staleJournal, JSON.stringify({
      version: 1,
      id: "stale-committed",
      createdAt: new Date().toISOString(),
      status: "committed",
      snapshots: [{
        domain: "ecommerce",
        existed: true,
        bytesBase64: Buffer.from(beforeSource).toString("base64")
      }]
    }));

    await loadMetricCatalog(tmpRoot);
    expect(await getMetricById(tmpRoot, "ecommerce.order_count")).toBeNull();
    expect(await getMetricById(tmpRoot, "finance.order_count")).not.toBeNull();
    expect((await readdir(metricsDir)).filter((name) => name.startsWith(".metric-move-"))).toEqual([]);
  });

  it("SC-06: runtime legacy journal without status is recovered before the next read", async () => {
    await createMetric(tmpRoot, {
      name: "order_count",
      display_name: "订单数",
      domain: "ecommerce",
      description: "订单数",
      governance: { status: "draft", owner: "张敏" }
    });
    await createMetric(tmpRoot, {
      name: "existing",
      display_name: "既有指标",
      domain: "finance",
      description: "既有指标",
      governance: { status: "draft", owner: "李华" }
    });

    const metricsDir = path.join(tmpRoot, "config", "metrics");
    const sourceBefore = await readFile(path.join(metricsDir, "ecommerce.yaml"), "utf8");
    const destBefore = await readFile(path.join(metricsDir, "finance.yaml"), "utf8");
    const journalPath = path.join(metricsDir, ".metric-move-runtime-legacy.json");
    await writeFile(journalPath, JSON.stringify({
      version: 1,
      id: "runtime-legacy",
      createdAt: new Date().toISOString(),
      snapshots: [
        { domain: "ecommerce", existed: true, bytesBase64: Buffer.from(sourceBefore).toString("base64") },
        { domain: "finance", existed: true, bytesBase64: Buffer.from(destBefore).toString("base64") }
      ]
    }));

    // Simulate a crashed move: source lost its metric, destination was untouched.
    await writeFile(path.join(metricsDir, "ecommerce.yaml"), [
      'schema_version: "1.0"',
      "domain: ecommerce",
      "display_name: 电商交易",
      "metrics: []"
    ].join("\n"));

    expect(await getMetricById(tmpRoot, "ecommerce.order_count")).not.toBeNull();
    expect(await readFile(path.join(metricsDir, "ecommerce.yaml"), "utf8")).toBe(sourceBefore);
    expect(await readFile(path.join(metricsDir, "finance.yaml"), "utf8")).toBe(destBefore);
    expect((await readdir(metricsDir)).filter((name) => name.startsWith(".metric-move-"))).toEqual([]);
  });

  it("REQ-0253: atomically increments and persists the cross-process catalog generation across all mutations", async () => {
    const generationPath = path.join(tmpRoot, METRIC_CATALOG_GENERATION_REL);
    expect((await readMetricCatalogGeneration(tmpRoot)).generation).toBe(0);

    await createMetric(tmpRoot, {
      name: "order_count",
      display_name: "订单数",
      domain: "ecommerce",
      description: "订单数",
      governance: { status: "draft", owner: "张敏" }
    });
    const afterCreate = await readMetricCatalogGeneration(tmpRoot);
    expect(afterCreate.generation).toBe(1);
    expect(Date.parse(afterCreate.committedAt!)).toBeGreaterThan(0);
    expect(afterCreate.lastOperationId).toContain("metric-create:ecommerce.order_count");

    await updateMetric(tmpRoot, "ecommerce.order_count", {
      name: "order_count",
      display_name: "订单数（更新）",
      domain: "ecommerce",
      description: "订单数",
      governance: { status: "draft", owner: "张敏" }
    });
    expect((await readMetricCatalogGeneration(tmpRoot)).generation).toBe(2);

    await updateMetric(tmpRoot, "ecommerce.order_count", {
      name: "order_count",
      display_name: "财务订单数",
      domain: "finance",
      description: "财务订单数",
      governance: { status: "draft", owner: "李华" }
    });
    expect((await readMetricCatalogGeneration(tmpRoot)).generation).toBe(3);

    const preview = await bulkUpsertDraftMetrics(tmpRoot, [{
      row: 2,
      input: {
        name: "new_users",
        display_name: "新增用户",
        domain: "growth",
        description: "新增用户数",
        governance: { status: "draft", owner: "治理方" }
      }
    }], { dryRun: true, conflictPolicy: "skip" });
    await bulkUpsertDraftMetrics(tmpRoot, [{
      row: 2,
      input: {
        name: "new_users",
        display_name: "新增用户",
        domain: "growth",
        description: "新增用户数",
        governance: { status: "draft", owner: "治理方" }
      }
    }], { dryRun: false, conflictPolicy: "skip", previewToken: preview.previewToken });
    expect((await readMetricCatalogGeneration(tmpRoot)).generation).toBe(4);

    await deleteMetric(tmpRoot, "finance.order_count");
    const afterDelete = await readMetricCatalogGeneration(tmpRoot);
    expect(afterDelete.generation).toBe(5);
    expect(afterDelete.lastOperationId).toContain("metric-delete:finance.order_count");

    // Persisted snapshot is a private 0600 file and survives a fresh read (restart).
    expect((await stat(generationPath)).mode & 0o777).toBe(0o600);
    const raw = JSON.parse(await readFile(generationPath, "utf8")) as { generation: number; committedAt: string };
    expect(raw.generation).toBe(5);
    expect(raw.committedAt).toBe(afterDelete.committedAt);
    // No temporary files are left behind by the atomic write.
    const leftovers = (await readdir(path.dirname(generationPath))).filter((name) =>
      name.includes(".tmp.")
    );
    expect(leftovers).toEqual([]);
  });

  it("REQ-0253: cross-process domain locks serialize writers and reclaim stale or dead-owner locks", async () => {
    const domain = "sales";
    const lockPath = metricDomainLockPath(tmpRoot, domain);

    // 1) In-process serialization: two concurrent critical sections never overlap.
    let active = 0;
    let maxActive = 0;
    await Promise.all([1, 2].map(() =>
      withMetricDomainLock(domain, async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 40));
        active -= 1;
      }, { projectRoot: tmpRoot })
    ));
    expect(maxActive).toBe(1);
    expect((await readdir(path.join(tmpRoot, ".ktx-ui", "locks"))).filter((name) => name.endsWith(".lock"))).toEqual([]);

    // 2) A provably live foreign process holds the lock: bounded wait reports busy.
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    try {
      await mkdir(path.dirname(lockPath), { recursive: true, mode: 0o700 });
      await writeFile(lockPath, JSON.stringify({
        kind: "metric-domain",
        scope: domain,
        pid: child.pid,
        token: "live-holder",
        acquiredAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString()
      }), { mode: 0o600 });
      const busy = await withMetricDomainLock(domain, async () => "unexpected", {
        projectRoot: tmpRoot,
        waitMs: 120,
        staleAfterMs: 60_000
      }).then(() => null, (error: unknown) => error);
      expect(busy).toBeInstanceOf(MetricStoreError);
      expect(busy).toMatchObject({ code: "METRIC_DOMAIN_LOCK_BUSY", statusCode: 503 });
    } finally {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGKILL");
      await exited;
    }

    // 3) After the owning process dies, the next writer reclaims the dead-owner lock.
    await expect(withMetricDomainLock(domain, async () => "reclaimed", {
      projectRoot: tmpRoot,
      waitMs: 1_000
    })).resolves.toBe("reclaimed");
    await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });

    // 4) Expired lease with no pid is reclaimed (restart after crash).
    await writeFile(lockPath, JSON.stringify({
      kind: "metric-domain",
      scope: domain,
      acquiredAt: new Date(Date.now() - 120_000).toISOString(),
      expiresAt: new Date(Date.now() - 60_000).toISOString()
    }), { mode: 0o600 });
    await expect(withMetricDomainLock(domain, async () => "lease-reclaimed", {
      projectRoot: tmpRoot,
      staleAfterMs: 1_000
    })).resolves.toBe("lease-reclaimed");
  });
});
