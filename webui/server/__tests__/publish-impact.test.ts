// Spec `lucy-20261030-publish-workbench-three-column-spec.md` §5.5 — the
// impact model.
//
// Coverage:
//  - A table's identity is connectionId + schema + table; same-named tables in
//    different connections are two entries, never one.
//  - A table changed in both its overlay and its Manifest is one entry with two
//    reasons, counted once.
//  - A Manifest counts only the tables that actually changed inside it.
//  - A Manifest that changed at schema level is reported as a schema change.
//  - Wiki changes, schema-level changes and reference dependencies are
//    separate sections and never inflate the table count.
//  - An unresolvable identity leaves the impact incomplete.
//  - First verification says "first verification", never "new table".
//  - More than eight tables are all listed — the list is never truncated.

import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advancePublishBaseline,
  capturePublishConsumption,
  readPublishBaseline,
  readPublishPendingSnapshot
} from "../publish-workbench-state";
import {
  buildPublishImpact,
  diffManifestTable,
  diffNamedList,
  diffOverlay
} from "../publish-impact";

// REQ-0173 SC-02 — real, per-path read/parse counters around the REAL fs, YAML
// parser and content-root resolver. The module graph is untouched apart from
// counting pass-throughs, so every assertion below is on real attempts against
// real temp files. Every `readFile` under `semantic-layer/` counts as a
// current-file read; `parseDocument` attempts are the phase's current-file
// parses; `parse` attempts are the historical-baseline-blob parses (a distinct
// version, allowed separately).
const phaseCounters = vi.hoisted(() => {
  const state = {
    contentRootResolutions: 0,
    parseAttempts: 0,
    baselineParses: 0,
    yamlReads: new Map<string, number>(),
    reset(): void {
      state.contentRootResolutions = 0;
      state.parseAttempts = 0;
      state.baselineParses = 0;
      state.yamlReads.clear();
    }
  };
  return state;
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: async (file: unknown, options?: unknown) => {
      const name = String(file);
      if (name.includes("/semantic-layer/")) {
        phaseCounters.yamlReads.set(name, (phaseCounters.yamlReads.get(name) ?? 0) + 1);
      }
      return (actual.readFile as (target: unknown, opts?: unknown) => Promise<unknown>)(file, options);
    }
  };
});

vi.mock("yaml", async (importOriginal) => {
  const actual = await importOriginal<typeof import("yaml")>();
  return {
    ...actual,
    parseDocument: (...args: Parameters<typeof actual.parseDocument>) => {
      phaseCounters.parseAttempts += 1;
      return actual.parseDocument(...args);
    },
    parse: (...args: Parameters<typeof actual.parse>) => {
      phaseCounters.baselineParses += 1;
      return actual.parse(...args);
    }
  };
});

vi.mock("../paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../paths")>();
  return {
    ...actual,
    resolveContentPaths: async (root: string) => {
      phaseCounters.contentRootResolutions += 1;
      return actual.resolveContentPaths(root);
    }
  };
});

let projectRoot: string;
let previousContentRoot: string | undefined;

function readAttempts(relPath: string): number {
  return phaseCounters.yamlReads.get(path.join(projectRoot, relPath)) ?? 0;
}

function totalReadAttempts(): number {
  return [...phaseCounters.yamlReads.values()].reduce((sum, count) => sum + count, 0);
}

function manifestYAML(tables: Record<string, string>): string {
  return `tables:\n${Object.entries(tables)
    .map(([name, body]) => `  ${name}:\n${body}`)
    .join("")}`;
}

