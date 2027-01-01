#!/usr/bin/env node
/**
 * REQ-0375 P1-1 — B1 离线作者脚本与内置 TypeScript 执行器对拍门禁。
 *
 * 真实执行：
 *   1. 离线 Python：`.cursor/skills/lucy-semantic-author/scripts/lint-semantic-yaml.py`
 *      与 `.cursor/skills/lucy-semantic-reviewer/scripts/review.py`；
 *   2. 内置 TS：`webui/server/ops/authoring-engine.ts` 的 `executeAuthoring`
 *      （经 webui/node_modules 的 tsx loader 或 tsx 二进制）；
 *   3. 对同一份合成源文件比较 PASS/拒绝结论、稳定诊断码、告警等级与候选产物字节。
 *
 * 失败即退出非零：
 *   - 任一夹具未达到双方显式期望；
 *   - 出现兼容矩阵未声明的结果/诊断码/等级差异；
 *   - 兼容矩阵存在过时或未出现的条目；
 *   - 离线或内置任一侧改写了候选字节；
 *   - 生成用例两次产物不一致，或其产物被对应离线工具拒绝。
 *
 * 兼容矩阵：scripts/gates/authoring-parity.compatibility-matrix.json
 * 夹具：    scripts/gates/authoring-parity.fixtures.mjs
 * 用法：    node scripts/gates/authoring-parity.mjs [--json] [--self-test]
 *   `--offline-kit-root` 可指向另一份 20261229.8 离线作者包做版本对照（默认仓内 .cursor/skills）。
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildParityCases,
  PARITY_FIXTURE_META,
  SOURCE_REVISION,
  SURFACES
} from "./authoring-parity.fixtures.mjs";

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const STEP_IDS = [
  "orchestrate",
  "semantic_author",
  "semantic_review",
  "wiki_author",
  "procedure_author",
  "eval_author",
  "bundle_check",
  "dependency_check"
];
const ALLOWED_DIMENSIONS = new Set(["offline_absent", "outcome", "code", "severity"]);
const SEVERITY_BY_REVIEW_LEVEL = { FAIL: "blocking", REVIEW: "warning" };

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function stable(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
}

/**
 * 离线 lint 输出是面向人的文本。这里把每条错误稳定归一为 Spec/内置执行器使用的
 * 诊断码；任何未覆盖的新文案必须显式补映射，禁止当作通过或忽略。
 */
