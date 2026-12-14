# REQ-0230 套件起草核查记录

| 元数据 | 内容 |
|---|---|
| 日期 / 性质 | 2026-12-12／起草阶段的证据与形态核查；不构成终稿确权 |
| 授权 | 委托人本轮明示“授权你起草 spec 套件”；仅文档、只读代码与历史证据核对 |
| 对象 | [Spec](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) · [Plan](../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · [UAT](../qa/uat/suites/ops-governance-query-snapshot/suite.md) |
| 分支 / 核查基点 | `lucy-v0.42`／`6bd7d09e`（共享工作区；原有其他条目的未提交改动未处理） |
| 本轮未执行项 | 未启动 Docker、未运行产品 UAT、未操作客户实例、未改运行代码；测试结果以 INDEX 为准 |

## 1. 证据分层

| 项目 | 核查结果 | 锚点 |
|---|---|---|
| 历史事故 | lab 曾出现 0／18／27／36、显式来源正确 9；Agent 曾引用错误数字 | [REQ-0223 附录二](../backlog/entries/REQ-0223-data-qa-regression-gate.md)观察 7；[历史基线](../../scripts/e2e/qa-regression/baselines/ops-askable.json) 三个 O-nosource FAIL |
| 当前来源识别漏口 | 只认四个显式 source 别名，命中治理源才物化及注入；字段前缀漏过该分支 | [mcp-proxy.ts](../../webui/server/proxy/mcp-proxy.ts:7368)、同文件治理分支约 7411／7437 行（行号随其他会话改动可漂移，以符号为准） |
| 解析器可复用性 | `collectCanonicalSourceKeys` 保留 keys／unresolved；`extractSourceRefs` 单独使用会丢未解析项；全部四别名仍须另外核对 | [acl.ts](../../webui/server/proxy/acl.ts:3167)、`extractTables` 约 3016 行；value／values 字面值保护约 708 行 |
| 正式参数边界 | query validator 支持 measures／dimensions／filters／segments／order_by／orderBy；ACL 广扫到其他字段不等于 KTX 支持执行 | [mcp-proxy.ts](../../webui/server/proxy/mcp-proxy.ts:2529) 与 explain 验证约 2946 行 |
| 治理源全集 | 当前 W1 4 源＋W2 6 源；另有 legacy 2 源，不把目录 12 源全当治理源 | [contract.ts](../../webui/server/ops-evidence/contract.ts:33)／`OPS_EVIDENCE_GOVERNANCE_SOURCE_NAMES` |
| 多代机制 | UUID 代号、60 秒指针 TTL、持久行与内存指针；测试已覆盖 TTL 刷新后旧行存在 | [governance-snapshot.ts](../../webui/server/ops-evidence/governance-snapshot.ts:868)；[现有测试](../../webui/server/__tests__/ops-evidence-governance-s2.test.ts:620) |
| GC 待核 | 替换指针和重启后旧代遍历入口、GC 的 liveMids 顺序存在静态疑点；本轮不作实测结论 | `governance-snapshot.ts` 的 pointer 切换／`gcStaleMaterializations`，约 894／916 行；正确性不依赖回收 |
| 旧探针不足 | 首次裸读顺序正确，但只与另一次产品读数比较，缺独立真值 | [ops-stats.mjs](../../scripts/e2e/qa-regression/lib/suites/ops-stats.mjs:51)、约 105 行 |

## 2. 影响版本核对

只读命令：`git tag --contains b7a29f12`，并查看引入提交与三个近期 tag 的 `mcp-proxy.ts` 治理条件。

- 引入提交 `b7a29f12`（2026-11-02）已含显式来源条件。
- 包含该提交的 tag：v0.25.0、v0.30.0、v0.35.0、v0.40.0、v0.41.0、v0.41.1。
- 直接核对 v0.40.0、v0.41.0、v0.41.1，仍有 `isOpsEvidenceGovernanceSource(sourceName)` 条件。
- 上述为静态暴露候选，不证明各产品镜像或客户实例均错数；运行复现、镜像与 commit 绑定尚缺。
- debug-main 未绑定实际 digest／commit，保持未知；不移动或覆盖保留镜像标签。

## 3. 逐项起草审查

| 审查项 | 结论 | 核对依据／处理 |
|---|---|---|
| 功能与发布边界 | 草案已分开 | SC-01–09 是局部纯 MCP 不变量；整体 Agent O1／O2／O9 与全题库归发布取证 |
| 主路径可用性 | 合同已覆盖，待实测 | 唯一源字段写法自动绑定；拒绝后纯 MCP 同入口重试；SC-04–07 |
| 受影响画像判定（4 画像） | 草案已逐行写明，未将预期收益当实测 | Spec「受影响画像」；子面逐项说明，合法查询误拦时须重判 ↓ 并退回 |
| 查询形状边界 | 复用已有正式语法 | 不新增任意 SQL／having／join 执行能力；未解析项不能丢弃；SC-04 |
| 独立真值与冷启动 | 草案已补 | 原三源分别冷首读；固定种子、三代值变化、保卷重启；SC-01／02 |
| 环境与夹具 | lean 足够 | 小批量专属夹具；不清共享卷；compose 会话结束 down；无 WebUI 跑次主张 |
| 状态与授权 | S1，边界保持 | 只起草，终稿未确权、未获开发授权；目标版本 —，P1 沿用 |
| 测试登记 | 已建待跑指针 | 独立 UAT 套件、INDEX／验收面／e2e 勾连同步；未创建虚假 runs 报告 |

## 4. 独立内容复核与修订

独立只读复核指出以下五项实质问题，本次起草修订已逐项处理；这是草案审查，不构成终稿确权。

| 问题 | 修订落点 |
|---|---|
| gov 控制项在剥离前会被来源采集器判为 unresolved，误拒合法查询 | Spec D1／伪代码先校验并剥离控制项，再采集字段；未知 gov 与 legacy／非ops 适用性保留 |
| order-only 与递归 filters 超出现有正式查询形状 | Spec D1 限于平铺形状；cases 04 将解析单测与完整合法 MCP 查询分开，不承诺未支持语法成交 |
| 在识别治理源前给全部 legacy 查询增加单源限制 | Spec 先将完全解析的 legacy 集合转回原裁决，再约束治理查询 |
| 合法空集合 0 缺实际用例 | cases 01 补独立空集与有效绑定，两种写法均成功 0 |
| 内部快照筛选拒绝与恢复不够明确 | cases 05 明确当前 ID 也拒绝，删除筛选后同身份纯 MCP 重试成功 |

复查确认上述五项已落实；另将显式别名自身冲突／非法检查放到 legacy 早返回之前，避免两个显式 legacy 别名冲突却走 first-alias 旧路径。legacy 的字段多源裁决仍由旧规则处理，没有新增全局单源限制。Plan 的测试文件路径已纠正为现存 `ops-evidence-governance-s1.test.ts`。

## 5. 文档校验结果

| 检查 | 本轮结果 |
|---|---|
| Spec、Plan 单文件严格 `lint-spec-docs --file` | 各自通过；新稿不依赖未跟踪文件只告警的宽限 |
| `npm run lint:spec-suite` | exit 0；含 Spec 形态、状态／阶段镜像、UAT 判定和 e2e 勾连检查 |
| UAT 与三台勾连 | strict 违规 0；e2e 勾连违规 0；全库另有 37 条 legacy 证据告警，未以本新套件补登记消除它们 |
| `npm run lint:terminology` | exit 0 |
| `npm run lint:ia-boundary` | exit 0 |
| 本条六份新文档的本地文件链接、尾随空白 | 0 问题 |
| `git diff --check` | 无输出 |

静态检查不能替代运行验收。新套件保持 NOT RUN；起草复核不构成终稿确权，运行代码未获本轮授权。
