# REQ-0393（原 REQ-0374）A1 个人静态 HTML 报告托管 S2 独立终审与闭环

2027-01-01 · 分支 `feat/req0393-html-snapshot-hosting-mvp` · 主干基线 `7a042b5cb` · 架构裁定 [ADJ-036](../governance/arch-decisions.md)

| 条目 | 版本 | 交互六问（含 D2 复评） | S2 结论 | 产品验收状态 |
|---|---|---|---|---|
| [REQ-0393](../backlog/entries/REQ-0393-html-snapshot-hosting-mvp.md) A1 个人静态 HTML 报告托管 | [Spec v0.9](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [Plan v0.9](../plans/lucy-20261231-html-snapshot-hosting-mvp-plan.md) · [核心合同 v0.6](../design/design-2027-01-01-app-hosting-core-contracts.md) | **全部通过**（含锁定 iframe + 外层滚动 + 外层「复制核准汇总」与 `sr-only` 摘要复评） | **APPROVED（S2 闭环，依委托人 2027-01-01 授权转入 S3 开发与 PR）** | M1 20 例、E1～E27 待开发完成后实测（当前 NOT RUN） |
| [REQ-0394](../backlog/entries/REQ-0394-named-sharing.md) B1-a 实名分享与撤回 | Spec v0.6 · Plan v0.6 | 通过（沿用前轮） | **维持 S1（解耦，不阻塞 M1）** | M2 14 例 NOT RUN |

## 一、历史编号映射与主干对齐核验

- 无冲突重编号（委托人 D4 确认）：`REQ-0374` → `REQ-0393`（A1）、`REQ-0378` → `REQ-0394`（B1-a）、`REQ-0389` → `REQ-0395`（A3）。历史评审文件（`2027-01-01-req0373-*`）保留原号作为不可变审计事实；现行台账、Spec、Plan、UAT 套件、`suite-faces.json`、`INDEX.md` 与 `e2e-ledger.md` 均已同步为新号并登记历史别名。
- 已合并 `origin/main`（`7a042b5cb`），对齐 `3559e0c01`《新 Spec 的最小充分验收范围》与 `59260a66a` 默认 `2C/4Gi` + `lean` 夹具基线。

## 二、上轮三项 A1 阻断项逐项闭合核验

1. **数据与业务日依据（已闭合 · D3a）**
   - 确立由内部演示数据责任方声明发布的授权演示发布集（`demo-mysql.superstore_orders`、`region='East'`、`is_deleted=0`、`2026-12-01..12-30` 对比 `2026-11-01..11-30`、`Asia/Shanghai`、显式 `read_version`、`issuer`、`correction_epoch` 与 60 天逐日完成状态清单，明确区分 `completed_with_rows`、`completed_zero_rows` 与 `unverified_missing`）。
   - 服务端实现通用业务日清单与三回执同版校验器，拒绝缺失日、重复日、版本漂移、未声明来源或跨批混组；未登记清单的外部数据源默认 fail-closed 拒绝签发托管回执，保留普通问数。
2. **前台焦点交接、停显与复制可访问性（已闭合 · D2）**
   - 真实桌面 Chrome 159.0.8154.113 四臂对照实测见 [d2-focus-compare/review.md](evidence/2027-01-01-req0393-m1-s2-closure/browser/review.md) 与 [d2-focus-compare.json](evidence/2027-01-01-req0393-m1-s2-closure/browser/d2-focus-compare.json)。
   - 采纳 `locked-iframe-with-outer-copy`：`sandbox=""` `srcdoc` `iframe` 设置 `pointer-events: none`、`tabIndex: -1`、`aria-hidden="true"`，由外层可聚焦滚动容器承载长文滚动，外层可信壳提供「复制核准汇总」按钮（单键复制服务端核准数值、期界与来源标识）及 `sr-only` 结构化摘要，并叠加 `window.blur` / `visibilitychange` / `pagehide` / `document.hasFocus()` 兜底监测。实测点击正文后 40ms 快切与 350ms 常规切离均同步隐藏，撤权返回首帧隐藏且重验拒绝，合法切回正常恢复。
3. **撤权边界与 MVP 保守恢复（已闭合 · D3b）**
   - 默认 Docker 单进程拓扑（WebUI Fastify + MCP Proxy 同属单一 Node 进程）下，列表、预览、bundle、lease、动作与 MCP 托管回执统一接入进程内授权屏障与持久化拒绝水位；`split` 形态在未配置独立确认通道时默认关闭托管并保留原问数。
   - 恢复合同收口为保守策略：正常可证重启保留已确认个人报告供次日复访；一旦恢复准入（复用 `webui/server/recovery/admission.ts` 体系）检测到恢复事件、实例/版本不连续或缺少连续性依据，立即 fail-closed 冻结并废弃受影响旧快照与会话，保留审计与清理回执，提示作者按现权重新托管。系统级整机灾备与跨集群回退归发布取证。

## 三、D2 变更后的交互六问独立复评

| 维度 | 复评结论与依据 |
|---|---|
| Q1 起手与返回 | 通过。`/apps` 核对本人与关联号取数允许、回原对话继续；`/apps/:slug` 书签登录后先遮挡核权，待确认态核对范围与日期后确认托管，生效后只读。 |
| Q2 动作 | 通过。`/apps/:slug` 页头至多三个可见操作：生效态「复制核准汇总」为次级操作（或待确认态「确认托管」为唯一 primary），「停止托管」与「删除」归入危险二次确认 `ConfirmDialog`，取消后焦点回触发按钮。 |
| Q3 空错零 | 通过。无权与不存在统一「当前不可查看」并给登录/重试入口；失联即遮挡并显示距销毁倒计时；完整零行与缺日拒绝严格区分。 |
| Q4 决定信息 | 通过。外层可信壳固定展示作者身份、来源与版本、两期日期、业务截至日、快照时间及「复制核准汇总」核对范围，不依赖 iframe 内文本。 |
| Q5 控件与无障碍 | 通过。复用 `PageHeader`、`AsyncRegion`、`DataGrid`、`ConfirmDialog`；`iframe` 不抢占鼠标/键盘焦点，外层滚动容器 `tabIndex={0}` 支持键盘与滚轮滚动，外层提供 `sr-only` 结构化核准指标表供屏幕阅读器读取，无焦点陷阱。 |
| Q6 术语 | 通过。新增登记「复制核准汇总」，延续「个人报告」「固定快照」「业务截至日」「允许本次取数」「关联号」，所有专业英文术语与对象名 DOM 同时加 `translate="no"` 与 `className="notranslate"`。 |

## 四、导航 IA 与 M2 预留边界复核

- 导航 IA 零变更：不增删改一级分组、二级菜单或分页 Tab；`/apps`、`/apps/:slug` 为直达页，作者预配折叠区嵌入既有 `/admin/roles/:roleId`。
- M2（`REQ-0394`）最小逻辑契约字段（`instance_id`、`report_id`、`slug`、`version`、`author_uid`、`binding_id`、`snapshot_id`、`content_digest`、`lineage_json`、`revocation_epoch`、`operation_id`、`cleanup_deadline`）已冻结于 A1 持久化模型与内部服务接口。

## 五、终审结论

`REQ-0393`（A1 v0.9）三项 S2 阻断全部闭合，交互六问复评通过，架构对齐与三台账勾连一致，**判定 S2 APPROVED**。依据委托人 2027-01-01 明确授权（范围定位、Spec 套件优化、开发及提 PR），进入 **S3 开发实施阶段**；功能收口与 UAT PASS 仍须以实现后的单元/集成测试、真实前台 Chrome 实测、纯 MCP 回归对照与门禁全绿为准。
