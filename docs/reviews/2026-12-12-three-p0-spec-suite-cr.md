# 三项 P0 Spec 套件优化与交叉 CR

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review（文档合同与验收设计审查） |
| 版本 / 日期 | v1.0 / 2026-12-12 |
| 状态 | 三套文档修订与交叉 CR 已完成；6 项 P2 已修复并复核，文档范围无未解决 P0／P1／P2；开发台阶段及测试台结论保持原值 |
| 范围 | REQ-0172、REQ-0143、REQ-030-098 的 Spec、Plan、UAT 设计及已有状态镜像 |
| 授权依据 | 委托人本次明确授权「优化这 3 个 P0 spec 的套件并做 CR，不做镜像」 |
| 执行边界 | 本轮仅修改文档并执行静态检查；不构建或拉取镜像，不启停容器，不执行 UAT，不修改产品运行代码或测程脚本 |
| 后续实现 | 本记录为前轮文档 CR 快照；同日后续授权、代码修复与本地回归见 [实现修复 CR](2026-12-12-three-p0-implementation-fixes-cr.md)，不得把本记录的「仅文档」边界抄作后续现值 |
| 证据边界 | 交叉 CR 不代替 Codex CLI 终稿确权、开发授权或 UAT；历史跑次原文不改写 |

## 审查对象

| 条目 | 合同与计划 | UAT |
|---|---|---|
| REQ-0172 | [Spec](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) · [Plan](../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md) · [快确认辅助 Plan](../plans/lucy-20261207-row-policy-fast-confirm-authority-plan.md) | [suite](../qa/uat/suites/wide-role-cartesian-elimination/suite.md) · [cases](../qa/uat/suites/wide-role-cartesian-elimination/cases.md) · [fixtures](../qa/uat/suites/wide-role-cartesian-elimination/fixtures.md) |
| REQ-0143 | [Spec](../specs/lucy-20261201-authorization-write-liveness-spec.md) · [Plan](../plans/lucy-20261201-authorization-write-liveness-plan.md) | [suite 与用例](../qa/uat/suites/authorization-write-liveness/suite.md) · [fixtures](../qa/uat/suites/authorization-write-liveness/fixtures.md) |
| REQ-030-098 | [Spec](../specs/lucy-20261123-default-business-context-adoption-spec.md) · [Plan](../plans/lucy-20261123-default-business-context-adoption-plan.md) · [收口编排 Plan](../plans/lucy-20261207-req030-098-s5-closure-plan.md) | [suite](../qa/uat/suites/context-content/suite.md) · [cases](../qa/uat/suites/context-content/cases.md) · [fixtures](../qa/uat/suites/context-content/fixtures.md) |

## 修订要点与事实边界

1. **REQ-0172**：把 v2 的合同、实施波次和验收映射接到既有套件；区分产品权威证明接线、发布激活夹具、锁内完整计时与连续负载归因。旧候选部分通过不能覆盖 v2 未验证分项；新文档不恢复已挂起的旧补丁开发。
2. **REQ-0143**：历史 `awl-r2` 在授权写矩阵之前就发生替换风暴，不能将其归因于本轮授权写，也不能直接外推当前 HEAD。基线稳定性、WAL 切源、完整安全验收、故障回退、旧保护退场和守卫 v2 依次取得各自证据。
3. **REQ-030-098**：清理旧 096 门控、构建对照和默认开关口径；改前错数保留为诊断。历史宿主原生 MCP 接入失败与 MIX 判定器合同差集保留为待复核或待开发项，不因文档优化记作已解除。

## 交叉 CR

三项文档由不同执行者修订，再由另一执行者检查合同一致性、可执行前置、失败判据、授权边界和历史证据归属。REQ-0172 的作者交叉审查 REQ-0143；REQ-0143 的作者交叉审查 REQ-030-098；REQ-030-098 的作者交叉审查 REQ-0172，协调者复核镜像与静态检查。本记录不把代理交叉审查写作 Codex CLI 终审。

### 初始套件差集与修订

