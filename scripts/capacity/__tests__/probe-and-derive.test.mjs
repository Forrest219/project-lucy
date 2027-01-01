import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_MATRIX_PATH,
  generateProbeFixture,
  parseClaudeStreamJson,
  runProbeCell,
  runProbeSuite
} from "../probe.mjs";
import { clopperPearsonLowerBound } from "../derive-threshold.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const matrix = JSON.parse(readFileSync(DEFAULT_MATRIX_PATH, "utf8"));

describe("REQ-0374 SC-02: probe runner stub dry-run", () => {
  it("generates deterministic, per-sample independent fixtures across all 3 asset types and buckets", () => {
    const f1 = generateProbeFixture({
      assetType: "wiki",
      targetEstTokens: 2000,
      bucket: "tail",
      seed: 20270101,
      sampleIndex: 1
    });
    const f1Repeat = generateProbeFixture({
      assetType: "wiki",
      targetEstTokens: 2000,
      bucket: "tail",
      seed: 20270101,
      sampleIndex: 1
    });
    const f2 = generateProbeFixture({
      assetType: "wiki",
      targetEstTokens: 2000,
      bucket: "tail",
      seed: 20270101,
      sampleIndex: 2
    });
    assert.deepEqual(f1, f1Repeat);
    assert.notEqual(f1.needleValue, f2.needleValue);
    assert.notEqual(f1.layer1.sha256, f2.layer1.sha256);
    assert.ok(f1.layer1.needlePositionRatio >= 0.85);
  });

  it("excludes ONLY projection_loss (up to 6 attempts), counts lucy_truncation and missing evidence as failures", async () => {
    let callCount = 0;
    const adapter = {
      async executeSample({ fixture }) {
        callCount += 1;
        // Inject 1 projection_loss exclusion on front bucket (<= 1 allowed => 6 attempts => 5/6 = 83.3% >= 80%)
        if (fixture.bucket === "front" && callCount <= 1) {
          return {
            layer2: { responseText: "projected response without needle", lucyTruncated: false },
            layer3: { evidenceLevel: "observed", hostTruncated: false, answer: "NONE" }
          };
        }
        // Inject 1 lucy_truncation on mid bucket (must count as failure, NOT excluded)
        if (fixture.bucket === "mid" && fixture.sampleId.endsWith("-1")) {
          return {
            layer2: { responseText: fixture.rawText, lucyTruncated: true },
            layer3: { evidenceLevel: "observed", hostTruncated: false, answer: fixture.needleValue }
          };
        }
        // Inject 1 missing Layer 2 evidence on tail bucket (must count as failure)
        if (fixture.bucket === "tail" && fixture.sampleId.endsWith("-1")) {
          return { layer2: null, layer3: { evidenceLevel: "unobservable" } };
        }
        return {
          layer2: { responseText: fixture.rawText, lucyTruncated: false },
          layer3: {
            evidenceLevel: "observed",
            resolvedModel: "DeepSeek-Flash",
            hostTruncated: false,
            answer: fixture.needleValue,
            inputTokens: fixture.layer1.estTokens + 200
          }
        };
      }
    };

    const cell = await runProbeCell({
      combo: matrix.combos[0],
      assetType: "semantic_yaml",
      sizeTokens: 1000,
      seed: 20270101,
      adapter
    });

    assert.equal(cell.buckets.front.valid, 5);
    assert.equal(cell.buckets.front.attempts, 6);
    assert.equal(cell.buckets.front.failures, 0);
    assert.equal(cell.failureCounts.projection_loss, 1);
    assert.equal(cell.buckets.mid.failures, 1);
    assert.equal(cell.failureCounts.lucy_truncation, 1);
    assert.equal(cell.buckets.tail.failures, 1);
    assert.equal(cell.failureCounts.missing_layer2_evidence, 1);
  });

  it("produces deterministic full-matrix report with global bisect and rejects missing frozen combo", async () => {
    const adapter = {
      async executeSample({ combo, fixture }) {
        const limit = combo.id === "kimi-k32" ? 4000 : 8000;
        const ok = fixture.targetEstTokens <= limit || (fixture.targetEstTokens === 5500 && combo.id !== "kimi-k32");
        return {
          layer2: { responseText: fixture.rawText, lucyTruncated: false },
          layer3: {
            evidenceLevel: "observed",
            resolvedModel: combo.model,
            hostTruncated: false,
            answer: ok ? fixture.needleValue : "MISS",
            inputTokens: fixture.layer1.estTokens + 300
          }
        };
      }
    };

    const r1 = await runProbeSuite({ matrix, adapter, reportId: "stub-fixed" });
    const r2 = await runProbeSuite({ matrix, adapter, reportId: "stub-fixed" });
    assert.equal(r1.derivation.ok, true);
    assert.equal(r1.derivation.value.recommendTokens, 4000);
    assert.equal(r1.bisectPoint, 5500);
    assert.deepEqual(r1.cells, r2.cells);
    assert.equal(r1.missingCombos.length, 0);

    // Partial combo run (--only-combo claude-deepseek) explicitly lists missingCombos and derivation rejects
    const partial = await runProbeSuite({
      matrix,
      adapter,
      onlyCombos: ["claude-deepseek"],
      reportId: "stub-partial"
    });
    assert.deepEqual(partial.missingCombos, ["codex-gpt", "kimi-k32"]);
    assert.equal(partial.derivation.ok, false);
    assert.equal(partial.derivation.code, "missing_frozen_pair");
  });

  it("computes exact Clopper-Pearson bounds and parses Claude stream-json output", () => {
    assert.ok(Math.abs(clopperPearsonLowerBound(86, 90, 0.05) - 0.9012) < 0.001);
    assert.ok(Math.abs(clopperPearsonLowerBound(28, 30, 0.05) - 0.8047) < 0.001);

    const stream = [
      JSON.stringify({ type: "assistant", message: { model: "DeepSeek-Flash", usage: { input_tokens: 1842 } } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "ok body" }] } }),
      JSON.stringify({ type: "result", result: "FACT-A123456" })
    ].join("\n");
    const parsed = parseClaudeStreamJson(stream);
    assert.equal(parsed.observed, true);
    assert.equal(parsed.model, "DeepSeek-Flash");
    assert.equal(parsed.inputTokens, 1842);
    assert.equal(parsed.hostTruncated, false);
    assert.equal(parsed.finalText, "FACT-A123456");
  });
});
