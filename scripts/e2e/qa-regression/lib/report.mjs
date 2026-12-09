// 报告输出：report.md（人读）、summary.json（机读，可入基线）、transcripts.jsonl（逐次问询的过程日志）。
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export function openRunDir(base, profileName) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = path.join(base, `${profileName}-${stamp}`);
  mkdirSync(path.join(dir, "raw"), { recursive: true });
  return dir;
}

/** 过程日志：每次问询一行 JSON；不含 ids（体积）、不含 token（已脱敏）。 */
export function appendTranscript(dir, run, redact) {
  const line = {
    ...run,
    steps: (run.steps ?? []).map(({ ids, ...rest }) => rest)
  };
  appendFileSync(path.join(dir, "transcripts.jsonl"), `${JSON.stringify(redact(line))}\n`);
}

const sec = (ms) => `${Math.round(ms / 1000)}s`;
const esc = (s) => String(s ?? "").replaceAll("|", "\\|").replace(/\n/g, " ");

export function writeReport(dir, ctx) {
  const { meta, cases, direct, directRows, findings, friction, comparison, runs, caseInfo = {}, search = null, refs = {} } = ctx;
  const L = [];
  L.push(`# 数据问答回归报告：${meta.profile}`, "");
  L.push(`- 运行时间：${meta.startedAt}；耗时 ${sec(meta.elapsedMs)}`);
  L.push(`- 被测：${meta.mcpHost}（连接 \`${meta.connectionId}\`）；客户端：${meta.adapter} ${meta.agentVersion ?? ""} ${meta.model ?? ""}`.trim());
  L.push(`- 对照真值：${meta.truthSource}；${meta.truthLabel ?? "真值"} ${JSON.stringify(meta.truth)}`);
  L.push(`- 场景：${meta.scenarios.join("、")}；每题重复 ${meta.repeats} 次；agent 用例 ${runs.length} 次问询`);
  if (meta.gitSha) L.push(`- 工具版本：${meta.gitSha}`);
  L.push("");
  L.push(`## 结论`, "");
  L.push(comparison.regressions.length ? `**退化 ${comparison.regressions.length} 项**（门禁失败）：` : "**未发现相对基线的退化**。", "");
  for (const r of comparison.regressions) L.push(`- ❌ ${r}`);
  for (const w of comparison.watch) L.push(`- ⚠️ ${w}`);
  L.push(`- 基线：${comparison.note}`, "");

  L.push("## 合理需求是否被拒（按拒绝类错误聚合）", "");
  if (!findings.length) L.push("本次所有问询均未触发授权/上限/上游类拒绝。", "");
  else {
    L.push("| 拒绝类错误 | 触发问询数 | 被拒后仍达成 | 被拒后未达成 | 涉及用例 | 已知登记 | 样例 |", "|---|---:|---:|---:|---|---|---|");
    for (const f of findings) L.push(`| \`${esc(f.key)}\` | ${f.runs} | ${f.recovered} | ${f.unrecovered} | ${esc(f.cases.join(", "))} | ${f.known ?? "**新**"} | ${esc(f.sample.slice(0, 110))} |`);
    L.push("", "「被拒后仍达成」＝用户靠重试/绕行最终拿到结果，但付出了额外调用与时间；「未达成」＝合理需求最终被拒。「新」＝ profile.knownFindings 中尚未登记，需要判断是否入需求池。", "");
  }
  L.push("## 体验摩擦（非授权类：用法/语义错误）", "");
  if (!friction.length) L.push("无。", "");
  else {
    L.push("| 错误 | 出现次数 | 涉及问询数 | 样例 |", "|---|---:|---:|---|");
    for (const f of friction) L.push(`| \`${esc(f.key)}\` | ${f.count} | ${f.runs} | ${esc(f.sample.slice(0, 110))} |`);
    L.push("");
  }

  if (search?.searches) {
    L.push("## 检索影响面（agent 实际发出的检索调用）", "");
    L.push(`- 检索调用 ${search.searches} 次；其中含汉字的查询 ${search.cjkSearches} 次，**命中 0 的 ${search.cjkMisses} 次**${refs.retrievalMiss ? `（关联 ${refs.retrievalMiss}）` : ""}。`);
    L.push(`- 发生过汉字检索落空的问询 ${search.runsWithMiss} 次：其中最终答对 ${search.missButPass} 次、答错 ${search.missAndFail} 次。`);
    if (search.queries.length) L.push(`- 落空的查询样例：${search.queries.map((q) => `\`${esc(q)}\``).join("、")}`);
    L.push("- 「落空但答对」说明 agent 靠目录／读源绕开了检索，主路径可用；但口径类知识（wiki／skill）可能因此没读到，需结合各题的口径判定看。", "");
  }

  L.push("## 真实 agent 用例（每题多次重复）", "");
  L.push("| 场景/用例 | 通过率 | 平均调用 | 平均失败 | 耗时 p50 / max | 标记 |", "|---|---:|---:|---:|---|---|");
  for (const [k, c] of Object.entries(cases)) {
    L.push(`| ${k} | ${c.passRate} (${Math.round(c.passRate * c.n)}/${c.n}) | ${c.meanSteps} | ${c.meanFailedSteps} | ${sec(c.wallP50Ms)} / ${sec(c.wallMaxMs)} | ${esc(Object.entries(c.flags).map(([f, n]) => `${f}×${n}`).join(" "))} |`);
  }
  L.push("", "标记含义：`need_unmet` 需求未满足；`rejected_then_recovered` 被拒后靠重试达成；`rejected_unrecovered` 被拒且未达成；`bypass_used` 被拒后经「度量＋近乎全列分组」的聚合写法绕行取数；`retrieval_miss` 检索类工具收到含汉字的查询却命中 0；`retry_heavy` 失败≥3 次或调用>8 次；`slow` 单次>150s；`client_truncated` 客户端截断了工具输出；`agent_error` 客户端异常退出。", "");

  const tagged = Object.entries(cases).filter(([k]) => caseInfo[k.split("/").pop()]?.tags);
  if (tagged.length) {
    L.push("## 用例与需求／题库映射", "");
    L.push("| 用例 | 场景 | 需求/题库ID | 覆盖态（题库） | 类型 | 说明 | 通过率 |", "|---|---|---|---|---|---|---:|");
    for (const [k, c] of tagged) {
      const t = caseInfo[k.split("/").pop()].tags;
      L.push(`| ${k.split("/").pop()} | ${k.split("/")[0]} | ${esc([t.req, ...(t.bank ?? [])].filter(Boolean).join(" "))} | ${esc(t.coverage ?? "")} | ${esc(t.kind ?? "")} | ${esc(t.note ?? "")} | ${c.passRate} (${Math.round(c.passRate * c.n)}/${c.n}) |`);
    }
    L.push("");
  }

  L.push("## 直连 MCP 用例（确定性）", "");
  L.push("| 场景 | 用例 | 结论 | 内容 | 细节 |", "|---|---|---|---|---|");
  for (const r of directRows) L.push(`| ${r.scenario} | ${r.id} | ${r.verdict} | ${esc(r.what)} | ${esc(r.detail)} |`);
  L.push("", "GAP＝已知缺口再次被观察到（关联登记见 profile.knownFindings 与需求池），不等于本次新增。", "");

  L.push("## 逐次问询", "");
  L.push("| 场景 | 用例 | # | 结论 | 说明 | 调用(失败) | 耗时 | 标记 |", "|---|---|---:|---|---|---:|---:|---|");
  for (const r of runs) {
    const failed = r.steps.filter((s) => s.cls !== "ok").length;
    L.push(`| ${r.scenario} | ${r.caseId} | ${r.repeat} | ${r.verdict} | ${esc(r.why)} | ${r.steps.length}(${failed}) | ${sec(r.wallMs)} | ${esc(r.flags.join(" "))} |`);
  }
  L.push("", "每次问询的完整步骤（工具、入参、错误文本、分类）与最终回答见同目录 `transcripts.jsonl`；客户端原始事件流（已脱敏、gzip）在 `raw/`。", "");
  writeFileSync(path.join(dir, "report.md"), L.join("\n"));
  writeFileSync(path.join(dir, "summary.json"), JSON.stringify({ meta, cases, direct, findings, friction, comparison }, null, 2));
}
