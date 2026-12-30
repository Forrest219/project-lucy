// REQ-0148 — 语义执行面装载：确认集计算与拦截门。
//
// Coverage:
//  - 确认集按单源度量定义比较：名字、表达式、过滤任一变化都算定义变更。
//  - Schema Manifest 条目与独立源文件都参加比较；同名度量以独立源文件为准。
//  - 纯描述变更不进 changed；超过 32 个截断并置 readbackTruncated。
//  - 不使用 changedSources 整表名单：整文件写回但定义没变的源不进入。
//  - 拦截门：arm 后 isSemanticExecutionStale 命中，clear 后解除。

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import {
  computeSemanticExecutionSets,
  extractManifestTableDefinitions,
  extractOverlayDefinitions,
  extractReadbackMeasures,
  independentOverlayCoversAccepted,
  readAcceptedDefinitionsFromDisk,
  readOverlayMeasuresFromDisk,
  readbackCoversAccepted,
  SEMANTIC_EXECUTION_DESCRIBED_LIMIT,
  type SemanticExecutionFileText
} from "../semantic-execution-defs";
import {
  armSemanticExecutionStale,
  clearSemanticExecutionStale,
  isSemanticExecutionStale,
  resetSemanticExecutionGateForTests
} from "../semantic-execution-settle";

let projectRoot: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "semantic-execution-"));
  resetSemanticExecutionGateForTests();
});

afterEach(async () => {
  resetSemanticExecutionGateForTests();
  await rm(projectRoot, { recursive: true, force: true });
});

function overlayYaml(measures: Array<[string, string, string]>, description = "d1"): string {
  return [
    "table: db.t1",
    `descriptions: { name: ${description} }`,
    "measures:",
    ...measures.map(
      ([name, expr, filter]) =>
        `  - name: ${name}\n    expr: "${expr}"\n    filter: "${filter}"`
    )
  ].join("\n");
}

function manifestYaml(source: string, measures: Array<[string, string, string]>, description = "d1"): string {
  return [
    "tables:",
    `  ${source}:`,
    "    table: db.t1",
    `    descriptions: { name: ${description} }`,
    ...(measures.length > 0
      ? [
          "    measures:",
          ...measures.map(
            ([name, expr, filter]) =>
              `      - name: ${name}\n        expr: "${expr}"\n        filter: "${filter}"`
          )
        ]
      : [])
  ].join("\n");
}

