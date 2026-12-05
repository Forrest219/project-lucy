# REQ-0194：行权限配置链路端到端性能提速（模板批量、写后预热、轻量读取与字段预取）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0194` |
| 类型 | 性能优化 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S1 |
| 目标版本 | — |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。本条处于 S1 草案阶段，未获终稿确权与开发授权，禁止改运行代码。不改变任何用户可见 WebUI 表面与导航 IA；不改变权限安全语义与完整影响面保存确认合同（交互改造独立归 [REQ-0193](REQ-0193-row-policy-config-ux-v2.md)）。 |

## 来源与背景

- 提出日期／来源：2026-12-05／委托人（xingchen），基于对演示实例（`124.222.172.229:5174`）行权限配置全链路实操的实测耗时采集与服务端源码审计。
- 实测性能瓶颈（与 `REQ-0172` 乘法放大、`REQ-0189` 宽角色查看范围正交的剩余瓶颈）：
  1. **模板批量接口固定冷开销过高**：`POST /api/admin/row-policy/templates/batch` 仅查 1 张表实测 **1227 ms**，查 10 张表 **1118 ms**，存在约 1.1s 固定前置开销（每次请求重新构建上下文、全量编译角色与加载目录），导致进入角色行级策略页时卡片明显停顿。
  2. **写后首次反查快照冷抖动**：`GET /api/admin/row-policy/views/tables?restricted=true` 稳态仅 **108 ms**，但新建角色写盘后首次读取飙升至 **1074 ms**（约 10 倍抖动）。
  3. **向导拉取 Agent 列表过重**：`RowPolicySetupWizard` Step 1 调用全量 `GET /api/admin/agents`（冷请求实测 **920 ms**），附带权限摘要、时间线与 7 天调用统计；既有 `view=roster&projection=summary` 仍计算权限摘要与时间线，但向导仅需身份与角色。
  4. **单表字段元数据重复 AST 解析与保存预览证明核对**：`GET /api/sources/:conn/:schema/:table` 每次请求重读并 AST 解析整份 `_schema/<schema>.yaml`（实测 **812 ms**），阻塞抽屉、深链直达与向导字段加载；保存角色 `POST /api/admin/roles` 实测 **1616 ms**，需核对全写路径 `previewProof` 签发复用并补齐可观测指标。

## 期望方向（非实现承诺）

- 按完整策略编译输入版本复用模板批量只读上下文与目录，将 `POST /api/admin/row-policy/templates/batch` 小批量（1–10 表）暖态耗时压至预算内。
- 压低单次写后重编译开销（选择性失效＋WAL 权威对齐）并配合写后异步预热，消除写后立即反查的 10 倍冷抖动。
- 在 `GET /api/admin/agents` 提供正交轻量投影 `view=picker` 供向导消费，跳过权限编译、时间线与 7 天统计聚合。
- 在服务端 `semantic-layer.ts` 为 Schema Manifest 解析增加按文件 stat 校验的有界缓存，配合前端受控预取与全写入点缓存失效；核对并量化 `previewProof` 复用收益与观测日志。

## 非目标与边界

- **MECE 边界（与交互解耦）**：本条不改动任何页面路由、布局、表单控件、向导步骤或用户可见文案（全部归 [REQ-0193](REQ-0193-row-policy-config-ux-v2.md)）。
- 不重复覆盖 [REQ-0172](REQ-0172-wide-role-cartesian-elimination.md)（上游谓词笛卡尔积与宽角色乘法放大）和 [REQ-0189](REQ-0189-row-policy-display-scope.md)（宽角色打开页零请求与 `requestedOnly` 范围裁剪）。
- 不放宽行策略保存／删除的完整影响面确认合同，不以牺牲失败关闭或跨角色隔离一致性换取速度。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [Spec](../../specs/lucy-20261205-row-policy-config-perf-spec.md) · [Plan](../../plans/lucy-20261205-row-policy-config-perf-plan.md) · [UAT](../../qa/uat/suites/row-policy-config-perf/suite.md)
- 姊妹条目（MECE 交互轴）：[REQ-0193](REQ-0193-row-policy-config-ux-v2.md)
- 相邻条目：[REQ-0131](REQ-0131-large-catalog-role-config-ui-perf.md) · [REQ-0172](REQ-0172-wide-role-cartesian-elimination.md) · [REQ-0189](REQ-0189-row-policy-display-scope.md)
