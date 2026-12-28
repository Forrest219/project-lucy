# MIP PR 宿主样本离线复核

本目录的 `mip-agent.mjs` 在已获授权的专项夹具上采样并执行会话核验与只读对账。以下步骤只读既有样本，保留原始判定，给 [D3 正确性](../../../docs/specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) 补充可复核的独立查询证据。测量端和复核端均使用原题。请在仓库根目录运行。

```sh
dir=scripts/uat/api-source-mcp
logs=inbox/0207-mip
node --test "$dir/mip-agent-oracle.test.mjs"
node "$dir/mip-agent-replay.mjs" "$logs/agent6a.log" "$logs/agent6a-progress.log" > "$logs/main-replay.json"
node "$dir/mip-agent-replay.mjs" "$logs/agent6b.log" "$logs/agent6b-progress.log" > "$logs/candidate-replay.json"
node "$dir/mip-agent-compare.mjs" "$logs/main-replay.json" "$logs/candidate-replay.json"
```

- 新跑次从首行读取 `workDir`。仅未记录该字段的旧 5b 需另传第三参数，为当时工作目录的 basename。复核只检查本机 `~/.claude/projects` 对应的 15 个目录，每目录恰好一个会话文件。缺文件、原题漂移、跨会话、模型切换、工具回执无法配对均不能算匹配。
- 会话正文只在内存中读取。报告包含输入与会话摘要、各题计时、`turnCounts`（每轮查询次数、报错次数、收到成功回执次数）、`toolErrors`（含非查询 MCP 工具）、`queryFeedback`（每轮错误回执命中的首个公开模板，仅描述宿主可见提示）、失败项和缺证原因。未经执行即被宿主拒绝的占位符单列。保留全部失败查询，成功重试不能抹去工具错误，D21 归因仍须与 Lucy 审计对账。
- 复核进程退出码 0 仅表示所有预设断言匹配，1 表示报告中存在失败或缺证，2 表示输入无法安全绑定。比较脚本同时读取两份完整报告，即使其中有失败。比较输出仅作诊断，每组 3 条旅程墙钟包含错误在内，单轮超 120 秒单列，不能用它们代替 `finalCorrectAnswerMs`、D8/D9 正式相对判定或 Agent P95。
- 核对 5 道题共 33 轮。单表核对订单数与销售额。时间题从同一会话的 11 月、12 月实查销售额复算环比与方向。区域题保留月份及区域，利润率按利润之和除以销售之和，覆盖亏损。追问关联题按销售、退货销售、各区域负责人退货销售依次验证，末轮须同时保留订单到退货、订单到负责人的声明关联。单轮关联题核对订单与负责人关联、每组经理和销售额。仅答案数值相同而缺所需关联查询会记录 `*_query`。解析限于当前 KTX 生成的 SQL 和逐行分组展示，其他合法表达可能需要人工复核。
- 真值来自原始合成种子 `examples/docker-demo/mysql/01-init.sql` 的内存副本，独立执行七条固定聚合。金额和百分数允许按展示小数位四舍五入（非整数至少两位）。工具回执的 SQL 仅用于核对声明路径、窗口和列名，绝不执行。

仅在已有专属隔离栈、已核实项目名及覆盖文件时，可再与 MySQL 交叉验证。示例中的 `candidate.yml` 位于专属栈源码树的上一级。管道只输出组数、摘要、时间和比对结果。重建同种子的复核只证明夹具可复算，无法追溯旧跑次当时的数据库状态。

```sh
set -o pipefail
node "$dir/mip-agent-snapshot.mjs" --sql |
  docker compose -p lucy0207-mip -f deploy/compose/docker-compose.demo.yml \
    -f scripts/uat/lib/mcp-inquiry-performance-capacity-override.yml -f ../candidate.yml \
    exec -T demo-db sh -ec 'export MYSQL_PWD="$MYSQL_PASSWORD"; exec mysql --default-character-set=utf8mb4 -u "$MYSQL_USER" -N -B "$MYSQL_DATABASE"' |
  node "$dir/mip-agent-snapshot.mjs" --verify
```

## 单独核对等价表达和工具发现

```sh
node --test "$dir/mip-agent-supplement.test.mjs"
node "$dir/mip-agent-supplement.mjs" "$logs/agent6a.log" "$logs/agent6a-progress.log" "$logs/main-replay.json"
```

