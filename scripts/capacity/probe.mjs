#!/usr/bin/env node
/**
 * REQ-0374 G2 — Agent 上下文容量离线探针（支持 stub 空跑与本机 CLI 实跑）。
 *
 * - 支持 `--only-combo <id>` 分客户端增量验证（如先跑通 claude-deepseek）。
 * - 三层记录（原始资产 / Lucy 返回 / 宿主实际消费与证据等级）。
 * - 严格按 Spec §2：每桶 30 有效样本、最多 37 次尝试、仅 projection_loss 排除补样。
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUCKET_MAX_ATTEMPTS,
  BUCKET_MIN_VALID_RATE,
  BUCKET_VALID_TARGET,
  CAPACITY_LADDER_RUNGS,
  DEFAULT_ESTIMATOR_DIVISOR,
  estimateTokens,
  passesCell,
  roundToHalfK
} from "../../webui/shared/context-capacity.ts";
import { deriveFromReportObject, summarizeCellConfidence } from "./derive-threshold.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MATRIX_PATH = path.join(THIS_DIR, "probe-matrix.json");

/** 确定性伪随机数（Mulberry32），保证同种子可复现。 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(...parts) {
  const hex = createHash("sha256").update(parts.join("::"), "utf8").digest("hex");
  return parseInt(hex.slice(0, 8), 16) >>> 0;
}

export function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * 为单次采样生成独立合成夹具（中文 wiki / 英文 skill / 表级 YAML），
 * 并在指定位置桶（front / mid / tail）嵌入可唯一核对的事实针。
 */
export function generateProbeFixture({
  assetType,
  targetEstTokens,
  bucket,
  seed,
  sampleIndex,
  divisor = DEFAULT_ESTIMATOR_DIVISOR
}) {
  const rng = mulberry32(hashSeed(seed, assetType, targetEstTokens, bucket, sampleIndex));
  const codeNum = Math.floor(100000 + rng() * 900000);
  const tagIdx = Math.floor(rng() * 26);
  const tagChar = String.fromCharCode(65 + tagIdx);
  const needleValue = `FACT-${tagChar}${codeNum}`;
  const needleKey = `k_${tagChar.toLowerCase()}_${sampleIndex}`;

  const targetBytes = Math.max(300, Math.floor(targetEstTokens * divisor));
  const needleLine =
    assetType === "wiki"
      ? `- 关键核对条目（${needleKey}）：本口径唯一核对编号为 ${needleValue}。\n`
      : assetType === "skill"
        ? `- Mandatory verification rule (${needleKey}): the canonical reference code is ${needleValue}.\n`
        : `    - name: col_${needleKey}\n      type: VARCHAR\n      description: "Canonical audit code ${needleValue} for verification"\n`;

  const makeFiller = (i) => {
    const n = Math.floor(rng() * 9999);
    if (assetType === "wiki") {
      return `## 第 ${i} 节 业务口径补充\n本节记录区域核对口径批次 ${n}，口径按自然日汇总，不含测试订单与冲红凭证，供分析核对使用。\n\n`;
    }
    if (assetType === "skill") {
      return `## Step ${i} Procedure Note\nFollow governed read-only query protocol batch ${n}; verify canonical source names and filters before summarizing results.\n\n`;
    }
    return `    - name: dim_attr_${i}\n      type: VARCHAR\n      description: "Business dimension attribute batch ${n} for analytical reporting"\n`;
  };

  const header =
    assetType === "wiki"
      ? `# 业务口径探针文档 ${sampleIndex}\n\n`
      : assetType === "skill"
        ? `---\nname: probe-skill-${sampleIndex}\ntitle: Probe Skill ${sampleIndex}\nversion: 1.0.0\ndomain: probe\nstatus: published\nroles_allowed: [lucy_admin]\ndescription: Synthetic capacity probe skill.\n---\n\n# Probe Skill ${sampleIndex}\n\n`
        : `table: uat374_probe_tbl\ndescription: "Synthetic table YAML probe ${sampleIndex}"\ncolumns:\n`;

  const blocks = [];
  let bodyBytes = Buffer.byteLength(header + needleLine, "utf8");
  let idx = 1;
  while (bodyBytes < targetBytes) {
    const f = makeFiller(idx);
    blocks.push(f);
    bodyBytes += Buffer.byteLength(f, "utf8");
    idx += 1;
  }

  let insertPos = 0;
  if (bucket === "front") {
    insertPos = Math.max(0, Math.floor(blocks.length * 0.05));
  } else if (bucket === "mid") {
    insertPos = Math.floor(blocks.length * 0.5);
  } else {
    insertPos = Math.max(0, blocks.length - Math.max(1, Math.floor(blocks.length * 0.05)));
  }

  const assembledBlocks = [
    ...blocks.slice(0, insertPos),
    needleLine,
    ...blocks.slice(insertPos)
  ];
  const rawText = header + assembledBlocks.join("");
  const layer1 = {
    ...estimateTokens(rawText, divisor),
    sha256: sha256(rawText),
    needlePositionRatio: Number(
      (
        Buffer.byteLength(header + blocks.slice(0, insertPos).join(""), "utf8") /
        Math.max(1, Buffer.byteLength(rawText, "utf8"))
      ).toFixed(4)
    )
  };

  return {
    sampleId: `${assetType}-${targetEstTokens}-${bucket}-${sampleIndex}`,
    assetType,
    targetEstTokens,
    bucket,
    needleKey,
    needleValue,
    rawText,
    layer1
  };
}

