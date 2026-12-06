# 物理新鲜度合同 实施 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | 实施计划（Plan） |
| 版本 / 日期 | v0.2-draft / 2026-12-06 |
| 状态 | S1｜**v0.2-draft；O1–O3 已闭合（2026-11-13）＝建议包 F；已同步配对 Spec v0.3-draft（对齐 `v0.40.0` 同列车非核心跟踪、`SC-01`–`SC-11`、同源行策略注入与 Hive 零扫表边界）；待 R2-F；终稿未确权；未授权实现**。**准入硬门禁**：0.40 波次 1 四条底座测试台全绿前不发开发授权；锁仓未完自动滑入 `0.45`。**不是** R2-F，**不是** R4，**不可功能合同收口** |
| 授权边界 | **不授权改代码**。须满足：① 0.40 波次 1 四条核心底座（`REQ-0171/0161/0172/0173`）测试台脱离 `FAIL/BLOCKED` 全绿；② Spec 获 R2-F 终稿确权（S2）；③ 委托人另发 R4 开发授权（S3）。不得改 P0-4 的 cutoff；不得修改 `@kaelio/ktx` 上游源码 |
| 验收 | Spec `SC-01`–`SC-11` 逐条有自动化证据；`npm run lint:spec-docs` 退出 0。**不构成发布取证，不表示可上线** |
| 台账号 | 无（常青需求池 `REQ-030-028`） |
| 目标分支 / 产品线 | `lucy-v0.40` / 拟挂 `0.40.0` 同列车非核心跟踪（不进五道闸分母；锁仓未完自动滑入 `0.45.0`） |
| 需求来源 | 清单 P0-B；常青需求池 `REQ-030-028` |
| Spec | [lucy-20261109-physical-freshness-contract-spec.md](../specs/lucy-20261109-physical-freshness-contract-spec.md)（v0.3-draft） |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md) 落盘清单与 Plan Mode |

## 1. 目标

让 `lucy_freshness` 基于数据面当前已激活的语义快照，按声明返回显式未配置、经同源 ACL 与 Row Policy 约束的业务日期水位，或失败/不可用诚实可见的结果；严禁任何路径用语义文件 mtime 填物理水位，严禁对 Hive 表发起无分区边界全表扫描，且可核对块保持 P0-4 的 `not_checked`。

## 2. 开工前置

1. **0.40 核心让路硬门禁**：波次 1 四条底座（`REQ-0171`、`REQ-0161`、`REQ-0172`、`REQ-0173`）测试台全部脱离 `FAIL/BLOCKED` 转为 `PASS`（严守「与五道闸冲突时辅线让路」）。
2. **O1／O2／O3 已闭合（2026-11-13）＝建议包 F**（[决策纸](../reviews/2026-11-13-p0-b-o1-o3-decision-package.md)）。
3. 配对 Spec `v0.3-draft` 获得 **R2-F 终稿确权（S2）**。
4. 获得委托人明示 **R4 开发授权（S3）**。
5. 确认 P0-4 `answer-verifiability` 装配器仍固定 `cutoff.status = not_checked`，本 Plan 不修改该装配器的成功值。

## 3. 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `webui/server/proxy/mcp-proxy.ts` | 修改 | `lucyFreshness`（`:2437-2479`）改为读取已激活快照并接入受控策略执行；不可见 source 保持拒绝 |
| `webui/server/proxy/freshness-policy.ts` | 新建 | 声明解析、状态机、多方言安全标识符与同源 `forced_filters` `MAX` SQL 生成、Hive 分区元数据特化判定、固定说明句 |
| 语义 overlay 发布快照读取处 | 修改 | 只读取已激活 overlay 顶层 `freshness` 声明，拦截 manifest 误写 |
| `webui/server/__tests__/freshness-policy*.test.ts` | 新建 | 覆盖 `SC-01`–`SC-09` 及 `SC-11`（多方言生成 + 行策略过滤 + Hive 零全表扫边界） |
| `webui/server/proxy/answer-verifiability.ts` | **不改成功 cutoff** | `SC-08` 用现有装配器做隔离断言 |
| `webui/docs/00-product-terminology-standard.md` | 修改 | 实施前补录 4 项新鲜度术语 |