async function writeContent(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

async function seedBase(): Promise<void> {
  await writeContent(
    "semantic-layer/conn-a/_schema/sales.yaml",
    manifestYAML({
      orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n"
    })
  );
  await writeContent(
    "semantic-layer/conn-a/orders.yaml",
    "name: orders\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
  );
}

/**
 * Commit the current content as the proven baseline — the same order the
 * publish path uses: capture the content (which stores the baseline's raw
 * bytes) and only then advance the pointer.
 */
async function commitBaseline(): Promise<void> {
  const capture = await capturePublishConsumption(projectRoot);
  await advancePublishBaseline(projectRoot, {
    expectedGeneration: capture.baselineGeneration,
    files: capture.files
  });
}

beforeEach(async () => {
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-pwb-impact-"));
  process.env.LUCY_CONTENT_ROOT = ".";
  await seedBase();
});

afterEach(async () => {
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("publish impact model", () => {
  it("does not merge same-named tables from different connections", async () => {
    await writeContent(
      "semantic-layer/conn-b/_schema/sales.yaml",
      manifestYAML({
        orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n"
      })
    );
    await writeContent(
      "semantic-layer/conn-b/orders.yaml",
      "name: orders\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
    );
    await commitBaseline();

    await writeContent(
      "semantic-layer/conn-a/orders.yaml",
      "name: orders\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n  - name: count\n    expr: count(*)\n"
    );
    await writeContent(
      "semantic-layer/conn-b/orders.yaml",
      "name: orders\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n  - name: count\n    expr: count(*)\n"
    );

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.tables).toHaveLength(2);
    const keys = impact.tables.map((table) => `${table.identity.connectionId}/${table.identity.schema}/${table.identity.table}`);
    expect(keys.sort()).toEqual(["conn-a/sales/orders", "conn-b/sales/orders"]);
    expect(impact.counts.tables).toBe(2);
  });

  it("merges the overlay and Manifest reasons of one table into a single entry", async () => {
    await commitBaseline();

    await writeContent(
      "semantic-layer/conn-a/orders.yaml",
      "name: orders\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n  - name: count\n    expr: count(*)\n"
    );
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML({
        orders:
          "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n      - name: amount\n        type: number\n"
      })
    );

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.tables).toHaveLength(1);
    expect(impact.counts.tables).toBe(1);
    const reasons = impact.tables[0]!.reasons;
    expect(reasons.map((reason) => reason.kind).sort()).toEqual([
      "manifest_table_change",
      "overlay_change"
    ]);
    expect(reasons.find((reason) => reason.kind === "overlay_change")?.summary).toContain(
      "新增指标 count"
    );
    expect(reasons.find((reason) => reason.kind === "manifest_table_change")?.summary).toContain(
      "新增字段 amount"
    );
  });

  it("counts only the tables that actually changed inside a Manifest", async () => {
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML({
        orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n",
        refunds: "    table: sales.refunds\n    columns:\n      - name: id\n        type: string\n"
      })
    );
    await writeContent(
      "semantic-layer/conn-a/refunds.yaml",
      "name: refunds\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
    );
    await commitBaseline();

    // Only `orders` changes inside the Manifest; `refunds` stays untouched.
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML({
        orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n      - name: note\n        type: string\n",
        refunds: "    table: sales.refunds\n    columns:\n      - name: id\n        type: string\n"
      })
    );

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.tables).toHaveLength(1);
    expect(impact.tables[0]?.identity.table).toBe("orders");
    expect(impact.counts.tables).toBe(1);
    expect(impact.schemaChanges).toHaveLength(0);
  });

  it("reports a Manifest with no per-table change as a schema-level change", async () => {
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML({
        orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n"
      })
    );
    await commitBaseline();

    // Only a top-level key changes; no table entry changes.
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      `version: 2\n${manifestYAML({
        orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n"
      })}`
    );

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.tables).toHaveLength(0);
    expect(impact.counts.tables).toBe(0);
    expect(impact.schemaChanges).toHaveLength(1);
    expect(impact.schemaChanges[0]?.connectionId).toBe("conn-a");
    expect(impact.schemaChanges[0]?.schema).toBe("sales");
  });

  it("keeps Wiki changes out of the table list", async () => {
    await writeContent("wiki/global/sales.md", "# 销售口径\n");
    await commitBaseline();
    await writeContent("wiki/global/sales.md", "# 销售口径\n\n补充说明。\n");

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.counts.wikiPages).toBe(1);
    expect(impact.wikiChanges).toHaveLength(1);
    expect(impact.wikiChanges[0]?.title).toBe("销售口径");
    expect(impact.counts.tables).toBe(0);
  });

  it("marks an unresolvable identity as incomplete instead of guessing", async () => {
    await writeContent(
      "semantic-layer/conn-a/orphan.yaml",
      "name: orphan\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
    );
    await commitBaseline();
    await writeContent(
      "semantic-layer/conn-a/orphan.yaml",
      "name: orphan\nmeasures:\n  - name: total\n    expr: sum(amount)\n  - name: c\n    expr: count(*)\n"
    );

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.complete).toBe(false);
    expect(impact.unresolved.some((entry) => entry.blocking)).toBe(true);
    expect(impact.unresolved.some((entry) => entry.filePath.includes("orphan"))).toBe(true);
  });

  it("says first verification instead of new table when there is no baseline", async () => {
    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(snapshot.baselineState).toBe("uninitialized");
    expect(impact.tables).toHaveLength(1);
    expect(impact.tables[0]?.reasons[0]?.kind).toBe("first_verification");
    expect(impact.tables[0]?.reasons[0]?.summary).toContain("首次核对");
    expect(impact.complete).toBe(true);
  });

  it("lists every affected table — the list is never truncated", async () => {
    const names = Array.from({ length: 12 }, (_, index) => `t${String(index).padStart(2, "0")}`);
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML(
        Object.fromEntries(
          names.map((name) => [
            name,
            "    table: sales." + name + "\n    columns:\n      - name: id\n        type: string\n"
          ])
        )
      )
    );
    for (const name of names) {
      await writeContent(
        `semantic-layer/conn-a/${name}.yaml`,
        `name: ${name}\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n`
      );
    }
    await commitBaseline();

    for (const name of names) {
      await writeContent(
        `semantic-layer/conn-a/${name}.yaml`,
        `name: ${name}\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n  - name: c\n    expr: count(*)\n`
      );
    }

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.tables).toHaveLength(12);
    expect(impact.counts.tables).toBe(12);
  });

  it("reports reference dependencies separately from the changed tables", async () => {
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML({
        orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n",
        refunds: "    table: sales.refunds\n    columns:\n      - name: id\n        type: string\n"
      })
    );
    await writeContent(
      "semantic-layer/conn-a/refunds.yaml",
      "name: refunds\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
    );
    await writeContent(
      "semantic-layer/conn-a/orders.yaml",
      "name: orders\ngrain:\n  - id\njoins:\n  - to: refunds\n    type: left\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
    );
    await commitBaseline();

    await writeContent(
      "semantic-layer/conn-a/orders.yaml",
      "name: orders\ngrain:\n  - id\njoins:\n  - to: refunds\n    type: left\nmeasures:\n  - name: total\n    expr: sum(amount)\n  - name: c\n    expr: count(*)\n"
    );

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    // `refunds` is only referenced by a join — it is not a changed table.
    expect(impact.tables.map((table) => table.identity.table)).toEqual(["orders"]);
    expect(impact.counts.tables).toBe(1);
    expect(
      impact.relatedScope.some((entry) => entry.identity.table === "refunds")
    ).toBe(true);
  });

  it("SC-02: one impact phase resolves the content root once and reads/parses each shared path at most once", async () => {
    const names = Array.from({ length: 200 }, (_, index) => `t${String(index).padStart(3, "0")}`);
    const overlayText = (name: string, extra: string): string =>
      name === "t000"
        ? `name: t000\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount)\n${extra}`
        : `name: ${name}\ngrain:\n  - id\njoins:\n  - to: t000\n    type: left\nmeasures:\n  - name: total\n    expr: sum(amount)\n${extra}`;
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML(
        Object.fromEntries(
          names.map((name) => [
            name,
            `    table: sales.${name}\n    columns:\n      - name: id\n        type: string\n`
          ])
        )
      )
    );
    for (const name of names) {
      await writeContent(`semantic-layer/conn-a/${name}.yaml`, overlayText(name, ""));
    }
    await commitBaseline();

    // Change every overlay after the verified baseline; the snapshot then
    // carries all 200 of them into ONE impact phase.
    for (const name of names) {
      await writeContent(
        `semantic-layer/conn-a/${name}.yaml`,
        overlayText(name, "  - name: c\n    expr: count(*)\n")
      );
    }
    const snapshot = await readPublishPendingSnapshot(projectRoot);
    expect(snapshot.changes).toHaveLength(200);

    phaseCounters.reset();
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.complete).toBe(true);
    expect(impact.counts.tables).toBe(200);
    expect(phaseCounters.contentRootResolutions).toBe(1);
    expect(readAttempts("semantic-layer/conn-a/_schema/sales.yaml")).toBe(1);
    for (const name of names) {
      expect(readAttempts(`semantic-layer/conn-a/${name}.yaml`)).toBe(1);
    }
    expect(totalReadAttempts()).toBe(201);
    expect(phaseCounters.parseAttempts).toBe(201);
    // The historical baseline blob of each changed overlay is a DISTINCT
    // version and is parsed separately — but also at most once per path.
    expect(phaseCounters.baselineParses).toBe(200);
  });

  it("REQ-0225 P7: a missing baseline snapshot is reported as such, not as an unparsable overlay", async () => {
    await commitBaseline();
    const overlayRel = "semantic-layer/conn-a/orders.yaml";
    const baseline = await readPublishBaseline(projectRoot);
    const digest = baseline?.files[overlayRel];
    expect(typeof digest).toBe("string");
    await unlink(path.join(projectRoot, ".ktx-ui", "publish-workbench", "blobs", digest as string));
    await writeContent(overlayRel, "name: orders\ngrain:\n  - id\nmeasures:\n  - name: total\n    expr: sum(amount) + 1\n");

    const snapshot = await readPublishPendingSnapshot(projectRoot);
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.complete).toBe(false);
    const blocking = impact.unresolved.filter((entry) => entry.blocking && entry.filePath === overlayRel);
    expect(blocking).toHaveLength(1);
    expect(blocking[0].reason).not.toContain("无法解析");
    expect(blocking[0].reason).toContain("基线");
  });

  it("SC-02: the phase keeps the textual path's verdicts for an invalid, empty or deleted current overlay", async () => {
    await commitBaseline();
    const overlayRel = "semantic-layer/conn-a/orders.yaml";
    const manifestRel = "semantic-layer/conn-a/_schema/sales.yaml";
    const applyAndAssert = async (mutate: () => Promise<void>, expectedParses: number): Promise<void> => {
      await mutate();
      const snapshot = await readPublishPendingSnapshot(projectRoot);
      phaseCounters.reset();
      const impact = await buildPublishImpact({ projectRoot, snapshot });
      expect(impact.complete).toBe(false);
      const blocking = impact.unresolved.filter((entry) => entry.blocking);
      expect(blocking.some((entry) => entry.reason.includes("表语义文件无法解析"))).toBe(true);
      expect(phaseCounters.contentRootResolutions).toBe(1);
      expect(readAttempts(manifestRel)).toBe(1);
      expect(readAttempts(overlayRel)).toBe(1);
      expect(phaseCounters.parseAttempts).toBe(expectedParses);
    };

    // Broken YAML — one read, one (failed) parse attempt.
    await applyAndAssert(async () => {
      await writeContent(overlayRel, "::: not yaml :::\n");
    }, 2);
    // Empty current file — `parseYamlOrNull` style "no usable record", not a false success.
    await applyAndAssert(async () => {
      await writeContent(overlayRel, "");
    }, 2);
    // Deleted after the baseline — the absent outcome is the one real ENOENT probe.
    await applyAndAssert(async () => {
      await unlink(path.join(projectRoot, overlayRel));
    }, 1);
  });

  it("SC-02: a changed Manifest is read and parsed once, shared by the index build and the per-table diff", async () => {
    await commitBaseline();
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML({
        orders:
          "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n      - name: amount\n        type: number\n"
      })
    );
    const snapshot = await readPublishPendingSnapshot(projectRoot);
    expect(snapshot.changes).toHaveLength(1);

    phaseCounters.reset();
    const impact = await buildPublishImpact({ projectRoot, snapshot });

    expect(impact.complete).toBe(true);
    expect(impact.tables).toHaveLength(1);
    const reason = impact.tables[0]!.reasons[0]!;
    expect(reason.kind).toBe("manifest_table_change");
    expect(reason.summary).toContain("新增字段 amount");
    expect(phaseCounters.contentRootResolutions).toBe(1);
    // Index build + manifest diff -> ONE read; the closure adds the orders overlay once.
    expect(readAttempts("semantic-layer/conn-a/_schema/sales.yaml")).toBe(1);
    expect(readAttempts("semantic-layer/conn-a/orders.yaml")).toBe(1);
    expect(phaseCounters.parseAttempts).toBe(2);
    // The baseline blob of the Manifest (a distinct version) parsed once.
    expect(phaseCounters.baselineParses).toBe(1);
  });

  it("SC-02: a fresh impact phase re-reads join sources instead of serving the previous phase", async () => {
    await writeContent(
      "semantic-layer/conn-a/_schema/sales.yaml",
      manifestYAML({
        orders: "    table: sales.orders\n    columns:\n      - name: id\n        type: string\n",
        refunds: "    table: sales.refunds\n    columns:\n      - name: id\n        type: string\n",
        customers: "    table: sales.customers\n    columns:\n      - name: id\n        type: string\n"
      })
    );
    await writeContent("semantic-layer/conn-a/refunds.yaml", "name: refunds\ngrain:\n  - id\n");
    await writeContent("semantic-layer/conn-a/customers.yaml", "name: customers\ngrain:\n  - id\n");
    await writeContent(
      "semantic-layer/conn-a/orders.yaml",
      "name: orders\ngrain:\n  - id\njoins:\n  - to: refunds\n    type: left\n"
    );
    await commitBaseline();

    await writeContent(
      "semantic-layer/conn-a/orders.yaml",
      "name: orders\ngrain:\n  - id\njoins:\n  - to: refunds\n    type: left\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
    );
    const snapshot1 = await readPublishPendingSnapshot(projectRoot);
    phaseCounters.reset();
    const phase1 = await buildPublishImpact({ projectRoot, snapshot: snapshot1 });
    expect(phase1.relatedScope.map((entry) => entry.identity.table)).toEqual(["refunds"]);
    expect(readAttempts("semantic-layer/conn-a/orders.yaml")).toBe(1);

    // The overlay changes AGAIN after the first impact phase; the next phase
    // is a fresh read context and must observe the new content.
    await writeContent(
      "semantic-layer/conn-a/orders.yaml",
      "name: orders\ngrain:\n  - id\njoins:\n  - to: customers\n    type: left\nmeasures:\n  - name: total\n    expr: sum(amount)\n"
    );
    const snapshot2 = await readPublishPendingSnapshot(projectRoot);
    phaseCounters.reset();
    const phase2 = await buildPublishImpact({ projectRoot, snapshot: snapshot2 });
    expect(phase2.relatedScope.map((entry) => entry.identity.table)).toEqual(["customers"]);
    expect(readAttempts("semantic-layer/conn-a/orders.yaml")).toBe(1);
    expect(phaseCounters.contentRootResolutions).toBe(1);
  });
});

