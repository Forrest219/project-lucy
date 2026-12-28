#!/usr/bin/env node
/**
 * daily-write-coverage-gate.mjs — REQ-0327 静态写点覆盖棘轮门禁。
 *
 * 目标：webui/server 的长期写入点（SQLite 写语句 / 文件内容写入）必须位于
 * dailySqlite / dailyWrite / dailyJob / securityWrite / admitWalWrite /
 * dailyRetention 的词法作用域内；不在作用域内的既有写点必须在
 * daily-write-coverage-allowlist.json 中逐文件登记类别、证据与上限数量。
 *
 * 门禁规则（只减不增）：
 *   1. 未登记文件出现任何未覆盖写点 → FAIL。
 *   2. 已登记文件的未覆盖写点数超过 maxUncovered → FAIL。
 *   3. 已登记文件未覆盖数下降 → INFO（可收紧基线）。
 *   4. allowlist 条目缺少合法类别 / 证据 / 数量 → 门禁配置错误（exit 2）。
 *
 * 类别说明：
 *   - startup-migration    启动、DDL、一次性迁移、schema ensure
 *   - recovery-rollback    恢复、回滚、已提交操作的清理
 *   - activity-diagnostic  心跳、日志、锁、临时产物、非持久协调态
 *   - defer-until-open     后台维护/GC，关闭闸门时跳过或延迟
 *   - ticketed             写入本身未词法包裹，但由已取票的调用方/事务包裹
 *   - manual-only          离线工具、CLI、测试夹具，不在运行时请求路径
 *   - pending-coverage     已知运行期写点，尚未纳入批次覆盖（显式存量债）
 *
 * 用法：node scripts/lint/daily-write-coverage-gate.mjs [--root <dir>] [--allowlist <file>] [--json]
 * 退出码：0=通过；1=存在新增或越线写点；2=门禁自身或配置错误。
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_ROOT = "webui/server";
const DEFAULT_ALLOWLIST = path.join(path.dirname(fileURLToPath(import.meta.url)), "daily-write-coverage-allowlist.json");
const require = createRequire(path.join(REPO_ROOT, "webui/package.json"));
const ts = require("typescript");

const ADMIT_CALLS = new Set([
  "dailySqlite",
  "dailyWrite",
  "dailyJob",
  "securityWrite",
  "admitWalWrite",
  "dailyRetention"
]);

const ADMIT_BODY_ARG = {
  dailySqlite: 2,
  dailyWrite: 1,
  dailyJob: 1,
  securityWrite: 2,
  admitWalWrite: 2,
  dailyRetention: 1
};
const DEFERRED_CALLS = new Set(["setTimeout", "setInterval", "setImmediate", "queueMicrotask", "nextTick"]);
const DEFERRED_METHODS = new Set(["then", "catch", "finally"]);

const FS_MODULES = new Set(["fs", "node:fs", "fs/promises", "node:fs/promises"]);
const FS_WRITE_NAMES = new Set([
  "writeFile", "writeFileSync",
  "appendFile", "appendFileSync",
  "rename", "renameSync",
  "rm", "rmSync",
  "unlink", "unlinkSync",
  "mkdir", "mkdirSync",
  "copyFile", "copyFileSync",
  "cp", "cpSync",
  "link", "linkSync",
  "symlink", "symlinkSync",
  "utimes", "utimesSync",
  "truncate", "truncateSync",
  "writeSync",
  "createWriteStream",
  "rmdir", "rmdirSync"
]);
const FS_OPEN_NAMES = new Set(["open", "openSync"]);
const HANDLE_NAMES = /^(fh|handle|fileHandle)$/;

const SQL_WRITE_RE = /\b(INSERT\s+(?:OR\s+\w+\s+)?INTO|REPLACE\s+INTO|UPDATE\s+[A-Za-z_"`]|DELETE\s+FROM|CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)|DROP\s+(?:TABLE|INDEX|TRIGGER|VIEW)|ALTER\s+TABLE|VACUUM\b|ANALYZE\b|REINDEX\b)\b/i;
const TEMP_SQL_RE = /(^|\s)temp\.|CREATE\s+TEMP\b|DROP\s+TABLE\s+temp\./i;
const VALID_CATEGORIES = new Set([
  "startup-migration",
  "recovery-rollback",
  "activity-diagnostic",
  "defer-until-open",
  "ticketed",
  "manual-only",
  "pending-coverage"
]);

function calleeName(expr, sf) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  if (ts.isElementAccessExpression(expr) && expr.argumentExpression && ts.isStringLiteral(expr.argumentExpression)) {
    return expr.argumentExpression.text;
  }
  void sf;
  return null;
}

function rootIdentifier(expr) {
  let current = expr;
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) current = current.expression;
  return ts.isIdentifier(current) ? current.text : null;
}

function isInside(node, predicate) {
  let parent = node.parent;
  while (parent) {
    if (predicate(parent)) return true;
    parent = parent.parent;
  }
  return false;
}

function within(node, target) {
  let current = node;
  while (current) {
    if (current === target) return true;
    current = current.parent;
  }
  return false;
}

function crossesDeferredBoundary(node, bodyArg) {
  if (node === bodyArg) return false;
  let parent = node.parent;
  while (parent) {
    if (ts.isCallExpression(parent)) {
      const name = calleeName(parent.expression);
      if (name && DEFERRED_CALLS.has(name)) return true;
      if (ts.isPropertyAccessExpression(parent.expression)
          && DEFERRED_METHODS.has(parent.expression.name.text)) return true;
    }
    if (parent === bodyArg) return false;
    parent = parent.parent;
  }
  return false;
}

function isAdmitted(node) {
  return isInside(node, (parent) => {
    if (!ts.isCallExpression(parent)) return false;
    const name = calleeName(parent.expression);
    if (!name || !ADMIT_CALLS.has(name)) return false;
    let bodyArg = parent.arguments[ADMIT_BODY_ARG[name]];
    if (!bodyArg) return false;
    if (ts.isParenthesizedExpression(bodyArg) || ts.isAsExpression(bodyArg) || ts.isNonNullExpression(bodyArg)) {
      bodyArg = bodyArg.expression;
    }
    if (!ts.isArrowFunction(bodyArg) && !ts.isFunctionExpression(bodyArg)) return false;
    if (!within(node, bodyArg.body)) return false;
    return !crossesDeferredBoundary(node, bodyArg.body);
  });
}

function staticStrings(node, consts, depth = 0) {
  if (!node || depth > 8) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) {
    return [[node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("${}")];
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
      || ts.isSatisfiesExpression?.(node)) {
    return staticStrings(node.expression, consts, depth + 1);
  }
  if (ts.isConditionalExpression(node)) {
    const left = staticStrings(node.whenTrue, consts, depth + 1) ?? [];
    const right = staticStrings(node.whenFalse, consts, depth + 1) ?? [];
    return [...left, ...right];
  }
  if (ts.isIdentifier(node)) {
    const init = consts.get(node.text);
    return init ? staticStrings(init, consts, depth + 1) : null;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const init = consts.get(node.getText());
    return init ? staticStrings(init, consts, depth + 1) : null;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticStrings(node.left, consts, depth + 1);
    const right = staticStrings(node.right, consts, depth + 1);
    if (!left || !right) return null;
    const out = [];
    for (const l of left) for (const r of right) out.push(l + r);
    return out;
  }
  return null;
}

function collectConsts(sf) {
  const consts = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      consts.set(node.name.text, node.initializer);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(node.left) && node.right) {
      consts.set(node.left.text, node.right);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return consts;
}

function prepareSql(node, consts) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === "prepare") {
    return staticStrings(node.arguments[0], consts);
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
    return prepareSql(node.expression, consts);
  }
  return null;
}

function collectStatementSql(sf, consts) {
  const map = new Map();
  const record = (name, value) => {
    if (!name || !value) return;
    const existing = map.get(name) ?? [];
    map.set(name, [...existing, ...value]);
  };
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      record(node.name.text, prepareSql(node.initializer, consts));
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(node.left)) {
      record(node.left.text, prepareSql(node.right, consts));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return map;
}

function collectFsBindings(sf) {
  const named = new Map();
  const namespaces = new Set();
  const recordBinding = (decl) => {
    if (!decl.initializer) return;
    const moduleName = fsModuleOf(decl.initializer);
    if (!moduleName) return;
    if (ts.isIdentifier(decl.name)) namespaces.add(decl.name.text);
    if (ts.isObjectBindingPattern(decl.name)) {
      for (const element of decl.name.elements) {
        const imported = element.propertyName && ts.isIdentifier(element.propertyName)
          ? element.propertyName.text : ts.isIdentifier(element.name) ? element.name.text : null;
        if (imported) named.set(element.name.getText(sf), imported);
      }
    }
  };
  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        && FS_MODULES.has(statement.moduleSpecifier.text)) {
      const clause = statement.importClause;
      if (!clause) continue;
      if (clause.name) namespaces.add(clause.name.text);
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          named.set(element.name.text, element.propertyName && ts.isIdentifier(element.propertyName)
            ? element.propertyName.text : element.name.text);
        }
      }
    }
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) recordBinding(decl);
    }
  }
  const walk = (node) => {
    if (ts.isVariableDeclaration(node)) recordBinding(node);
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return { named, namespaces };
}

function fsModuleOf(node) {
  let expr = node;
  while (expr && (ts.isParenthesizedExpression(expr) || ts.isAwaitExpression(expr))) expr = expr.expression;
  if (!expr || !ts.isCallExpression(expr)) return null;
  if (expr.expression.kind === ts.SyntaxKind.ImportKeyword
      && expr.arguments[0] && ts.isStringLiteral(expr.arguments[0])
      && FS_MODULES.has(expr.arguments[0].text)) {
    return expr.arguments[0].text;
  }
  if (ts.isIdentifier(expr.expression) && expr.expression.text === "require"
      && expr.arguments[0] && ts.isStringLiteral(expr.arguments[0])
      && FS_MODULES.has(expr.arguments[0].text)) {
    return expr.arguments[0].text;
  }
  return null;
}

function isStdoutWrite(node, name) {
  if (name !== "writeSync") return false;
  const fd = node.arguments[0];
  if (fd && ts.isNumericLiteral(fd)) return true;
  return Boolean(fd && ts.isIdentifier(fd) && /^(stdout|stderr|stdout_fileno|stderr_fileno)$/i.test(fd.text));
}

function fsWriteAtCall(node, bindings, consts) {
  const expr = node.expression;
  if (ts.isPropertyAccessExpression(expr)) {
    const prop = expr.name.text;
    if (HANDLE_NAMES.test(rootIdentifier(expr.expression) ?? "") && (prop === "write" || prop === "writeFile")) {
      return { kind: "file-handle-write", name: prop };
    }
    if (fsModuleOf(expr.expression) && FS_WRITE_NAMES.has(prop) && !isStdoutWrite(node, prop)) {
      return { kind: "file", name: prop };
    }
    const root = rootIdentifier(expr);
    if (root && bindings.namespaces.has(root)) {
      if (FS_WRITE_NAMES.has(prop) && !isStdoutWrite(node, prop)) return { kind: "file", name: prop };
      if (FS_OPEN_NAMES.has(prop)) {
        const flags = staticStrings(node.arguments[1], consts);
        if (flags && flags.some((value) => /[wa+]/.test(value))) return { kind: "file-open-write", name: prop };
      }
    }
    return null;
  }
  if (ts.isIdentifier(expr)) {
    const imported = bindings.named.get(expr.text);
    if (!imported) return null;
    if (FS_WRITE_NAMES.has(imported) && !isStdoutWrite(node, imported)) return { kind: "file", name: imported };
    if (FS_OPEN_NAMES.has(imported)) {
      const flags = staticStrings(node.arguments[1], consts);
      if (flags && flags.some((value) => /[wa+]/.test(value))) return { kind: "file-open-write", name: imported };
    }
  }
  return null;
}

function sqlWriteAtCall(node, consts, statementSql) {
  const expr = node.expression;
  if (!ts.isPropertyAccessExpression(expr)) return null;
  const method = expr.name.text;
  if (method === "exec") {
    const candidates = staticStrings(node.arguments[0], consts);
    if (!candidates) return null;
    for (const sql of candidates) {
      if (TEMP_SQL_RE.test(sql)) continue;
      if (SQL_WRITE_RE.test(sql)) return { kind: "sql-exec", expression: sql.replace(/\s+/g, " ").slice(0, 96) };
    }
    return null;
  }
  if (method !== "run" && method !== "get" && method !== "all") return null;
  const receiver = expr.expression;
  let candidates = null;
  if (ts.isIdentifier(receiver)) {
    candidates = statementSql.get(receiver.text) ?? null;
  } else if (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(receiver.expression)
      && receiver.expression.name.text === "prepare") {
    candidates = staticStrings(receiver.arguments[0], consts);
  }
  if (!candidates) return null;
  for (const sql of candidates) {
    if (TEMP_SQL_RE.test(sql)) continue;
    if (SQL_WRITE_RE.test(sql)) return { kind: `sql-${method}`, expression: sql.replace(/\s+/g, " ").slice(0, 96) };
  }
  return null;
}

export function scanSource(content, filename = "file.ts") {
  const kind = filename.endsWith(".mjs") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filename, content, ts.ScriptTarget.Latest, true, kind);
  const consts = collectConsts(sf);
  const statementSql = collectStatementSql(sf, consts);
  const bindings = collectFsBindings(sf);
  const writes = [];
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const fsHit = fsWriteAtCall(node, bindings, consts);
      const sqlHit = fsHit ? null : sqlWriteAtCall(node, consts, statementSql);
      const hit = fsHit ?? sqlHit;
      if (hit) {
        const position = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        writes.push({
          line: position.line + 1,
          kind: hit.kind,
          name: hit.name ?? null,
          expression: hit.expression ?? node.getText(sf).replace(/\s+/g, " ").slice(0, 96),
          admitted: isAdmitted(node)
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return writes;
}

function* walkServerSources(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walkServerSources(full);
    else if (entry.isFile() && /\.(ts|mjs)$/.test(entry.name)
      && !/\.test\.(ts|mjs)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) yield full;
  }
}

function validateAllowlist(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.entries)) {
    return ["allowlist 必须是包含 entries 数组的 JSON 对象"];
  }
  const errors = [];
  const seen = new Set();
  for (const [index, entry] of raw.entries.entries()) {
    const where = `entries[${index}]`;
    if (!entry || typeof entry !== "object") { errors.push(`${where} 不是对象`); continue; }
    if (typeof entry.file !== "string" || !entry.file.startsWith("webui/server/")) {
      errors.push(`${where}.file 必须是 webui/server/ 下的相对路径`);
    }
    if (seen.has(entry.file)) errors.push(`${where}.file 重复：${entry.file}`);
    seen.add(entry.file);
    if (!Array.isArray(entry.categories) || entry.categories.length === 0) {
      errors.push(`${where}.categories 不能为空`);
    } else {
      for (const category of entry.categories) {
        if (!VALID_CATEGORIES.has(category)) errors.push(`${where}.categories 含未知类别：${category}`);
      }
    }
    if (typeof entry.evidence !== "string" || entry.evidence.trim().length === 0) {
      errors.push(`${where}.evidence 不能为空`);
    }
    if (!Number.isInteger(entry.maxUncovered) || entry.maxUncovered < 0) {
      errors.push(`${where}.maxUncovered 必须是非负整数`);
    }
  }
  return errors;
}

export function evaluateCoverage({
  rootDir = path.join(REPO_ROOT, DEFAULT_ROOT),
  repoRoot = REPO_ROOT,
  allowlist = { entries: [] }
}) {
  const allowErrors = validateAllowlist(allowlist);
  if (allowErrors.length > 0) return { configErrors: allowErrors };
  const allowByFile = new Map(allowlist.entries.map((entry) => [entry.file, entry]));
  const files = existsSync(rootDir)
    ? (statSync(rootDir).isFile() ? [rootDir] : [...walkServerSources(rootDir)].sort())
    : [];
  const uncoveredByFile = new Map();
  let scanned = 0;
  let totalWrites = 0;
  let admitted = 0;
  for (const file of files) {
    const rel = path.relative(repoRoot, file).split(path.sep).join("/");
    const writes = scanSource(readFileSync(file, "utf8"), rel);
    scanned += 1;
    totalWrites += writes.length;
    const open = writes.filter((write) => !write.admitted);
    admitted += writes.length - open.length;
    if (open.length > 0) uncoveredByFile.set(rel, open);
  }
  const violations = [];
  const shrinkable = [];
  for (const [file, open] of uncoveredByFile) {
    const entry = allowByFile.get(file);
    if (!entry) {
      violations.push({
        file,
        actual: open.length,
        message: `未登记的未覆盖写点 ${open.length} 处（${open.map((w) => `${w.kind}@L${w.line}`).join(", ")}）`
      });
      continue;
    }
    if (open.length > entry.maxUncovered) {
      violations.push({
        file,
        actual: open.length,
        allowed: entry.maxUncovered,
        message: `未覆盖写点 ${open.length} 超过基线 ${entry.maxUncovered}（${open.map((w) => `${w.kind}@L${w.line}`).join(", ")}）`
      });
    } else if (open.length < entry.maxUncovered) {
      shrinkable.push({ file, actual: open.length, allowed: entry.maxUncovered });
    }
  }
  for (const entry of allowlist.entries) {
    if (!uncoveredByFile.has(entry.file) && entry.maxUncovered > 0) {
      shrinkable.push({ file: entry.file, actual: 0, allowed: entry.maxUncovered });
    }
  }
  return { scanned, totalWrites, admitted, uncoveredByFile, violations, shrinkable, configErrors: [] };
}

export function main(argv = process.argv.slice(2)) {
  let rootArg = DEFAULT_ROOT;
  let allowlistPath = DEFAULT_ALLOWLIST;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") rootArg = argv[++i];
    else if (argv[i] === "--allowlist") allowlistPath = argv[++i];
    else if (argv[i] === "--json") json = true;
    else {
      console.error(`[daily-write-coverage-gate] unknown argument: ${argv[i]}`);
      process.exit(2);
    }
  }
  let allowlist;
  try {
    allowlist = JSON.parse(readFileSync(path.resolve(allowlistPath), "utf8"));
  } catch (error) {
    console.error(`[daily-write-coverage-gate] cannot read allowlist ${allowlistPath}: ${error.message}`);
    process.exit(2);
  }
  const rootDir = path.isAbsolute(rootArg) ? rootArg : path.join(REPO_ROOT, rootArg);
  const result = evaluateCoverage({ rootDir, repoRoot: REPO_ROOT, allowlist });
  if (result.configErrors?.length) {
    console.error("[daily-write-coverage-gate] FAIL：allowlist 配置错误");
    for (const error of result.configErrors) console.error(`  ${error}`);
    process.exit(2);
  }
  if (json) {
    console.log(JSON.stringify({
      scanned: result.scanned,
      totalWrites: result.totalWrites,
      admitted: result.admitted,
      uncovered: [...result.uncoveredByFile.entries()].map(([file, writes]) => ({ file, count: writes.length, writes })),
      violations: result.violations,
      shrinkable: result.shrinkable
    }, null, 2));
  }
  if (result.violations.length > 0) {
    console.error(`[daily-write-coverage-gate] FAIL：发现 ${result.violations.length} 处未覆盖写点越线（扫描 ${result.scanned} 个文件）`);
    for (const violation of result.violations) console.error(`  ${violation.file}: ${violation.message}`);
    process.exit(1);
  }
  if (result.shrinkable.length > 0) {
    if (!json) {
      console.log("[daily-write-coverage-gate] INFO：以下文件未覆盖写点已减少，可收紧 allowlist：");
      for (const item of result.shrinkable) console.log(`  ${item.file}: ${item.allowed} -> ${item.actual}`);
    }
  }
  if (!json) {
    console.log(`[daily-write-coverage-gate] PASS：扫描 ${result.scanned} 个文件，写入点 ${result.totalWrites} 处（已词法覆盖 ${result.admitted} 处，基线内未覆盖 ${result.totalWrites - result.admitted} 处）`);
  }
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) main();
