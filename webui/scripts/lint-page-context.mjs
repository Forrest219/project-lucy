import path from "node:path";
import ts from "typescript";

// Parse JSX rather than scanning entire files: normal date formatting, audit
// fields and timezone settings outside the badge slot must remain legal.
const zone = /\b(?:(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)\/[A-Za-z0-9_+/-]+|UTC|GMT)\b/;
const zoneName = /^(?:timeZone|userTimeZone|localTimeZone|browserTimeZone|displayTimeZone|tz)$/i;
const interactive = new Set(["button", "Button", "a", "Link", "NavLink"]);

function contains(node, match) {
  return match(node) || !!ts.forEachChild(node, child => contains(child, match) || undefined);
}

function zoneDisplay(node) {
  if (ts.isIdentifier(node)) return zoneName.test(node.text);
  if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
    return zone.test(node.text);
  }
  return false;
}

// Follow one direct wrapper (including named relative imports). Only inspect
// the chosen declaration, since the same file can also export date utilities.
function wrapperHasZone(file, name) {
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name && statement.body) {
      return contains(statement.body, zoneDisplay);
    }
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (decl.name.text === name && decl.initializer) return contains(decl.initializer, zoneDisplay);
      }
    }
  }
  return false;
}

export function pageContextCounts(rel, raw, sources = new Map()) {
  const counts = { "DS-R6": 0, "DS-R7": 0 };
  if (!rel.endsWith(".tsx") || !/PageHeader|MetricCard/.test(raw)) return counts;
  const file = ts.createSourceFile(rel, raw, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const names = new Map();
  const imports = new Map();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const entry of bindings.elements) {
        const specifier = statement.moduleSpecifier.text;
        if (specifier.startsWith(".")) imports.set(entry.name.text, path.posix.join(path.posix.dirname(rel), specifier));
        if (entry.propertyName) names.set(entry.name.text, entry.propertyName.text);
      }
    }
  }
  function tag(node) {
    const name = node.tagName.getText(file).split(".").at(-1);
    return names.get(name) ?? name;
  }
  function badgeZone(node) {
    if (zoneDisplay(node)) return true;
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return false;
    const local = node.tagName.getText(file);
    if (!/^[A-Z]/.test(local)) return false;
    const module = imports.get(local);
    if (!module) return wrapperHasZone(file, local);
    const source = sources.get(module + ".tsx") ?? sources.get(module + "/index.tsx");
    if (!source) return false;
    return wrapperHasZone(ts.createSourceFile(module, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX), tag(node));
  }
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const component = tag(node);
      for (const prop of node.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || !prop.initializer) continue;
        if (component === "PageHeader" && prop.name.text === "badges" && contains(prop.initializer, badgeZone)) {
          counts["DS-R6"]++;
        }
        if (component === "MetricCard" && prop.name.text === "value" && contains(prop.initializer, child =>
          (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) && interactive.has(tag(child)))) {
          counts["DS-R7"]++;
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return counts;
}
