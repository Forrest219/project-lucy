# 控制面与数据面解耦、按角色索引求值与存储收敛 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 控制面与数据面解耦、按角色索引求值与存储收敛 Plan |
| 文档类型 | Plan |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-control-data-plane-decoupling-spec.md) v0.1 |
| 适用范围 | 下一期迭代架构重构草案，未获开发授权前不实施 |
| 输出位置 | docs/plans/lucy-20261202-control-data-plane-decoupling-plan.md |
| 稳定 ID | 待登记 |
| 状态 | S3｜实施中。配对 Spec 已进入 S3。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 配对 Spec 为 S1 草案。终稿未确权，未获开发授权。本 Plan 不授权改运行代码 |
| 验收 | 对照 Spec SC-01 至 SC-07，在本机隔离 Docker 2C/2Gi 规模档执行 |

## 目标

分三个独立可验收波次完成 Lucy 单容器架构解债：先消除 `byUserId` 笛卡尔预物化，再将 MCP 数据面与 WebUI 控制面拆分为独立进程并引入结构化监督器，最后将权限权威存储迁入 SQLite WAL 并移除历史补丁机制。

0.40 的并行文档登记包括 [REQ-0172 权限笛卡尔积治理](lucy-20261202-wide-role-cartesian-elimination-plan.md) 和 [REQ-0173 运行路径的重复计算与读取治理](lucy-20261202-runtime-work-deduplication-plan.md)。两条在各自获准开发后，按同一隔离候选采集有权限问数、前台浏览器资源表现和故障窗口的联合证据，各套件分别判定。

## 开工前置

- 委托人裁定 Spec 中的 OQ-1 至 OQ-4，完成终稿确权（S2）并另发开发授权（S3）。
- 确认当前 0.35 迭代的 REQ-0143 已完成交付并形成稳定基线，避免在途分支产生大面积合并冲突。
- 准备隔离 Docker 2C/2Gi 规模夹具（≥500 Agent 引用同一宽角色、≥2,000 已启用表）与全量 ACL 等价回归基线。

## 实施顺序

1. **Wave 1（按 Role 索引 + 请求期 `O(1)` 求值）**：重构 `webui/server/proxy/acl.ts`，用不可变 `RolePolicyIndex` + 轻量 `AgentMetaIndex` 替代 `byUserId` 预物化；保留并跑通全量 ACL 裁决等价测试（SC-05）；压测验证 500 Agent 宽角色编译耗时 ≤ 200ms（SC-02）。
2. **Wave 2（三进程拆分 + 结构化监督器）**：将 `buildProxy()`（7879）从 `webui/server/index.ts` 拆出为独立入口进程 `lucy-mcp-proxy`；接入轻量结构化监督器替代 `docker-entrypoint.sh` 的 Bash 监管循环；验证控制面 `SIGKILL` 重启期间数据面零中断（SC-01、SC-07）。
3. **Wave 3（SQLite WAL 存储收敛 + 拆锁 + 退场旧补丁）**：落地权限表 Schema、幂等 `access.yaml` 迁移器与单事务 CAS/幂等提交（SC-03、SC-06）；接入 `policy_rev` 增量同步与流式 `O(1)` 撤权重验（SC-04）；按 Spec 解债清单移除旧补丁代码并完成全量回归。

## 验收

对照 Spec SC-01 至 SC-07 在本机隔离 Docker 2C/2Gi 规模档执行压测、故障注入与等价性回归。

## 浏览器验证

不适用：本条不改变用户可见 WebUI 表面，仅重构服务端进程拓扑、策略求值数据结构与底层事务存储；既有页面按回归抽检确认无退化。

## 完成定义

SC-01 至 SC-07 全部在 2C/2Gi 规模档取得真实通过证据，全量 ACL 等价回归 100% 绿，存量 `access.yaml` 迁移无损通过，解债清单所列历史补丁清理完毕且无回归。

## 风险

- **权限求值语义漂移**：`O(1)` 求值若漏处理 `catalog_bound`、`row_policy.template`、敏感元数据全库清单或 `AgentConstraints` 交集，会导致安全回归。缓解：Wave 1 先建立旧/新求值器双跑比对测试，覆盖全量既有 ACL 夹具。
- **跨进程策略同步延迟**：控制面提交后若数据面未及时收到 `policy_rev`，会导致撤权短暂延迟。缓解：写接口 `runtimeAck` 等待数据面确认 `policy_rev`（毫秒级），叠加本地通知 + WAL 版本轮询双保险。
- **存量客户 `access.yaml` 迁移失败**：畸形或手工编辑过的 YAML 可能导致迁移中断。缓解：迁移前只读校验并保留原文件备份，失败即 fail-closed 拒启并输出精确行号诊断。