第三个文件为前述初判。针对旧 5b 再加第四参数（原工作目录的 basename）。仅当全部 15 个样本与原初判逐项相同时才输出旁证。此步骤不改初判、失败数或时钟。按[原题 §4](../../../docs/specs/lucy-20261118-mcp-upgrade-question-bank-spec.md)，环比要求同指标、同会话与独立复算，区域追问要求月份和分组延续。原题未限定展示小数位或只能用 SQL WHERE 取月份。另核对以下情况。

- 环比仅报一位小数时，方向、舍入值和 [checkTurnOracle](../../e2e/lib/mcp-inquiry-performance-chain-executor.mjs) 的数值容差均须成立。
- 月份取自分组时，检查订单日期按月分组表达式、唯一目标年月、同一行的销售额聚合列和独立真值，重复月份与不完整回执不计。
- 利润率直接投影比值时，核验同月同区的 `SUM(profit)/NULLIF(SUM(sales),0)` 和所有组真值。
- 以退货为锚点按状态分组时，核对退货与订单的声明键及退货销售额。末轮按负责人和退货状态分组时，先证明夹具中每个负责人唯一对应一个区域，再核对两条声明关联、各区已退货销售额及未退货销售额（总额减退货额），包括 SQL NULL 分组。

`discovery` 记录目录、读定义调用次数，以及目录成功回执和查询错误中只出现旧读定义工具名的次数。这些计数不证明其他工具不可用，也不能单独确定失败根因。

### QB-FOLLOW-01 按月列行的环比复核

[日历比较](mip-agent-calendar-change.mjs)也核对按月份列行的回答。先验证同一会话前两轮的 11 月、12 月有效订单销售额、查询及独立真值。月份必须唯一有序，表头明确绑定销售额及其环比，两个目标月相邻。将正文中的比较月份、销售额、减少额、方向及百分比和表格逐项核对。订单数、客单价和其他月份的百分比不能代替目标值。日期、指标或方向冲突时不使用简短文本分支补证。

一位小数环比仍按百分点检验，允许误差为 `min(0.05, max(0.01, abs(真值) × 0.0005))`。金额继续按分核验。复核仅解释原始 `mom_answer`，不覆盖执行器原判或替代权限、审计和性能门禁。回归命令为 `node --test scripts/uat/api-source-mcp/mip-agent-*.test.mjs`。

<a id="d21-replay"></a>
## P8–P11 KSXC 原始会话离线复核

从仓库根目录执行，依赖本机已有的私有证据。新建输出目录，避免覆盖历史文件。仅运行下列命令不会启动宿主、Compose 或新跑次。

```sh
out=$(mktemp -d inbox/d21-replay.XXXXXX)
node scripts/uat/api-source-mcp/mip-agent-ksxc-replay.mjs \
  "$HOME/.ksxc/sessions/2026/12" inbox/0207-sse-investigation/history.json \
  inbox/p8 inbox/p9 inbox/p10 inbox/p11 > "$out/replay.json" &&
cmp "$out/replay.json" docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-d21-dimensions.json
node --test scripts/uat/api-source-mcp/mip-agent-d21.test.mjs
```

四个目录分别提供 `agent.jsonl`。P8 使用历史快照中的 `p8`。P9–P11 还需各自的 `attempts.ndjson` 和 `current.json` 中的 `test`。按 [P11 归档](../../../docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-ksxc-p11.json)核对候选与输入摘要并引用旧独立核验列。缺文件、重复会话、候选或模型不符、回执不配对都会中止并返回 BLOCKED。报告中的 `sample` 从 1 起，`audit.failed` 和 `audit.missing` 的轮次前缀从会话内第 0 轮起。对照[结果及证据局限](../../../docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-d21-replay.md)解读，不能将历史数据用于发布放行。

第二版另读[首版证据](../../../docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-d21-replay.json)核对输入绑定。`independent_sql_steps` 表示脚本独立验证同一会话的先行回执、汇总查询和业务真值。[分步复核](../../../docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-d21-steps.md)仅适用于固定夹具的离线回放。复算首版请使用提交 `776134504` 对应的脚本和同一批输入。

第三版[分项验收](../../../docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-d21-dimensions.md)保留原字段。`dimensions` 按 `answer`、`execution`、`cleanup` 分列问答、执行交付、收尾。会话内的 `perTurn` 依原顺序排列，原因前缀从 0 起，无前缀的缺证作用于整个会话。跑次按会话和轮次分别计数。测试会与第二版逐字段对比。