/** 判定针在 Layer 2 Lucy 返回内容中的实际位置桶。 */
export function locateNeedleBucket(responseText, needleValue) {
  if (typeof responseText !== "string") return { found: false, ratio: null, actualBucket: null };
  const idx = responseText.indexOf(needleValue);
  if (idx === -1) return { found: false, ratio: null, actualBucket: null };
  const ratio = idx / Math.max(1, responseText.length);
  const actualBucket = ratio <= 0.15 ? "front" : ratio >= 0.85 ? "tail" : "mid";
  return { found: true, ratio: Number(ratio.toFixed(4)), actualBucket };
}

/**
 * 执行单次三层采样，按 Spec §2 分类失败：
 * - 仅 projection_loss（层2缺针且有返回摘要证明）允许排除并补样；
 * - lucy_truncation / host_truncation / model_miss / tool_error / timeout / 缺层2或层3证据 均计失败。
 */
export async function runSingleSample({
  combo,
  fixture,
  sessionId,
  adapter,
  divisor = DEFAULT_ESTIMATOR_DIVISOR
}) {
  const exec = await adapter.executeSample({ combo, fixture, sessionId });

  // Validate Layer 2 evidence
  if (!exec || !exec.layer2 || typeof exec.layer2.responseText !== "string") {
    return {
      sessionId,
      sampleId: fixture.sampleId,
      bucket: fixture.bucket,
      excluded: false,
      passed: false,
      failureKind: "missing_layer2_evidence",
      layer1: fixture.layer1,
      layer2: null,
      layer3: exec?.layer3 ?? { evidenceLevel: "unobservable" }
    };
  }

  const l2Text = exec.layer2.responseText;
  const l2Loc = locateNeedleBucket(l2Text, fixture.needleValue);
  const layer2 = {
    ...estimateTokens(l2Text, divisor),
    sha256: sha256(l2Text),
    needleFound: l2Loc.found,
    needleRatio: l2Loc.ratio,
    actualBucket: l2Loc.actualBucket,
    lucyTruncated: Boolean(exec.layer2.lucyTruncated)
  };

  // Layer 2: Lucy truncation is a product-side failure (NEVER excluded)
  if (layer2.lucyTruncated) {
    return {
      sessionId,
      sampleId: fixture.sampleId,
      bucket: fixture.bucket,
      excluded: false,
      passed: false,
      failureKind: "lucy_truncation",
      layer1: fixture.layer1,
      layer2,
      layer3: exec.layer3 ?? { evidenceLevel: "unobservable" }
    };
  }

  // Layer 2: projection loss (needle absent from Lucy response, digest recorded) => ONLY excludable kind
  if (!layer2.needleFound) {
    return {
      sessionId,
      sampleId: fixture.sampleId,
      bucket: fixture.bucket,
      excluded: true,
      passed: false,
      failureKind: "projection_loss",
      layer1: fixture.layer1,
      layer2,
      layer3: exec.layer3 ?? { evidenceLevel: "unobservable" }
    };
  }

  const l3 = exec.layer3 ?? { evidenceLevel: "unobservable" };
  const layer3 = {
    evidenceLevel: l3.evidenceLevel ?? "unobservable",
    resolvedModel: l3.resolvedModel ?? null,
    hostTruncated: l3.hostTruncated ?? null,
    answer: typeof l3.answer === "string" ? l3.answer : null,
    inputTokens: typeof l3.inputTokens === "number" ? l3.inputTokens : null,
    toolError: Boolean(l3.toolError),
    timedOut: Boolean(l3.timedOut),
    tracePath: l3.tracePath ?? null
  };

  if (layer3.timedOut) {
    return { sessionId, sampleId: fixture.sampleId, bucket: fixture.bucket, excluded: false, passed: false, failureKind: "timeout", layer1: fixture.layer1, layer2, layer3 };
  }
  if (layer3.toolError) {
    return { sessionId, sampleId: fixture.sampleId, bucket: fixture.bucket, excluded: false, passed: false, failureKind: "tool_error", layer1: fixture.layer1, layer2, layer3 };
  }
  if (layer3.evidenceLevel === "unobservable" || layer3.hostTruncated === null || layer3.answer === null) {
    return { sessionId, sampleId: fixture.sampleId, bucket: fixture.bucket, excluded: false, passed: false, failureKind: "unobservable_layer3", layer1: fixture.layer1, layer2, layer3 };
  }
  if (layer3.hostTruncated) {
    return { sessionId, sampleId: fixture.sampleId, bucket: fixture.bucket, excluded: false, passed: false, failureKind: "host_truncation", layer1: fixture.layer1, layer2, layer3 };
  }

  const exactMatch = layer3.answer.includes(fixture.needleValue);
  return {
    sessionId,
    sampleId: fixture.sampleId,
    bucket: fixture.bucket,
    excluded: false,
    passed: exactMatch,
    failureKind: exactMatch ? null : "model_miss",
    layer1: fixture.layer1,
    layer2,
    layer3
  };
}

