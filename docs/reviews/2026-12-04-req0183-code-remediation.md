# REQ-0183 四项 Code Review 发现修复记录

日期：2026-12-04。委托人已明示「授权你来修复」。配对 [Spec](../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)／[Plan](../plans/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-plan.md) v1.0 合同不变；本轮实现完成，S4 待验收。

## 基线与边界

- 开始审阅的工作树基线为 `33b323259a8e16faa616ca10aa82ea41d310514b`；修复过程中有其他会话提交，候选取证时 HEAD 为 `7504e20645b83ce9ae5e29af4c4bb099482592a0` 且工作树有改动。不能只用 HEAD 代表实际候选；关键源码 SHA-256 与实际镜像见 [Day-0 证据](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-04-codex-review-fixes-day0-evidence.json)。
- 取证时未执行 commit／push；取证后委托人另行授权「commit 本任务」。提交仅包含本任务代码、测试、文档及跑次证据，无关升级脚本、REQ-0185 等其他会话改动保留。部分早期修复代码已被并行提交包含，以现行文件和摘要为准。
- 未改 KTX、公开 MCP 参数形态、导航或客户数据库。Docker 数据卷独立克隆；数据库 oracle 仅执行只读事务。共享 `compose-lucy-1` 未重启或热补丁。

## 发现与修复

| 发现 | 修复 | 验证 |
|---|---|---|
| P1：grain 从可变磁盘 YAML 读取，可能混入未发布草稿或其他代次 | `detail-grain.ts` 通过发布消费证明读取摘要校验后的 blob，固定完整来源身份、ServingGeneration、sourceMap 和暴露快照；规划计入语义在途计数，并在规划完成及上游发送前复核；不回读裸磁盘 | 单测覆盖草稿变动、缺 blob、读取中代次停止与缺证明；真实 MCP 草稿改 grain 后仍用已发布 `row_id`，缺 blob 诚实拒绝，恢复后同参成交 |
| P1：展开后字段检查把编译出的行策略 SQL 中 `tenant.example` 识别成字段 | `acl.ts` 最终复核使用原用户 filters 与类型化 `ForcedFiltersPayload`；复核最终 dimensions／技术 count，保留同代暴露快照 | 带列裁剪与 dotted 行策略值的 query 实际转发至测试上游，explain 同口径可用且不新增查询；隐藏注入 grain 仍拒绝且零测试上游 |
| P2：grain 数组过滤无效成员，可能截断复合键或吞掉坏声明后回退 | 整个 grain 数组与列存在性一并验证；任一成员类型错误、空值、非法标识或不存在都返回 `definition_invalid`，不截短、不回退 | `[123]`、`[row_id,123]`、`[row_id,""]`、点号成员、未知列均拒绝且零测试上游 |
| P2：失败只给文本，推荐身份无权使用的工具 | query 错误 `result.data` 与 explain `detailPlanning` 加性提供 `detail_reason`／`next_step`；推荐经过 tools 可见性与精确参数 ACL 双重检查，并说明逐行任务未完成 | 缺证明且只授权 read_source 的身份不收到 explain 推荐；真实 MCP 缺 blob 的 query／explain 返回相同失败分类与可达诊断 |

现有 `collectTableRefs`／`collectUnresolvedDottedRefs` 共用引用位 walker，继续只跳过结构化 filters／where 的 `value`／`values`。补充断言确保已知来源名字面也不扩大实际来源集合。

`publish-authority.ts` 新增来源级 `executionScope`：只排除与本次来源无关的 stale gate，自身 gate 和不可读 gate 仍拒绝；证明比较包含 scope，且来源级证明永不启用全目录跨请求缓存。默认全局证明行为不变；有独立回归覆盖。

## 验证结果

| 检查 | 结果 | 限制 |
|---|---|---|
| `mcp-proxy-ux-resilience`、`kx-acl`、`publish-authority`、`field-exposure-proxy-sc04-sc06`、`mcp-proxy-row-policy-by01-by18`、`mcp-proxy-execution-stale` | 6 套、129/129 通过 | `vitest run --maxWorkers=1`；真实发布消费生产函数构建测试证明，没有环境变量旁路 |
| 涉及的 8 个实现／测试入口定向 `tsc --noEmit --incremental false` | 通过 | 包含传递依赖；不代表全库类型检查通过 |
| `npm --prefix webui run typecheck` | 失败 | 未改动的 `server/runtime/control-tool-channel.test.ts:88:36`，TS2339：`OpsEnvelope` 的错误分支没有 `data` |
| 独立候选 Docker 镜像＋真实 Public MCP | Day-0 子臂通过 | [跑次](../qa/uat/suites/mcp-detail-grain-filter-ref/runs/2026-12-04-codex-review-fixes-day0.md)；明细与过滤按直连只读 SQL 对账；非 20 SC 全套 |
| REQ-0183 定向文档形态／阶段镜像 | 通过，0 违规 | 对 `scanRepo().violations` 原始结果按本条身份筛选，不依赖历史 baseline 豁免 |
| UAT verdict／术语／IA | 通过 | UAT strict 违规 0，保留 legacy 告警 37 |
| 整库 `lint:spec-suite` | 失败 | `lint:spec` 通过后在文档形态门禁退出：customer-authoring-skills 两份索引、dependency-progress 七项形态／元数据、dependency-taskboard 文件名，共 10 项无关既有缺口 |
| 整库 `lint:e2e-ledger` | 失败 | REQ-0175–0179 五项缺主行；REQ-0183 无违规，未修改其他需求以掩盖失败 |
| REQ-0183 相对链接／新增文件空白／`git diff --check` | 通过 | 索引只核对本条变更行；整页链接初扫另发现 7 个无关既有失链，未修改；无关并行改动保留 |

## 未完成与状态

UAT 当前 **NOT PASS**：Day-0 已执行，但全部必做夹具与子臂未跑齐。列裁剪＋dotted 行策略及非法 grain 的新增回归目前是自动化测试证据；尚未用真实 MCP 完成这些负控及全部恢复／跨 schema／硬线组合。不能将其记作 SC 整项通过。

因此只将 Spec／Plan／REQ／常青池现值同步为 **S4 实现已落地，待验收**。INDEX 和套件登记实际子集跑次，剩余项保持 NOT RUN；本记录不宣称功能合同已收口或可上线。
