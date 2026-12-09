// 场景套件：run.mjs 只认这一个接口，不关心被测的是分区明细、中文检索还是 ops 统计。
//
//   suite = {
//     name, truthLabel,
//     async loadTruth({ profile, env, tokens, mcpUrl })            -> { counts, source }   counts 为可 JSON 化的真值（报告里展示）
//     async runDirect({ profile, identity, token, mcpUrl, caseIds, truth, caps, scenario, runtime }) -> 直连用例行
//     judge(kind, params, ctx, run)                                 -> [verdict, why]       ctx = { truth, caps, profile, idMultiplier }
//     async caseTruth?({ profile, caseId, tokens, mcpUrl, truth })   -> 该问询用的真值（真值随时间变化的套件在每次问询前现算）
//     async afterRestart?({ profile, preSession, truth, scenario })  -> 直连用例行（可选；preSession＝重启前建立的会话）
//     async doctor?({ profile, env, truth })                         -> [{ name, ok, detail, warn? }]（预检补充；warn 不阻断）
//   }
//
// 新增套件：在 lib/suites/ 下写一个默认导出上述形状的模块，并在 SUITES 登记；profile.suite 指向它（缺省 partition-detail）。
const SUITES = {
  "partition-detail": () => import("./partition-detail.mjs"),
  "zh-retrieval": () => import("./zh-retrieval.mjs"),
  "ops-stats": () => import("./ops-stats.mjs")
};

export const SUITE_NAMES = Object.keys(SUITES);

export async function getSuite(name = "partition-detail") {
  const load = SUITES[name];
  if (!load) throw new Error(`未知场景套件 ${name}（可选：${SUITE_NAMES.join(", ")}）`);
  return (await load()).default;
}
