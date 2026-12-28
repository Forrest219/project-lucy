#!/usr/bin/env node
// REQ-0116. Local test images only. KTX 0.16.0 has no public anchor option:
// include_empty=false also changes LEFT to INNER. Remove with upstream support.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const VERSION = "0.16.0";
const MARK = "lucy-local-join-anchor-v1";
const sites = [
  ["dist/context/mcp/context-tools.js", "                    include_empty: input.include_empty,", `
                    // ${MARK} — internal MCP metadata, never an sl_query argument.
                    lucy_preserve_measure_source: context?._meta?.["lucy.dev/preserve-measure-source-v1"] === true,`],
  ["models.py", "class SemanticQuery(BaseModel):\n    measures: list[str | dict[str, Any]]", `
    lucy_preserve_measure_source: bool = False  # ${MARK}`],
  ["planner.py", "        tree = self.graph.resolve_join_tree(source_refs, root=anchor_source)", `
        # ${MARK}. Only re-root a direct, unambiguous non-expanding star.
        # Keep the requested dimension order, SELECT, predicates and normal fanout checks.
        if (
            query.lucy_preserve_measure_source is True and query.include_empty
            and measures and dimensions
            and len(measures) == len(query.measures)
            and all(not m.is_derived
                    and any(isinstance(q, str) and (q == m.qualified_ref or q.endswith("." + m.qualified_ref))
                            for q in query.measures)
                    and (not m.filter or self.parser.extract_source_refs(m.filter) <= {m.source_name})
                    for m in measures)
            and len({m.source_name for m in measures}) == 1
        ):
            fact = measures[0].source_name
            targets = source_refs - {fact}
            if (
                fact != anchor_source and targets
                and all(self.parser.extract_source_refs(m.expr) <= {fact} for m in measures)
                and all(d.field.count(".") == 1 and all(s.isidentifier() for s in d.field.split(".")) for d in dimensions)
                and targets == {d.field.split(".")[0] for d in dimensions} - {fact}
                and all(s in self.sources and self.sources[s].table and not self.sources[s].sql for s in source_refs)
                and tree.sources == source_refs and len(tree.edges) == len(targets)
                and all(not e.alias and fact in (e.from_source, e.to_source) for e in tree.edges)
                and all(not any(j.to == fact for j in self.sources[t].joins) for t in targets)
            ):
                direct = [j for j in self.sources[fact].joins if j.to in targets]
                if (
                    len(direct) == len(targets) and {j.to for j in direct} == targets
                    and all(not j.alias and j.relationship in ("one_to_one", "many_to_one") for j in direct)
                ):
                    candidate = self.graph.resolve_join_tree(source_refs, root=fact)
                    if (
                        not candidate.has_one_to_many and candidate.sources == source_refs
                        and len(candidate.edges) == len(targets)
                        and all(e.from_source == fact and not e.alias and e.relationship in ("one_to_one", "many_to_one")
                                for e in candidate.edges)
                    ):
                        anchor_source, tree = fact, candidate`],
];

function patch(ktx, runtime, runtimeVersion) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ktx, "package.json"), "utf8"));
  if (pkg.name !== "@kaelio/ktx" || pkg.version !== VERSION || runtimeVersion !== VERSION) {
    throw new Error(`${MARK}: unsupported KTX version`);
  }

  // Validate every original (or exactly patched) site before writing any file.
  const changes = [];
  for (const [name, anchor, addition] of sites) {
    const file = path.join(name.endsWith(".py") ? runtime : ktx, name);
    const source = fs.readFileSync(file, "utf8");
    const next = anchor + addition;
    if (source.split(anchor).length !== 2 || (source.includes(MARK)
      && (!source.includes(next) || source.split(MARK).length !== 2))) {
      throw new Error(`${MARK}: missing, duplicate or drifted site in ${name}`);
    }
    if (!source.includes(MARK)) changes.push([file, source.replace(anchor, () => next)]);
  }
  for (const [file, content] of changes) {
    // uv may hardlink the installed files to its cache. Never edit in place.
    const temp = file + "." + MARK;
    fs.writeFileSync(temp, content, { flag: "wx", mode: fs.statSync(file).mode });
    fs.renameSync(temp, file);
  }
  return changes.length;
}

if (require.main === module) {
  if (process.env.LUCY_LOCAL_JOIN_ANCHOR !== "1") throw new Error("Local image opt-in required");
  const ktx = path.join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "@kaelio/ktx");
  const venv = `/home/lucy/.ktx/runtime/${VERSION}/.venv`;
  const python = path.join(venv, "bin/python");
  const [runtime, version] = JSON.parse(execFileSync(python, ["-IB", "-c", `
import json, pathlib, importlib.util, importlib.metadata
print(json.dumps([str(pathlib.Path(importlib.util.find_spec("semantic_layer").origin).resolve().parent),
                  importlib.metadata.version("kaelio-ktx")]))`], { encoding: "utf8" }));
  if (!runtime.startsWith(venv + "/")) throw new Error("Unexpected semantic runtime");
  console.log(MARK, "patched files:", patch(ktx, runtime, version));
  execFileSync(process.execPath, ["--check", path.join(ktx, sites[0][0])], { stdio: "inherit" });
  execFileSync(python, ["-IB", path.join(__dirname, "verify-ktx-local-join-anchor.py")], { stdio: "inherit" });
}
module.exports = { patch };
