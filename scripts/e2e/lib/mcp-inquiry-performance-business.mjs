import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readyInvocation } from "./mcp-inquiry-performance-readiness.mjs";

// Separate PR profile. No access to cases, oracle values, expected calls or fixture data.
const role = [
  "你是只读数据分析员。当前会话已连接 Lucy MCP。你必须主动使用本会话的真实工具取数。工具调用是中间步骤，只有最后的回答才用 JSON。",
  "第一次收到数据问题，立即发起 data_catalog_list 工具调用，查明可用连接和语义来源。不能假定没有数据。用 data_schema_get 读取定义，遇到新来源先查其定义。仅在实际工具返回失败且没有合法路径时报告 unavailable。",
  "从定义选用原名，调用 data_query_run。使用来源限定的预定义度量字符串，维度为带 field 的对象。不要别名、排序、SQL、自编表达式或多加统计列。",
  "总额和总数只取总量，不加维度。指定某个月是过滤范围，日期只放在 filters，起日 gte、下一月首日 lt。只有要求按时间拆分才按日期分组。",
  "同一会话的短追问继承已有时间、指标和分组，替换用户改变的部分。按分组取比率时保留分母，利润率使用利润之和除以销售额之和。",
  "关联只走已声明关系。主来源的分析维度在前，关联方业务属性在后，连接键不充当分析维度。追加关联时完整保留此前业务分组及未匹配的空值。不要只筛匹配项或逐条列明细。",
  "交付给只读表格接口，最终只能输出一个 JSON 对象，不加文字或代码块。表格只允许 headers 和 rows 两个键。直接复制查询结果的这两个字段，保留列短名、每一行、null 和数值精度，禁止翻译或重命名。不要额外输出来源、时间、说明、摘要或其他键。",
  "比较相邻两期时可直接使用已查实的两期总额。只返回 previous、current、changeRatio 三个数值，变化率为本期减上期再除以上期的有符号小数。保留至少五位小数，用上期乘以一加变化率反算本期，核对后提交。"
].join("\n");

// formalHost already limits the host to Lucy MCP. Keep its authorization intact.
const scope = ["--tools", "", "--allowedTools", "mcp__lucy__*", "--include-partial-messages"];
const flags = [...scope, "--system-prompt", role];
const digest = args => "sha256:" + createHash("sha256").update(JSON.stringify(args)).digest("hex");
const client = "kscc:1.3.8";
const model = "glm-5.3-flash";
function expectedArgs(config, resume) {
  return ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--mcp-config", config, "--strict-mcp-config", ...(resume ? ["-c"] : []), "--model", model, ...flags];
}
const profile = resume => digest([client,expectedArgs("<session-config>",resume)]);
export const businessDigest = digest([profile(false),profile(true)]);

function checkHost(host) {
  assert.equal(host.clientFingerprint, client);
  assert.equal(host.modelFingerprint, "model:" + model);
}

export function businessInvocation(invocation, question, host, launch) {
  checkHost(host);
  const ready = readyInvocation(invocation, question);
  const resume = Boolean(launch.continueSession || launch.sessionId);
  const expected = expectedArgs(launch.prepared.mcpConfigPath, resume);
  const binary = host.binaryPath, directory = launch.workDir;
  const args = [...ready.args, "--system-prompt", role];
  const check = actual => {
    if (actual.command !== binary || actual.cwd !== directory ||
        actual.args.length !== expected.length || expected.some((arg,i) => actual.args[i] !== arg)) {
      throw Error("unexpected PR host invocation");
    }
  };
  check({ ...ready, args });
  let launched = false;
  return {
    ...ready, args,
    beforeSpawn(actual) {
      check(actual);
      launched = true;
    },
    openInput(stdin, record = () => {}) {
      assert(launched, "unverified launch");
      return ready.openInput(stdin, event => record({ ...event, profile:businessDigest,
        launchDigest:profile(resume), sentDigest:event.sent ? digest(question) : null }));
    }
  };
}

export function verifyBusinessTurn(ack, text, index) {
  assert.equal(ack.launchDigest, profile(index > 0));
  assert.equal(ack.sentDigest, ack.sent === 1 ? digest(text) : null);
}

// Old receipts lack per-launch evidence. Never relabel them as the business profile.
export function verifyBusinessProfile(traces, protocol, host) {
  assert(traces.length > 0);
  if (protocol === businessDigest) checkHost(host);
  for (const { events } of traces) {
    if (protocol === businessDigest) {
      assert.equal(events[0]?.type, "handshake");
      assert.equal(events[0].profile, protocol);
      assert.equal(events.filter(e => e.type === "handshake").length, 1);
    } else {
      assert(!events.some(e => ["profile","launchDigest","sentDigest"].some(k => Object.hasOwn(e,k))));
    }
  }
}

const causes = new Map([
  ["independent_tool_and_answer_match", "verified"],
  ["no_tool_on_legal_path", "required_call_missing"],
  ["no_answer_on_legal_path", "unavailable"],
  ["incorrect_comparison", "arithmetic"],
  ["incorrect_tool_result", "tool_result_mismatch"],
  ["incorrect_final_answer", "answer_mismatch"],
  ["previous_turn_unverified", "dependency_gap"],
  ["incomplete_join_groups", "group_loss"],
  ["no_source_receipt", "receipt_gap"],
  ["no_query_receipt", "receipt_gap"],
  ["query_not_bound", "receipt_gap"],
  ["unverified_measure", "measure_gap"],
  ["unverified_window", "window_gap"],
  ["tool_error", "tool_error"]
]);

// Descriptive only. Never feed this output back into the judge or into the host.
export function attributeTurn({ events, ready, integrity, reason }) {
  if (!ready) return "discovery_unverified";
  if (!integrity) return "integrity_gap";
  if (reason === "query_not_bound") {
    const calls = new Set();
    for (const e of events) {
      if (!e.hostToolId) continue;
      if (e.type === "tool" && /^mcp__lucy__(data_query_run|lucy_query)$/.test(e.name)) {
        calls.add(e.hostToolId);
      }
      // Never follow file references embedded in a tool result.
      if (e.type === "tool_result" && calls.has(e.hostToolId) && typeof e.result === "string" &&
          e.result.startsWith("<persisted-output>") && e.result.endsWith("</persisted-output>")) {
        return "host_preview_only";
      }
    }
  }
  if (reason === "unverified_dimension") {
    const last = events.findLast(e => e.type === "tool" && /^mcp__lucy__(data_query_run|lucy_query)$/.test(e.name));
    const dims = last?.input?.dimensions;
    if (Array.isArray(dims)) {
      if (dims.some(d => /\.order_date$/.test(d?.field))) return "date_as_group";
      if (dims.some(d => /\.order_id$/.test(d?.field))) return "key_as_group";
    }
    return "dimension_gap";
  }
  return causes.get(reason) ?? "unclassified";
}