describe("impact diff helpers", () => {
  it("names the concrete items that changed in a named list", () => {
    const before = [{ name: "a", expr: "1" }, { name: "b", expr: "2" }];
    const after = [{ name: "a", expr: "1" }, { name: "b", expr: "3" }, { name: "c", expr: "4" }];
    const summaries = diffNamedList(before, after, {
      added: "新增",
      removed: "删除",
      changed: "变更"
    });
    expect(summaries).toEqual(["变更 b", "新增 c"]);
  });

  it("summarizes the concrete changes inside an overlay", () => {
    const before = "name: t\nmeasures:\n  - name: a\n    expr: sum(x)\n";
    const after = "name: t\nmeasures:\n  - name: a\n    expr: sum(y)\n  - name: b\n    expr: count(*)\n";
    const diff = diffOverlay(before, after);
    expect(diff.parseFailed).toBe(false);
    expect(diff.summaries).toEqual(["指标定义变更 a", "新增指标 b"]);
  });

  it("reports an unparsable overlay instead of pretending it is empty", () => {
    const diff = diffOverlay("name: t\n", "::: not yaml :::\n");
    expect(diff.parseFailed).toBe(true);
  });

  it("summarizes the concrete changes inside a manifest table", () => {
    const before = {
      table: "sales.t",
      columns: [{ name: "id", type: "string" }]
    };
    const after = {
      table: "sales.t",
      columns: [
        { name: "id", type: "number" },
        { name: "note", type: "string" }
      ]
    };
    const summaries = diffManifestTable(before, after);
    expect(summaries).toContain("字段类型变更 id");
    expect(summaries).toContain("新增字段 note");
  });
});

