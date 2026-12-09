// 套件：Doris 外部 Hive 分区明细（客户 2026-12-09 现场问题）。逻辑在 ../truth.mjs、../direct.mjs、../judge.mjs，这里只做接口适配。
import { loadTruth } from "../truth.mjs";
import { runDirect } from "../direct.mjs";
import { judgeAgent } from "../judge.mjs";

export default {
  name: "partition-detail",
  truthLabel: "分区行数",
  async loadTruth({ profile, env }) {
    return loadTruth(profile, env);
  },
  runDirect,
  judge: (kind, params, ctx, run) => judgeAgent(kind, params, ctx, run),
  /** 重启前已建立的旧会话在重启后是否仍可调用。 */
  async afterRestart({ profile, preSession, truth, scenario }) {
    const T = profile.table;
    const dt = Object.keys(truth.counts).sort()[0];
    const r = await preSession.call("lucy_query", { connectionId: profile.connectionId, dimensions: [{ field: `${T.source}.${T.idColumn}` }], filters: [{ field: `${T.source}.${T.partitionColumn}`, op: "=", value: dt }], limit: 10 });
    return {
      scenario: scenario.name,
      identity: "INTERACTIVE",
      id: "S-old-session",
      verdict: r.rowCount > 0 ? "PASS" : "GAP",
      what: "重启前建立的旧会话继续调用",
      detail: r.rowCount > 0 ? "旧会话仍可用" : `http=${r.http} err=${JSON.stringify(r.rpcError ?? r.rawText ?? r.text).slice(0, 140)}`
    };
  }
};
