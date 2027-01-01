import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CAPACITY_LADDER_RUNGS,
  deriveThreshold,
  estimateTokens,
  evaluateCalibration,
  findUnifiedDivisor,
  isConfigStale,
  passesCell,
  roundToHalfK,
  type CapacityAssetKind,
  type ProbeCellResult,
  type ProbeMatrixInput
} from "../../shared/context-capacity.js";
import {
  assessCapacity,
  assessMultiYaml,
  loadContextCapacityConfig,
  resetContextCapacityLogOnceForTests
} from "../context-capacity.js";

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const d = mkdtempSync(path.join(os.tmpdir(), "lucy-cap-test-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  resetContextCapacityLogOnceForTests();
  for (const d of tmpDirs.splice(0)) {
    rmSync(d, { recursive: true, force: true });
  }
});

function makeCell(
  comboId: string,
  assetType: CapacityAssetKind,
  sizeTokens: number,
  pass: boolean,
  overrides?: Partial<ProbeCellResult["buckets"]>
): ProbeCellResult {
  const failPerBucket = pass ? 0 : 2;
  return {
    comboId,
    assetType,
    sizeTokens,
    buckets: {
      front: overrides?.front ?? { valid: 5, attempts: 5, failures: failPerBucket },
      mid: overrides?.mid ?? { valid: 5, attempts: 5, failures: 0 },
      tail: overrides?.tail ?? { valid: 5, attempts: 5, failures: 0 }
    }
  };
}

function buildMatrix(opts: {
  combos?: string[];
  assetTypes?: CapacityAssetKind[];
  windowsByCombo?: Record<string, number>;
  /** Max passing rung per `${combo}:${assetType}` */
  limitByPair: Record<string, number>;
  /** Bisect point & pass/fail override per pair */
  bisect?: { size: number; passByPair: Record<string, boolean> };
  /** Extra cells (e.g. non-monotonic) */
  extraPass?: Array<{ combo: string; assetType: CapacityAssetKind; size: number }>;
  omitCells?: Array<{ combo: string; assetType: CapacityAssetKind; size: number }>;
}): ProbeMatrixInput {
  const combos = opts.combos ?? ["claude-deepseek", "codex-gpt", "kimi-k32"];
  const assetTypes = opts.assetTypes ?? ["skill", "wiki", "semantic_yaml"];
  const windowsByCombo =
    opts.windowsByCombo ?? {
      "claude-deepseek": 200000,
      "codex-gpt": 200000,
      "kimi-k32": 200000
    };
  const omit = new Set(
    (opts.omitCells ?? []).map((x) => `${x.combo}|${x.assetType}|${x.size}`)
  );
  const extraPass = new Set(
    (opts.extraPass ?? []).map((x) => `${x.combo}|${x.assetType}|${x.size}`)
  );
  const cells: ProbeCellResult[] = [];
  for (const combo of combos) {
    for (const assetType of assetTypes) {
      const lim = opts.limitByPair[`${combo}:${assetType}`] ?? 128000;
      let firstFailIdx = -1;
      for (let i = 0; i < CAPACITY_LADDER_RUNGS.length; i += 1) {
        const rung = CAPACITY_LADDER_RUNGS[i]!;
        if (firstFailIdx !== -1 && i > firstFailIdx + 2) break;
        const pass = extraPass.has(`${combo}|${assetType}|${rung}`) || rung <= lim;
        if (firstFailIdx === -1 && !pass) firstFailIdx = i;
        if (!omit.has(`${combo}|${assetType}|${rung}`)) {
          cells.push(makeCell(combo, assetType, rung, pass));
        }
      }
      if (opts.bisect) {
        const bKey = `${combo}:${assetType}`;
        if (
          bKey in opts.bisect.passByPair &&
          !omit.has(`${combo}|${assetType}|${opts.bisect.size}`)
        ) {
          cells.push(makeCell(combo, assetType, opts.bisect.size, opts.bisect.passByPair[bKey]!));
        }
      }
    }
  }
  return {
    reportId: "rpt-test-001",
    matrixId: "matrix-v1",
    measuredAt: "2027-01-01T00:00:00.000Z",
    estimatorDivisor: 3,
    frozenCombos: combos,
    assetTypes,
    windowsByCombo,
    cells
  };
}

