# 分区明细配置作者兼容维护实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 版本 | v0.1 / 2026-12-12 |
| 状态 | S5｜PASS WITH GAP。四作者最小兼容维护与静态基线通过（Python 15／Node 2／Skill 4；17 源 0 static error）；真实作者生成→发布读回→原身份消费为 gap。收口记录见 [2026-12-13-req0255-0256-s5-closure-record.md](../reviews/2026-12-13-req0255-0256-s5-closure-record.md)。 |
| 授权边界 | 委托人已授权三线优化计划与并行推进；本条按[Spec](../specs/lucy-20261212-partition-detail-authoring-compatibility-spec.md)最小范围实施。技术复核后开始改动，不改客户生效配置、不代签业务口径，不启动 Docker 或构建镜像。 |
| 需求 | REQ-0256 |
| 总协调 | [三线总 Plan](lucy-20261212-partition-detail-three-track-remediation-plan.md) |
| 验收 | Spec SC-01–SC-07；静态基线通过，[三线套件](../qa/uat/suites/partition-detail-three-track/suite.md) **PASS WITH GAP**，SC-07 真实作者消费为 gap；[2026-12-13 S5 重建跑次](../qa/uat/suites/partition-detail-three-track/runs/2026-12-13-s5-rebuild/report.md)；原 Hive 47＋20 保留冻结对照 |

## 目标

完成四作者最小兼容维护、可证明静态边界的校验及17原来源待审清单，交根执行者统一镜像升级和真实消费；不提前宣称客户配置已修复。

## 开工前置

- Spec 已获根执行者 Codex 技术复核，本批实施授权来自委托人；当前不要求再次确认。
- 冻结5b6d0237原证据，UAT物理manifest、现场新MCP投影与管理端发布状态分别记录；不将元数据可读当可执行。
- 明确四作者与测试路径归属，避开其他Agent修改目录；Owner业务确认未知保持待办。

## 实施范围与依赖

- 维护 `.cursor/skills` 四作者入口和被调用的引用；条件性分区规程单一维护，不重复复制产品运行指引。
- 扩展语义 lint 的记录数表达式、形状及可选物理契约检查；与 UAT 线约定 JSON 字段，未知仅 WARN／coverage。
- Wiki 模板补对象角色确认；Eval 模板采用 canonical v1 与实际 Lucy 工具名，使用现有 parser 验证，不改公共 runner。
- 复用 WIP 30-semantics 的只读表卡和候选证据，为 17 个目标生成正式元数据审阅清单；私有候选／diff 在 inbox，禁止复制业务行或完整私有语义入 Git。

产品线负责运行时明细适配，不修改此线目录；本线不改 mcp-proxy、data-qa-instructions、package.json、root-test-registry、共享台账或客户接入 Skill。共享索引／测试脚本登记由根执行者完成。

## 执行顺序

1. 技术复核 Spec 与本 Plan，冻结四作者源和现有探针基线。
2. 改四作者及共享引用，保留普通语义生成和必要资产选择。
3. 改校验器与 Eval 模板，运行定向正负例、canonical parser 和 skill-creator quick_validate；对误判只修有实证的规则。
4. 生成 17 目标审阅清单及私有候选索引，验证来源唯一、文件哈希和待确认状态，不应用或发布。
5. 根执行者独立场景复核、合流；报告文件、定向检查与未验证范围。源码／静态完成后 SC-07 仍 NOT RUN。
6. 三线整体结束后，根执行者统一制作／升级候选，按 C0／C1／C2 和原 47＋20 复测；Skill 的本地作者生成与运行时业务 Skill 消费分开取证。

## 夹具与回退

最低充分档 lean；本阶段只用自造无业务数据的临时／静态 fixture，后续复用现存 named volume，不 seed 万表。正式复测 Compose 显式项目名，结束 down 保卷，原 baseline 和新改配快照分列。作者文件可按本次精确 diff 回退；不回退其他会话改动、不删除历史证据。

## 当前出口

作者与离线校验实施已完成，15个Python正负例、2个Node检查及四Skill quick_validate通过；17来源材料已准备，目标实例真实消费仍NOT RUN。无本条运行 UAT PASS，无客户包发布或客户配置变更。

## 验收

SC-01–06：15个Python CLI正负例、canonical Eval parser测试、四作者quick_validate、17来源唯一/哈希及候选非应用状态检查。真实作者/发布/问数/取全消费仍由SC-07统一镜像复测承接，当前NOT RUN。

## 完成定义

本阶段交付源码、模板和可审阅清单，定向检查通过并交根执行者复核；开发台可进入S4.1等待统一验收，不能标S5或发布通过。无任何现场应用或客户包发布。

## 风险

历史候选仅是MCP投影；完整管理配置与业务确认缺失时不可直接上传。物理材料状态和实际运行态分离；unknown不能造为verified。静态工具/规范更新不能掩盖产品重复丢失或原取全unsupported；最终镜像测试仍保留这些未通过项。