export function lintDiagnosticCode(message) {
  const text = String(message);
  const rules = [
    [/OVERLAY_FIELD_IN_MANIFEST/u, "OVERLAY_FIELD_IN_MANIFEST"],
    [/OVERLAY_MISSING_TABLE|must declare table:/u, "OVERLAY_MISSING_TABLE"],
    [/has table\/sql but only computed columns/u, "OVERLAY_MISSING_TABLE"],
    [/standalone source must declare physical columns/u, "MISSING_PHYSICAL_COLUMN"],
    [/missing physical column/iu, "MISSING_PHYSICAL_COLUMN"],
    [/undeclared physical column/iu, "MISSING_PHYSICAL_COLUMN"],
    [/measure row_count/u, "ROW_COUNT_MEASURE_REQUIRED"],
    [/duplicate measure row_count/u, "ROW_COUNT_MEASURE_REQUIRED"],
    [/duplicate column/iu, "DUPLICATE_COLUMN"],
    [/column requires a non-empty name/u, "MISSING_FIELD"],
    [/\.type: expected/u, "INVALID_COLUMN_TYPE"],
    [/nullable contradicts/iu, "INVALID_COLUMN_TYPE"],
    [/semantic type must be/iu, "INVALID_COLUMN_TYPE"],
    [/grain .* not present|duplicate grain columns|grain must be/iu, "GRAIN_COLUMN_ABSENT"],
    [/source grain not supplied|overlay grain references need composed Manifest validation/u, "GRAIN_UNVERIFIED"],
    [/\.relationship: expected/u, "INVALID_JOIN_RELATIONSHIP"],
    [/join entry must be a mapping|joins?\[.*required non-empty string|\.on: required non-empty string|\.to: required non-empty string/u, "INVALID_JOIN_RELATIONSHIP"],
    [/cannot parse YAML/iu, "INVALID_YAML"],
    [/top-level must be a mapping|expected schema manifest or named source|tables must be a mapping|columns must be a list/u, "MISSING_FIELD"]
  ];
  for (const [pattern, code] of rules) {
    if (pattern.test(text)) return code;
  }
  return undefined;
}

/**
 * 将离线工具报告归一为 {status, exit, codes, severities}。
 * lint 仅给出 errors；review 给出 findings（level FAIL/REVIEW）。
 */
export function normalizeOfflineReport(tool, report) {
  const codes = new Set();
  const severities = new Map();
  const unmapped = [];
  const add = (code, severity) => {
    codes.add(code);
    if (!severities.has(code)) severities.set(code, new Set());
    severities.get(code).add(severity);
  };
  if (tool === "lint") {
    for (const message of Array.isArray(report.errors) ? report.errors : []) {
      const code = lintDiagnosticCode(message);
      if (!code) {
        unmapped.push(String(message));
        continue;
      }
      add(code, "blocking");
    }
  } else if (tool === "review") {
    for (const finding of Array.isArray(report.findings) ? report.findings : []) {
      const level = finding?.level;
      const severity = SEVERITY_BY_REVIEW_LEVEL[level];
      if (!severity) {
        unmapped.push(`unknown finding level: ${JSON.stringify(finding)}`);
        continue;
      }
      let code = String(finding?.code ?? "");
      if (code === "STRUCTURE") {
        code = lintDiagnosticCode(finding?.at) ?? "";
      }
      if (!code) {
        unmapped.push(`unmapped structure finding: ${JSON.stringify(finding)}`);
        continue;
      }
      add(code, severity);
    }
  } else {
    throw new Error(`未知离线工具：${tool}`);
  }
  return {
    status: report.status,
    codes: [...codes].sort(),
    severities,
    unmapped
  };
}

function safeSignature(entries) {
  return entries.map((entry) => stable(entry)).join("\n");
}

/**
 * 纯函数：对照单个用例的观测与矩阵条目，返回错误列表与实际消耗的矩阵条目 ID。
 * 供真实运行与 --self-test 共用，确保门禁比较器本身可失败。
 */
export function matchCaseObservations(observation, matrixEntries) {
  const errors = [];
  const used = new Set();
  const entriesForCase = matrixEntries.filter((entry) => entry.case_id === observation.case_id);

  if (observation.offline_absent) {
    const candidates = entriesForCase.filter((entry) => entry.dimension === "offline_absent");
    if (candidates.length !== 1) {
      errors.push(
        `${observation.case_id}: offline 为空但矩阵需恰好 1 条 offline_absent 条目，实际 ${candidates.length}`
      );
    }
    for (const entry of candidates) {
      used.add(entry.id);
      if (entry.offline !== null) {
        errors.push(`${observation.case_id}: offline_absent 条目 ${entry.id} 的 offline 必须为 null`);
      }
      if (entry.builtin !== observation.builtin_status) {
        errors.push(
          `${observation.case_id}: offline_absent 条目 ${entry.id} 期望 builtin=${observation.builtin_status}，实际 ${String(entry.builtin)}`
        );
      }
    }
    if (entriesForCase.some((entry) => entry.dimension !== "offline_absent")) {
      for (const entry of entriesForCase) {
        if (entry.dimension !== "offline_absent") {
          errors.push(`${observation.case_id}: offline 为空时不得声明 ${entry.dimension} 差异（${entry.id}）`);
        }
      }
    }
    return { errors, used };
  }

  // 结果通过/拒绝判定不一致时必须声明 outcome 差异。
  const outcomeMismatch = observation.offline_pass !== observation.builtin_pass;
  const outcomeEntries = entriesForCase.filter((entry) => entry.dimension === "outcome");
  if (outcomeMismatch) {
    const match = outcomeEntries.find(
      (entry) =>
        entry.offline === observation.offline_status &&
        entry.builtin === observation.builtin_status
    );
    if (!match) {
      errors.push(
        `${observation.case_id}: 结果等级差异未在矩阵声明（offline=${observation.offline_status}, builtin=${observation.builtin_status}）`
      );
    } else {
      used.add(match.id);
    }
  } else if (outcomeEntries.length > 0) {
    for (const entry of outcomeEntries) {
      errors.push(`${observation.case_id}: 矩阵 outcome 条目 ${entry.id} 已不再出现，需移除`);
    }
  }

  // 诊断码集合差异。
  const offlineOnly = new Set(
    observation.offline_codes.filter((code) => !observation.builtin_codes.includes(code))
  );
  const builtinOnly = new Set(
    observation.builtin_codes.filter((code) => !observation.offline_codes.includes(code))
  );
  const commonCodes = observation.offline_codes.filter((code) =>
    observation.builtin_codes.includes(code)
  );
  const codeEntries = entriesForCase.filter((entry) => entry.dimension === "code");
  const matchedPairs = commonCodes.map((code) => ({
    offline_code: code,
    builtin_code: code
  }));
  for (const entry of codeEntries) {
    const off = entry.offline;
    const bi = entry.builtin;
    if (off && bi) {
      if (!offlineOnly.has(off) || !builtinOnly.has(bi)) {
        errors.push(
          `${observation.case_id}: 矩阵 code 条目 ${entry.id}（${off} ↔ ${bi}）与实际诊断不匹配或已过时`
        );
        continue;
      }
      offlineOnly.delete(off);
      builtinOnly.delete(bi);
      matchedPairs.push({ offline_code: off, builtin_code: bi });
      used.add(entry.id);
    } else if (off) {
      if (!offlineOnly.has(off)) {
        errors.push(`${observation.case_id}: 矩阵 code 条目 ${entry.id} 的离线码 ${off} 未出现或已过时`);
        continue;
      }
      offlineOnly.delete(off);
      used.add(entry.id);
    } else if (bi) {
      if (!builtinOnly.has(bi)) {
        errors.push(`${observation.case_id}: 矩阵 code 条目 ${entry.id} 的内置码 ${bi} 未出现或已过时`);
        continue;
      }
      builtinOnly.delete(bi);
      used.add(entry.id);
    } else {
      errors.push(`${observation.case_id}: 矩阵 code 条目 ${entry.id} 的 offline/builtin 不能同时为空`);
    }
  }
  for (const code of [...offlineOnly].sort()) {
    errors.push(`${observation.case_id}: 离线诊断码 ${code} 未在内置侧出现且未在矩阵声明`);
  }
  for (const code of [...builtinOnly].sort()) {
    errors.push(`${observation.case_id}: 内置诊断码 ${code} 未在离线侧出现且未在矩阵声明`);
  }

  // 相同码（含矩阵配对码）的告警等级必须一致；等级差异同样需显式声明。
  const severityEntries = entriesForCase.filter((entry) => entry.dimension === "severity");
  const observedSeverityDiffs = [];
  for (const pair of matchedPairs) {
    const off = [...(observation.offline_severities[pair.offline_code] ?? [])].sort().join(",");
    const bi = [...(observation.builtin_severities[pair.builtin_code] ?? [])].sort().join(",");
    if (off !== bi) {
      observedSeverityDiffs.push({ ...pair, offline: off, builtin: bi });
    }
  }
  for (const diff of observedSeverityDiffs) {
    const match = severityEntries.find(
      (entry) =>
        entry.offline_code === diff.offline_code &&
        entry.builtin_code === diff.builtin_code &&
        entry.offline === diff.offline &&
        entry.builtin === diff.builtin
    );
    if (!match) {
      errors.push(
        `${observation.case_id}: 诊断 ${diff.offline_code}↔${diff.builtin_code} 等级差异未声明（offline=${diff.offline}, builtin=${diff.builtin}）`
      );
    } else {
      used.add(match.id);
    }
  }
  for (const entry of severityEntries) {
    if (!used.has(entry.id)) {
      errors.push(
        `${observation.case_id}: 矩阵 severity 条目 ${entry.id} 未出现或字段与实际不符，需复核移除`
      );
    }
  }

  return { errors, used };
}

export function selfCheck() {
  const errors = [];
  const base = {
    case_id: "self",
    offline_absent: false,
    offline_status: "FAIL",
    builtin_status: "needs_review",
    offline_pass: false,
    builtin_pass: false,
    offline_codes: ["B", "A"],
    builtin_codes: ["A", "C"],
    offline_severities: { A: ["blocking"], B: ["blocking"] },
    builtin_severities: { A: ["warning"], C: ["warning"] }
  };
  const entries = [
    {
      id: "e1",
      case_id: "self",
      dimension: "code",
      offline: "B",
      builtin: "C"
    },
    {
      id: "e2",
      case_id: "self",
      dimension: "severity",
      offline_code: "B",
      builtin_code: "C",
      offline: "blocking",
      builtin: "warning"
    }
  ];
  // A 的等级差异未声明（offline blocking vs builtin warning）→ 必须报错。
  const undeclared = matchCaseObservations(base, entries);
  if (!undeclared.errors.some((msg) => msg.includes("等级差异"))) {
    errors.push("self-check: 未声明的告警等级差异未被拒绝");
  }
  // B↔C 配对已声明；补上 A↔A 等级差异声明后应零错误。
  const complete = matchCaseObservations(base, [
    ...entries,
    {
      id: "e3",
      case_id: "self",
      dimension: "severity",
      offline_code: "A",
      builtin_code: "A",
      offline: "blocking",
      builtin: "warning"
    }
  ]);
  if (complete.errors.length !== 0) {
    errors.push(`self-check: 完整矩阵仍报错：${complete.errors.join("; ")}`);
  }
  // 未声明的结果等级差异必须报错。
  const outcome = matchCaseObservations(
    { ...base, offline_pass: true, offline_status: "PASS", builtin_pass: false },
    [
      ...entries,
      {
        id: "e3",
        case_id: "self",
        dimension: "severity",
        offline_code: "A",
        builtin_code: "A",
        offline: "blocking",
        builtin: "warning"
      }
    ]
  );
  if (!outcome.errors.some((msg) => msg.includes("结果等级差异"))) {
    errors.push("self-check: 未声明的结果等级差异未被拒绝");
  }
  // 过时 matrix 条目必须报错。
  const stale = matchCaseObservations(
    {
      ...base,
      offline_codes: ["A"],
      builtin_codes: ["A", "C"],
      offline_severities: { A: ["blocking"] },
      builtin_severities: { A: ["blocking"], C: ["blocking"] }
    },
    [
      {
        id: "stale",
        case_id: "self",
        dimension: "code",
        offline: "B",
        builtin: "C"
      }
    ]
  );
  if (!stale.errors.some((msg) => msg.includes("已过时"))) {
    errors.push("self-check: 过时矩阵条目未被拒绝");
  }
  // offline_absent 必须且只能声明一次。
  const absentMissing = matchCaseObservations(
    { case_id: "self", offline_absent: true, builtin_status: "ready" },
    []
  );
  if (!absentMissing.errors.some((msg) => msg.includes("offline_absent"))) {
    errors.push("self-check: offline 缺失未要求矩阵条目");
  }
  return errors;
}

function readFixtureOptions(argv) {
  const options = {
    root: SCRIPT_ROOT,
    matrixPath: resolve(SCRIPT_ROOT, "scripts/gates/authoring-parity.compatibility-matrix.json"),
    offlineKitRoot: undefined,
    json: false,
    selfTest: false,
    keepTmp: false,
    caseId: undefined
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--self-test") options.selfTest = true;
    else if (arg === "--keep-tmp") options.keepTmp = true;
    else if (arg === "--root") options.root = resolve(argv[++i]);
    else if (arg === "--matrix") options.matrixPath = resolve(argv[++i]);
    else if (arg === "--offline-kit-root") options.offlineKitRoot = resolve(argv[++i]);
    else if (arg === "--case") options.caseId = argv[++i];
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

function validateMatrix(raw, cases) {
  const errors = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { errors: ["兼容矩阵顶层必须是对象"], entries: [] };
  }
  if (raw.format_version !== 1) errors.push("兼容矩阵 format_version 必须为 1");
  if (raw.source_revision !== SOURCE_REVISION) {
    errors.push(`兼容矩阵 source_revision 应为 ${SOURCE_REVISION}，实际 ${String(raw.source_revision)}`);
  }
  if (raw.offline_kit_revision !== SOURCE_REVISION) {
    errors.push(
      `兼容矩阵 offline_kit_revision 应为 ${SOURCE_REVISION}，实际 ${String(raw.offline_kit_revision)}`
    );
  }
  if (typeof raw.builtin_executor !== "string" || !raw.builtin_executor.trim()) {
    errors.push("兼容矩阵缺少 builtin_executor");
  }
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  if (!Array.isArray(raw.entries)) errors.push("兼容矩阵 entries 必须是数组");
  const knownCases = new Map(cases.map((item) => [item.id, item]));
  const seenIds = new Set();
  for (const [index, entry] of entries.entries()) {
    const label = `矩阵条目[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${label}: 必须是对象`);
      continue;
    }
    if (typeof entry.id !== "string" || !entry.id.trim()) errors.push(`${label}: 缺少 id`);
    else if (seenIds.has(entry.id)) errors.push(`${label}: id 重复 ${entry.id}`);
    else seenIds.add(entry.id);
    if (!ALLOWED_DIMENSIONS.has(entry.dimension)) {
      errors.push(`${label}: dimension 非法 ${String(entry.dimension)}`);
      continue;
    }
    if (!SURFACES.includes(entry.surface)) errors.push(`${label}: surface 非法 ${String(entry.surface)}`);
    const fixture = knownCases.get(entry.case_id);
    if (!fixture) {
      errors.push(`${label}: case_id 不存在 ${String(entry.case_id)}`);
    } else if (fixture.surface !== entry.surface) {
      errors.push(
        `${label}: surface=${entry.surface} 与夹具 ${entry.case_id} 的 ${fixture.surface} 不一致`
      );
    }
    if (typeof entry.explanation !== "string" || entry.explanation.trim().length < 12) {
      errors.push(`${label}: 必须给出可审阅的版本差异说明（explanation）`);
    }
    if (typeof entry.version_basis !== "string" || !entry.version_basis.trim()) {
      errors.push(`${label}: 缺少 version_basis`);
    }
    if (entry.dimension === "offline_absent") {
      if (entry.offline !== null) errors.push(`${label}: offline_absent 的 offline 必须为 null`);
      if (typeof entry.builtin !== "string" || !entry.builtin.trim()) {
        errors.push(`${label}: offline_absent 需要 builtin 状态`);
      }
    } else if (entry.dimension === "outcome") {
      if (typeof entry.offline !== "string" || typeof entry.builtin !== "string") {
        errors.push(`${label}: outcome 需要 offline/builtin 状态字符串`);
      }
    } else if (entry.dimension === "code") {
      const hasOffline = typeof entry.offline === "string" && entry.offline.trim();
      const hasBuiltin = typeof entry.builtin === "string" && entry.builtin.trim();
      if (!hasOffline && !hasBuiltin) {
        errors.push(`${label}: code 条目至少需要 offline 或 builtin 之一`);
      }
    } else if (entry.dimension === "severity") {
      for (const key of ["offline_code", "builtin_code", "offline", "builtin"]) {
        if (typeof entry[key] !== "string" || !entry[key].trim()) {
          errors.push(`${label}: severity 条目缺少 ${key}`);
        }
      }
    }
  }
  return { errors, entries };
}

