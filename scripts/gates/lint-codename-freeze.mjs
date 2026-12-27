#!/usr/bin/env node
/**
 * REQ-0260 SC-01 冻名静态门禁。
 * 精确受控排除仅限本文件与 webui/config/codename-freeze-baseline.json。
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_REL = "scripts/gates/lint-codename-freeze.mjs";
const BASELINE_REL = "webui/config/codename-freeze-baseline.json";
const CONTROLLED_EXCLUDE = new Set([SCRIPT_REL, BASELINE_REL]);
const SCAN_ROOTS = ["webui/src", "webui/server", "webui/config", "client-skills", "scripts"];
const HANDBOOK_REL = "docs/SYSTEM_HANDBOOK.md";
const SKIP_DIR_PREFIXES = [
  "docs/governance",
  "docs/specs",
  "docs/plans",
  "docs/backlog",
  "docs/reviews",
  "webui/docs"
];
const TEXT_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".md", ".yml", ".yaml", ".json", ".html"]);
const CODE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const BASELINE_GROUPS = ["listedTools", "callOnlyAliases", "headers", "protocolKeys", "uriSchemes"];

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

function posixRel(root, abs) {
  return path.relative(root, abs).split(path.sep).join("/");
}

function isTestFile(rel) {
  const base = path.posix.basename(rel);
  return /\.test\./.test(base) || /\.spec\./.test(base);
}

function shouldSkipRel(rel) {
  if (CONTROLLED_EXCLUDE.has(rel)) return true;
  if (isTestFile(rel)) return true;
  return SKIP_DIR_PREFIXES.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`));
}

function walkFiles(root, relDir, out) {
  const absDir = path.join(root, relDir);
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (shouldSkipRel(rel)) continue;
    const abs = path.join(root, rel);
    if (entry.isDirectory()) walkFiles(root, rel, out);
    else if (entry.isFile() && TEXT_EXT.has(path.extname(entry.name))) out.push(rel);
  }
}

export function collectRuntimeAndHandbookFiles(root) {
  const files = [];
  for (const scanRoot of SCAN_ROOTS) walkFiles(root, scanRoot, files);
  const handbook = path.join(root, HANDBOOK_REL);
  try {
    if (statSync(handbook).isFile()) files.push(HANDBOOK_REL);
  } catch {
    /* handbook absence is a separate help failure, not a freeze skip */
  }
  return files.sort();
}

function isRegexContext(prev) {
  return !prev || /[=(:,\[!&|?{};+\-*%<>~^]$/.test(prev) || /\b(?:return|case|throw|else|in|of|typeof|void|delete|new)$/.test(prev);
}

function stripJsCommentsAndCollectStrings(source) {
  const strings = [];
  let i = 0;
  const n = source.length;
  let prev = "";
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === "/" && isRegexContext(prev)) {
      i += 1;
      let inClass = false;
      while (i < n) {
        const cur = source[i];
        if (cur === "\\") {
          i += 2;
          continue;
        }
        if (cur === "[") inClass = true;
        else if (cur === "]") inClass = false;
        else if (cur === "/" && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(source[i])) i += 1;
          break;
        }
        i += 1;
      }
      prev = "/";
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let value = "";
      while (i < n) {
        const cur = source[i];
        if (cur === "\\") {
          value += source[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (cur === quote) {
          i += 1;
          break;
        }
        value += cur;
        i += 1;
      }
      strings.push(value);
      prev = quote;
      continue;
    }
    if (ch === "`") {
      i += 1;
      let value = "";
      while (i < n) {
        const cur = source[i];
        if (cur === "\\") {
          value += source[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (cur === "`") {
          i += 1;
          break;
        }
        if (cur === "$" && source[i + 1] === "{") {
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (source[i] === "{") depth += 1;
            else if (source[i] === "}") depth -= 1;
            i += 1;
          }
          continue;
        }
        value += cur;
        i += 1;
      }
      strings.push(value);
      prev = "`";
      continue;
    }
    if (!/\s/.test(ch)) prev = (prev + ch).slice(-12);
    i += 1;
  }
  return strings;
}

function fileContentForPhraseScan(rel, text) {
  const ext = path.extname(rel);
  if (CODE_EXT.has(ext)) return stripJsCommentsAndCollectStrings(text).join("\n");
  return text;
}

const PROJECT_LUCY_RE = /(^|[^A-Za-z0-9_])project\s+lucy(?![A-Za-z0-9_-])/i;

export function containsProjectLucy(text) {
  return PROJECT_LUCY_RE.test(text);
}

function yamlTopLevelKeys(text) {
  const keys = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw || raw.startsWith("#") || raw.startsWith(" ") || raw.startsWith("\t") || raw.startsWith("-")) continue;
    const match = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:/);
    if (match) keys.push(match[1]);
  }
  return keys;
}

