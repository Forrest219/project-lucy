#!/usr/bin/env node
/**
 * REQ-0374 G8 — 本地上下文容量自查命令（`npm run capacity:check -- <路径...>`）。
 *
 * 与服务端 API 共用 `webui/shared/context-capacity.ts` 同一套判定函数。
 * 退出码：0 = 检查完成（含 ok / advise / unmeasured）；2 = 参数错误或文件不可读。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assessCapacityWithConfig,
  isConfigStale,
  validateContextCapacityConfig
} from "../../webui/shared/context-capacity.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_CONFIG_PATH = path.join(REPO_ROOT, "webui/config/context-capacity.json");

export function inferAssetKind(filePath) {
  const norm = filePath.replace(/\\/g, "/").toLowerCase();
  if (norm.endsWith(".yaml") || norm.endsWith(".yml")) return "semantic_yaml";
  if (norm.includes("/skills/") || norm.includes("skill")) return "skill";
  return "wiki";
}

export function loadCliConfig(configPath = DEFAULT_CONFIG_PATH) {
  if (!existsSync(configPath)) {
    return { kind: "not_configured", reason: `config not found: ${configPath}` };
  }
  try {
    const raw = JSON.parse(readFileSync(configPath, "utf8"));
    return validateContextCapacityConfig(raw);
  } catch (err) {
    return { kind: "config_invalid", reason: err instanceof Error ? err.message : String(err) };
  }
}

export function checkFiles({
  filePaths,
  configPath = process.env.LUCY_CONTEXT_CAPACITY_CONFIG || DEFAULT_CONFIG_PATH,
  reportDir = path.join(REPO_ROOT, "docs/reviews")
}) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    return { exitCode: 2, error: "Usage: npm run capacity:check -- <file...>", results: [], warnings: [] };
  }
  const configState = loadCliConfig(configPath);
  const warnings = [];
  if (configState.kind === "valid") {
    if (isConfigStale(configState.config)) {
      warnings.push(
        `[warn] context-capacity config is stale (measuredAt=${configState.config.measuredAt}, staleAfterDays=${configState.config.staleAfterDays})`
      );
    }
    if (existsSync(reportDir)) {
      const reportFile = path.join(reportDir, `${configState.config.reportId}.json`);
      if (!existsSync(reportFile)) {
        warnings.push(`[warn] machine-readable report not found in repo: ${reportFile}`);
      }
    }
  }

  const results = [];
  for (const fp of filePaths) {
    let text;
    try {
      const st = statSync(fp);
      if (!st.isFile()) {
        return { exitCode: 2, error: `Not a regular file: ${fp}`, results: [], warnings };
      }
      text = readFileSync(fp, "utf8");
    } catch (err) {
      return {
        exitCode: 2,
        error: `Cannot read file ${fp}: ${err instanceof Error ? err.message : String(err)}`,
        results: [],
        warnings
      };
    }
    const kind = inferAssetKind(fp);
    const sha = createHash("sha256").update(text, "utf8").digest("hex");
    const capacity = assessCapacityWithConfig(kind, text, configState, sha);
    results.push({ path: fp, kind, capacity });
  }
  return { exitCode: 0, error: null, results, warnings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const jsonMode = args.includes("--json");
  const files = args.filter((a) => !a.startsWith("--"));
  const out = checkFiles({ filePaths: files });

  if (out.exitCode !== 0) {
    console.error(out.error);
    process.exit(out.exitCode);
  }
  if (jsonMode) {
    console.log(JSON.stringify({ warnings: out.warnings, results: out.results }, null, 2));
    process.exit(0);
  }
  for (const w of out.warnings) console.warn(w);
  for (const item of out.results) {
    const c = item.capacity;
    if (c.state === "unmeasured") {
      console.log(
        `[unmeasured] ${item.path} (${item.kind}): 未测量（${c.reason === "not_configured" ? "未配置" : c.reason}），bytes=${c.bytes}, estTokens=${c.estTokens}`
      );
    } else if (c.state === "advise") {
      console.log(`[advise] ${item.path} (${item.kind}): ${c.hint}`);
    } else {
      console.log(
        `[ok] ${item.path} (${item.kind}): estTokens=${c.estTokens} <= recommendTokens=${c.recommendTokens}`
      );
    }
  }
  process.exit(0);
}