function validateCases(cases, matrixEntries, availableOfflineTools) {
  const errors = [];
  const ids = new Set();
  const coverage = new Map(SURFACES.map((surface) => [surface, { positive: 0, negative: 0 }]));
  for (const item of cases) {
    if (typeof item.id !== "string" || !item.id.trim()) {
      errors.push("夹具缺少 id");
      continue;
    }
    if (ids.has(item.id)) errors.push(`夹具 id 重复：${item.id}`);
    ids.add(item.id);
    if (!SURFACES.includes(item.surface)) {
      errors.push(`${item.id}: surface 非法 ${String(item.surface)}`);
      continue;
    }
    if (!["positive", "negative"].includes(item.polarity)) {
      errors.push(`${item.id}: polarity 必须是 positive 或 negative`);
      continue;
    }
    coverage.get(item.surface)[item.polarity] += 1;
    const expect = item.builtin?.expect;
    if (!expect || typeof expect.status !== "string" || !Array.isArray(expect.codes)) {
      errors.push(`${item.id}: builtin.expect 需要 status 与 codes`);
    } else {
      if (item.polarity === "positive" && expect.status !== "ready") {
        errors.push(`${item.id}: 正向夹具内置期望应为 ready`);
      }
      if (item.polarity === "negative" && expect.status === "ready") {
        errors.push(`${item.id}: 负向夹具内置期望不得为 ready`);
      }
    }
    const files = item.files ?? {};
    if (item.offline) {
      if (!availableOfflineTools.includes(item.offline.tool)) {
        errors.push(`${item.id}: 未知离线工具 ${String(item.offline.tool)}`);
      }
      if (Object.keys(files).length === 0 && item.mode !== "generate") {
        errors.push(`${item.id}: 离线夹具缺少源文件`);
      }
      const offlineExpect = item.offline.expect;
      if (
        !offlineExpect ||
        !Number.isInteger(offlineExpect.exit) ||
        typeof offlineExpect.status !== "string" ||
        !Array.isArray(offlineExpect.codes)
      ) {
        errors.push(`${item.id}: offline.expect 需要 exit/status/codes`);
      }
    }
    if (item.mode === "generate") {
      if (typeof item.candidate_path !== "string" || !item.candidate_path) {
        errors.push(`${item.id}: generate 用例必须有 candidate_path`);
      } else if (Object.prototype.hasOwnProperty.call(files, item.candidate_path)) {
        errors.push(`${item.id}: generate 用例的 candidate_path 不得预置源文件`);
      }
    } else if (item.candidate_path) {
      if (!Object.prototype.hasOwnProperty.call(files, item.candidate_path)) {
        errors.push(`${item.id}: candidate_path ${item.candidate_path} 不在 files 中`);
      }
    }
    const hasOfflineAbsent = matrixEntries.some(
      (entry) => entry.case_id === item.id && entry.dimension === "offline_absent"
    );
    if (!item.offline && !hasOfflineAbsent) {
      errors.push(`${item.id}: 缺少离线对比但未在兼容矩阵声明 offline_absent`);
    }
    if (item.offline && hasOfflineAbsent) {
      errors.push(`${item.id}: 已提供离线对比，但仍保留 offline_absent 矩阵条目`);
    }
  }
  for (const [surface, counts] of coverage) {
    if (counts.positive < 1 || counts.negative < 1) {
      errors.push(
        `适用面 ${surface} 覆盖不足：positive=${counts.positive}, negative=${counts.negative}（各至少 1 项）`
      );
    }
  }
  return { errors, coverage };
}