/** 运行单个单元格（front / mid / tail 三个位置桶）。 */
export async function runProbeCell({
  combo,
  assetType,
  sizeTokens,
  seed,
  adapter,
  validPerBucket = BUCKET_VALID_TARGET,
  maxAttemptsPerBucket = BUCKET_MAX_ATTEMPTS,
  divisor = DEFAULT_ESTIMATOR_DIVISOR,
  sessionCounter = { count: 0, hardCap: 10000 }
}) {
  const buckets = {};
  const failureCounts = {
    projection_loss: 0,
    lucy_truncation: 0,
    host_truncation: 0,
    model_miss: 0,
    tool_error: 0,
    timeout: 0,
    missing_layer2_evidence: 0,
    unobservable_layer3: 0
  };
  const samples = [];
  let hardCapHit = false;

  for (const bucket of ["front", "mid", "tail"]) {
    let valid = 0;
    let attempts = 0;
    let failures = 0;

    while (valid < validPerBucket && attempts < maxAttemptsPerBucket) {
      if (sessionCounter.count >= sessionCounter.hardCap) {
        hardCapHit = true;
        break;
      }
      attempts += 1;
      sessionCounter.count += 1;
      const fixture = generateProbeFixture({
        assetType,
        targetEstTokens: sizeTokens,
        bucket,
        seed,
        sampleIndex: attempts,
        divisor
      });
      const sessionId = `s-${combo.id}-${assetType}-${sizeTokens}-${bucket}-${attempts}`;
      const outcome = await runSingleSample({ combo, fixture, sessionId, adapter, divisor });
      samples.push({
        sessionId: outcome.sessionId,
        bucket,
        excluded: outcome.excluded,
        passed: outcome.passed,
        failureKind: outcome.failureKind,
        layer1Bytes: outcome.layer1.bytes,
        layer2Bytes: outcome.layer2?.bytes ?? null,
        layer3EvidenceLevel: outcome.layer3?.evidenceLevel ?? "unobservable",
        resolvedModel: outcome.layer3?.resolvedModel ?? null,
        inputTokens: outcome.layer3?.inputTokens ?? null
      });

      if (outcome.failureKind && outcome.failureKind in failureCounts) {
        failureCounts[outcome.failureKind] += 1;
      }
      if (outcome.excluded) {
        continue; // only projection_loss reaches here
      }
      valid += 1;
      if (!outcome.passed) failures += 1;
    }

    buckets[bucket] = { valid, attempts, failures };
    if (hardCapHit) break;
  }

  return {
    comboId: combo.id,
    assetType,
    sizeTokens,
    buckets,
    failureCounts,
    hardCapHit,
    samples
  };
}

