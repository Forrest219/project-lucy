#!/usr/bin/env node
/**
 * Daily CI target-state check (Spec REQ-030-072 §2.1 / T6).
 *
 * Event behaviour:
 *   pull_request  : verify the actual merge candidate's parents are (payload base, PR tip)
 *                   and classify the real merge tree against the protected baseline.
 *   push          : compare payload before/after, reject missing objects, rewrite and
 *                   unverifiable protected baseline; classify both trees.
 *   merge_group   : same as a PR merge candidate using base_sha / head_sha.
 *   schedule /
 *   workflow_dispatch : verify state consistency on the specified immutable commit only.
 *
 * An unconnected line keeps its old projection check and emits an explicit warning:
 * it cannot prove the new target.
 */
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertProductVersion,
  collectProjectionErrors,
  createGitTree
} from "./version-projection.mjs";
import {
  LINE_RE,
  SHA_RE,
  assertLine,
  classifyTransition,
  gitRun,
  legacyProjectionErrors,
  validateStateAtCommit,
  verifyCompleteRepository,
  verifyProtectedTransition
} from "./version-target-governance.mjs";

const ZERO_SHA = "0".repeat(40);

function gitMust(repo, args) {
  const result = gitRun(repo, args);
  if (!result.ok) throw new Error(`git ${args.join(" ")} 失败：${result.stderr || result.error?.message || "unknown"}`);
  return result.stdout;
}

function commitExists(repo, sha) {
  return gitRun(repo, ["cat-file", "-e", `${sha}^{commit}`]).ok;
}

function verifyMergeCandidate(repo, candidateSha, baseSha, branchTip) {
  if (!SHA_RE.test(candidateSha ?? "")) return ["PR 候选提交必须是完整 40 位 SHA"];
  if (!commitExists(repo, candidateSha)) return [`PR 候选提交不存在：${candidateSha}`];
  const parents = gitMust(repo, ["rev-list", "--parents", "-n", "1", candidateSha]).split(/\s+/);
  const [self, first, second, ...rest] = parents;
  if (self !== candidateSha || first !== baseSha || second !== branchTip || rest.length > 0) {
    return [
      `PR 拟合并树必须是以 base=${baseSha} 与分支 tip=${branchTip} 为父的实际合并提交；`
        + `当前候选 ${candidateSha} 父提交为 ${parents.slice(1).join(", ") || "无"}。基线前移或非合并树请重新触发`
    ];
  }
  return [];
}

function runConnectedChecks(repo, headSha, line, classification) {
  const errors = [];
  const H = createGitTree(repo, headSha);
  const projections = collectProjectionErrors(H);
  errors.push(...projections.errors);
  const state = validateStateAtCommit(H, { line });
  errors.push(...state.errors);
  return errors;
}

