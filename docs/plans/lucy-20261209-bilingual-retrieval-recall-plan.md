# 中英双语检索召回 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1** |
| 日期 / 功能编号 | 2026-12-09／**REQ-0227**（P0，不入既有核心分母） |
| 状态 | S5｜v0.1；UAT PASS WITH GAP 已收口（2026-12-09，[收口记录](../reviews/2026-12-09-req0227-s5-closure-record.md)）。委托人明示授权推进并授权独立分支开发与功能测试；补丁与测试台跑次提交于分支 `feat/req0227-bilingual-retrieval`（未合并）；测试台 **PASS WITH GAP**：BRR-06 智能体端到端收益未证明（委托人已接受）、Skill 检索面缺口转 REQ-0230、万表档不跑、E2 取消、OQ-6 维持现状；仅覆盖中英检索召回范围。≠ 可上线 |
| 授权边界 | 委托人 2026-12-09 已授权路径选择与文档起草，随后明示授权在独立分支 `feat/req0227-bilingual-retrieval` 开发与功能测试，并明示授权推进到 S4.1；测试台 PASS WITH GAP 后经收口记录推进到 S5。授权范围仅限该分支；合并回 `lucy-v0.41`、出包与上线须另行裁定。Code Review 不是收口条件（委托人 2026-12-09：真实问询比升级 code review 重要） |
| 验收 | Spec `SC-01`–`SC-09`；以真实问询对照为主证据 |
| 关联 | [Spec](../specs/lucy-20261209-bilingual-retrieval-recall-spec.md) · [需求正文](../backlog/entries/REQ-0227-bilingual-zh-en-retrieval-recall.md) · [UAT](../qa/uat/suites/bilingual-retrieval-recall/suite.md) · [修前基线](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-cursor-kscc-baseline.md) · [验证记录](../reviews/2026-12-09-chinese-retrieval-recall-verification.md) |

## 目标

在不改 KTX 源码仓库、不改索引与授权的前提下，用构建期补丁让镜像内 KTX 的检索查询侧能处理汉字，使中文字面问法在 `wiki_search` 与语义源检索中可召回；以 B／A 两臂真实问询对照证明「中文召回提升」与「英文及单源主路径零退化」。

## 开工前置

1. 终稿确权，并取得委托人对 `REQ-0227` 的**独立开发授权**；Spec／Plan／常青池阶段同步推进至 `S3`。
2. 委托人裁定 Spec OQ-1（`AGENTS.md` 补丁例外措辞）、OQ-2（门槛与容差初值）、OQ-4（KSCC 对照夹具 K-A／K-T／K-Q 的提供方式）。
3. 复核 `Dockerfile` 补丁调用块（现有 3 个 `patch-ktx-*` 的执行顺序、`rm` 清理行）与 `scripts/gates/root-test-registry.json` 登记方式；5 处目标文件锚点在候选 KTX 0.16.0 制品上逐处取样。
4. 基线镜像 B：保留当前 `project-lucy:demo` 的等价基线（或 `project-lucy:debug-main` 对照镜像）；**不得**`docker rmi` 受保护标签，重建只覆盖 `project-lucy:demo`（见 Docker 重建规则）。
5. 题库：Task 0 冻结。

## 任务分解

### Task 0：题库、oracle 与基线冻结（开发授权后第一步，不改产品代码）

- 题库分两套：（a）**合成夹具题库已就绪**：[`fixtures/`](../qa/uat/suites/bilingual-retrieval-recall/fixtures/README.md)（10 页 Wiki、7 个 Skill、28 题，`probe.mjs` 一条命令度量召回、覆盖与稳定性，修前基线已跑）；（b）KSCC 资产题库（≥40 条，L1–L5 五层，K-A 就绪后冻结）；另≥10 条噪声负控；≥8 条真实问询脚本，含≥5 条依赖口径检索、≥3 条纯事实，每题≥3 次独立会话以测稳定性。期望命中的来源、measure、Wiki 页由独立 oracle 预先冻结，不取自被测接口。
- 在 B 臂实测：英文问法延迟基线（Wiki 300 页、2000 表；万表档委托人裁定不跑），冻结 OQ-2 数值。
- 基线已有：[夹具修前基线](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-fixtures-baseline.md)（Wiki 中文 L1/L3 0/14；Skill 整句 0/5）；[KSCC 修前基线](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-cursor-kscc-baseline.md)（英文有命中的 7 对中文侧 7/7 为 0）。

### Task 1：词项函数与单测（TDD，覆盖 SC-01、SC-05 的离线部分）

- 先写失败用例：纯中文非空；≥200 条英文问法与现状逐项相同；中英混合取并集；词项上限；全角标点、汉字夹数字、空串；其他非 ASCII 仍为分隔符；FTS5 引号转义不抛错。
- 实现词项函数；用 Task 0 题库**离线**比较「停用字表」与「汉字词项最小覆盖比」两种噪声缓解：看 L1／L3 召回与负控 SC-05，择优后回写 Spec D3⑥ 与 OQ-5，规则必须可解释、可单测。

### Task 2：补丁脚本、Dockerfile 与门禁（覆盖 SC-02）

- 新增 `scripts/runtime/patch-ktx-cjk-search-normalizer.cjs`，沿用 `patch-ktx-duckdb-json-safe-compat.cjs` 范式：标记幂等、锚点唯一、版本白名单、失败写明文件与锚点；单测沿用 `patch-ktx-*.test.mjs` 范式（含锚点缺失、重复运行、版本不符）。
- `Dockerfile` 在既有三个补丁之后追加调用，并纳入同一行 `rm` 清理；`root-test-registry.json` 登记单测。
- 补丁后在制品内真实加载模块，断言 `normalizeSearchQuery("营收").terms` 非空且 `normalizeSearchQuery("total sales")` 与现状相同。