describe("REQ-0374 SC-01: estimateTokens & holdout calibration", () => {
  it("is deterministic and handles empty, Chinese, English, mixed, and multi-byte emoji", () => {
    expect(estimateTokens("")).toEqual({ bytes: 0, chars: 0, estTokens: 0 });
    const zh = "业务口径说明";
    expect(estimateTokens(zh)).toEqual(estimateTokens(zh));
    expect(estimateTokens(zh)).toEqual({ bytes: 18, chars: 6, estTokens: 6 });

    const en = "hello world";
    expect(estimateTokens(en)).toEqual({ bytes: 11, chars: 11, estTokens: 4 });

    const mixed = "指标🚀A";
    // 指标(6B) + 🚀(4B, 1 code point) + A(1B) = 11 bytes, 4 chars
    expect(estimateTokens(mixed)).toEqual({ bytes: 11, chars: 4, estTokens: 4 });
  });

  it("validates >= 299 holdout samples per group/tokenizer and catches both under- and over-estimation", () => {
    const makeGroup = (groupId: string, count: number, trueRatioPerByte: number) => ({
      groupId,
      samples: Array.from({ length: count }, (_, i) => {
        const text = `表口径_${groupId}_${i}_`.repeat(4);
        const bytes = Buffer.byteLength(text, "utf8");
        const t1 = Math.max(1, Math.floor(bytes * trueRatioPerByte));
        const t2 = Math.max(1, Math.floor(bytes * (trueRatioPerByte * 0.95)));
        return { id: `${groupId}-${i}`, text, trueTokensByTokenizer: { o200k: t1, cl100k: t2 } };
      })
    });

    const groups = [
      makeGroup("zh_wiki", 299, 0.28),
      makeGroup("en_skill", 299, 0.27),
      makeGroup("yaml", 299, 0.29)
    ];

    // Valid divisor = 3 (est ~0.333/byte >= 0.29/byte, median ratio ~1.15 <= 1.5)
    const ok = evaluateCalibration(groups, ["o200k", "cl100k"], 3);
    expect(ok.ok).toBe(true);

    // Negative 1: divisor amplified 100x => severe underestimation
    const under = evaluateCalibration(groups, ["o200k", "cl100k"], 300);
    expect(under.ok).toBe(false);
    expect(under.failures.some((f) => f.includes("underestimate"))).toBe(true);

    // Negative 2: divisor shrunk to 1/100 => median ratio > 1.5
    const over = evaluateCalibration(groups, ["o200k", "cl100k"], 0.03);
    expect(over.ok).toBe(false);
    expect(over.failures.some((f) => f.includes("median_ratio_exceeds"))).toBe(true);

    // Negative 3: 298 samples (< 299) rejected
    const shortGroups = [makeGroup("zh_wiki", 298, 0.28)];
    const tooFew = evaluateCalibration(shortGroups, ["o200k", "cl100k"], 3);
    expect(tooFew.ok).toBe(false);
    expect(tooFew.failures[0]).toContain("sample_count_below_299");

    // Negative 4: no unified divisor possible when one group needs huge est and another tiny
    const impossible = [
      makeGroup("dense", 299, 0.8),
      makeGroup("sparse", 299, 0.2)
    ];
    const unified = findUnifiedDivisor(impossible, ["o200k", "cl100k"], [1, 1.2, 2, 3, 4]);
    expect(unified.ok).toBe(false);
    expect(unified.divisor).toBeNull();
  });
});