未获开发授权前不创建或修改上述运行时代码。

## 4. 任务分解

### 变更记录（Plan）

| 版本 | 说明 |
|---|---|
| v0.1-draft | 2026-11-09 首立；建议包 F；冻结落地 |
| v0.1-draft（O 闭合） | **R3（2026-11-13）**：委托人会话批准整包采纳建议包 F；开工前置 §2 与 Spec §4 同句 |
| v0.2-draft | **2026-12-06 对抗审阅同步升级**：对齐配对 Spec `v0.3-draft`、目标列车 `v0.40.0` 同车非核心跟踪（含锁仓自动滑入 `0.45` 纪律）、波次 1 转绿准入门禁、同源 `forced_filters` 注入、Hive 分区门禁无死锁特化及 `SC-11` |

### S0：前置准入与术语补录

- 核验波次 1 四条底座测试台绿灯、Spec 获 S2 确权与 S3 授权；将 4 个新术语补入 `00-product-terminology-standard.md`。

### S1：已激活快照读取、未配置可见与 mtime 隔离

- 读取已激活语义快照（对齐 `REQ-0171`）；缺声明返回未配置；manifest 误写返回 `policy_invalid`；mtime 只进 `semanticLayerUpdatedAt`。
- **验证**：`SC-01`、`SC-02`、`SC-03`、`SC-06`、`SC-09`。

### S2：同源行策略单列 `MAX`、多方言生成与 Hive 安全特化

- KTX 连接经共享 Policy Runtime 注入同源 `forced_filters` DNF 执行独立 5s 超时单列 `MAX`；Hive 连接仅放行无行策略 `p1` 分区元数据读取，其余一律零 HS2 扫描返回 `unavailable`。
- **验证**：`SC-04`、`SC-05`、`SC-07`、`SC-11`。

### S3：与可核对块隔离及文档门禁

- 水位已校验的夹具上，成功 `lucy_query` 可核对块仍为 `not_checked`；执行文档与单测门禁。
- **验证**：`SC-08`、`SC-10`。

## 5. 验收

- Spec `SC-01`–`SC-11` 逐条有自动化单测或门禁证据。
- 成功路径无 `mode:"metadata_only"`。
- P0-4 cutoff 合同没有被本条改写；Hive 无分区边界场景 `jdbcInvokeCount === 0`。
- **不构成发布取证，不表示可上线**。

## 6. 完成定义

- 适用 `SC-01`–`SC-11` 均有自动化证据，且未授权前零运行代码合入。
- 若 `v0.40.0` 五道闸完成锁仓时本条尚未达 `S5.func`，按发版范围单规则自动解绑转入 `v0.45.0`。
- **不宣称可上线**；不宣称 P0-4 的截止期已经变成已校验。

## 7. 风险

| 风险 | 缓解 |
|---|---|
| 顺手把 checked 水位写入可核对块 | S3／`SC-08` 单独断言；装配器不改成功值 |
| 执行器绕过 Row Policy 越权泄露受限行外的最新日期 | S2／`SC-07` 强制编译注入同源 `forced_filters`，未认证驱动 fail-closed |
| Hive 分区表触发全表扫描或与分区门禁冲突 | S2／`SC-11` 锁定仅无行策略首级分区键 `p1` 走分区元数据，其余零扫描返 `unavailable` |
| 挤占 0.40 核心五道闸研发带宽 | 开工前置第 1 条绑定波次 1 全绿准入，锁仓不阻断发版 |

## 浏览器验证

不适用：本条不改变用户可见 WebUI 表面，没有页面可打开。