### Task 3：重建与镜像核验（覆盖 SC-02）

- 按[本机 demo 重建规则](../runbooks/deployment-docker.md#local-demo-rebuild)走 `npm run demo:upgrade`（保留数据卷，不用 `--fresh`），独立核对新镜像 ID、Docker healthy、health 数据真实 ready、容器内 5 个 `dist` 文件含标记；不得用 `docker cp` 冒充。

### Task 4：真实问询对照（**主证据**；覆盖 SC-03、SC-04、SC-05、SC-06、SC-07）

- **E1 本机隔离栈**：B 臂（基线镜像）与 A 臂（候选）加载同一份资产（K-A 脱敏 KSCC 资产导出；缺失时先用 demo superstore／`uat_fresh_*` 资产跑通 A／B，KSCC 臂记 BLOCKED，不改用降级冒充）。每题经 `ktx sl`／`ktx wiki` 与 MCP `wiki_search` 取 `lanes`／`matchReasons`，对 oracle 判定 Recall@5。
- **真实 agent 问询**：`ksxc` 载体按 REQ-0223 回归门范式在 B／A 两臂跑同一问询组，每题≥3 次，导出调用轨迹，对独立 oracle 核对答案与是否多出强制检索步骤。
- **E2 KSCC 现场**：交付后用同题库重跑；须 K-T 令牌核对命中页正确性，须 K-Q 恢复后补问数臂。
- 多身份（含受限身份）对照验证权限不变（SC-07）。

### Task 5：性能与文档（覆盖 SC-08、SC-09）

- 规模夹具下计时（lean／scale 档写明），挂 `UAT-MIP-*` 或登记 `mip exempt`；记录词项数与扫描量。
- 补丁清单与「例外措辞」写入运行手册；`AGENTS.md`／`DEVELOPMENT.md` 的措辞改动待 OQ-1 裁定后单独提交。

### Task 6（并行，不阻塞）：上游 PR

- 向 `Kaelio/ktx` 提 issue／PR（5 处同一正则）；合入并发布后，按 Spec D6 的版本流程评估撤补丁。不作为收口条件。

## 验证顺序（Day-0 优先）

第一梯队（约 5～10 分钟）：Task 1 单测通过；候选镜像内 5 处标记与 `normalizeSearchQuery` 真实调用；L1 核心 10 对问法与 L5 英文回归在 E1 的 A／B 对照；SC-07 受限身份一对。第二梯队：全题库与噪声负控、`ksxc` 真实问询（每题≥3 次）、性能规模臂、E2 KSCC 现场重跑。长时间与高压用例不抢先、不代替 Day-0。

## 浏览器验证

不适用：本条为 KTX 检索补丁与 MCP／CLI 行为验收，不改变用户可见 WebUI 表面，非 WebUI，默认不做浏览器测试。

## 验收

- 覆盖 Spec `SC-01`–`SC-09` 全部条款。
- 真实问询对照跑次（B／A 两臂，E1 为主，E2 为现场确认）落入 `docs/qa/uat/suites/bilingual-retrieval-recall/runs/`，含调用轨迹与 oracle 对账；L2 同义词单列报告。
- 补丁单测、`lint:spec-docs`、`lint:terminology` 全绿。
- Code Review 不是收口条件；若委托人另行要求，单独记录且不计入验收。

## 完成定义

1. `SC-01`–`SC-09` 全部具备可复核命令输出或测试台跑次证据；任一必做 FAIL／BLOCKED 保留，整套不得 PASS。
2. 候选镜像内补丁经镜像检查而非源码阅读核验；`AGENTS.md` 例外措辞已按裁定同步。
3. 收口记录落盘后再按治理流程推进阶段。本条收口不表示可上线；同义词召回与向量启用不在本条范围，须如实写出。

## 风险

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| 二元组噪声使无关页进入 top-5 | 召回提升以精度下降为代价 | SC-05 噪声负控；Task 1 在停用字表与最小覆盖比间择优；失败回 Spec 评审，不放宽判据 |
| 同义词（营收／营业收入）不被解决，用户预期过高 | 现场仍觉得「中文检索没修好」 | Spec D5、套件 L2 单列报告；同步推进语义层／Wiki 补同义词与向量条目；验收报告不并入 L1 通过率 |
| 补丁锚点随 KTX 升级失效 | 升级后检索静默退化 | 构建期锚点唯一＋版本白名单，失败即构建失败；Plan 任务含升级核对清单；上游 PR 合入后撤补丁 |
| token 路全量扫描在大 Wiki／多表下变慢 | 问数检索延迟上升 | D3④ 词项上限；SC-08 对照基线；阈值 OQ-2 冻结；超标回评审 |
| KSCC 现场前置缺失（K-A／K-T／K-Q） | KSCC 臂无法全真执行 | 只使对应臂 BLOCKED，本机隔离栈 A／B 照跑；不降级冒充；向委托人单独申请降级授权 |
| 补丁性质与 `AGENTS.md` 字面冲突 | 治理口径不一致 | Spec OQ-1：开发授权前由委托人确认措辞，再同步治理文档 |
| 基线镜像或受保护标签被误删 | 失去 B 臂对照 | 重建只覆盖 `project-lucy:demo`；禁止 `docker rmi` 受保护标签；清理后确认 `project-lucy:debug-main` 仍在 |
