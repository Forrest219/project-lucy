#!/usr/bin/env node
/**
 * REQ-0375 B1 — 作者规则源摘要等价门禁。
 *
 * 核对内容：
 * 1. `webui/server/ops/authoring-rules.json` 清单完整（format_version / source_revision /
 *    compatible_range / 每步非空 rules+checks / 非空 templates）；
 * 2. 每条规则的 `source_file` 存在、frontmatter `authoring_revision` 与清单修订一致，
 *    且每条 `source_excerpts` 逐字出现在源文件中（源规则与内置规则语义等价）；
 * 3. 每个模板的 `content` 与 `.cursor/skills` 源模板文件在规范化（CRLF→LF、去行尾空白）
 *    后 SHA-256 摘要相等（源模板与内置模板等价）；
 * 4. 若存在 `deploy/authoring/<revision>/manifest.json`，核对其每条 rules[].source_sha256、
 *    templates[].source_sha256 与实际源文件 SHA-256 一致，并复算 artifact_digest。
 *
 * 运行时执行器只读 `authoring-rules.json`，不读取 `.cursor`；本门禁是仓内 CI 的漂移检查。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EXPECTED_SOURCE_REVISION = "20261229.8";
export const STEP_IDS = [
  "orchestrate",
  "semantic_author",
  "semantic_review",
  "wiki_author",
  "procedure_author",
  "eval_author",
  "bundle_check",
  "dependency_check"
];

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
}

/** 规范化 Markdown 文本：统一换行并去除行尾空白（保留行数）。 */
export function normalizeTemplateText(text) {
  return String(text)
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/u, ""))
    .join("\n")
    .replace(/\n+$/u, "");
}

function readFrontmatterRevision(text) {
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(String(text).replace(/\r\n/g, "\n"));
  if (!match) return undefined;
  const rev = /^[ \t]*authoring_revision:\s*["']?([^"'\n]+?)["']?\s*$/mu.exec(match[1]);
  return rev ? rev[1].trim() : undefined;
}

function rel(root, target) {
  const normRoot = resolve(root);
  const abs = resolve(normRoot, target);
  return abs.startsWith(normRoot + "/") || abs === normRoot ? abs : undefined;
}

/**
 * @param {{ root?: string, manifestPath?: string, deployManifestPath?: string }} [options]
 */
