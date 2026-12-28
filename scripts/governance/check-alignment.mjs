import { readFileSync } from "node:fs";
import path from "node:path";
import { requirementId, catalog, metadata, registration, architecture, sources, legacyFile } from "./standards.mjs";
import { migration, impacts, snapshot } from "./alignment-baseline.mjs";
import { inventory, navFile, iaFile, refinementFile } from "../../webui/scripts/ia-inventory.mjs";

export function checkAlignment(root, paths, tracked, only) {
  const read = file => readFileSync(path.join(root, file), "utf8");
  const index = catalog(read);
  const files = new Map(paths.map(file => {
    const text = read(file);
    return [file, {file, text, rows: metadata(text)}];
  }));
  const ci = process.env.GITHUB_ACTIONS === "true";
  const errors = [], report = [], refs = [];
  const source = Object.values(sources).includes(only);
  function baseError(err) {
    const message = "无法证明基线或影响范围，请恢复可信提交并重跑：" + err.message.split("\n")[0];
    if (ci) errors.push({file: legacyFile, rule:"alignment-history", message});
    else report.push("WARN " + message + "；仅报告本地候选结果");
  }
  let prior, raw;
  try {
    const base = snapshot(root);
    prior = base.files;
    report.push("对齐基线 " + base.sha);
  } catch (err) { baseError(err); }
  try { raw = read(legacyFile); } catch { raw = "missing"; }
  const state = migration(files, prior, raw);
  const relevant = file => !only || only === file;
  const dependencies = new Set();
  if (ci && !tracked) errors.push({file: legacyFile, rule:"alignment-history", message:"无法验证 Git 跟踪文件，请恢复索引"});
  const options = {root, tracked: ci ? tracked : null};
  const validation = new Map();
  function validate(file) {
    if (validation.has(file)) return validation.get(file);
    const doc = files.get(file);
    const result = architecture(file, doc.rows, index);
    for (const ref of result.refs) {
      refs.push({...ref, req: requirementId(doc.text)});
      if (relevant(file)) dependencies.add(ref.owner);
    }
    const issues = [...result.errors, ...registration({
      ...options, ...doc, legacy: state.allowed.has(file),
      paired(spec) {
        const domains = files.get(spec)?.rows.get("适用域")?.[0].value.split("、").map(t => t.trim());
        if (file === only) dependencies.add(spec);
        return domains?.includes("产品取舍") && !validate(spec).length;
      }
    })];
    validation.set(file, issues);
    return issues;
  }
  for (const file of files.keys()) validate(file);
  for (const e of index.errors) {
    if (!only || source || dependencies.has(e.file) || e.file === sources.AR) errors.push(e);
  }
  for (const e of state.errors) if (relevant(e.file) || e.file === legacyFile) errors.push(e);
  const selected = new Set(refs.filter(r => r.owner === only).map(r => r.file));
  for (const [file, issues] of validation) {
    if (relevant(file) || selected.has(file) || dependencies.has(file)) errors.push(...issues);
  }
  if (!only || [iaFile, refinementFile, navFile].includes(only)) errors.push(...inventory(read));
  if (prior && (!only || source)) {
    try { report.push(...impacts(prior, read, index, refs)); }
    catch (err) { baseError(err); }
  }
  report.push("总纲核对：" + refs.length + " 条引用，" + state.allowed.size + " 份存量；实际批准范围由评审核实");
  return {errors, report};
}