describe("semantic execution definition sets", () => {
  it("定义未变的整文件写回不进入确认集", () => {
    const before: SemanticExecutionFileText[] = [
      { targetPath: "semantic-layer/conn1/t_00021.yaml", text: overlayYaml([["m1", "count(*)", ""]]) }
    ];
    const after: SemanticExecutionFileText[] = [
      { targetPath: "semantic-layer/conn1/t_00021.yaml", text: overlayYaml([["m1", "count(*)", ""]]) }
    ];
    const sets = computeSemanticExecutionSets(before, after);
    expect(sets.changed).toEqual([]);
    expect(sets.described).toEqual([]);
  });

  it("过滤条件变化算度量定义变更", () => {
    const before: SemanticExecutionFileText[] = [
      { targetPath: "semantic-layer/conn1/t_00021.yaml", text: overlayYaml([["m1", "count(*)", ""]]) }
    ];
    const after: SemanticExecutionFileText[] = [
      { targetPath: "semantic-layer/conn1/t_00021.yaml", text: overlayYaml([["m1", "count(*)", "region = 'CN'"]]) }
    ];
    const sets = computeSemanticExecutionSets(before, after);
    expect(sets.changed).toEqual(["conn1/t_00021"]);
    const accepted = sets.acceptedBySource["conn1/t_00021"] ?? [];
    expect(accepted).toHaveLength(1);
    expect(accepted[0]?.name).toBe("m1");
    expect(accepted[0]?.expr).toBe("count(*)");
    expect(accepted[0]?.filter).toContain("region = ");
  });

  it("纯描述变更进 described，不进 changed", () => {
    const before: SemanticExecutionFileText[] = [
      { targetPath: "semantic-layer/conn1/t_00021.yaml", text: overlayYaml([["m1", "count(*)", ""]], "旧描述") }
    ];
    const after: SemanticExecutionFileText[] = [
      { targetPath: "semantic-layer/conn1/t_00021.yaml", text: overlayYaml([["m1", "count(*)", ""]], "新描述") }
    ];
    const sets = computeSemanticExecutionSets(before, after);
    expect(sets.changed).toEqual([]);
    expect(sets.described).toEqual(["conn1/t_00021"]);
    expect(sets.readbackTruncated).toBe(false);
  });

  it("只写在 Schema Manifest 条目里的度量同样构成定义变更", () => {
    const before: SemanticExecutionFileText[] = [
      { targetPath: "semantic-layer/conn1/_schema/public.yaml", text: manifestYaml("t_00022", []) }
    ];
    const after: SemanticExecutionFileText[] = [
      {
        targetPath: "semantic-layer/conn1/_schema/public.yaml",
        text: manifestYaml("t_00022", [["uat_spx_manifest_only", "sum(x)", ""]], "新描述")
      }
    ];
    const sets = computeSemanticExecutionSets(before, after);
    expect(sets.changed).toEqual(["conn1/t_00022"]);
    expect(sets.acceptedBySource["conn1/t_00022"]?.map((m) => m.name)).toEqual(["uat_spx_manifest_only"]);
  });

  it("单数 description 字段的纯描述变更进 described（SPX-07 scale Manifest）", () => {
    const beforeText = [
      "tables:",
      "  t_00022:",
      "    table: db.t1",
      "    description: 旧描述",
      "    measures:",
      "      - name: uat_spx_manifest_only",
      '        expr: "sum(c1)"'
    ].join("\n");
    const afterText = [
      "tables:",
      "  t_00022:",
      "    table: db.t1",
      "    description: 新描述 SPX07-MARK",
      "    measures:",
      "      - name: uat_spx_manifest_only",
      '        expr: "sum(c1)"'
    ].join("\n");
    const sets = computeSemanticExecutionSets(
      [{ targetPath: "semantic-layer/conn1/_schema/public.yaml", text: beforeText }],
      [{ targetPath: "semantic-layer/conn1/_schema/public.yaml", text: afterText }]
    );
    expect(sets.changed).toEqual([]);
    expect(sets.described).toEqual(["conn1/t_00022"]);
  });

  it("纯描述变更超过 32 个时截断并置 readbackTruncated", () => {
    const before: SemanticExecutionFileText[] = [];
    const after: SemanticExecutionFileText[] = [];
    const total = SEMANTIC_EXECUTION_DESCRIBED_LIMIT + 3;
    for (let i = 0; i < total; i += 1) {
      const name = `t_${String(i).padStart(5, "0")}`;
      before.push({ targetPath: `semantic-layer/conn1/${name}.yaml`, text: overlayYaml([], "旧") });
      after.push({ targetPath: `semantic-layer/conn1/${name}.yaml`, text: overlayYaml([], "新") });
    }
    const sets = computeSemanticExecutionSets(before, after);
    expect(sets.describedTotal).toBe(total);
    expect(sets.described).toHaveLength(SEMANTIC_EXECUTION_DESCRIBED_LIMIT);
    expect(sets.readbackTruncated).toBe(true);
  });

  it("同名度量以独立源文件为准，Manifest 条目只补缺", () => {
    const overlay = extractOverlayDefinitions(overlayYaml([["m1", "count(*)", ""]]));
    const manifest = extractManifestTableDefinitions(
      manifestYaml("t_00021", [["m1", "sum(x)", "other"], ["m2", "sum(y)", ""]])
    ).get("t_00021");
    expect(overlay.measures).toHaveLength(1);
    expect(manifest?.measures.map((m) => m.name)).toEqual(["m1", "m2"]);
  });
});