export function checkAuthoringRules(options = {}) {
  const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const root = resolve(options.root ?? defaultRoot);
  const manifestPath = resolve(
    root,
    options.manifestPath ?? "webui/server/ops/authoring-rules.json"
  );
  const errors = [];
  const info = { source_digests: {}, template_digests: {}, rules_digest: null };

  if (!existsSync(manifestPath)) {
    return { ok: false, errors: [`规则清单不存在：${manifestPath}`], info };
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    return { ok: false, errors: [`规则清单不是合法 JSON：${error.message}`], info };
  }

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { ok: false, errors: ["规则清单顶层必须是对象"], info };
  }
  if (manifest.format_version !== 1) errors.push("format_version 必须为 1");
  if (manifest.source_revision !== EXPECTED_SOURCE_REVISION) {
    errors.push(`source_revision 应为 ${EXPECTED_SOURCE_REVISION}，实际 ${String(manifest.source_revision)}`);
  }
  if (typeof manifest.compatible_range !== "string" || !manifest.compatible_range.trim()) {
    errors.push("compatible_range 必须非空");
  }
  if (!Array.isArray(manifest.rules) || manifest.rules.length === 0) {
    errors.push("rules 必须是非空数组（空规则集不可交付）");
  }
  if (!Array.isArray(manifest.templates) || manifest.templates.length === 0) {
    errors.push("templates 必须是非空数组");
  }

  const rules = Array.isArray(manifest.rules) ? manifest.rules : [];
  const templates = Array.isArray(manifest.templates) ? manifest.templates : [];
  const seenRuleIds = new Set();
  const coveredSteps = new Set();

  for (const rule of rules) {
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
      errors.push("rules 条目必须是对象");
      continue;
    }
    const label = `rule ${String(rule.id ?? "?")}`;
    if (typeof rule.id !== "string" || !rule.id) errors.push(`${label}: 缺少 id`);
    else if (seenRuleIds.has(rule.id)) errors.push(`${label}: id 重复`);
    else seenRuleIds.add(rule.id);
    if (!STEP_IDS.includes(rule.step_id)) errors.push(`${label}: step_id 非法`);
    else coveredSteps.add(rule.step_id);
    if (typeof rule.author !== "string" || !rule.author) errors.push(`${label}: 缺少 author`);
    if (!Array.isArray(rule.checks) || rule.checks.length === 0) {
      errors.push(`${label}: checks 为空（空规则集不可交付）`);
    } else {
      for (const check of rule.checks) {
        if (!check || typeof check !== "object" || !check.id) {
          errors.push(`${label}: check 缺少 id`);
          continue;
        }
        if (!Array.isArray(check.codes) || check.codes.length === 0) {
          errors.push(`${label}.${check.id}: codes 为空`);
        }
      }
    }
    if (typeof rule.source_file !== "string" || !rule.source_file) {
      errors.push(`${label}: 缺少 source_file`);
      continue;
    }
    const sourceAbs = rel(root, rule.source_file);
    if (!sourceAbs || !existsSync(sourceAbs) || !statSync(sourceAbs).isFile()) {
      errors.push(`${label}: 源文件不存在或越界：${rule.source_file}`);
      continue;
    }
    const sourceText = readFileSync(sourceAbs, "utf8");
    info.source_digests[rule.source_file] = sha256Hex(sourceText.replace(/\r\n/g, "\n"));
    const revision = readFrontmatterRevision(sourceText);
    if (revision !== manifest.source_revision) {
      errors.push(
        `${label}: 源文件 authoring_revision=${String(revision)} 与清单修订 ${String(manifest.source_revision)} 不一致`
      );
    }
    if (
      !Array.isArray(rule.source_excerpts) ||
      rule.source_excerpts.length === 0 ||
      !rule.source_excerpts.every((s) => typeof s === "string" && s.trim())
    ) {
      errors.push(`${label}: source_excerpts 缺失或为空`);
    } else {
      const normalizedSource = sourceText.replace(/\r\n/g, "\n");
      for (const excerpt of rule.source_excerpts) {
        const normalizedExcerpt = excerpt.replace(/\r\n/g, "\n");
        if (!normalizedSource.includes(normalizedExcerpt)) {
          errors.push(`${label}: 源文件不再包含规则摘录（源规则已漂移）：${excerpt.slice(0, 48)}`);
        }
      }
    }
    if (typeof rule.source_sha256 === "string" && rule.source_sha256.trim()) {
      const actual = sha256Hex(sourceText.replace(/\r\n/g, "\n"));
      if (rule.source_sha256 !== actual) {
        errors.push(`${label}: source_sha256 与源文件摘要不一致`);
      }
    }
  }

  for (const stepId of STEP_IDS) {
    if (!coveredSteps.has(stepId)) errors.push(`缺少步骤 ${stepId} 的规则条目`);
  }

  for (const template of templates) {
    if (!template || typeof template !== "object" || Array.isArray(template)) {
      errors.push("templates 条目必须是对象");
      continue;
    }
    const label = `template ${String(template.id ?? "?")}`;
    if (typeof template.id !== "string" || !template.id) errors.push(`${label}: 缺少 id`);
    if (!STEP_IDS.includes(template.step_id)) errors.push(`${label}: step_id 非法`);
    if (typeof template.content !== "string" || !template.content.trim()) {
      errors.push(`${label}: content 为空`);
      continue;
    }
    if (typeof template.source_file !== "string" || !template.source_file) {
      errors.push(`${label}: 缺少 source_file`);
      continue;
    }
    const sourceAbs = rel(root, template.source_file);
    if (!sourceAbs || !existsSync(sourceAbs) || !statSync(sourceAbs).isFile()) {
      errors.push(`${label}: 源模板不存在或越界：${template.source_file}`);
      continue;
    }
    const sourceText = readFileSync(sourceAbs, "utf8");
    const embeddedDigest = sha256Hex(normalizeTemplateText(template.content));
    const sourceDigest = sha256Hex(normalizeTemplateText(sourceText));
    info.template_digests[template.id] = { embedded: embeddedDigest, source: sourceDigest };
    info.source_digests[template.source_file] = sha256Hex(sourceText);
    if (embeddedDigest !== sourceDigest) {
      errors.push(
        `${label}: 内置模板摘要 ${embeddedDigest.slice(0, 12)}… 与源模板 ${sourceDigest.slice(0, 12)}… 不等价`
      );
    }
    if (typeof template.source_sha256 === "string" && template.source_sha256.trim()) {
      if (template.source_sha256 !== info.source_digests[template.source_file]) {
        errors.push(`${label}: source_sha256 与源文件摘要不一致`);
      }
    }
  }

  info.rules_digest = sha256Hex(
    canonicalJson({
      format_version: manifest.format_version,
      source_revision: manifest.source_revision,
      compatible_range: manifest.compatible_range,
      rules: manifest.rules.map(r => ({ ...r, source_sha256: info.source_digests[r.source_file] })),
      templates: manifest.templates.map(t => ({ ...t, source_sha256: info.source_digests[t.source_file] }))
    })
  );

  // 可选：核对 deploy/authoring/<revision>/manifest.json（构建导出物，若已生成）。
  const deployManifestPath = resolve(
    root,
    options.deployManifestPath ??
      `deploy/authoring/${EXPECTED_SOURCE_REVISION}/manifest.json`
  );
  if (existsSync(deployManifestPath)) {
    try {
      const deploy = JSON.parse(readFileSync(deployManifestPath, "utf8"));
      if (deploy.source_revision !== EXPECTED_SOURCE_REVISION) {
        errors.push("deploy manifest: source_revision 不一致");
      }
      const checkEntryDigest = (entry, kind) => {
        if (!entry || typeof entry !== "object") {
          errors.push(`deploy manifest: ${kind} 条目非法`);
          return;
        }
        const sourceFile = entry.source_file;
        if (typeof sourceFile !== "string" || !sourceFile) {
          errors.push(`deploy manifest: ${kind} 缺少 source_file`);
          return;
        }
        const sourceAbs = rel(root, sourceFile);
        if (!sourceAbs || !existsSync(sourceAbs)) {
          errors.push(`deploy manifest: 源文件不存在：${sourceFile}`);
          return;
        }
        const actual = sha256Hex(readFileSync(sourceAbs, "utf8"));
        if (entry.source_sha256 !== actual) {
          errors.push(`deploy manifest: ${kind} ${String(entry.id)} 的 source_sha256 与源文件不一致`);
        }
      };
      for (const entry of Array.isArray(deploy.rules) ? deploy.rules : []) checkEntryDigest(entry, "rule");
      for (const entry of Array.isArray(deploy.templates) ? deploy.templates : []) {
        checkEntryDigest(entry, "template");
      }
      if (typeof deploy.artifact_digest === "string") {
        const { artifact_digest: _omit, ...rest } = deploy;
        const expected = sha256Hex(JSON.stringify(rest));
        if (deploy.artifact_digest !== expected) {
          errors.push("deploy manifest: artifact_digest 复算不一致");
        }
      } else {
        errors.push("deploy manifest: 缺少 artifact_digest");
      }
    } catch (error) {
      errors.push(`deploy manifest 解析失败：${error.message}`);
    }
  }

  return { ok: errors.length === 0, errors, info };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const options = {};
  let asJson = false;
  let printDigests = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--root") options.root = args[++i];
    else if (arg === "--manifest") options.manifestPath = args[++i];
    else if (arg === "--deploy-manifest") options.deployManifestPath = args[++i];
    else if (arg === "--json") asJson = true;
    else if (arg === "--print-digests") printDigests = true;
  }
  const result = checkAuthoringRules(options);
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(
      `[authoring-rules] PASS: ${Object.keys(result.info.source_digests).length} 个源文件摘要等价，rules_digest=${result.info.rules_digest}`
    );
  } else {
    console.error(`[authoring-rules] FAIL (${result.errors.length})`);
    for (const error of result.errors) console.error(`  - ${error}`);
  }
  if (printDigests) {
    console.log(JSON.stringify({ source_digests: result.info.source_digests, rules_digest: result.info.rules_digest }, null, 2));
  }
  process.exit(result.ok ? 0 : 1);
}