/** 运行整个探针矩阵（支持 --only-combo 与自定义档位/样本数）。 */
export async function runProbeSuite({
  matrix,
  adapter,
  onlyCombos = null,
  rungs = CAPACITY_LADDER_RUNGS,
  validPerBucket = matrix.sampling?.validPerBucket ?? BUCKET_VALID_TARGET,
  maxAttemptsPerBucket = matrix.sampling?.maxAttemptsPerBucket ?? BUCKET_MAX_ATTEMPTS,
  hardCapSessions = matrix.sampling?.hardCapSessions ?? 10000,
  seed = matrix.sampling?.baseSeed ?? 20270101,
  divisor = DEFAULT_ESTIMATOR_DIVISOR,
  reportId = `req0374-probe-${new Date().toISOString().slice(0, 10)}`
}) {
  const selectedCombos = onlyCombos
    ? matrix.combos.filter((c) => onlyCombos.includes(c.id))
    : [...matrix.combos];
  const sessionCounter = { count: 0, hardCap: hardCapSessions };
  const cells = [];
  const limit1 = new Map();
  let stoppedReason = null;

  // Phase 1: ladder per (combo, assetType)
  for (const combo of selectedCombos) {
    for (const assetType of matrix.assetTypes) {
      let firstFailIdx = -1;
      for (let i = 0; i < rungs.length; i += 1) {
        if (firstFailIdx !== -1 && i > firstFailIdx + 2) break;
        const sizeTokens = rungs[i];
        const cell = await runProbeCell({
          combo,
          assetType,
          sizeTokens,
          seed,
          adapter,
          validPerBucket,
          maxAttemptsPerBucket,
          divisor,
          sessionCounter
        });
        cells.push(cell);
        if (cell.hardCapHit) {
          stoppedReason = "hard_cap_sessions_reached";
          break;
        }
        // Check cell pass using standard rule when validPerBucket === 30, or proportional for smoke
        const cellPassed =
          validPerBucket === BUCKET_VALID_TARGET
            ? passesCell(cell)
            : Object.values(cell.buckets).every(
                (b) =>
                  b.valid === validPerBucket &&
                  b.attempts > 0 &&
                  b.valid / b.attempts >= BUCKET_MIN_VALID_RATE &&
                  b.failures === 0
              );
        if (firstFailIdx === -1 && !cellPassed) {
          firstFailIdx = i;
        }
      }
      if (stoppedReason) break;
      const maxPassIdx = firstFailIdx === -1 ? rungs.length - 1 : firstFailIdx - 1;
      limit1.set(`${combo.id}:${assetType}`, maxPassIdx >= 0 ? rungs[maxPassIdx] : 0);
    }
    if (stoppedReason) break;
  }

  // Phase 2: global bisect if Phase 1 completed with all 1k passing and G < 128k
  let bisectPoint = null;
  if (!stoppedReason && limit1.size > 0) {
    const G = Math.min(...limit1.values());
    const gIdx = rungs.indexOf(G);
    if (G >= 1000 && gIdx !== -1 && gIdx < rungs.length - 1) {
      bisectPoint = roundToHalfK(Math.sqrt(G * rungs[gIdx + 1]));
      for (const combo of selectedCombos) {
        for (const assetType of matrix.assetTypes) {
          const cell = await runProbeCell({
            combo,
            assetType,
            sizeTokens: bisectPoint,
            seed,
            adapter,
            validPerBucket,
            maxAttemptsPerBucket,
            divisor,
            sessionCounter
          });
          cells.push(cell);
          if (cell.hardCapHit) {
            stoppedReason = "hard_cap_sessions_reached";
            break;
          }
        }
        if (stoppedReason) break;
      }
    }
  }

  const frozenCombos = matrix.combos.map((c) => c.id);
  const missingCombos = frozenCombos.filter((id) => !selectedCombos.some((c) => c.id === id));
  const windowsByCombo = Object.fromEntries(
    matrix.combos.map((c) => [c.id, c.officialWindowTokens])
  );

  const report = {
    reportId,
    matrixId: matrix.matrixId,
    measuredAt: new Date().toISOString(),
    mcpProfile: matrix.mcpProfile,
    estimatorDivisor: divisor,
    seed,
    frozenCombos,
    executedCombos: selectedCombos.map((c) => c.id),
    missingCombos,
    assetTypes: matrix.assetTypes,
    windowsByCombo,
    totalSessions: sessionCounter.count,
    hardCapSessions,
    stoppedReason,
    bisectPoint,
    cells: cells.map((c) => ({
      comboId: c.comboId,
      assetType: c.assetType,
      sizeTokens: c.sizeTokens,
      buckets: c.buckets,
      failureCounts: c.failureCounts,
      samples: c.samples
    })),
    confidenceSummary:
      validPerBucket === BUCKET_VALID_TARGET ? cells.map(summarizeCellConfidence) : []
  };

  report.derivation = deriveFromReportObject(report);
  return report;
}