function jsonTopLevelKeys(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return Object.keys(parsed);
  } catch {
    return [];
  }
  return [];
}

function isToolDeclarationFile(rel) {
  return (
    rel === "webui/server/proxy/mcp-proxy.ts"
    || rel === "webui/server/proxy/detail-fetch-mcp.ts"
    || rel === "webui/server/ops/control-plane.ts"
    || rel === "webui/server/proxy/metric-tools.ts"
  );
}

function isProtocolSchemaFile(rel) {
  return (
    rel === "webui/server/eval/suite-schema.ts"
    || rel === "webui/src/lib/types.ts"
    || rel.startsWith("webui/config/")
    || rel.endsWith(".schema.json")
    || rel.endsWith(".schema.yaml")
    || rel.endsWith(".schema.yml")
  );
}

export function extractFromFile(rel, text) {
  const ext = path.extname(rel);
  const tools = new Set();
  const aliases = new Set();
  const headers = new Set();
  const protocolKeys = new Set();
  const uriSchemes = new Set();
  const code = CODE_EXT.has(ext);
  const strings = code ? stripJsCommentsAndCollectStrings(text) : [];

  for (const value of code ? strings : [text]) {
    const header = value.match(/^x-lucy-[a-z0-9]+(?:-[a-z0-9]+)*$/i);
    if (header) headers.add(header[0].toLowerCase());
    const uriInside = value.match(/\b(lucy-[a-z0-9-]+):\/\//gi) || [];
    for (const item of uriInside) uriSchemes.add(item.replace(/:\/\/.*$/, "").toLowerCase());
  }

  if (code) {
    const uncommented = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    if (rel === "webui/server/mcp/tool-registry.ts") {
      const regAliasRe = /\balias\s*:\s*["'](lucy_[a-z0-9_]+)["']/gi;
      let regMatch;
      while ((regMatch = regAliasRe.exec(uncommented))) aliases.add(regMatch[1].toLowerCase());
      const regCanonicalRe = /\bcanonicalName\s*:\s*["'](lucy_[a-z0-9_]+)["']/gi;
      while ((regMatch = regCanonicalRe.exec(uncommented))) tools.add(regMatch[1].toLowerCase());
    }
    if (isToolDeclarationFile(rel)) {
      const nameRe = /\bname\s*:\s*["'](lucy_[a-z0-9_]+)["']/gi;
      let match;
      while ((match = nameRe.exec(uncommented))) tools.add(match[1].toLowerCase());
      const constRe = /\b(?:export\s+)?const\s+[A-Z0-9_]*TOOL\s*=\s*["'](lucy_[a-z0-9_]+)["']/g;
      while ((match = constRe.exec(uncommented))) tools.add(match[1].toLowerCase());
    }
    const aliasRe = /\b(?:export\s+)?const\s+[A-Z0-9_]*ALIAS\s*=\s*["'](lucy_[a-z0-9_]+)["']/g;
    let aliasMatch;
    while ((aliasMatch = aliasRe.exec(uncommented))) aliases.add(aliasMatch[1].toLowerCase());
    if (isProtocolSchemaFile(rel)) {
      const schemaKey = /(?:^|[\s,{])(lucy_[a-z0-9_]+)\s*[?:]/gim;
      let keyMatch;
      while ((keyMatch = schemaKey.exec(uncommented))) protocolKeys.add(keyMatch[1].toLowerCase());
      const quotedSchemaKey = /["'](lucy_[a-z0-9_]+)["']\s*:/gi;
      while ((keyMatch = quotedSchemaKey.exec(uncommented))) protocolKeys.add(keyMatch[1].toLowerCase());
      const parserKey = /\.(lucy_eval_[a-z0-9_]+)\b/gi;
      while ((keyMatch = parserKey.exec(uncommented))) protocolKeys.add(keyMatch[1].toLowerCase());
    }
  } else if (ext === ".yml" || ext === ".yaml") {
    for (const key of yamlTopLevelKeys(text)) {
      if (/^lucy_[a-z0-9_]+$/i.test(key)) protocolKeys.add(key.toLowerCase());
    }
  } else if (ext === ".json") {
    for (const key of jsonTopLevelKeys(text)) {
      if (/^lucy_[a-z0-9_]+$/i.test(key)) protocolKeys.add(key.toLowerCase());
    }
  }

  return {
    projectLucy: containsProjectLucy(fileContentForPhraseScan(rel, text)),
    tools,
    aliases,
    headers,
    protocolKeys,
    uriSchemes
  };
}

export function extractInventory(root) {
  const tools = new Set();
  const aliases = new Set();
  const headers = new Set();
  const protocolKeys = new Set();
  const uriSchemes = new Set();
  const leaks = [];
  for (const rel of collectRuntimeAndHandbookFiles(root)) {
    const text = readFileSync(path.join(root, rel), "utf8");
    const extracted = extractFromFile(rel, text);
    if (extracted.projectLucy) leaks.push(rel);
    for (const item of extracted.tools) tools.add(item);
    for (const item of extracted.aliases) aliases.add(item);
    for (const item of extracted.headers) headers.add(item);
    for (const item of extracted.protocolKeys) protocolKeys.add(item);
    for (const item of extracted.uriSchemes) uriSchemes.add(item);
  }
  return {
    listedTools: [...tools].filter((name) => !aliases.has(name)).sort(),
    callOnlyAliases: [...aliases].sort(),
    headers: [...headers].sort(),
    protocolKeys: [...protocolKeys].sort(),
    uriSchemes: [...uriSchemes].sort(),
    leaks
  };
}

function readBaseline(root) {
  const abs = path.join(root, BASELINE_REL);
  return JSON.parse(readFileSync(abs, "utf8"));
}

function normalizeGroup(value) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error("baseline group must be a string array");
  }
  return [...new Set(value.map((item) => item.toLowerCase()))].sort();
}

export function readBaselineFromGitOrClassify(root, baseRef, relPath = BASELINE_REL) {
  try {
    execFileSync("git", ["-C", root, "rev-parse", "--verify", `${baseRef}^{commit}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch {
    return { status: "error", detail: `base ref ${baseRef} is unreadable` };
  }
  try {
    execFileSync("git", ["-C", root, "cat-file", "-e", `${baseRef}:${relPath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch {
    return { status: "absent_initial_bootstrap" };
  }
  try {
    const raw = execFileSync("git", ["-C", root, "show", `${baseRef}:${relPath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
    return { status: "found", data: JSON.parse(raw) };
  } catch (error) {
    return { status: "error", detail: error instanceof Error ? error.message : String(error) };
  }
}

function setDiff(candidate, base) {
  const baseSet = new Set(base);
  return candidate.filter((item) => !baseSet.has(item));
}

function parseArgs(argv) {
  const opts = { root: process.cwd(), base: process.env.LUCY_CODENAME_FREEZE_BASE || process.env.GITHUB_BASE_SHA || "origin/main", printExtracted: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") opts.root = path.resolve(argv[++i]);
    else if (argv[i] === "--base") opts.base = argv[++i];
    else if (argv[i] === "--print-extracted") opts.printExtracted = true;
  }
  return opts;
}

export function runCodenameFreezeGate({ root, baseRef }) {
  const errors = [];
  let baseline;
  try {
    baseline = readBaseline(root);
  } catch (error) {
    return [`R-FREEZE-BASE: cannot read ${BASELINE_REL}: ${error instanceof Error ? error.message : String(error)}`];
  }
  for (const group of BASELINE_GROUPS) {
    try {
      baseline[group] = normalizeGroup(baseline[group]);
    } catch (error) {
      errors.push(`R-FREEZE-BASE: ${group} ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const lookup = readBaselineFromGitOrClassify(root, baseRef);
  if (lookup.status === "error") {
    errors.push(`R-FREEZE-BASE: failed to read base baseline from ${baseRef}: ${lookup.detail}`);
  } else if (lookup.status === "found") {
    const baseGroups = {};
    for (const group of BASELINE_GROUPS) {
      try {
        baseGroups[group] = normalizeGroup(lookup.data[group] ?? []);
      } catch (error) {
        errors.push(`R-FREEZE-BASE: base ${group} invalid: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // REQ-0252 §5.4: listedTools must never grow, and (listedTools ∪ callOnlyAliases) must be monotonically non-increasing.
    if (baseGroups.listedTools && baseGroups.callOnlyAliases) {
      const listedAdded = setDiff(baseline.listedTools, baseGroups.listedTools);
      if (listedAdded.length > 0) {
        errors.push(`R-FREEZE-BASE: baseline must be monotonically shrinking; listedTools added ${listedAdded.join(", ")}`);
      }
      const baseUnion = [...new Set([...baseGroups.listedTools, ...baseGroups.callOnlyAliases])];
      const curUnion = [...new Set([...baseline.listedTools, ...baseline.callOnlyAliases])];
      const unionAdded = setDiff(curUnion, baseUnion);
      if (unionAdded.length > 0) {
        errors.push(`R-FREEZE-BASE: baseline must be monotonically shrinking; callOnlyAliases added ${unionAdded.join(", ")}`);
      }
    }
    for (const group of ["headers", "protocolKeys", "uriSchemes"]) {
      if (!baseGroups[group]) continue;
      const added = setDiff(baseline[group], baseGroups[group]);
      if (added.length > 0) {
        errors.push(`R-FREEZE-BASE: baseline must be monotonically shrinking; ${group} added ${added.join(", ")}`);
      }
    }
  }

  const inventory = extractInventory(root);
  for (const rel of inventory.leaks) {
    errors.push(`R-FREEZE-01: internal codename leaked in ${rel}`);
  }

  const listed = new Set(baseline.listedTools ?? []);
  const aliases = new Set(baseline.callOnlyAliases ?? []);
  for (const tool of inventory.listedTools) {
    if (tool.startsWith("lucy_") && !listed.has(tool) && !aliases.has(tool)) {
      errors.push(`R-FREEZE-02: new lucy_* tool ${tool} is forbidden`);
    }
    if (aliases.has(tool)) {
      errors.push(`R-FREEZE-02: call-only alias ${tool} must not be declared as a listed tool`);
    }
  }
  for (const alias of inventory.callOnlyAliases) {
    if (alias.startsWith("lucy_") && !aliases.has(alias)) {
      errors.push(`R-FREEZE-02: new lucy_* call-only alias ${alias} is forbidden`);
    }
    if (listed.has(alias)) {
      errors.push(`R-FREEZE-02: call-only alias ${alias} must not appear in listedTools`);
    }
  }

  const headerSet = new Set(baseline.headers ?? []);
  for (const header of inventory.headers) {
    if (header.startsWith("x-lucy-") && !headerSet.has(header)) {
      errors.push(`R-FREEZE-03: new X-Lucy-* header ${header} is forbidden`);
    }
  }
  for (const header of headerSet) {
    if (!inventory.headers.includes(header)) errors.push(`R-FREEZE-STALE: header ${header} no longer exists`);
  }

  const keySet = new Set(baseline.protocolKeys ?? []);
  for (const key of inventory.protocolKeys) {
    if (key.startsWith("lucy_") && !keySet.has(key)) {
      errors.push(`R-FREEZE-03: new lucy_* schema protocol key ${key} is forbidden`);
    }
  }
  for (const key of keySet) {
    if (!inventory.protocolKeys.includes(key)) errors.push(`R-FREEZE-STALE: protocol key ${key} no longer exists`);
  }

  const uriSet = new Set(baseline.uriSchemes ?? []);
  for (const uri of inventory.uriSchemes) {
    if (uri.startsWith("lucy-") && !uriSet.has(uri)) {
      errors.push(`R-FREEZE-04: new lucy-* URI scheme ${uri} is forbidden`);
    }
  }
  for (const uri of uriSet) {
    if (!inventory.uriSchemes.includes(uri)) errors.push(`R-FREEZE-STALE: URI scheme ${uri} no longer exists`);
  }

  return errors;
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.printExtracted) {
    process.stdout.write(`${JSON.stringify(extractInventory(opts.root), null, 2)}\n`);
    process.exit(0);
  }
  const errors = runCodenameFreezeGate({ root: opts.root, baseRef: opts.base });
  if (errors.length > 0) {
    for (const error of errors) fail(error);
    process.exit(1);
  }
  process.stdout.write("codename-freeze: pass\n");
}
