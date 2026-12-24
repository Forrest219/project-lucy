# REQ-0312 实现自 CR 记录

| 元数据 | 内容 |
|---|---|
| 评审日期 | 2026-12-24（Asia/Shanghai） |
| 评审类型 | 实现自 CR（对照 Spec v0.3 §3–§6 与 Plan T1–T4）。**不是** UAT，**不是** S5 收口 |
| 评审对象 | [Spec](../specs/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-spec.md) v0.3 · [Plan](../plans/lucy-20261223-req0312-enterprise-value-kpi-and-lucy-ops-extension-plan.md) · 运行代码与单测 |
| 授权 | 2026-12-24 委托人授权叠在 PR #221／REQ-0230 提交 `21aad220` 上进入 S3 运行代码开发，推进到 CR 并进入 UAT 状态；暂不进行 Docker 验证 |
| 结论 | **CR 通过（代码可进入测试台待测）**。P0／P1 实现缺口已闭合。UAT **NOT RUN**。Docker／T5／受影响场景 MIP 按委托人指示 **SKIPPED**。X-01 独立跟踪，Q 已用工具过滤排除 GET |

## 1. 合同对照

| 条款 | 实现落点 | 判定 |
|---|---|---|
| §4.1 复用 REQ-0230 D1–D4；16 源分类 | `resolveOpsGovernanceQuery`；`ops_inquiries` 归 W0；三张新 W2 归治理源；省略顶层 `sourceName` 仍走唯一源解析 | 通过 |
| §4.1 嵌套 and／or 含 gov、布尔复合字符串 | `nestedGovShapeError`；不扫描 `value`／`values` 字面量 | 通过 |
| §4.2 `ops_calls` 补列与 Q 度量 | 视图透出 `call_access_class`／`effective_turn_id`／`usability_status`；overlay 增 `call_day_cst`／`query_call_count`／`query_ok_count` | 通过 |
| §4.2 `ops_inquiries` 与禁止列 | 按 Spec SQL 模板生成；`question_text` 入禁止列；自排除物理名从 16 源派生 | 通过 |
| §4.3 存量 `ensureColumn` 与三张 W2 | `ops_agents`／`ops_question_kpi_agents` 幂等补列；coverage／latency／retention 按冻结合同写入 | 通过 |
| §5 原代与扩展代隔离 | 原治理源不调用 `listSources`、不扫七个月；扩展键＝语义摘要＋月界 B；失败不切指针 | 通过 |
| §3.1 扩展三源仅默认 trust／无 focus／CST | `mcp-proxy` 在查库前拒绝非默认值 | 通过（CR 中闭合 `values` 形态） |
| §4.4／H5 资产与 stock-digests | Manifest 16 表；四份新 overlay；改前四份摘要已登记且与 `21aad220` 字节一致 | 通过 |
| §4.5／D22 角色 | 新装模板与缺则创建含 16 源；已有 `lucy_ops_reader` 不改写；demo 12 表保持 12 | 通过 |
| Q 与 X-01 | 物化与度量限定 `tool IN ('lucy_query','data_query_run')` 且类为 interactive／integration；GET 不进入 Q | 通过（X-01 代码未合入） |

## 2. 本轮发现与闭合

| 编号 | 级别 | 发现 | 处置 |
|---|---|---|---|
| CR-01 | P2 | 扩展三源的 CST 门禁只读 `gov.calendar_tz.value`，`values: ["Asia/Shanghai"]` 会被误拒 | 与 `parseAndStripGovFilters` 相同，按 `value` 否则 `values[0]` 判定 |
| CR-02 | P2 | 初版覆盖率单测只断言列存在，未断言启用表行与 Top 20% | 夹具表 `dataforai.orders` 断言 `successful_query_count=1` 且 `is_top20=1` |
| CR-03 | — | SC-01–09 的 Docker 纯 MCP 真值、局部对照与受影响场景 MIP 依赖真实栈 | 按委托人指示不跑 Docker／UAT；不得把单测记为 UAT PASS |
| CR-04 | — | X-01（GET 404 写入默认用量）仍独立跟踪 | Q 已用工具名过滤；合入状态记为未合入 |

## 3. 测试证据（本机，非 Docker）

| 命令 | 结果 |
|---|---|
| `ops-evidence-kpi-extension`＋`views`＋`governance-closure`＋`assets`＋`connection`＋`acl`＋`demo`＋`governance-s1`＋`s2`＋`ensure-enabled-cap`＋`ops-governance-query`＋`ops-governance-query-proxy` | 12 文件／111 通过（补覆盖率行断言前）；补断言后 KPI 文件 10／10 通过 |
| `mcp-proxy-smoke.test.ts`＋`mcp-proxy-acl.test.ts`（`--testTimeout=30000`） | 51／51 通过 |
| `webui` `tsc --noEmit` | 通过 |
| `lint-spec-docs --file` Spec／Plan；`lint:inventory-stage`；`lint:e2e-ledger`；`lint:status-funnel`；`lint:spec-suite` | 通过 |
| 改前模板 SHA-256 对照 `21aad220` | main.yaml／ops_calls.yaml／Skill／Wiki 四份均匹配 stock 登记 |

未执行：Docker compose、UAT suite、T5 Day-0、受影响场景 MIP。未写 `runs/`，INDEX 保持 **NOT RUN**。

## 4. 未关闭项

- Plan T5 与 Spec SC-01–SC-09 的 Docker 纯 MCP 证据：委托人指示暂缓。
- 受影响场景 MIP 与 EVKO-01／07／08／12 局部对照：未授权实跑。
- X-01 独立缺陷：未合入；本条用 Q 工具过滤证明 GET 不进入物化样本。
- 本条目标阶段 **S4.1**（代码已交付，UAT 进行中／NOT RUN）。功能合同收口须测试台实测，不由本 CR 代替。