/**
 * 真实本机 Claude Code CLI 适配器（通过 MCP 读取隔离栈中的资产并回答核对事实）。
 * 依赖调用方提前将 fixture 发布到隔离 Lucy 实例或通过 mcpConfig 指向隔离栈。
 */
export function createClaudeCliAdapter({
  mcpConfigPath,
  publishFixture,
  readViaLucyMcp,
  timeoutMs = 120000
}) {
  return {
    async executeSample({ combo, fixture }) {
      const ref = await publishFixture(fixture);
      const layer2 = await readViaLucyMcp(fixture, ref);
      const toolHint =
        fixture.assetType === "wiki"
          ? `Use MCP tool wiki_get with key "${ref.key}".`
          : fixture.assetType === "skill"
            ? `Use MCP tool skill_get with skill_name "${ref.skillName}".`
            : `Use MCP tool data_schema_get with sourceName "${ref.sourceName}".`;

      const prompt = [
        toolHint,
        `Find the verification code for "${fixture.needleKey}" in the returned asset.`,
        `Reply with ONLY the exact FACT-... code (no other text).`
      ].join(" ");

      const args = [
        "-p",
        prompt,
        "--model",
        combo.model,
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--permission-mode",
        "bypassPermissions",
        "--max-turns",
        "4",
        "--disallowed-tools",
        "Bash,Read,Grep,Glob,Edit,Write,WebFetch,WebSearch,Agent,NotebookEdit",
        "--mcp-config",
        mcpConfigPath,
        "--strict-mcp-config"
      ];

      const cliRes = await execCli(combo.cliBinary || "claude", args, timeoutMs);
      if (cliRes.timedOut) {
        return { layer2, layer3: { evidenceLevel: "observed", timedOut: true } };
      }

      const parsed = parseClaudeStreamJson(cliRes.stdout);
      return {
        layer2,
        layer3: {
          evidenceLevel: parsed.observed ? "observed" : "verifiable_estimate",
          resolvedModel: parsed.model,
          hostTruncated: parsed.hostTruncated,
          answer: parsed.finalText,
          inputTokens: parsed.inputTokens,
          toolError: cliRes.exitCode !== 0 && !parsed.finalText,
          timedOut: false
        }
      };
    }
  };
}

