# REQ-0198 · B0 第二阶段合同复审

| 项目 | 结论 |
|---|---|
| 复审日期与范围 | 2026-12-30，静态复核。主干 `87e05cf38`、[原专项稿](https://github.com/Forrest219/project-lucy/commit/bf45ffb35d45f6c49a6e403ec2951b1901e8fb43)、[历史三轮复审](2026-12-29-req0198-ksxc-adversarial-review.md)与本次差异 |
| 确权依据 | 委托人明示同意 B0 D1～D4，授权复审、文档合入及台账对齐，指定 F6 暂保留待证。Codex 对原专项稿及批准增量作合同复核。原 KSXC 审阅仅覆盖 v1.3，没有将其署名移作新版背书 |
| 文档结论 | [Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) 与 [Plan](../plans/lucy-20261206-governed-semantic-data-api-plan.md) v1.4，S2。下述合同差异有明确处置，文档阻断项 0。保留 [LUS-003](../stories/LUS-003-programmatic-data-consumption.md)、SC-01–16、A01–08、E1–32 与 F6 |
| 授权边界 | 仅限本项目文档。未批准开线、S3、UAT、发布或交付。运行前置未证齐，UAT NOT RUN，不能判定运行就绪 |

## 差异和处置

1. **D1 · 前置过宽且历史证据不完整。** [旧方向 §4](../roadmap/lucy-20261204-lucy-0-40-core-direction.md)包含隔离、组合、规模、体验及连接。主干 [INDEX](../qa/uat/INDEX.md) 的 CDP、WRC、HWS 整套 FAIL，BTJ 只证预检，四类连接见[支持矩阵](../governance/database-support-matrix.md)。[0171 的 S5](2026-12-10-req0171-s5-closure-record.md)仅覆盖 §5／§6。按 [Spec §5](../specs/lucy-20261206-governed-semantic-data-api-spec.md#phase1-dependencies)逐项核对实际依赖，开工、集成、放行分开。历史失败不豁免，父合同的完整验收义务不变。
2. **D2 · 默认升级与显式运行模式混淆。** 主干 `package.json:157–159` 与 `scripts/runtime/docker-entrypoint.sh:1694–1718` 显示默认入口和分进程入口不同。WAL 读写分支与同步见 `webui/server/runtime/start-split-test-plane.ts:203–246,399–436,483–506`，角色索引见 `webui/server/proxy/acl.ts:4928–4936,5031`，MCP 发送屏障见 `webui/server/proxy/mcp-proxy.ts:16889,17047`。仅能证明有代码，不能证明同一部署满足条件。新版限定显式 split＋WAL。A07／A08 分别验证普通升级、启用、停用和恢复，旧凭据不扩权，合法 MCP 必须继续成交。
3. **D2 · 排期镜像互相冲突。** `e80e8ac81` 将 0143 调至 0.46，并单列移出 Wave 4a。0143、0266 的旧“同车”措辞已同步。0143 保持 S4，0266 保持 S4.1，0171 保留局部 S5。默认迁移分支 `b2ce0ffd3` 不随本次合入。按 [0143 原顺序](../specs/lucy-20261201-authorization-write-liveness-spec.md)保留旧保护，若另行切源，完整重验 0171 SC-04 后仍须回退及故障证明，退场再回归。守卫 v2 另议。历史 [AWL-10C 阻塞](../qa/uat/suites/authorization-write-liveness/runs/2026-12-14-codex-awl10cd.md)及 10B／10D 缺口不变。
4. **D3 · 样本不足。** [F6](../qa/uat/suites/rest-semantic-api/fixtures.md)优先核对真实 MySQL 多页对账，当前无已确认任务，适用率未知。合成数据仅用于 F4。实际执行时缺样本记 BLOCKED，核准任务无一成功记 FAIL。至少一项保持原键型和授权范围、同一静态集由 Python 和 Java 均在时限内逐键无差异，方可通过该项。仅有末页不能证明业务日完整。
5. **D4 · 漏算目录与双端成本。** T1–T8 原估 5.3 人周。T9 复用目录能力时 8–13 人日，无法复用时 11–18 人日，按 5 日折算总计 6.9–7.9 或 7.5–8.9 人周。批准预留 8＋1 人周。实际余量未知。初审时 0252 主干 S2，本地候选 `34cf390e5` S4.1、BLOCKED，目录续查位置有期限和容量限制。将内层提前失效、无伪末页和重开列入检查，未推定已合入或已通过。

## 复审边界与退回

- 按[愿景](../governance/vision.md) §1、§5、§6 和[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)核对程序只读消费与原 MCP 主路径。沿用四画像及原有签发页，不改变导航，不新增 MCP 工具，不转移业务审批与发报责任。协议分权、审计、恢复、原有配额及 SC-06 压力判据继续适用。
- 以[范围单关联勘误](../backlog/README.md#req0198-b0)更新现值，保留待开线范围原件及其历史链接。三台账见[需求台](../backlog/README.md)、Spec 头与[套件](../qa/uat/suites/rest-semantic-api/suite.md)，由[勾连表](../governance/e2e-ledger.md)关联。原审阅和历史跑次不改判。
- 运行证据缺失按阶段保留，不能以文档检查替代。若直接依赖无法证明、合法用户无恢复路径或 F6 实际任务不适用，按 Spec §5 返回对应检查点；需扩键、切换全局默认模式或变更容量时另行裁定。

## 本次文档验证

本地运行 `npm run lint:spec-suite`、`npm run lint:inventory-stage`、`npm run lint:e2e-ledger` 和 `npm run lint:version` 通过。同步主干 `796ca9ca7` 的 LUS-001 后再次运行文档套件，勾连 239 行，违规 0；UAT 结论检查 strict 违规 0、历史告警 36。仅核对合同结构及证据引用，未运行产品或补跑 UAT。

## B0-1 同步复核

同步主干 `24cc86e47` 后，保留 LUS-001、003、005 的正式入口和 002、004 的在途编号。范围单原件保持不动，从其[勘误入口](../backlog/README.md#scope-errata-20261228)可到达[四项裁定](../backlog/README.md#req0198-b0)。

[0252 目录补修与 0357 用途发现](https://github.com/Forrest219/project-lucy/blob/24cc86e470e2bf5f1c40fdfb181c433e751cf357/docs/qa/uat/INDEX.md#L64-L66)在该主干分别为 S4.1／BLOCKED 和 S2／NOT RUN。0252 已有筛选与续查实现，万表和专项 MIP 仍缺证。联合候选的功能收口记录不转记主干。T9 仍须核对 REST 授权、排序、位置过期及容量淘汰，保留两档估算与 8＋1 人周预留。0198 仍为 S2／NOT RUN，F6 待证。

同步 [#339](https://github.com/Forrest219/project-lucy/pull/339) 后，[主干 cc8b5bb9f](https://github.com/Forrest219/project-lucy/blob/cc8b5bb9f85ca8cddb50cf7756552093db09de14/docs/qa/uat/INDEX.md#L64-L66) 的 0357 已为 S5／PASS。0252 仍为 S4.1／BLOCKED。用途发现通过不能替代目录续查和 REST 独立授权的验证，D1～D4 及 F6 状态不变。
