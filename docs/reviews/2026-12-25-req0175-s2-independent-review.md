# REQ-0175 配置助手 C1a：Wiki 正文 MCP S2 独立终审记录

| 字段 | 记录 |
|---|---|
| 日期与基线 | 2026-12-25，`docs/v045-batch1-roots-s2`，基准 `origin/main @ 2a8feae9` |
| 审阅对象 | [Spec](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md)（v0.5） · [Plan](../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md)（v0.5） · [需求正文](../backlog/entries/REQ-0175-ops-config-assistant-wiki-content.md) · [UAT 套件](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md) |
| 审阅方式 | 独立只读对抗审阅代理逐条核验 Spec／Plan、现网源码锚点（`main @ 2a8feae9`）及 `REQ-0251`／`REQ-0252`／`REQ-0262` 上下游合同，修订者闭合全部阻断项后完成复验 |
| 轮次结论 | Round 1 `BLOCKED`（3 项 Major） → Round 2 闭合全部 3 项 Major，裁决 **READY（S2 终稿确权）** |
| 授权边界 | 委托人 2026-12-25 批准自 `S0` 草稿区升入活跃主表（目标 `v0.45.0`）并推进至 S2 定稿；未修改运行时代码、未获 S3 开发授权、UAT 维持 `NOT RUN` |

## 1. Round 1 对抗审阅发现与 Round 2 闭环处置

| 编号 | 严重度 | 风险与审阅依据 | Round 2 修订与闭环验证 | 状态 |
|---|---|---|---|---|
| M-01 | Major | **路径规范化、压缩包越界与反枚举边界不足**：未显式覆盖 Unicode 归一化、编码穿越（`%2e%2e`）、NUL 字节、zip-slip／符号链接及批量上传部分写入风险；越界拒绝可能泄漏目标是否存在 | Spec 明确基于既有 `normalizeWikiKey`／`normalizeWikiDirectoryPath`（统一 Unicode NFC，拒绝 `..`、`%2e%2e`、`\`、`//`、根 `/`、`./`、`*`、NUL、纯空白前缀及符号链接／zip-slip）；要求上传包落盘前全量展开校验（all-or-nothing 预检，零部分写入）；补齐反枚举拒绝约束（不得回显目标存在性或实例 Wiki 列表）与单角色 `(tool, scope)` 原子绑定防跨 grant 笛卡尔拼接 | CLOSED |
| M-02 | Major | **提交临界区 TOCTOU、新建静默覆盖与 `restore` 逃逸缺口**：预演与提交之间若 grant 或内容被并发变更、新建不存在 key 无并发保护、或 `restore` 历史版本携带已失效路径/frontmatter 时缺少明确失败合同 | Spec 要求提交在同一原子写锁临界区内重读权威 grant、目标、`expected` 与角色状态（过期/冲突返回确定性 `409` 且零部分写入）；新建不存在的 Wiki key 须显式传入 `expected: null`（或 `must_not_exist` 哨兵）防静默覆盖；`restore` 必须对当前规范化目标 key 重验 `OpsGrant`、重跑内容与 frontmatter 校验及乐观并发检查 | CLOSED |
| M-03 | Major | **可选同波 ACL 写工具（`gov_wiki_access_apply`）提权上限与并发锁缺口**：未限定 ACL 工具可变更的目标角色上限与乐观并发校验，存在将 `private` 文档静默扩权为 `public` 或绕过 `REQ-0161 §5.2.1` 写权全集核算的风险 | Spec 明确 `gov_wiki_access_apply` 除目标 key／path 校验外，受限于可变更的目标角色集合上限（未经 Owner／Admin 高危门禁禁止将 `private` 扩权为 `public` 或授给未授权角色），强制 `expected` ACL 版本／hash 乐观并发校验与原子批提交；写权转换按 `gov_wiki_content_apply` 与 `gov_wiki_access_apply` 完整有效写权全集联合核算 | CLOSED |

## 2. 版本清理、架构对齐与源码锚点复核（`main @ 2a8feae9`）

- **清理 `v0.44.0` 残留注记**：Spec／Plan 全部目标版本归口至 `v0.45.0`，并与已 S2 的 `REQ-0264` 组成首批可落地的无头运维写通道（不卡在 `REQ-0176` 的发布硬前置）。
- **对齐 `REQ-0251`／`REQ-0252`／`REQ-0262`**：
  - 严格对齐 `REQ-0251` 职责隔离：站点 `duty_policy / duty_grants` 不自动向 Agent 派发或拼接 `allow.ops`，系统运维包默认不含 Wiki 正文读写权。
  - 工具 `gov_wiki_content_apply` 登记至 `REQ-0252` 单一工具注册表（`webui/server/mcp/tool-registry.ts:766-774` `CANONICAL_CONTROL_PLANE_TOOLS` 与 `webui/server/ops/control-plane.ts:55` `CONTROL_PLANE_TOOLS`），按集合路由而非 `lucy_ops_` 前缀。
  - 参考模板对齐 `REQ-0262` §2.3 `template_config_operator`（兼容期别名 `lucy_config`）。

## 3. 终审判定与独立复核补正（2026-12-25 Round 3）

- **独立复核闭环**：① 修正配对 Plan §v0.45.0 残留的「当前处于 S1 候选终稿」自相矛盾句，统一为 `S2｜终稿已确权`；② 明确 S3 默认聚焦正文写工具 `gov_wiki_content_apply`，可选同波 `gov_wiki_access_apply`（SC-05/06）须在委托人 S3 授权时显式勾选「同波纳入」或「明确集外」；③ 明确若 `REQ-0251` 尚未落地，本条可先在 `legacy` 站点模式下按 `allow.ops` 独立运行验收。
- **终审判定**：**READY（S2 终稿确权）**。全部 3 项 Major 阻断项与独立复核补正项均已闭合，Spec／Plan v0.5 达成内部一致，且已具备升入常青池活跃主表与进入 S3 第一梯队候选的全部条件。S2 终稿确权 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线。