describe("REQ-0374 SC-03: deriveThreshold exact 10-case matrix", () => {
  it("enforces bucket & cell dual pass criteria (5/bucket, <=6 attempts, bucket<=1 fail, cell<=1 fail)", () => {
    expect(
      passesCell(
        makeCell("c", "wiki", 1000, true, {
          front: { valid: 5, attempts: 6, failures: 1 },
          mid: { valid: 5, attempts: 5, failures: 0 },
          tail: { valid: 5, attempts: 5, failures: 0 }
        })
      )
    ).toBe(true);

    // 2 total failures across buckets => fail (> CELL_MAX_FAILURES=1)
    expect(
      passesCell(
        makeCell("c", "wiki", 1000, true, {
          front: { valid: 5, attempts: 5, failures: 1 },
          mid: { valid: 5, attempts: 5, failures: 1 },
          tail: { valid: 5, attempts: 5, failures: 0 }
        })
      )
    ).toBe(false);

    // 2 failures in one bucket => fail
    expect(
      passesCell(
        makeCell("c", "wiki", 1000, true, {
          front: { valid: 5, attempts: 5, failures: 0 },
          mid: { valid: 5, attempts: 5, failures: 0 },
          tail: { valid: 5, attempts: 5, failures: 2 }
        })
      )
    ).toBe(false);

    // 7 attempts => valid rate 5/7 = 71.4% < 80% => invalid
    expect(
      passesCell(
        makeCell("c", "wiki", 1000, true, {
          front: { valid: 5, attempts: 7, failures: 0 }
        })
      )
    ).toBe(false);
  });

  it("SC-03 ①: budget-bound (limit_1 min=16k, bisect 22.5k passes, minWindow=200k => cap=10k => 8k/budget)", () => {
    const combos = ["claude-deepseek", "codex-gpt", "kimi-k32"];
    const assets: CapacityAssetKind[] = ["skill", "wiki", "semantic_yaml"];
    const limitByPair: Record<string, number> = {};
    const passByPair: Record<string, boolean> = {};
    for (const c of combos) {
      for (const a of assets) {
        limitByPair[`${c}:${a}`] = c === "claude-deepseek" ? 32000 : c === "codex-gpt" ? 16000 : 64000;
        passByPair[`${c}:${a}`] = true;
      }
    }
    expect(roundToHalfK(Math.sqrt(16000 * 32000))).toBe(22500);
    const res = deriveThreshold(
      buildMatrix({
        limitByPair,
        windowsByCombo: { "claude-deepseek": 256000, "codex-gpt": 200000, "kimi-k32": 200000 },
        bisect: { size: 22500, passByPair }
      })
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.recommendTokens).toBe(8000);
      expect(res.value.binding).toBe("budget");
      expect(res.value.decidedBy).toEqual(["codex-gpt", "kimi-k32"]);
      expect(res.value.reportId).toBe("rpt-test-001");
      expect(res.value.matrixId).toBe("matrix-v1");
      expect(res.value.estimatorDivisor).toBe(3);
    }
  });

  it("SC-03 ② & ③: G=4k, bisect=5.5k all-pass => 5.5k/recall; one-fail => 4k/recall", () => {
    const combos = ["claude-deepseek", "codex-gpt", "kimi-k32"];
    const assets: CapacityAssetKind[] = ["skill", "wiki", "semantic_yaml"];
    const limitByPair: Record<string, number> = {};
    const allPass: Record<string, boolean> = {};
    const oneFail: Record<string, boolean> = {};
    for (const c of combos) {
      for (const a of assets) {
        limitByPair[`${c}:${a}`] = c === "kimi-k32" && a === "wiki" ? 4000 : 8000;
        allPass[`${c}:${a}`] = true;
        oneFail[`${c}:${a}`] = !(c === "codex-gpt" && a === "skill");
      }
    }
    expect(roundToHalfK(Math.sqrt(4000 * 8000))).toBe(5500);

    const resPass = deriveThreshold(
      buildMatrix({ limitByPair, bisect: { size: 5500, passByPair: allPass } })
    );
    expect(resPass.ok).toBe(true);
    if (resPass.ok) {
      expect(resPass.value.recommendTokens).toBe(5500);
      expect(resPass.value.binding).toBe("recall");
      expect(resPass.value.decidedBy).toEqual(["kimi-k32:wiki"]);
    }

    const resFail = deriveThreshold(
      buildMatrix({ limitByPair, bisect: { size: 5500, passByPair: oneFail } })
    );
    expect(resFail.ok).toBe(true);
    if (resFail.ok) {
      expect(resFail.value.recommendTokens).toBe(4000);
      expect(resFail.value.binding).toBe("recall");
      expect(resFail.value.decidedBy).toEqual(["codex-gpt:skill", "kimi-k32:wiki"]);
    }
  });

  it("SC-03 ④: non-monotonic (4k pass, 8k fail, 16k pass) never crosses 8k and records nonMonotonicCells", () => {
    const combos = ["claude-deepseek", "codex-gpt", "kimi-k32"];
    const assets: CapacityAssetKind[] = ["skill", "wiki", "semantic_yaml"];
    const limitByPair: Record<string, number> = {};
    const bisectFail: Record<string, boolean> = {};
    const bisectPass: Record<string, boolean> = {};
    for (const c of combos) {
      for (const a of assets) {
        limitByPair[`${c}:${a}`] = c === "claude-deepseek" && a === "wiki" ? 4000 : 16000;
        bisectFail[`${c}:${a}`] = !(c === "claude-deepseek" && a === "wiki");
        bisectPass[`${c}:${a}`] = true;
      }
    }
    const extraPass = [{ combo: "claude-deepseek", assetType: "wiki" as const, size: 16000 }];

    const r1 = deriveThreshold(
      buildMatrix({ limitByPair, extraPass, bisect: { size: 5500, passByPair: bisectFail } })
    );
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.value.recommendTokens).toBe(4000);
      expect(r1.value.nonMonotonicCells).toContain("claude-deepseek:wiki@16000");
    }

    const r2 = deriveThreshold(
      buildMatrix({ limitByPair, extraPass, bisect: { size: 5500, passByPair: bisectPass } })
    );
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.value.recommendTokens).toBe(5500);
      expect(r2.value.nonMonotonicCells).toContain("claude-deepseek:wiki@16000");
    }
  });

  it("SC-03 ⑤–⑩: rejects incomplete_bisect, incomplete_ladder, below_floor (priority), cap_below_floor, insufficient_samples, missing_frozen_pair", () => {
    const combos = ["claude-deepseek", "codex-gpt", "kimi-k32"];
    const assets: CapacityAssetKind[] = ["skill", "wiki", "semantic_yaml"];
    const limit4k: Record<string, number> = {};
    for (const c of combos) for (const a of assets) limit4k[`${c}:${a}`] = 4000;

    // ⑤ bisect tested on only 1 pair => incomplete_bisect
    const r5 = deriveThreshold(
      buildMatrix({
        limitByPair: limit4k,
        bisect: { size: 5500, passByPair: { "claude-deepseek:skill": true } }
      })
    );
    expect(r5.ok).toBe(false);
    if (!r5.ok) expect(r5.code).toBe("incomplete_bisect");

    // ⑥ missing required ladder rung (2k) => incomplete_ladder
    const r6 = deriveThreshold(
      buildMatrix({
        limitByPair: limit4k,
        omitCells: [{ combo: "codex-gpt", assetType: "wiki", size: 2000 }]
      })
    );
    expect(r6.ok).toBe(false);
    if (!r6.ok) expect(r6.code).toBe("incomplete_ladder");

    // ⑦ 1k failure prioritizes below_floor even if higher rungs/bisect are missing
    const r7 = deriveThreshold(
      buildMatrix({
        limitByPair: { ...limit4k, "kimi-k32:skill": 0 },
        omitCells: [{ combo: "kimi-k32", assetType: "skill", size: 4000 }]
      })
    );
    expect(r7.ok).toBe(false);
    if (!r7.ok) expect(r7.code).toBe("below_floor");

    // ⑧ cap < 1k (minWindow = 10000 => 5% = 500 < 1000) => cap_below_floor
    const allPass5500: Record<string, boolean> = {};
    for (const c of combos) for (const a of assets) allPass5500[`${c}:${a}`] = true;
    const r8 = deriveThreshold(
      buildMatrix({
        limitByPair: limit4k,
        windowsByCombo: { "claude-deepseek": 10000, "codex-gpt": 200000, "kimi-k32": 200000 },
        bisect: { size: 5500, passByPair: allPass5500 }
      })
    );
    expect(r8.ok).toBe(false);
    if (!r8.ok) expect(r8.code).toBe("cap_below_floor");

    // ⑨ insufficient valid samples in a bucket
    const m9 = buildMatrix({
      limitByPair: limit4k,
      bisect: { size: 5500, passByPair: allPass5500 }
    });
    m9.cells[0]!.buckets.tail.valid = 4;
    const r9 = deriveThreshold(m9);
    expect(r9.ok).toBe(false);
    if (!r9.ok) expect(r9.code).toBe("insufficient_samples");

    // ⑩ dropping worst combo from cells => missing_frozen_pair (rejection only)
    const m10 = buildMatrix({
      limitByPair: { ...limit4k, "kimi-k32:wiki": 2000 },
      bisect: { size: 5500, passByPair: allPass5500 }
    });
    m10.cells = m10.cells.filter((c) => c.comboId !== "kimi-k32");
    const r10 = deriveThreshold(m10);
    expect(r10.ok).toBe(false);
    if (!r10.ok) expect(r10.code).toBe("missing_frozen_pair");
  });
});

