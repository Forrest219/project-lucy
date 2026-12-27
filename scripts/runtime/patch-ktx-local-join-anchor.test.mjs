import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { patch } from "./patch-ktx-local-join-anchor.cjs";

const version = "0.16.0";
const read = file => readFileSync(file, "utf8");
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "lucy-join-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const js = path.join(root, "dist/context/mcp/context-tools.js");
  const model = path.join(root, "models.py");
  const planner = path.join(root, "planner.py");
  mkdirSync(path.dirname(js), { recursive: true });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@kaelio/ktx", version }));
  writeFileSync(js, "                    include_empty: input.include_empty,");
  writeFileSync(model, "class SemanticQuery(BaseModel):\n    measures: list[str | dict[str, Any]]");
  writeFileSync(planner, "        tree = self.graph.resolve_join_tree(source_refs, root=anchor_source)");
  return { root, js, model, planner };
}

test("local-only ARG is disabled by default and rejects unknown values", () => {
  const file = read(new URL("../../Dockerfile", import.meta.url));
  assert.match(file, /ARG LUCY_LOCAL_JOIN_ANCHOR=0\nENV LUCY_LOCAL_JOIN_ANCHOR=\$\{LUCY_LOCAL_JOIN_ANCHOR\}/);
  assert.match(file, /case "\$LUCY_LOCAL_JOIN_ANCHOR" in [^]*?0\) : ;;[^]*?1\) node scripts\/runtime\/patch-ktx-local-join-anchor.cjs ;;[^]*?exit 1/);
});

test("the transport ignores user arguments and preserves include_empty", t => {
  const { root, js, model, planner } = fixture(t);
  assert.equal(patch(root, root, version), 3);
  const build = new Function("input", "context", "return ({" + read(js) + "})");
  const args = { include_empty: false, lucy_preserve_measure_source: true };
  for (const value of [true, false, "true", undefined]) {
    const ctx = { _meta: { "lucy.dev/preserve-measure-source-v1": value } };
    assert.deepEqual(build(args, ctx), { include_empty: false, lucy_preserve_measure_source: value === true });
  }
  assert.match(read(model), /lucy_preserve_measure_source: bool = False/);
  assert.match(read(planner), /anchor_source, tree = fact, candidate/);
  assert.equal(patch(root, root, version), 0);
  writeFileSync(planner, read(planner).replace("not candidate.has_one_to_many", "True"));
  assert.throws(() => patch(root, root, version), /drifted/);
});

test("version or anchor drift fails before any mutation", t => {
  const { root, js, model, planner } = fixture(t);
  assert.throws(() => patch(root, root, "0.17.0"), /unsupported/);
  const original = read(planner);
  for (const invalid of ["", original + original]) {
    writeFileSync(planner, invalid);
    assert.throws(() => patch(root, root, version), /site in planner.py/);
    assert.doesNotMatch(read(js) + read(model), /lucy_preserve/);
  }
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@kaelio/ktx", version: "0.15.0" }));
  assert.throws(() => patch(root, root, version), /unsupported/);
});
