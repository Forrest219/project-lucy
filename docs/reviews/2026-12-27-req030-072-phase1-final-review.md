# REQ-030-072 第一期独立终审记录

2026-12-27 · [Spec](../specs/lucy-20261118-version-axis-naming-spec.md) · [Plan](../plans/lucy-20261118-version-axis-naming-plan.md) · [测试台套件](../qa/uat/suites/req030-072-version-preview/suite.md) · [需求](../backlog/entries/REQ-030-072-version-axis-naming.md)

## 结论

**第一阶段 v1.0 终稿确权，S2，待开发授权。** v0.5 独立终审退回。修订为 v0.6 后定点复审确认 B1、B2 关闭，剩余阻断为零。v1.0 沿用复审合同，仅回填确权、六问、索引与评审记录。二期仍需另审。PV-01 至 PV-12 均为 NOT RUN。

## 审阅基线与限制

- 使用两次独立的 Codex CLI 只读会话，无记忆、无联网检索、无子代理，在 `eb00bfe3b262aa063791fc5d0e478f2e08c71203` 的源码快照叠加各轮未提交文档。初审逐项核对上轮交叉审阅、实际源码、工作流、交互及用例。复审只查退回项及两条建议。由编制方整理如下。
- 审阅期间远端 main 前进到 `d23438482fa95ba8f934a179473ff061772ea13e`。增量为 REQ-0326 帮助中心，server/index.ts 变更在帮助内容响应，不涉及进程身份和双版本接口。共享索引按增量另验，源证据锚点仍按初审快照。
- 未核实远端写权限隔离、真实审批与冻结记录。旧工作流的对照只说明可达风险。未改工作流或权限，未执行真实候选、开线、Docker、浏览器、MCP、UAT、打标签或部署。

| 候选稿 | Spec SHA-256 | Plan SHA-256 |
|---|---|---|
| v0.5 | `5e7723c1a8a5861e3883ea678be6521233b24e5d2db787549f1a1f86a825cf4a` | `06cf2ea8042028d275c8859242b940b6da56fe078c7117311e3c87e52ea38bd7` |
| v0.6 | `1c1ca4e37ee63199ab3bf2f3869cb10af60ff35dd275f7c499e5bf9e14d7915d` | `e73bf136ebec611488ce9451c0d13fcfc9e1359cedc625e876c98adacec3aaf4` |

## 发现与处置

| 编号 | 源码依据及风险 | 合同裁定 |
|---|---|---|
| F1 | [一致性检查](../../scripts/release/release-consistency.mjs#L38)只认纯数字标题。[预检](../../scripts/release/release-runner.mjs#L33)可把预览占位报为 READY | §2.2 分开日常一致性和切版审批。保留预标签 PENDING，历史 notes 按原摘要防漂移。PV-02 |
| F2 | [CI](../../.github/workflows/lucy-ci.yml#L17)事件基线不同。[离线调度](../../scripts/release/offline/control.py#L83)要求仍在 main tip | §2.1 精确分类、冻结与串行复核，含机制 PR。PV-01、03、10 |
| F3 | [镜像](../../Dockerfile#L161)中 /app 递归变更属主，旧镜像也可能已有 VERSION | §3.1 独立 root 目录、外部格式预期、运行降级与安装拒绝分开。PV-04、05、07、12 |
| F4、B1 | [发布任务](../../.github/workflows/lucy-release.yml#L351)可先推后验。[事件关联的旧工作流](https://docs.github.com/en/actions/concepts/workflows-and-actions/workflows#workflow-triggers)不受主干新逻辑追溯保护 | v0.5 退回。v0.6 §4、T6、PV-10 限定接入基线和实际工作流摘要，旧图留写风险。受控证明贯穿导入、复用与晋级。复审关闭 |
| F5 | [实例示例](../../scripts/release/delivery.py#L34)独立于旧版投影数组 | §2.2 列出四份 JSON、三份 Helm 示例并逐项漏改验证。PV-02 |
| F6 | [构建修订](../../scripts/release/lucy-build-revision.mjs#L29)、[H3](../../scripts/gates/k8s-kind-h3-gate.sh#L148)存在提前归零或缺参路径 | T3 覆盖原值检查、采集失败、N 与 N−1 以及并发镜像隔离。PV-04、05、12 |
| F7 | 原设计对调用者工作树逐文件替换，锁无法保护外部编辑 | §2.2 隔离生成、独占发布补丁，原工作树不写。PV-03 |
| F8 | [页面](../../webui/src/pages/admin/VersionInfo.tsx#L21)可能同时持有旧响应和新错误。[问询成本](../../webui/server/proxy/question-cost-capture.ts#L339)另读环境 | §3.2–3.3 限定双接口，隐藏 dirty，测试同址替换、乱序和禁复制。PV-06、08、09 |
| B2 | [画像规则](../governance/user-personas.md#44-冲突与最差口径)要求交付负向单独判断 | v0.5 退回。v0.6 按最差子面列 P3↓，补受保护解冻、重新核准、合规复用及回切。复审关闭 |

## 交互与画像复核

独立初审 Q1–Q6 均通过，仅指设计。Q1 页头与版本块直达，Q2 无 primary，Q3 面板内解释空错及列表不适用，Q4 数字与阶段独立且可查完整提交，Q5 沿用只读控件，Q6 新词列入术语节。E1–E8 的实际前台证据待测。

1. 涉及的子面见 Spec 四行画像。P1 问数、P2 权限沿用原访问合同，P3 观察与交付分别对照双 GET 和发布入口，P4 口径质量看验收记录。
2. P1 继续纯 MCP，P2 仍按原角色访问，均为＝。P3 从单一数字变为可核对来源，交付增加协调。P4 可识别预览，业务结果未变，整体＝。
3. P3↓ 的补偿在有宿主的运维路径可达，须按手册复核冻结、终止或完成旧跑次、重新核准和回退。PV-03、10、12 同时要求错误拒绝与合法操作成功。
4. 触发最差口径和产品级复核。已安装用户不依赖审批，合法受控交付保留恢复路径，设计上未违反主路径原则。实施若证明路径不可达，暂停投用。
5. 未发现遗漏画像。未改变报告、语义配置、权限模型、问询执行、治理面执行协议或导航 IA。MIP 豁免以此边界为限。

## 验证边界

文档检查用于验证格式、阶段、链接、验收登记与原版本基线。真实投用仍须核对范围单前置、开发授权、接入清单、分支与制品保护、审批和旧批次。通过文档终审不会使已安装的 0.44.2 自动升级。