| 编号 | 发现 | 文档处理 | 保留的运行缺口 |
|---|---|---|---|
| D-172 | Spec 正文已为 v2，头部和 UAT 仍有 v1 口径，WRC2／GOV3 未形成可执行映射 | v2.0.1 固定映射与分项前置；v1 保留、W2 独立、W1b 门控、W3 联合各列分母；最低充分夹具先 check／复用 | 权威证明接线、激活基线、完整计时、MCP 正例、连续负载同编排归因仍待开发或实测 |
| D-143 | 历史替换风暴易被误归因授权写，跨合同 SC-04 与旧保护退场证据含混，注入能力没有单列前置 | v1.2 明确历史候选边界；套件与新增 fixtures 登记 AWL-R0、AWL-10 能力及证据清单；SC-09／AWL-11 条件启用 | 当前候选稳定性、完整写矩阵、故障注入和守卫 v2 仍缺新证据；不以文档或父合同一句通过代替 |
| D-098 | 主索引残留旧门控、同构建与两构建冲突、默认开关回退旧句；辅助 Plan 的宿主阻塞未在主合同显式呈现；MIX 判定器与合同有差集 | Spec／主 Plan v1.3、编排 Plan v0.5；同构建 A/B、双宿主原生 MCP 隔离探针、SC-01–08 证据矩阵与 MIX 三列归因统一 | 历史宿主接入阻塞待当前候选复核；判定器分列与相对时延能力待补；正式 live／PERF／MIX 未执行 |

### 交叉审查发现与修复

| 编号 | 级别 | 问题 | 修复与复核 |
|---|---|---|---|
| CR-0172-01 | P2 | M0 仍默认落到万表播种入口，与最低充分档和卷复用规则含混 | 已改为先 check／复用 target-3m，缺少的专项数据按最低充分范围补齐；10k 只用于合同点名分项，不默认修改或执行万表播种 |
| CR-0172-02 | P2 | cases 的「缺任一条件一律 BLOCKED」可能掩盖合规前置下实际发生的产品失败 | 已修并经交叉审查者复核：前置／可比样本缺失与产品错误、越权、超时、超线分别判定，原始失败不作为无效样本删除 |
| CR-143-01 | P2 | Plan 完成定义未明确 2Gi 历史合同缺证时的收口边界，可能误用 4Gi 结果替代 | 已补：2Gi 缺证不得主张该档通过；若仅按 4Gi 范围收口，须委托人明确 scope 裁定并保留缺口；单文件 lint 与 diff 检查通过 |
| CR-098-01 | P2 | 辅助编排 Plan 事故注记链接仍指向失效的 inbox 路径 | 已指向同套件已归档的 runs 工件；本地链接复核无缺失 |
| CR-098-02 | P2 | 辅助 Plan 将「登记测试台 S5」混用了测试结果与开发阶段 | 已修：测试台登记实测判定，再按证据推进 Spec S5 并同步镜像 |
| CR-098-03 | P2 | 编排 Plan 的旧「P0 出口」可能被单独摘作当前正式开跑条件 | 已明确为 2026-12-08 历史工程出口；头部、开工前置及 P1 前置同步当前正式解锁门：还须 Spec §3.1／cases R0 的宿主隔离与判定器差集验收，不改写历史完成行 |

三项交叉审查及修复复核均已完成，文档范围未留 P0／P1／P2。上述等级针对文档设计问题，不撤销产品侧历史 FAIL 或待开发缺口。

## 静态检查

| 检查 | 结果 |
|---|---|
| `npm run lint:spec-suite` | exit 0。包含 Spec 合同、Spec／Plan 文档形态、UAT 判定登记、三台账勾连；851 文件扫描通过，strict 违规 0，勾连违规 0。37 条 legacy 告警保留，未以本次文档修订冒充补证 |
| `npm run lint:terminology` | exit 0，1402 文件扫描通过 |
| 三条主 Spec／Plan 状态同句核对 | 均一致；REQ-0172、REQ-0143 为 S4，REQ-030-098 为 S4.1 |
| 本地链接检查 | 17 份套件／Review 文档，189 条本地文件链接，无缺失；未访问远端链接，不主张外部页面可用 |
| 定向 `git diff --check` | 本轮 24 份文档路径检查通过；共享工作区其他任务的改动不在本轮 CR 范围 |

所有检查均为文档／静态检查。本轮未运行产品单测、浏览器、MCP、Docker 或 UAT；未构建或拉取镜像，未启停容器。Spec／Plan 索引、需求台现值、需求正文与 e2e-ledger 的已有镜像已同步；INDEX 只补设计和证据说明，既有结果与跑次链接保持。

## 保留事项

- REQ-0172、REQ-0143 保持 S4；REQ-030-098 保持 S4.1。
- 现行测试台结论仍以 [INDEX](../qa/uat/INDEX.md) 为准，本轮不产生新的 PASS 或运行时缺陷已修复主张。
- 后续开发、镜像及 UAT 按各合同和既有授权分别实施；本轮 CR 不扩大其授权范围。
