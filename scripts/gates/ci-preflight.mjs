// Advisory local preview for a main-bound branch. Only the Actions merge tree
// and reviews for that specific SHA can authorize the actual merge.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { classify, inspectDiff, pathTier, prNeedsUpgrade } from "./ci-scope.mjs";
import { collectFutureTargets } from "./future-version-merge-gate.mjs";
import { classifyTransition } from "../release/version-target-governance.mjs";

export function preview({ repo = process.cwd(), head = "HEAD", headRef, base = "refs/remotes/origin/main" } = {}) {
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const resolve = ref => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
  const baseSha = resolve(base);
  const headSha = resolve(head);
  const branch = headRef ?? git("rev-parse", "--abbrev-ref", "HEAD");
  const { mergeBase, targets } = collectFutureTargets({ repoRoot: repo, baseSha, headSha, headRef: branch });
  const { paths, nonRegular } = inspectDiff(mergeBase, repo, headSha);
  const { tier } = classify(nonRegular.length ? [] : paths);
  const current = baseSha === mergeBase;
  return {
    baseSha, headSha, current, tier, targets,
    upgrade: nonRegular.length > 0 || prNeedsUpgrade(paths),
    causes: [...new Set([...nonRegular, ...paths.filter(file => pathTier(file) === tier)])],
    transition: current ? classifyTransition({ repo, baseSha, headSha, line: "main" }) : null
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , head, headRef] = process.argv;
  const plan = preview({ head, headRef });
  console.log("[ci:preflight] origin/main=%s head=%s local tier=%s", plan.baseSha, plan.headSha, plan.tier);
  console.log("[ci:preflight] PR K8s H3/H4=%s (ci-full forces execution)", plan.upgrade ? "required" : "exempt");
  if (plan.causes.length) console.log("决定档位的路径（最多 8 个）", JSON.stringify(plan.causes.slice(0, 8)));
  else console.log("没有已提交的文件差异，按全量处理。");
  if (!plan.current) {
    console.warn("当前分支未包含本地 origin/main。仅预览分支差异，轮到合并时再同步和复核版本状态。");
    process.exitCode = 1;
  } else if (!plan.transition.ok) {
    console.error("版本状态检查失败", plan.transition.errors);
    process.exitCode = 1;
  }
  if (plan.targets.length) {
    console.warn("跨版本变更需要对本次 head 独立确认", plan.targets.map(t => [t.file, t.version.text]));
    process.exitCode = 1;
  }
  console.log("仅供预检。实际分档、版本审批和 MIP 由远端独立判断。");
}
