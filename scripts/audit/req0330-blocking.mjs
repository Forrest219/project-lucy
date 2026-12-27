// Syntactic inventory, not a profiler. Do not execute application modules or read deployment data.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(here), "../..");
const ts = createRequire(path.join(root, "webui/package.json"))("typescript");
const http = new Set(["get", "post", "put", "delete", "patch", "head", "options", "all", "route"]);
const focus = new Set(["buildSemanticModelIndex", "buildPublishImpact", "readR1AuditObservability",
  "runCallMonitor", "queryCatalogNavigationOverview", "countNotifications", "readCatalogYamlCached"]);
const production = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const excluded = /(?:^|\/)(?:__tests__|__fixtures__|__mocks__|tests?)\/|\.(?:test|spec)\.|\.d\.ts$/;
const key = (file, name) => file + "#" + name;
const method = n => ts.isPropertyAccessExpression(n) ? n.name.text : n.text;

function classify(call, imported) {
  const expr = call.expression;
  const name = imported?.name ?? method(expr);
  const receiver = ts.isPropertyAccessExpression(expr) ? expr.expression : null;
  if (imported?.module === "yaml" && /^(parse|parseDocument|parseAllDocuments|stringify)$/.test(name)) return "yaml";
  if (receiver?.text === "JSON" && ["parse", "stringify"].includes(name)) return "json";
  if (name === "sort") return "sort";
  if (name === "all" && receiver && receiver.text !== "Promise" && receiver.text !== "app") return "allCandidate";
  if (name === "prepare" && receiver) return "sqlPrepareCandidate";
  if (/Sync$/.test(name) && (/^(node:)?(fs|child_process|zlib|crypto)$/.test(imported?.module)
    || receiver?.text === "fs")) return "nativeSync";
  if (["Worker", "fork"].includes(name) && /^(node:)?(worker_threads|child_process)$/.test(imported?.module)) return "isolation";
}