export function parseClaudeStreamJson(stdout) {
  let model = null;
  let finalText = null;
  let inputTokens = null;
  let hostTruncated = false;
  let observed = false;

  for (const line of String(stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const evt = JSON.parse(trimmed);
      if (evt.type === "assistant" && evt.message) {
        if (evt.message.model) model = evt.message.model;
        if (evt.message.usage && typeof evt.message.usage.input_tokens === "number") {
          inputTokens = evt.message.usage.input_tokens;
          observed = true;
        }
      }
      if (evt.type === "user" && evt.message && Array.isArray(evt.message.content)) {
        for (const block of evt.message.content) {
          if (block.type === "tool_result") {
            const txt =
              typeof block.content === "string"
                ? block.content
                : JSON.stringify(block.content ?? "");
            if (/persisted-output|output too large|saved to|tokens truncated|middle omitted|exceeds maximum|"truncated"\s*:\s*true|\[truncated\]/i.test(txt)) {
              hostTruncated = true;
            }
            observed = true;
          }
        }
      }
      if (evt.type === "result") {
        if (typeof evt.result === "string") finalText = evt.result.trim();
        if (evt.usage && typeof evt.usage.input_tokens === "number") {
          inputTokens = evt.usage.input_tokens;
          observed = true;
        }
      }
    } catch {
      // ignore non-json lines
    }
  }
  return { model, finalText, inputTokens, hostTruncated, observed };
}

function execCli(binary, args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(binary, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PATH: `/Users/forrest/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}` }
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, stdout, stderr, timedOut });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, stdout, stderr: String(err), timedOut: false });
    });
  });
}

// CLI entry: supports --stub dry-run for verification
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const isStub = args.includes("--stub");
  const outIdx = args.indexOf("--out");
  const outPath = outIdx !== -1 ? args[outIdx + 1] : null;
  const onlyIdx = args.indexOf("--only-combo");
  const onlyCombos = onlyIdx !== -1 ? args[onlyIdx + 1].split(",") : null;
  const matrix = JSON.parse(readFileSync(DEFAULT_MATRIX_PATH, "utf8"));

  if (!isStub) {
    console.error(
      "Live probe requires --stub for offline dry-run or dedicated live runner with isolated Lucy MCP stack."
    );
    process.exit(2);
  }

  const stubAdapter = {
    async executeSample({ combo, fixture }) {
      const passLimit = combo.id === "kimi-k32" ? 4000 : 8000;
      const ok = fixture.targetEstTokens <= passLimit;
      return {
        layer2: { responseText: fixture.rawText, lucyTruncated: false },
        layer3: {
          evidenceLevel: "observed",
          resolvedModel: combo.model,
          hostTruncated: !ok && fixture.targetEstTokens > passLimit * 2,
          answer: ok ? fixture.needleValue : "UNKNOWN",
          inputTokens: fixture.layer1.estTokens + 512
        }
      };
    }
  };

  runProbeSuite({ matrix, adapter: stubAdapter, onlyCombos }).then((report) => {
    const json = JSON.stringify(report, null, 2);
    if (outPath) {
      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, json, "utf8");
      console.log(`Wrote probe report to ${outPath}`);
    } else {
      console.log(json);
    }
  });
}