describe("LUCY-043 large manifest reindex", () => {
  it("offloads both versions and keeps malformed current manifests blocking", async () => {
    const parser = await import("../yaml-parse-async.js");
    const spy = vi.spyOn(parser, "parseYamlOffMainThread");
    try {
      const file = "semantic-layer/conn-a/_schema/sales.yaml";
      const pad = "#" + "x".repeat(parser.OFF_THREAD_YAML_THRESHOLD_BYTES) + "\n";
      const before = pad + manifestYAML({ orders: "    table: sales.orders\n" });
      await writeContent(file, before);
      await commitBaseline();
      const after = before + "# edited\n";
      await writeContent(file, after);
      const snapshot = await readPublishPendingSnapshot(projectRoot);
      await buildPublishImpact({ projectRoot, snapshot });
      expect(spy.mock.calls.map(([text]) => text).filter(text => text === after)).toHaveLength(1);
      expect(spy.mock.calls.some(([text]) => text === before)).toBe(true);
      await writeContent(file, pad + "tables: [");
      const broken = await readPublishPendingSnapshot(projectRoot);
      await expect(buildPublishImpact({ projectRoot, snapshot: broken })).rejects.toThrow(/yaml_parse_failed/);
    } finally {
      spy.mockRestore();
    }
  });
  it("compares before and after manifest measures off-thread", async () => {
    const parser = await import("../yaml-parse-async.js");
    const { computeSemanticExecutionSetsAsync } = await import("../semantic-execution-defs.js");
    const spy = vi.spyOn(parser, "parseYamlOffMainThread");
    try {
      const version = (expr: string) => ({
        targetPath: "semantic-layer/a/_schema/s.yaml",
        text: "#" + "x".repeat(parser.OFF_THREAD_YAML_THRESHOLD_BYTES) +
          "\ntables:\n  t:\n    measures:\n      - name: m\n        expr: " + expr
      });
      const sets = await computeSemanticExecutionSetsAsync([version("sum(a)")], [version("sum(b)")]);
      expect(sets.changed).toEqual(["a/t"]);
      expect(sets.acceptedBySource["a/t"]?.[0]?.expr).toBe("sum(b)");
      expect(spy).toHaveBeenCalledTimes(2);
      spy.mockRejectedValueOnce(new Error("worker terminated"));
      await expect(computeSemanticExecutionSetsAsync([], [version("sum(a)")])).rejects.toThrow("worker terminated");
    } finally {
      spy.mockRestore();
    }
  });
});