describe("readback comparison", () => {
  it("读回覆盖接受定义（名字、表达式、过滤一致）才算通过", () => {
    const accepted = [{ name: "m1", expr: "count(*)", filter: '"x"' }];
    expect(readbackCoversAccepted([{ name: "m1", expr: "count(*)", filter: '"x"' }], accepted)).toBe(true);
    expect(readbackCoversAccepted([{ name: "m1", expr: "count(*)", filter: "" }], accepted)).toBe(false);
    expect(readbackCoversAccepted([], accepted)).toBe(false);
  });

  it("SC-07: 独立源文件缺接受度量 → 不得确认（即使读回另有来源）", () => {
    const accepted = [{ name: "uat_spx_manifest_only", expr: "sum(c1)", filter: "" }];
    expect(independentOverlayCoversAccepted([], accepted)).toBe(false);
    expect(
      independentOverlayCoversAccepted(
        [{ name: "uat_spx_manifest_only", expr: "sum(c1)", filter: "" }],
        accepted
      )
    ).toBe(true);
  });

  it("SC-07: 盘面只读独立源文件，不把 Manifest 度量算进 overlay", async () => {
    const connDir = path.join(projectRoot, "semantic-layer", "conn1");
    await mkdir(path.join(connDir, "_schema"), { recursive: true });
    await writeFile(
      path.join(connDir, "_schema", "public.yaml"),
      manifestYaml("t_00022", [["uat_spx_manifest_only", "sum(c1)", ""]]),
      "utf8"
    );
    // 无独立源文件：overlay 为空
    const missing = await readOverlayMeasuresFromDisk(projectRoot, ["conn1/t_00022"]);
    expect(missing["conn1/t_00022"]).toEqual([]);
    expect(independentOverlayCoversAccepted(missing["conn1/t_00022"] ?? [], [
      { name: "uat_spx_manifest_only", expr: "sum(c1)", filter: "" }
    ])).toBe(false);

    await writeFile(
      path.join(connDir, "t_00022.yaml"),
      [
        "table: db.t1",
        "measures:",
        "  - name: uat_spx_manifest_only",
        '    expr: "sum(c1)"',
        ""
      ].join("\n"),
      "utf8"
    );
    const present = await readOverlayMeasuresFromDisk(projectRoot, ["conn1/t_00022"]);
    expect(present["conn1/t_00022"]?.map((m) => m.name)).toEqual(["uat_spx_manifest_only"]);
    expect(
      independentOverlayCoversAccepted(present["conn1/t_00022"] ?? [], [
        { name: "uat_spx_manifest_only", expr: "sum(c1)", filter: "" }
      ])
    ).toBe(true);
  });

  it("读回载荷宽容解析：任意层级里的 measures 数组都参与", () => {
    const payload = {
      sourceName: "t_00021",
      result: {
        content: [
          {
            text: JSON.stringify({
              measures: [{ name: "m1", expr: "count(*)", filter: "x" }]
            })
          }
        ]
      }
    };
    expect(extractReadbackMeasures(payload)).toEqual([
      { name: "m1", expr: "count(*)", filter: '"x"' }
    ]);
  });

  it("读回载荷解析 KTX sl_read_source 的 yaml 正文（独立源文件）", () => {
    const payload = {
      sourceName: "t_00021",
      yaml: [
        "name: t_00021",
        "table: uat_scale_mysql.t_00021",
        "measures:",
        "  - name: uat_spx_headcount",
        '    expr: "sum(c1)"',
        '    filter: "c0 > 0"',
        ""
      ].join("\n")
    };
    expect(extractReadbackMeasures(payload)).toEqual([
      { name: "uat_spx_headcount", expr: "sum(c1)", filter: '"c0 > 0"' }
    ]);
  });
});