export function inventory(files, read) {
  const sources = files.filter(f => production.test(f) && !excluded.test(f)).sort();
  const paths = new Set(sources);
  const resolve = (file, spec) => {
    if (!spec.startsWith(".")) return;
    const base = path.posix.join(path.posix.dirname(file), spec).replace(/\.js$/, "");
    return [base, base + ".ts", base + ".tsx", base + ".js", base + ".jsx", base + "/index.ts", base + "/index.tsx"].find(f => paths.has(f));
  };
  const definitions = new Map(), constants = new Map();
  const registrations = [], pages = [], sites = [], apiRefs = [];
  for (const file of sources) {
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics.length) throw Error("Cannot inventory syntax in " + file);
    const server = file.startsWith("webui/server/");
    const loc = n => file + ":" + (source.getLineAndCharacterOfPosition(n.getStart()).line + 1);
    const imports = new Map(), loaders = new Map();
    for (const s of source.statements) {
      if (!ts.isImportDeclaration(s) || !s.importClause || s.importClause.isTypeOnly) continue;
      const module = s.moduleSpecifier.text;
      const named = s.importClause.namedBindings;
      if (named && ts.isNamedImports(named)) for (const binding of named.elements) {
        const name = (binding.propertyName ?? binding.name).text;
        imports.set(binding.name.text, { module, name, target: resolve(file, module) });
      }
    }
    function symbol(name) {
      const imp = imports.get(name);
      return imp ? (imp.target && key(imp.target, imp.name)) : key(file, name);
    }
    function scope(name) {
      const result = { name, calls: new Set(), hits: [] };
      definitions.set(key(file, name), result);
      return result;
    }
    function visit(node, owner) {
      if (ts.isFunctionDeclaration(node) && node.name && ts.isSourceFile(node.parent)) owner = scope(node.name.text);
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
          && ts.isSourceFile(node.parent.parent.parent)) {
        const init = node.initializer;
        if (ts.isStringLiteralLike(init)) constants.set(key(file, node.name.text), init.text);
        if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) owner = scope(node.name.text);
        if (ts.isCallExpression(init) && init.expression.text === "lazyRoute") {
          const arg = init.arguments[0]?.body;
          if (arg && ts.isCallExpression(arg) && arg.expression.kind === ts.SyntaxKind.ImportKeyword
              && arg.arguments[0] && ts.isStringLiteralLike(arg.arguments[0])) {
            loaders.set(node.name.text.replace(/Route$/, ""), resolve(file, arg.arguments[0].text));
          }
        }
      }
      if (server && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
          && node.expression.expression.text === "app") {
        const verb = node.expression.name.text;
        if (http.has(verb) || verb === "addHook") {
          const arg = node.arguments[0];
          owner = scope("@" + loc(node));
          registrations.push({ type: verb === "addHook" ? "hook" : "route", method: verb.toUpperCase(),
            literal: arg && ts.isStringLiteralLike(arg) ? arg.text : null,
            reference: arg && ts.isIdentifier(arg) ? symbol(arg.text) : null, at: loc(node), owner });
          const last = node.arguments.at(-1);
          if (last && ts.isIdentifier(last)) owner.calls.add(symbol(last.text));
        }
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const expr = node.expression;
        const imported = ts.isIdentifier(expr) && imports.get(expr.text);
        if (server && (imported?.name ?? expr.text) === "createServer") {
          owner = scope("@" + loc(node));
          registrations.push({ type: "listener", at: loc(node), owner });
        }
        if (ts.isIdentifier(expr)) owner.calls.add(symbol(expr.text));
        const kind = classify(node, imported);
        if (kind) {
          const site = { kind, at: loc(node), owner: owner.name, call: method(expr) };
          sites.push(site);
          owner.hits.push(site);
        }
      }
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === "Route") {
        const attr = name => node.attributes.properties.find(x => x.name?.text === name)?.initializer;
        const element = attr("element")?.expression;
        const component = (element?.openingElement ?? element)?.tagName?.text;
        pages.push({ path: attr("path")?.text ?? null, at: loc(node), component,
          source: loaders.get(component) ?? imports.get(component)?.target ?? file });
      }
      if (!server && (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))) {
        const api = ts.isTemplateExpression(node)
          ? node.head.text + node.templateSpans.map(s => ":dynamic" + s.literal.text).join("") : node.text;
        if (api.startsWith("/api/")) apiRefs.push({ at: loc(node), path: api.split("?")[0] });
      }
      ts.forEachChild(node, child => visit(child, owner));
    }
    visit(source, scope("<module>"));
  }
  // Breadth first. Keep a short witness per signal, not a claim that every branch runs.
  const entries = registrations.map(({ owner, literal, reference, ...row }) => {
    const seen = new Set([owner]), queue = [[owner, []]], witnesses = {}, shared = {};
    for (const [fn, chain] of queue) {
      if (focus.has(fn.name)) shared[fn.name] ??= chain;
      for (const hit of fn.hits) witnesses[hit.kind] ??= { at: hit.at, chain };
      for (const id of fn.calls) {
        const target = definitions.get(id);
        if (!target || seen.has(target)) continue;
        seen.add(target);
        queue.push([target, [...chain, target.name]]);
      }
    }
    return { ...row, path: literal ?? constants.get(reference) ?? null, witnesses, shared };
  });
  const count = items => items.reduce((acc, k) => { acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
  const routes = entries.filter(e => e.type === "route");
  // Only direct literal references in that page file. Shared hooks and click handlers need manual tracing.
  for (const page of pages) {
    page.directApiLines = apiRefs.filter(x => x.at.startsWith(page.source + ":")).map(x => x.at);
  }
  return {
    summary: {
      files: count(sources.map(x => x.split("/")[1])), pages: pages.length, apiRefs: apiRefs.length,
      entries: count(entries.map(x => x.type)), methods: count(routes.map(x => x.method)),
      unresolved: routes.filter(x => !x.path).length,
      distinctPaths: new Set(routes.map(x => x.path).filter(Boolean)).size,
      pageModules: new Set(pages.map(x => x.source).filter(x => x.includes("/pages/"))).size,
      shared: count(routes.flatMap(x => Object.keys(x.shared))),
      sites: count(sites.map(x => x.kind)), routeSignals: count(routes.flatMap(x => Object.keys(x.witnesses)))
    },
    pages, entries, apiRefs, sites, sources
  };
}

if (path.resolve(process.argv[1] ?? "") === here) {
  const files = execFileSync("git", ["ls-files", "-z", "webui/server", "webui/src", "webui/shared"],
    { cwd: root, encoding: "utf8" }).split("\0");
  const result = inventory(files, file => readFileSync(path.join(root, file), "utf8"));
  if (!result.pages.length || !result.summary.entries.route) throw Error("Empty route inventory");
  console.log(JSON.stringify(process.argv.includes("--json") ? result : result.summary, null, 2));
}
