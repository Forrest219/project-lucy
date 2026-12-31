import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { requirementId, legacyFile, standard, metadata, sources, catalog, architecture } from "./standards.mjs";

export function eventBase(event, payload) {
  switch (event) {
    case "pull_request": return payload.pull_request?.base?.sha;
    case "merge_group": return payload.merge_group?.base_sha;
    case "push": return payload.before;
    case "schedule":
    case "workflow_dispatch": return "HEAD^1";
  }
}

// Read blobs in one process. Never execute scripts from the comparison commit.
function git(root, args, input) {
  return execFileSync("git", args, { cwd: root, input, maxBuffer: 128 * 1024 * 1024, stdio: ["pipe","pipe","pipe"] });
}
export function snapshot(root, env = process.env) {
  const ci = env.GITHUB_ACTIONS === "true";
  let candidate = env.GITHUB_SHA;
  let ref = env.LUCY_ALIGNMENT_BASE || "origin/main";
  if (ci) {
    const event = env.GITHUB_EVENT_NAME;
    const payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
    ref = eventBase(event, payload);
    // lucy-release also invokes the suite. A newly created release tag labels
    // an existing commit. Verify the actual tag before checking that snapshot.
    const tag = env.GITHUB_REF;
    if (event === "push" && env.GITHUB_REF_TYPE === "tag" && /^refs\/tags\/v/.test(tag) &&
        env.GITHUB_WORKFLOW_REF?.endsWith("/.github/workflows/lucy-release.yml@" + tag) &&
        payload.created === true && payload.ref === tag && /^0{40}$/.test(ref)) {
      // The push payload can name the annotated object while Actions checks
      // out its commit. Both identities must belong to this exact fetched ref.
      const object = git(root, ["show-ref", "--verify", "--hash", tag]).toString().trim();
      const target = git(root, ["rev-parse", "--verify", object + "^{commit}"]).toString().trim();
      const matches = value => value === object || value === target;
      if (!matches(candidate) || !matches(payload.after)) throw new Error("发布标签与检出提交不匹配");
      candidate = target;
      ref = target + "^1";
    } else if (!["schedule","workflow_dispatch"].includes(event) &&
               (!/^[0-9a-f]{40}$/.test(ref) || /^0+$/.test(ref))) {
      throw new Error("缺少事件基线");
    }
  }
  const sha = git(root, ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]).toString().trim();
  if (ci && (sha === candidate || candidate !== git(root, ["rev-parse","HEAD"]).toString().trim())) {
    throw new Error("事件与检出提交不匹配或基线等于候选");
  }
  const listed = git(root, ["ls-tree","-rz",sha,"--","docs/specs","docs/plans","docs/roadmap",...Object.values(sources),legacyFile]);
  const batch = [];
  for (const item of listed.toString().split("\0")) {
    const [info, file] = item.split("\t");
    if (file && (file === legacyFile || Object.values(sources).includes(file) || /^docs\/(specs|plans|roadmap)\/[^/]+\.md$/.test(file))) {
      batch.push([file, info.split(" ")[2]]);
    }
  }
  if (!batch.length) throw new Error("空比较树");
  const blobs = git(root, ["cat-file","--batch"], batch.map(([,oid]) => oid + "\n").join(""));
  const files = new Map();
  let cursor = 0;
  for (const [file,oid] of batch) {
    const nl = blobs.indexOf(10, cursor);
    const [hash, type, size] = blobs.toString("utf8", cursor, nl).split(" ");
    if (oid !== hash || type !== "blob" || !/^\d+$/.test(size)) throw new Error("无法读取 " + file);
    cursor = nl + 1 + Number(size);
    files.set(file, blobs.toString("utf8", nl + 1, cursor));
    cursor++;
  }
  return {sha, files};
}

const registered = rows => rows.has("适用域") || rows.has("对齐依据");
export function legacyPaths(files) {
  return [...files].filter(([file,text]) => standard(file) && !registered(metadata(text))).map(([f]) => f).sort();
}
function manifest(text) {
  const paths = JSON.parse(text);
  if (!Array.isArray(paths) || paths.some(p => typeof p !== "string" || !standard(p)) ||
      new Set(paths).size !== paths.length) throw new Error("过渡清单须为唯一标准路径数组");
  return paths;
}

export function migration(files, prior, raw) {
  const errors = [], allowed = new Set();
  const fail = (message, file = legacyFile) => errors.push({ file, rule: "alignment-history", message });
  try {
    const paths = manifest(raw);
    // Bootstrap is bounded by the trusted tree, never by the candidate's contents.
    const limit = prior && new Set(prior.has(legacyFile) ? manifest(prior.get(legacyFile)) : legacyPaths(prior));
    for (const file of paths) {
      if (limit && (!limit.has(file) || !prior.has(file) || registered(metadata(prior.get(file))))) {
        fail("禁止扩大存量范围，请移除 " + file);
      } else if (!files.has(file) || registered(files.get(file).rows)) {
        fail("已删除或登记，请同步移除 " + file);
      } else allowed.add(file);
    }
    if (prior) for (const [file, {rows}] of files) {
      if (prior.has(file) && !rows.has("架构对齐") && metadata(prior.get(file)).has("架构对齐")) {
        fail("L1 原有架构对齐不可撤销，请恢复并按正文复核", file);
      }
    }
  } catch (err) { fail("请修复过渡清单：" + err.message); }
  return { allowed, errors };
}

export function impacts(prior, read, current, refs) {
  const changed = Object.values(sources).filter(f => prior.get(f) !== read(f));
  if (!changed.length) return [];
  const before = catalog(f => prior.get(f));
  const all = [...refs];
  for (const [file, text] of prior) {
    if (!/^docs\/(specs|plans|roadmap)\//.test(file)) continue;
    const {refs: old} = architecture(file, metadata(text), before);
    for (const r of old) all.push({...r, old: true, req: requirementId(text)});
  }
  return changed.flatMap(owner => {
    const changes = [];
    for (const [key,d] of before.definitions) if (d.file === owner && !current.definitions.has(key)) changes.push("-" + key);
    for (const [key,d] of current.definitions) if (d.file === owner && !before.definitions.has(key)) changes.push("+" + key);
    const kind = Object.keys(sources).find(k => sources[k] === owner);
    const uses = all.filter(r => r.owner === owner);
    return [
      owner + " " + (before.versions.get(kind) ?? "—") + " → " + (current.versions.get(kind) ?? "—") +
        " " + changes.join(" ") + "；变更前后引用 " + uses.length + " 项，请复核影响及批准范围",
      ...uses.map(r => "  " + (r.old ? "基线" : "候选") + " " + r.key + " " + r.file + ":" + r.line + " " + (r.req ?? ""))
    ];
  });
}
