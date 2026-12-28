// One static inventory for both docs-only CI and WebUI pretest. Never import the app.
import ts from "typescript";
import { linesOf } from "../../scripts/governance/standards.mjs";

export const navFile = "webui/src/app/navigation.ts";
export const iaFile = "webui/docs/06-navigation-ia.md";
export const refinementFile = "docs/specs/lucy-20261207-webui-visual-refinement-spec.md";

export function navigation(text) {
  const source = ts.createSourceFile(navFile, text, ts.ScriptTarget.Latest, true);
  if (source.parseDiagnostics.length) throw new Error("导航 TypeScript 语法错误");
  const constants = new Map();
  for (const stmt of source.statements) {
    if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name)) constants.set(decl.name.text, decl.initializer);
    }
  }
  function resolve(node, seen = new Set()) {
    if (!node || seen.has(node)) throw new Error("缺少导航定义或常量循环引用");
    seen.add(node);
    if (ts.isIdentifier(node)) return resolve(constants.get(node.text), seen);
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
      return resolve(node.expression, seen);
    }
    return node;
  }
  function fail(node) {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    throw new Error("L" + line + " 无法静态解析导航，请用唯一的字面量或常量引用");
  }
  function field(node, key) {
    const obj = resolve(node);
    if (!ts.isObjectLiteralExpression(obj) || obj.properties.some(p => !p.name || ts.isComputedPropertyName(p.name))) fail(obj);
    const props = obj.properties.filter(p => p.name.text === key);
    if (props.length !== 1) fail(obj);
    const p = props[0];
    return resolve(ts.isShorthandPropertyAssignment(p) ? p.name : p.initializer);
  }
  function string(node, key) {
    const value = field(node, key);
    if (!ts.isStringLiteralLike(value) || !value.text.trim()) fail(value);
    return value.text.trim();
  }
  function list(node) {
    if (!ts.isArrayLiteralExpression(node) || !node.elements.length) fail(node);
    return node.elements;
  }
  const groups = new Set();
  return list(resolve(constants.get("navGroups"))).flatMap(g => {
    const group = string(g, "title");
    if (groups.has(group)) throw new Error("重复导航分组 " + group);
    groups.add(group);
    return list(field(g, "items")).map(item => [group, string(item,"label"), string(item,"to")]);
  });
}

function table(text, pattern) {
  const lines = linesOf(text);
  const start = lines.findIndex(l => pattern.test(l));
  if (start === -1 || !/^\|\s*:?-/.test(lines[start+1])) throw new Error("找不到现行表头 " + pattern);
  const rows = [];
  for (let n=start+2; lines[n]?.startsWith("|"); n++) {
    rows.push(lines[n].split("|").slice(1,-1).map(c => c.replace(/[*`]/g,"").trim()));
  }
  if (!rows.length) throw new Error("清单为空");
  return rows;
}
export function inventory(read) {
  let file = navFile;
  try {
    const nav = navigation(read(file));
    const pair = ([g,n]) => JSON.stringify([g,n]);
    function unique(keys) {
      const seen = new Set();
      for (const key of keys) {
        if (!key || seen.has(key)) throw new Error("空值、歧义或重复项 " + key);
        seen.add(key);
      }
      return seen;
    }
    function equal(a,b) {
      const missing = [...a].filter(k => !b.has(k));
      const extra = [...b].filter(k => !a.has(k));
      if (missing.length || extra.length) throw new Error("缺少 " + missing + "；多出 " + extra);
    }
    const keys = unique(nav.map(pair));
    unique(nav.map(row => row[2]));
    file = iaFile;
    const ia = table(read(file), /^\| 分组 \| 导航项 \| 路由 \|/).map(row => row.slice(0,3));
    unique(ia.map(pair));
    unique(ia.map(row => row[2]));
    equal(unique(nav.map(row => JSON.stringify(row))), unique(ia.map(row => JSON.stringify(row))));
    file = refinementFile;
    const section = linesOf(read(file)).join("\n").split(/^## 3\. .*入口清单\s*$/m)[1]?.split(/^## /m)[0] ?? "";
    const groups = table(section, /^\| 分组 \| 入口（共 \d+ 项/);
    const names = groups.flatMap(([group, labels]) => {
      const m = group.match(/^(.+?)（(\d+)）$/);
      const entries = labels.split("、").map(s => s.trim());
      if (!m || entries.includes("") || entries.length !== Number(m[2])) throw new Error("分组计数不符 " + group);
      return entries.map(n => pair([m[1], n]));
    });
    unique(groups.map(([g]) => g.split("（")[0]));
    if (Number(section.match(/入口（共 (\d+) 项/)?.[1]) !== names.length) throw new Error("入口总数不符");
    equal(keys, unique(names));
    return [];
  } catch (error) {
    return [{ file, rule: "ia-inventory", message: error.message + "，请核对导航源、现行 IA 与逐页清单" }];
  }
}