function writeCaseFiles(caseDir, files) {
  for (const [relativePath, content] of Object.entries(files)) {
    const target = resolve(caseDir, relativePath);
    if (!target.startsWith(caseDir + "/")) {
      throw new Error(`夹具路径越界：${relativePath}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
}

function snapshotTree(root) {
  const out = {};
  const walk = (directory) => {
    for (const name of readdirSync(directory).sort()) {
      const full = join(directory, name);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else out[relative(root, full)] = sha256(readFileSync(full));
    }
  };
  walk(root);
  return out;
}

function runOfflineTool({ pythonBin, tools, tool, args, cwd }) {
  const script = tools[tool];
  const proc = spawnSync(pythonBin, ["-B", script, ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024
  });
  if (proc.error) {
    throw new Error(`无法启动 python（${pythonBin}）：${proc.error.message}`);
  }
  let report;
  try {
    report = JSON.parse(proc.stdout);
  } catch {
    throw new Error(
      `离线工具 ${tool} 未输出合法 JSON（exit=${proc.status}）：${(proc.stderr || proc.stdout || "").slice(0, 600)}`
    );
  }
  return { exit: proc.status, report, stderr: proc.stderr };
}

function runTsBatch({ root, inputs }) {
  if (!Array.isArray(inputs) || inputs.length === 0) return { results: [] };
  const runner = resolve(root, "scripts/gates/authoring-parity-ts-runner.ts");
  let command;
  let args;
  const explicitTsx = process.env.TSX_BIN;
  const loader = resolve(root, "webui/node_modules/tsx/dist/loader.mjs");
  const tsxBin = resolve(root, "webui/node_modules/.bin/tsx");
  if (explicitTsx) {
    command = explicitTsx;
    args = [runner];
  } else if (existsSync(loader)) {
    command = process.execPath;
    args = ["--import", loader, runner];
  } else if (existsSync(tsxBin)) {
    command = tsxBin;
    args = [runner];
  } else {
    throw new Error(
      "找不到内置执行器加载器：webui/node_modules/tsx/dist/loader.mjs 或 webui/node_modules/.bin/tsx（可设 TSX_BIN）"
    );
  }
  const proc = spawnSync(command, args, {
    cwd: root,
    input: JSON.stringify({ inputs }),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024
  });
  if (proc.error) throw new Error(`无法启动内置执行器（${command}）：${proc.error.message}`);
  let payload;
  try {
    payload = JSON.parse(proc.stdout);
  } catch {
    throw new Error(
      `内置执行器未输出合法 JSON（exit=${proc.status}）：${(proc.stderr || proc.stdout || "").slice(0, 800)}`
    );
  }
  if (proc.status !== 0 || !payload?.ok) {
    throw new Error(
      `内置执行器失败（exit=${proc.status}）：${payload?.error ?? (proc.stderr || proc.stdout || "").slice(0, 800)}`
    );
  }
  if (!Array.isArray(payload.results) || payload.results.length !== inputs.length) {
    throw new Error("内置执行器返回条数与输入不一致");
  }
  return payload;
}

function checkBuiltinResult({ id, result, payload, expect }) {
  const errors = [];
  if (!result || typeof result !== "object") return [`${id}: 内置结果不是对象`];
  const authoring = result.authoring;
  if (!authoring) return [`${id}: 内置结果缺少 authoring 回执`];
  if (authoring.revision !== SOURCE_REVISION) {
    errors.push(`${id}: revision=${String(authoring.revision)}，应为 ${SOURCE_REVISION}`);
  }
  if (authoring.rules_digest !== payload.rules_digest || !/^[0-9a-f]{64}$/u.test(authoring.rules_digest ?? "")) {
    errors.push(`${id}: rules_digest 与执行器清单摘要不一致`);
  }
  const findings = Array.isArray(result.findings) ? result.findings : [];
  if (authoring.findings_total !== findings.length) {
    errors.push(`${id}: findings_total=${authoring.findings_total} 与 findings 数 ${findings.length} 不一致`);
  }
  const steps = Array.isArray(authoring.steps) ? authoring.steps : [];
  const stepIds = steps.map((step) => step.step_id);
  for (const stepId of STEP_IDS) {
    if (!stepIds.includes(stepId)) errors.push(`${id}: steps 缺少 ${stepId}`);
  }
  if (new Set(stepIds).size !== stepIds.length) errors.push(`${id}: steps 存在重复 step_id`);
  let checksTotal = 0;
  for (const step of steps) {
    checksTotal += Number(step.checks_applied ?? 0);
    if (step.result === "passed" && !(Number(step.checks_applied) > 0)) {
      errors.push(`${id}: passed 步骤 ${step.step_id} 的 checks_applied 必须 > 0`);
    }
    if (!["passed", "failed", "skipped", "unavailable"].includes(step.result)) {
      errors.push(`${id}: 步骤 ${step.step_id} 的 result 非法：${String(step.result)}`);
    }
  }
  if (authoring.checks_applied !== checksTotal) {
    errors.push(`${id}: authoring.checks_applied=${authoring.checks_applied} 与步骤合计 ${checksTotal} 不一致`);
  }
  const expectedDigest = sha256(result.candidate === undefined ? "" : result.candidate);
  if (authoring.candidate_digest !== expectedDigest) {
    errors.push(`${id}: candidate_digest 与候选实际字节摘要不一致`);
  }
  const serialized = JSON.stringify(result);
  if (/"(plan_id|confirm_digest|idempotency_key)"/u.test(serialized)) {
    errors.push(`${id}: 准备结果不得携带提交凭证字段`);
  }
  if (result.status !== expect.status) {
    errors.push(`${id}: 内置 status=${String(result.status)}，期望 ${expect.status}`);
  }
  const codes = [...new Set(findings.map((finding) => finding.code))].sort();
  const expectedCodes = [...new Set(expect.codes)].sort();
  if (stable(codes) !== stable(expectedCodes)) {
    errors.push(`${id}: 内置诊断码 ${JSON.stringify(codes)}，期望 ${JSON.stringify(expectedCodes)}`);
  }
  if (expect.steps) {
    for (const [stepId, expectedResult] of Object.entries(expect.steps)) {
      const step = steps.find((item) => item.step_id === stepId);
      if (!step) errors.push(`${id}: 缺少步骤 ${stepId}`);
      else if (step.result !== expectedResult) {
        errors.push(`${id}: 步骤 ${stepId} result=${step.result}，期望 ${expectedResult}`);
      }
    }
  }
  if (expect.next_step) {
    if (stable(result.next_step) !== stable(expect.next_step)) {
      errors.push(
        `${id}: next_step=${JSON.stringify(result.next_step)}，期望 ${JSON.stringify(expect.next_step)}`
      );
    }
  }
  if (expect.candidateAbsent && result.candidate !== undefined) {
    errors.push(`${id}: 期望无候选，但返回了 candidate`);
  }
  if (expect.candidateJson !== undefined) {
    if (typeof result.candidate !== "string") {
      errors.push(`${id}: 期望 JSON 候选，但未返回 candidate`);
    } else {
      try {
        const actual = JSON.parse(result.candidate);
        if (stable(actual) !== stable(expect.candidateJson)) {
          errors.push(
            `${id}: 候选 JSON=${JSON.stringify(actual)}，期望 ${JSON.stringify(expect.candidateJson)}`
          );
        }
      } catch (error) {
        errors.push(`${id}: 候选不是合法 JSON：${error.message}`);
      }
    }
  }
  if (expect.candidateContains) {
    if (typeof result.candidate !== "string") {
      errors.push(`${id}: 期望候选包含文本，但未返回 candidate`);
    } else {
      for (const text of expect.candidateContains) {
        if (!result.candidate.includes(text)) {
          errors.push(`${id}: 候选缺少期望文本：${text}`);
        }
      }
    }
  }
  if (expect.changes) {
    const actual = (Array.isArray(result.changes) ? result.changes : []).map((change) => [
      change.item,
      change.action
    ]);
    if (stable(actual) !== stable(expect.changes)) {
      errors.push(`${id}: changes=${JSON.stringify(actual)}，期望 ${JSON.stringify(expect.changes)}`);
    }
  }
  return errors;
}

export function runAuthoringParity(options = {}) {
  const root = resolve(options.root ?? SCRIPT_ROOT);
  const offlineKitRoot = resolve(root, options.offlineKitRoot ?? ".cursor/skills");
  const pythonBin = options.pythonBin ?? process.env.PYTHON_BIN ?? "python3";
  const matrixPath =
    options.matrixPath ??
    resolve(root, "scripts/gates/authoring-parity.compatibility-matrix.json");
  const errors = [];
  const selfErrors = selfCheck();
  errors.push(...selfErrors.map((message) => `比较器自检失败：${message}`));

  const allCases = buildParityCases();
  let matrixRaw;
  try {
    matrixRaw = JSON.parse(readFileSync(matrixPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      errors: [...errors, `无法读取兼容矩阵 ${matrixPath}：${error.message}`],
      cases: [],
      matrix_entries_used: []
    };
  }
  const matrixCheck = validateMatrix(matrixRaw, allCases);
  errors.push(...matrixCheck.errors);
  const matrixEntries = matrixCheck.entries;

  const tools = {
    lint: resolve(offlineKitRoot, "lucy-semantic-author/scripts/lint-semantic-yaml.py"),
    review: resolve(offlineKitRoot, "lucy-semantic-reviewer/scripts/review.py")
  };
  for (const [tool, path] of Object.entries(tools)) {
    if (!existsSync(path)) {
      errors.push(`离线工具 ${tool} 不存在：${path}`);
    }
  }
  const availableOfflineTools = Object.keys(tools).filter((tool) => existsSync(tools[tool]));
  const caseCheck = validateCases(allCases, matrixEntries, availableOfflineTools);
  errors.push(...caseCheck.errors);
  if (errors.length > 0) {
    return { ok: false, errors, cases: [], matrix_entries_used: [] };
  }

  let cases = allCases;
  if (options.caseId) {
    cases = allCases.filter((item) => item.id === options.caseId);
    if (cases.length === 0) {
      return {
        ok: false,
        errors: [`未知夹具：${options.caseId}`],
        cases: [],
        matrix_entries_used: []
      };
    }
  }

  const tmpRoot = mkdtempSync(join(tmpdir(), "lucy-authoring-parity-"));
  const reportCases = [];
  const usedEntryIds = new Set();
  let runnerMeta = { revision: null, rules_digest: null };
  const payloadForRun = (item) => {
    const input = structuredClone(item.builtin.input ?? {});
    if (item.mode !== "generate" && item.candidate_path) {
      input.candidate = item.files[item.candidate_path];
    }
    return input;
  };

  try {
    const prepared = cases.map((item) => {
      const caseDir = join(tmpRoot, item.id);
      mkdirSync(caseDir, { recursive: true });
      writeCaseFiles(caseDir, item.files ?? {});
      return { item, caseDir, input: payloadForRun(item), preTs: snapshotTree(caseDir) };
    });

    const firstPayload = runTsBatch({
      root,
      inputs: prepared.map((entry) => entry.input)
    });
    runnerMeta = { revision: firstPayload.revision ?? null, rules_digest: firstPayload.rules_digest ?? null };
    const generateIndexes = prepared
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.item.mode === "generate");
    let secondPayload;
    if (generateIndexes.length > 0) {
      secondPayload = runTsBatch({
        root,
        inputs: generateIndexes.map(({ entry }) => entry.input)
      });
    }

    for (const [index, entry] of prepared.entries()) {
      const { item, caseDir } = entry;
      const caseErrors = [];
      const result = firstPayload.results[index];
      const builtinExpect = item.builtin.expect;
      caseErrors.push(
        ...checkBuiltinResult({ id: item.id, result, payload: firstPayload, expect: builtinExpect })
      );

      // 离线/内置都不得改写同源输入；生成用例先写出内置产物再核对。
      if (stable(snapshotTree(caseDir)) !== stable(entry.preTs)) {
        caseErrors.push(`${item.id}: 内置执行器改写了工作目录文件`);
      }
      if (item.mode === "generate") {
        if (typeof result.candidate !== "string" || !result.candidate) {
          caseErrors.push(`${item.id}: generate 用例未产出候选字节`);
        } else {
          const secondIndex = generateIndexes.findIndex((candidate) => candidate.index === index);
          const second = secondPayload?.results?.[secondIndex];
          if (!second) {
            caseErrors.push(`${item.id}: 生成确定性复跑缺失`);
          } else {
            if (second.candidate !== result.candidate) {
              caseErrors.push(`${item.id}: 两次生成候选字节不一致`);
            }
            if (second.authoring?.candidate_digest !== result.authoring?.candidate_digest) {
              caseErrors.push(`${item.id}: 两次生成 candidate_digest 不一致`);
            }
          }
          const target = resolve(caseDir, item.candidate_path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, result.candidate, "utf8");
        }
      } else if (item.candidate_path) {
        if (result.candidate !== item.files[item.candidate_path]) {
          caseErrors.push(`${item.id}: 内置执行器改写了候选字节（应与 ${item.candidate_path} 完全一致）`);
        }
        if (result.authoring?.candidate_digest !== sha256(item.files[item.candidate_path])) {
          caseErrors.push(`${item.id}: 候选摘要与源文件字节不一致`);
        }
      }

      let offlineResult = null;
      let offlineReport = null;
      if (item.offline) {
        const beforeOffline = snapshotTree(caseDir);
        try {
          const run = runOfflineTool({
            pythonBin,
            tools,
            tool: item.offline.tool,
            args: item.offline.args,
            cwd: caseDir
          });
          offlineResult = run;
          offlineReport = run.report;
          const report = run.report;
          const normalized = normalizeOfflineReport(item.offline.tool, report);
          if (normalized.unmapped.length > 0) {
            caseErrors.push(
              `${item.id}: 离线工具存在未归一诊断（需补 lintDiagnosticCode 映射）：${normalized.unmapped.join(" | ")}`
            );
          }
          const expectedExit = item.offline.expect.exit;
          if (run.exit !== expectedExit) {
            caseErrors.push(`${item.id}: 离线 exit=${run.exit}，期望 ${expectedExit}`);
          }
          if (
            report.scope !== "static_only" ||
            report.businessConfirmed !== false ||
            report.runtimeVerified !== false
          ) {
            caseErrors.push(
              `${item.id}: 离线静态报告不得宣称业务确认或运行期验证（scope=${String(report.scope)}）`
            );
          }
          if (item.offline.tool === "lint" && report.fullRetrievalVerified !== false) {
            caseErrors.push(`${item.id}: 离线 lint 报告不得宣称完整取数已验证`);
          }
          if (report.status !== item.offline.expect.status) {
            caseErrors.push(
              `${item.id}: 离线 status=${String(report.status)}，期望 ${item.offline.expect.status}`
            );
          }
          const expectedCodes = [...new Set(item.offline.expect.codes)].sort();
          if (stable(normalized.codes) !== stable(expectedCodes)) {
            caseErrors.push(
              `${item.id}: 离线诊断码 ${JSON.stringify(normalized.codes)}，期望 ${JSON.stringify(expectedCodes)}`
            );
          }
          const afterOffline = snapshotTree(caseDir);
          if (stable(afterOffline) !== stable(beforeOffline)) {
            caseErrors.push(`${item.id}: 离线工具改写了输入或产物文件`);
          }
          offlineReport = { run, normalized };
        } catch (error) {
          caseErrors.push(`${item.id}: ${error.message}`);
        }
      }

      const observations = [];
      if (!item.offline) {
        observations.push({
          case_id: item.id,
          offline_absent: true,
          builtin_status: result.status
        });
      } else if (offlineReport) {
        const normalized = offlineReport.normalized;
        const findings = Array.isArray(result.findings) ? result.findings : [];
        const builtinCodes = [...new Set(findings.map((finding) => finding.code))].sort();
        const builtinSeverities = {};
        for (const finding of findings) {
          if (!builtinSeverities[finding.code]) builtinSeverities[finding.code] = [];
          if (!builtinSeverities[finding.code].includes(finding.severity)) {
            builtinSeverities[finding.code].push(finding.severity);
          }
        }
        for (const key of Object.keys(builtinSeverities)) builtinSeverities[key].sort();
        const offlineSeverities = {};
        for (const [code, levels] of normalized.severities.entries()) {
          offlineSeverities[code] = [...levels].sort();
        }
        observations.push({
          case_id: item.id,
          offline_absent: false,
          offline_status: normalized.status,
          builtin_status: result.status,
          offline_pass: normalized.status === "PASS",
          builtin_pass: result.status === "ready",
          offline_codes: normalized.codes,
          builtin_codes: builtinCodes,
          offline_severities: offlineSeverities,
          builtin_severities: builtinSeverities
        });
      }

      const caseMatrixEntries = matrixEntries.filter((entry) => entry.case_id === item.id);
      const differences = [];
      for (const observation of observations) {
        const matched = matchCaseObservations(observation, caseMatrixEntries);
        caseErrors.push(...matched.errors.map((message) => message));
        for (const entryId of matched.used) {
          usedEntryIds.add(entryId);
          const entry = matrixEntries.find((candidate) => candidate.id === entryId);
          differences.push({
            id: entryId,
            dimension: entry.dimension,
            offline: entry.offline ?? null,
            builtin: entry.builtin ?? null,
            explanation: entry.explanation
          });
        }
      }

      if (caseErrors.length > 0) errors.push(...caseErrors);
      reportCases.push({
        id: item.id,
        surface: item.surface,
        polarity: item.polarity,
        mode: item.mode ?? "check",
        offline: item.offline
          ? {
              tool: item.offline.tool,
              exit: offlineResult?.exit ?? null,
              status: offlineResult?.report?.status ?? null,
              codes: offlineReport?.normalized?.codes ?? null
            }
          : null,
        builtin: {
          status: result.status,
          codes: [...new Set((result.findings ?? []).map((finding) => finding.code))].sort(),
          steps: Object.fromEntries(
            (result.authoring?.steps ?? []).map((step) => [step.step_id, step.result])
          )
        },
        differences,
        errors: caseErrors
      });
    }

    if (!options.caseId) {
      for (const entry of matrixEntries) {
        if (!usedEntryIds.has(entry.id)) {
          errors.push(`兼容矩阵条目未匹配任何实际差异（过时或错误声明）：${entry.id}`);
        }
      }
    }
  } finally {
    if (!options.keepTmp) rmSync(tmpRoot, { recursive: true, force: true });
  }

  return {
    ok: errors.length === 0,
    source_revision: SOURCE_REVISION,
    offline_tools: PARITY_FIXTURE_META.offline_tools,
    builtin_revision: runnerMeta.revision,
    rules_digest: runnerMeta.rules_digest,
    cases: reportCases,
    matrix_entries_used: [...usedEntryIds].sort(),
    errors
  };
}

function printReport(report, json) {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  const counts = new Map(SURFACES.map((surface) => [surface, { positive: 0, negative: 0 }]));
  for (const item of report.cases) {
    if (counts.has(item.surface)) counts.get(item.surface)[item.polarity] += 1;
  }
  const coverage = [...counts.entries()]
    .map(([surface, value]) => `${surface}+${value.positive}/-${value.negative}`)
    .join(", ");
  if (report.ok) {
    console.log(
      `[authoring-parity] PASS: ${report.cases.length} 个同源正反例、6 项作者适用面（${coverage}）、` +
        `${report.matrix_entries_used.length} 条已声明版本差异`
    );
    for (const item of report.cases) {
      const offline = item.offline
        ? `${item.offline.tool}:${item.offline.status}(${item.offline.exit})[${item.offline.codes.join(",")}]`
        : "offline:N/A";
      const builtin = `builtin:${item.builtin.status}[${item.builtin.codes.join(",")}]`;
      const diff = item.differences.length > 0 ? ` differences=${item.differences.map((d) => d.id).join(",")}` : "";
      console.log(`  - ${item.surface}/${item.id}: ${offline} ↔ ${builtin}${diff}`);
    }
  } else {
    console.error(`[authoring-parity] FAIL (${report.errors.length})`);
    console.error(`  覆盖：${coverage}`);
    for (const error of report.errors) console.error(`  - ${error}`);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let options;
  try {
    options = readFixtureOptions(process.argv.slice(2));
  } catch (error) {
    console.error(`[authoring-parity] FAIL: ${error.message}`);
    process.exit(1);
  }
  if (options.selfTest) {
    const selfErrors = selfCheck();
    if (selfErrors.length > 0) {
      console.error("[authoring-parity] FAIL self-test");
      for (const error of selfErrors) console.error(`  - ${error}`);
      process.exit(1);
    }
    console.log("[authoring-parity] PASS self-test: 比较器对未声明差异、过时矩阵与结果等级差异均会失败");
    process.exit(0);
  }
  let report;
  try {
    report = runAuthoringParity(options);
  } catch (error) {
    console.error(`[authoring-parity] FAIL: ${error.stack || error.message}`);
    process.exit(1);
  }
  printReport(report, options.json);
  process.exit(report.ok ? 0 : 1);
}
