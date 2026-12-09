# REQ-0227 中英双语检索召回 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0227 中英双语检索召回 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v0.1；测试台 [`UAT-SUITE-BILINGUAL-RETRIEVAL-RECALL`](../qa/uat/suites/bilingual-retrieval-recall/suite.md) 的 [Docker 真实 A/B](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-docker-real-ab.md)、[BRR-06 智能体问询](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-brr06-agent-ab.md)、[BRR-08 2000 表](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-brr08-sl2000.md) 三份跑次 |
| 适用范围 | REQ-0227 S5 收口取证；不含合并、出包、客户 hotfix 回补 |
| 输出位置 | docs/reviews/2026-12-09-req0227-s5-closure-record.md |
| 稳定 ID | REQ-0227 |

## 收口判定

测试台判定：**PASS WITH GAP**。必做用例无 FAIL、BLOCKED、NOT RUN；缺口全部有委托人裁定或另立条目承接。

| 用例 | 判定 | 证据摘要 |
|---|---|---|
| BRR-R0 环境 | PASS | A／B 镜像 ID、端口、healthy 记于各跑次 §1；BRR-06 的 A 镜像由提交 `53248b7a` 干净重建（dirty=0） |
| BRR-01／02 补丁与镜像核验 | PASS | A、B 的 `dist` 恰好 5 个文件不同，A 的 5 个均含标记块；ASCII 问法 260 条词项两臂逐项相同 |
| BRR-03 召回 | PASS | Wiki Recall@5 50%→100%；L3 整句 0/10→10/10；MRR 0.500→0.942；页面覆盖 5/10→10/10；稳定性 28/28；侵入 2/24（8%，阈值 ≤10%）；`ktx sl` 中文字面词 B 0 命中、A 命中 |
| BRR-04 英文零退化 | PASS | 7 条英文问法的 `ktx wiki`／`ktx sl` 完整 JSON 两臂逐字节相同（58940 字节） |
| BRR-05 噪声 | PASS（中文） | 中文无意义问法 10 条：Wiki 0/10、Skill 0/10 非空；英文无意义问法两臂相同（既有行为，不计补丁门槛） |
| BRR-06 真实智能体问询 | **GAP（委托人已接受）** | 48 会话；事实题无退化（A 9/9、B 8/9、0 次 wiki、0 拒绝）；定义类 grounded A 7/15 对 B 6/15，补丁的端到端收益未证明（该智能体用空格关键词检索，B 已命中） |
| BRR-07 授权不变 | PASS | 受限身份中英问法结果一致，中文不多暴露页面内容；`totalFound` 计数见下方「既有行为」 |
| BRR-08 性能 | PASS | 300／1000 页容器内 `ktx wiki`，A 中文 ≈ B 英文；2000 表 `ktx sl` 中文 p95 ÷ 英文 p95 = 0.83（阈值 ≤2）；万表档委托人裁定不跑 |
| BRR-09 静态 | PASS | 补丁单测 9/9；Dockerfile 接线；`root-test-registry.json` 登记；`lint:spec-docs`、`lint:inventory-stage`、`lint:uat-verdict`、`lint:e2e-ledger`、`lint:terminology` 通过 |
| BRR-10 Skill 检索面 | 报告（不设门槛） | A、B 完全相同：Recall@5 5/13、覆盖 4/7；已另立 REQ-0230 |

E2（KSCC 现场重跑）：委托人裁定取消——隔离栈 A／B 真实运行即是 E2 本身。

## 缺口与处置

| 缺口 | 处置 |
|---|---|
| BRR-06：补丁的智能体端到端收益未证明 | 委托人 2026-12-09 接受，判定不变。原因是该智能体检索用空格关键词，B 臂经 Lucy 本地回退已命中；补丁收益集中在整句中文问法（BRR-03 L3 10/10） |
| Skill 检索面整句 0 命中（语言无关） | 委托人 2026-12-09 裁定另立 [REQ-0230](../backlog/entries/REQ-0230-skill-search-tokenization-and-ranking.md)，不并入本条 |
| `wiki_search` 的 `totalFound` 对无页面授权身份仍返回命中数（OQ-6） | **委托人 2026-12-09 裁定维持现状，不另立条目**。既有行为：英文 `free cash flow` 在补丁前两臂均返回 2。补丁使中文问法走 ktx 路径，同样返回计数（`自由现金流` A 臂 3、B 臂 0），暴露的只有数量，没有页名与内容 |
| 同义词（L2）不保证召回 | Spec「不在本条出口」已列；单列报告，不计通过率 |
| 侵入 8%（2/24） | 在委托人冻结阈值内（≤10%，期望页 top-3）；来自「订单」「口径」等业务名词的二元组，是双字切分的固有取舍 |
| 英文无意义问法在两臂都返回页面 | 既有行为，未登记条目 |
| 万表档 | 委托人裁定不跑（功能稳定性与表规模无关） |

## 裁定记录（OQ）

| OQ | 裁定 |
|---|---|
| OQ-1 | 委托人 2026-12-09 确认「构建期补丁」例外措辞，已在 `AGENTS.md`「KTX 依赖边界」；`DEVELOPMENT.md` 不另写第二套 |
| OQ-2 | 阈值已冻结并全部满足 |
| OQ-3 | 事故修复路径，目标 `v0.41.0` |
| OQ-4 | E2 取消，关闭 |
| OQ-5 | 停用字规则 |
| OQ-6 | 维持现状 |
| OQ-7 | 另立 REQ-0230 |
| 整套判定口径 | 委托人 2026-12-09 同意 **PASS WITH GAP** |

## 本收口不含

- 合并回 `lucy-v0.41`、出包与上线（授权范围仅限分支 `feat/req0227-bilingual-retrieval`，须另行裁定）。
- 客户当前所在线 `lucy-v0.40` 的 hotfix 回补（未登记，须另行裁定）。
- 向 `Kaelio/ktx` 提上游 PR（`AGENTS.md` 例外条款要求并行进行，合入后撤补丁）。

## 隔离栈与载体

- 隔离栈 `lucy-brr-a`／`lucy-brr-b` 仍在 orbstack 运行，不触碰 demo 数据卷。
- 载体发现：REQ-0223 的 `ksxc` 适配器写 `CODEX_HOME`，而 `ksxc` 1.9.1 读 `KSXC_HOME`，须由其所有者核对其适配器与历史基线是否读了操作者全局配置（本批未改共享适配器）。