describe("REQ-0374 SC-04 & G5: config loader, states, and multi-YAML deterministic ordering", () => {
  it("returns unmeasured(not_configured) when file absent and logs once on config_invalid", async () => {
    const dir = makeTmpDir();
    const missing = path.join(dir, "missing.json");
    const resMissing = await assessCapacity("wiki", "hello", { configPath: missing });
    expect(resMissing.state).toBe("unmeasured");
    expect(resMissing.reason).toBe("not_configured");
    expect(resMissing.recommendTokens).toBeNull();
    expect(resMissing.reportId).toBeNull();
    expect(resMissing.configVersion).toBeNull();
    expect(resMissing.bytes).toBe(5);

    const bad = path.join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ recommendTokens: -5 }), "utf8");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resBad1 = await assessCapacity("wiki", "hello", { configPath: bad });
    const resBad2 = await assessCapacity("wiki", "hello", { configPath: bad });
    expect(resBad1.state).toBe("unmeasured");
    expect(resBad1.reason).toBe("config_invalid");
    expect(resBad2.state).toBe("unmeasured");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it("detects staleness and sorts multi-YAML exceeded files by estTokens desc, bytewise path asc, capped at 5", async () => {
    const dir = makeTmpDir();
    const cfgPath = path.join(dir, "context-capacity.json");
    const cfg = {
      configVersion: "v1-test",
      reportId: "rpt-1",
      matrixId: "m-1",
      measuredAt: "2026-01-01T00:00:00.000Z",
      estimatorDivisor: 3,
      recommendTokens: 10,
      decidedBy: ["claude-deepseek:wiki"],
      binding: "recall",
      staleAfterDays: 90
    };
    writeFileSync(cfgPath, JSON.stringify(cfg), "utf8");

    const loaded = await loadContextCapacityConfig(cfgPath);
    expect(loaded.kind).toBe("valid");
    if (loaded.kind === "valid") {
      expect(isConfigStale(loaded.config, Date.parse("2026-06-01T00:00:00.000Z"))).toBe(true);
      expect(isConfigStale(loaded.config, Date.parse("2026-02-01T00:00:00.000Z"))).toBe(false);
    }

    // Equal to threshold (30 bytes / 3 = 10 tokens) => ok
    expect((await assessCapacity("skill", "a".repeat(30), { configPath: cfgPath })).state).toBe("ok");
    // Slightly above (31 bytes => 11 tokens) => advise with hint
    const adv = await assessCapacity("skill", "a".repeat(31), { configPath: cfgPath });
    expect(adv.state).toBe("advise");
    expect(adv.hint).toContain("建议值 10 tokens");

    // Empty files => no_changes
    const empty = await assessMultiYaml([], { configPath: cfgPath });
    expect(empty.state).toBe("ok");
    expect(empty.reason).toBe("no_changes");
    expect(empty.totalExceeded).toBe(0);

    // 8 exceeded files (with c & d tied at 15 tokens) + 2 small files
    const files = [
      { path: "semantic-layer/uat374/t_big_h.yaml", text: "x".repeat(33) }, // 11
      { path: "semantic-layer/uat374/t_big_d.yaml", text: "x".repeat(45) }, // 15 (tie 2nd)
      { path: "semantic-layer/uat374/t_big_c.yaml", text: "x".repeat(45) }, // 15 (tie 1st)
      { path: "semantic-layer/uat374/t_big_a.yaml", text: "x".repeat(90) }, // 30
      { path: "semantic-layer/uat374/t_big_f.yaml", text: "x".repeat(36) }, // 12
      { path: "semantic-layer/uat374/t_big_b.yaml", text: "x".repeat(60) }, // 20
      { path: "semantic-layer/uat374/t_big_e.yaml", text: "x".repeat(39) }, // 13
      { path: "semantic-layer/uat374/t_big_g.yaml", text: "x".repeat(34) }, // 12
      { path: "semantic-layer/uat374/t_small_1.yaml", text: "x".repeat(6) }, // 2
      { path: "semantic-layer/uat374/t_small_2.yaml", text: "x".repeat(9) } // 3
    ];
    const multi = await assessMultiYaml(files, { configPath: cfgPath });
    expect(multi.state).toBe("advise");
    expect(multi.totalExceeded).toBe(8);
    expect(multi.exceeded.map((e) => e.path)).toEqual([
      "semantic-layer/uat374/t_big_a.yaml",
      "semantic-layer/uat374/t_big_b.yaml",
      "semantic-layer/uat374/t_big_c.yaml",
      "semantic-layer/uat374/t_big_d.yaml",
      "semantic-layer/uat374/t_big_e.yaml"
    ]);
  });
});