export function runTargetCheck({
  repo = process.cwd(),
  event,
  payload = {},
  line: explicitLine = null,
  mergeSha = null,
  headSha = null
} = {}) {
  const rootResult = gitRun(repo, ["rev-parse", "--show-toplevel"]);
  if (!rootResult.ok || !rootResult.stdout) {
    return { ok: false, event, kind: "invalid", errors: [`不是 Git 工作树：${repo}`], warnings: [] };
  }
  const root = rootResult.stdout;
  const warnings = [];
  const errors = [];
  const finish = (result) => ({
    ok: result.ok,
    event,
    kind: result.kind,
    category: result.category ?? null,
    line: result.line ?? explicitLine ?? null,
    baseSha: result.baseSha ?? null,
    headSha: result.headSha ?? null,
    errors: [...new Set([...(result.errors ?? []), ...errors])],
    warnings: [...new Set([...(result.warnings ?? []), ...warnings])]
  });

  const runDiffEvent = ({ kind, baseSha, headSha: candidateSha, line, protectedEvent }) => {
    const lineErrors = [];
    try {
      assertLine(line);
    } catch (error) {
      lineErrors.push(error.message);
    }
    for (const [label, sha] of [["base", baseSha], ["head", candidateSha]]) {
      if (!SHA_RE.test(sha ?? "")) lineErrors.push(`${label} 必须是完整 40 位 SHA：${JSON.stringify(sha)}`);
    }
    if (lineErrors.length) return finish({ ok: false, kind, errors: lineErrors });
    const protectedErrors = verifyProtectedTransition({ repo: root, line, baseSha, headSha: candidateSha, event: protectedEvent });
    if (protectedErrors.length) return finish({ ok: false, kind, errors: protectedErrors });

    let classification;
    try {
      classification = classifyTransition({ repo: root, baseSha, headSha: candidateSha, line });
    } catch (error) {
      return finish({ ok: false, kind, errors: [error.message] });
    }
    if (!classification.ok) {
      return finish({
        ok: false,
        kind,
        category: classification.category,
        errors: classification.errors,
        warnings: classification.warnings ?? []
      });
    }
    if (classification.connected === false) {
      const H = createGitTree(root, candidateSha);
      const legacy = legacyProjectionErrors(H);
      return finish({
        ok: legacy.length === 0,
        kind,
        category: classification.category,
        baseSha,
        headSha: candidateSha,
        line,
        errors: legacy,
        warnings: [...(classification.warnings ?? []), "未接入线仅执行旧投影检查，不构成新目标证明"]
      });
    }
    const connectedErrors = runConnectedChecks(root, candidateSha, line, classification);
    if (connectedErrors.length) {
      return finish({ ok: false, kind, category: classification.category, baseSha, headSha: candidateSha, line, errors: connectedErrors });
    }
    return finish({
      ok: true,
      kind,
      category: classification.category,
      baseSha,
      headSha: candidateSha,
      line,
      warnings: classification.warnings ?? []
    });
  };

  try {
    switch (event) {
      case "pull_request": {
        const pr = payload.pull_request;
        if (!pr?.base?.ref || !pr?.base?.sha || !pr?.head?.sha) {
          return finish({ ok: false, kind: "pull_request", errors: ["pull_request 事件缺少 base.ref/base.sha/head.sha"] });
        }
        const line = explicitLine ?? pr.base.ref;
        if (!LINE_RE.test(line)) {
          return finish({ ok: false, kind: "pull_request", errors: [`PR 目标分支非法：${JSON.stringify(line)}`] });
        }
        const candidate = mergeSha || (gitRun(root, ["rev-parse", "HEAD"]).ok ? gitRun(root, ["rev-parse", "HEAD"]).stdout : "");
        const mergeErrors = verifyMergeCandidate(root, candidate, pr.base.sha, pr.head.sha);
        if (mergeErrors.length) return finish({ ok: false, kind: "pull_request", errors: mergeErrors });
        return runDiffEvent({ kind: "pull_request", baseSha: pr.base.sha, headSha: candidate, line, protectedEvent: "pull_request" });
      }
      case "merge_group": {
        const group = payload.merge_group;
        if (!group?.base_ref || !group?.base_sha || !group?.head_sha) {
          return finish({ ok: false, kind: "merge_group", errors: ["merge_group 事件缺少 base_ref/base_sha/head_sha"] });
        }
        const line = explicitLine ?? String(group.base_ref).replace(/^refs\/heads\//, "");
        if (!LINE_RE.test(line)) {
          return finish({ ok: false, kind: "merge_group", errors: [`merge_group 目标分支非法：${JSON.stringify(line)}`] });
        }
        const candidate = mergeSha || group.head_sha;
        if (!commitExists(root, candidate)) {
          return finish({ ok: false, kind: "merge_group", errors: [`merge_group 候选提交不存在：${candidate}`] });
        }
        const parents = gitMust(root, ["rev-list", "--parents", "-n", "1", candidate]).split(/\s+/);
        if (!parents.includes(group.base_sha)) {
          return finish({ ok: false, kind: "merge_group", errors: ["merge_group 候选提交不以 base_sha 为父提交"] });
        }
        return runDiffEvent({ kind: "merge_group", baseSha: group.base_sha, headSha: candidate, line, protectedEvent: "pull_request" });
      }
      case "push": {
        const ref = payload.ref ?? "";
        const branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : "";
        const line = explicitLine ?? branch;
        if (!LINE_RE.test(line)) {
          return finish({ ok: false, kind: "push", errors: [`push 分支非法或未受支持：${JSON.stringify(line)}`] });
        }
        if (ref && ref !== `refs/heads/${line}`) {
          return finish({ ok: false, kind: "push", errors: [`push ref ${ref} 与目标线 ${line} 不一致`] });
        }
        const before = payload.before;
        const after = payload.after || headSha;
        if (!SHA_RE.test(before ?? "") || before === ZERO_SHA) {
          return finish({ ok: false, kind: "push", errors: ["push before 缺失或为全零，无法复核受保护基线转换"] });
        }
        if (!SHA_RE.test(after ?? "")) {
          return finish({ ok: false, kind: "push", errors: ["push after 必须是完整 40 位 SHA"] });
        }
        return runDiffEvent({ kind: "push", baseSha: before, headSha: after, line, protectedEvent: "push" });
      }
      case "schedule":
      case "workflow_dispatch": {
        const target = headSha || mergeSha || process.env.GITHUB_SHA || (gitRun(root, ["rev-parse", "HEAD"]).ok ? gitRun(root, ["rev-parse", "HEAD"]).stdout : "");
        if (!SHA_RE.test(target ?? "")) {
          return finish({ ok: false, kind: event, errors: [`${event} 需要指定完整 40 位不可变提交`] });
        }
        errors.push(...verifyCompleteRepository(root));
        if (!commitExists(root, target)) errors.push(`指定提交不存在：${target}`);
        if (errors.length) return finish({ ok: false, kind: event, errors });
        const tree = createGitTree(root, target);
        const line = explicitLine;
        if (line) {
          try {
            assertLine(line);
          } catch (error) {
            return finish({ ok: false, kind: event, errors: [error.message] });
          }
        }
        const state = validateStateAtCommit(tree, { line });
        if (!state.ok) return finish({ ok: false, kind: event, headSha: target, line, errors: state.errors });
        return finish({
          ok: true,
          kind: event,
          category: "state-only",
          headSha: target,
          line,
          warnings: ["定时/手动仅核对指定不可变提交的状态一致性；tag 按 §4 另验"]
        });
      }
      default:
        return finish({ ok: false, kind: "invalid", errors: [`不支持的事件：${JSON.stringify(event)}`] });
    }
  } catch (error) {
    return finish({ ok: false, kind: event ?? "invalid", errors: [error.message] });
  }
}

function parseArgs(argv) {
  const options = { repo: null, event: null, eventJson: null, line: null, mergeSha: null, headSha: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") options.json = true;
    else if (["--repo", "--event", "--event-json", "--line", "--merge-sha", "--head-sha"].includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} 缺少参数值`);
      i += 1;
      if (arg === "--repo") options.repo = value;
      else if (arg === "--event") options.event = value;
      else if (arg === "--event-json") options.eventJson = value;
      else if (arg === "--line") options.line = value;
      else if (arg === "--merge-sha") options.mergeSha = value;
      else if (arg === "--head-sha") options.headSha = value;
    } else if (arg.startsWith("-")) {
      throw new Error(`未知参数：${arg}`);
    } else {
      throw new Error(`未知位置参数：${arg}`);
    }
  }
  return options;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[version-target] ${error.message}`);
    return 2;
  }
  const event = options.event || process.env.GITHUB_EVENT_NAME || "workflow_dispatch";
  let payload = {};
  const eventPath = options.eventJson || process.env.GITHUB_EVENT_PATH;
  if (eventPath) {
    try {
      payload = JSON.parse(readFileSync(eventPath, "utf8"));
    } catch (error) {
      console.error(`[version-target] 事件负载不可读：${error.message}`);
      return 2;
    }
  }
  const result = runTargetCheck({
    repo: options.repo ?? process.cwd(),
    event,
    payload,
    line: options.line,
    mergeSha: options.mergeSha,
    headSha: options.headSha
  });
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const status = result.ok ? "OK" : "FAIL";
    console.error(`[version-target] ${status} event=${result.event} kind=${result.kind} category=${result.category ?? "-"} line=${result.line ?? "-"}`);
    for (const warning of result.warnings) console.error(`- 提示: ${warning}`);
    for (const error of result.errors) console.error(`- 阻断: ${error}`);
    if (result.ok) {
      console.log(`[version-target] OK event=${result.event} category=${result.category ?? "state-only"} line=${result.line ?? "-"}`);
    }
  }
  return result.ok ? 0 : 1;
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(self);
  } catch {
    return path.resolve(entry) === self;
  }
}

if (isMainModule()) {
  process.exit(main());
}

export { verifyMergeCandidate };
