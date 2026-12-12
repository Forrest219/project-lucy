import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bulkUpsertDraftMetrics,
  createMetric,
  deleteMetric,
  getMetricById,
  loadMetricCatalog,
  MetricStoreError,
  updateMetric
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
    expect(lines[0]).toBe("schema_version: 1");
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
    await writeFile(outsideFile, "schema_version: 1\ndomain: evil\ndisplay_name: Evil\nmetrics: []\n");
    await symlink(outsideFile, path.join(metricsDir, "evil.yaml"));

    // YAML alias file
    await writeFile(
      path.join(metricsDir, "alias_domain.yaml"),
      [
        "schema_version: 1",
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
      "schema_version: 1\ndomain: other_domain\ndisplay_name: Other\nmetrics: []\n"
    );

    // ID mismatch file
    await writeFile(
      path.join(metricsDir, "bad_id.yaml"),
      [
        "schema_version: 1",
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
});