describe("semantic execution stale gate", () => {
  it("arm 后命中，clear 后解除；文件随进程重启恢复", async () => {
    await armSemanticExecutionStale(projectRoot, "rel_1", ["conn1/t_00021"]);
    expect(await isSemanticExecutionStale(projectRoot, "conn1", "t_00021")).toBe(true);
    expect(await isSemanticExecutionStale(projectRoot, "conn1", "t_00001")).toBe(false);
    await clearSemanticExecutionStale(projectRoot, ["conn1/t_00021"]);
    expect(await isSemanticExecutionStale(projectRoot, "conn1", "t_00021")).toBe(false);
  });

  it("未改源不会被误武装", async () => {
    await armSemanticExecutionStale(projectRoot, "rel_1", ["conn1/t_00021"]);
    expect(await isSemanticExecutionStale(projectRoot, "conn1", "t_00001")).toBe(false);
    expect(await isSemanticExecutionStale(projectRoot, "conn1", "t_00022")).toBe(false);
  });
});

it("LUCY-043 reads a large manifest once per settlement and observes later edits", async () => {
  const parser = await import("../yaml-parse-async.js");
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-settle-"));
  const spy = vi.spyOn(parser, "parseYamlOffMainThread");
  try {
    const dir = path.join(root, "semantic-layer/c/_schema");
    await mkdir(dir, { recursive: true });
    const save = (expr: string) => writeFile(path.join(dir, "s.yaml"),
      "#" + "x".repeat(parser.OFF_THREAD_YAML_THRESHOLD_BYTES) +
      "\ntables:\n  a:\n    measures:\n      - name: m\n        expr: sum(a)\n  b:\n    measures:\n      - name: m\n        expr: " + expr);
    await save("sum(b)");
    await writeFile(path.join(dir, "../a.yaml"), "measures:\n  - name: m\n    expr: max(a)");
    const first = await readAcceptedDefinitionsFromDisk(root, ["c/a", "c/b"]);
    expect(first["c/a"]?.[0]?.expr).toBe("max(a)");
    expect(first["c/b"]?.[0]?.expr).toBe("sum(b)");
    expect(spy).toHaveBeenCalledTimes(1);
    await save("max(b)");
    const second = await readAcceptedDefinitionsFromDisk(root, ["c/b"]);
    expect(second["c/b"]?.[0]?.expr).toBe("max(b)");
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRejectedValueOnce(new Error("worker terminated"));
    await expect(readAcceptedDefinitionsFromDisk(root, ["c/a"])).rejects.toThrow("worker terminated");
  } finally {
    spy.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

it("reuses only matching published manifest text and still reads current overlays and later edits", async () => {
  const { computeSemanticExecutionSetsAsync } = await import("../semantic-execution-defs.js");
  const parser = await import("../yaml-parse-async.js");
  const spy = vi.spyOn(parser, "parseYamlOffMainThread");
  const targetPath = "semantic-layer/c/_schema/s.yaml";
  const text = "#" + "x".repeat(parser.OFF_THREAD_YAML_THRESHOLD_BYTES) +
    "\ntables:\n  a:\n    measures:\n      - name: m\n        expr: sum(a)\n";
  const manifests = new Map();
  try {
    await mkdir(path.join(projectRoot, "semantic-layer/c/_schema"), { recursive: true });
    await writeFile(path.join(projectRoot, targetPath), text);
    await computeSemanticExecutionSetsAsync([], [{ targetPath, text }], manifests);
    const read = async () => (await readAcceptedDefinitionsFromDisk(projectRoot, ["c/a"], manifests))["c/a"];
    expect((await read())[0]?.expr).toBe("sum(a)");
    expect(spy).toHaveBeenCalledTimes(1);
    await writeFile(path.join(projectRoot, targetPath), text.replace("sum(a)", "max(a)"));
    expect((await read())[0]?.expr).toBe("max(a)");
    expect(spy).toHaveBeenCalledTimes(2);
    await writeFile(path.join(projectRoot, targetPath), text);
    await writeFile(path.join(projectRoot, "semantic-layer/c/a.yaml"), "measures:\n  - name: m\n    expr: min(a)\n");
    expect((await read())[0]?.expr).toBe("min(a)");
    expect(spy).toHaveBeenCalledTimes(2);
  } finally {
    spy.mockRestore();
  }
});
