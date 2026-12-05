# REQ-0189 宽角色行级策略页查看范围 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0189 宽角色行级策略页查看范围 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan；[UAT RPDS Hive](../qa/uat/suites/row-policy-display-scope/runs/2026-12-05-cursor-rpds-hive.md)；[并行 S5 收口 Plan](../plans/lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md)；委托人 2026-12-05 批准推进该 Plan（§1 Finding 默认处置：F1 接受并外挂） |
| 适用范围 | 功能合同收口（S5）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0189-s5-closure-record.md |
| 稳定 ID | REQ-0189 |

## 收口判定

在现行 Spec 合同下，对照 strict UAT 跑次 `2026-12-05-cursor-rpds-hive`（本机 Docker；Hive 宽角色 200 表；真实前台 Chrome 1920×1080；镜像 `50d6901c…`／`gitSha=8214d4b9`）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | RPDS-01 | **PASS** | 宽角色切入行级策略 Tab 后主要内容即时可见；5s 观察窗模板批量／展示预览 POST＝0；无「读取模板中…」 |
| SC-02 | RPDS-02 | **PASS** | 搜索 `t_0200`：模板批量 1×／预览 1×；`requestedOnly=true`；响应 1 表且无 confirmation |
| SC-03 | RPDS-03 | **PASS** | 小角色：展示预览无 confirmation；`confirmationOnly` 预览 `affectedTables=20`；带行策略 PATCH 含 `rowPolicyConfirmation`；零行策略说明文字 PATCH 无该确认 |
| SC-04 | RPDS-04 | **PASS** | 宽角色连接 `uat_hive_rpds`／`engine=hive`／200 表；同 SC-01／02 |
| SC-05 | RPDS-05 | **PASS** | 目录绑定角色切入行级策略 Tab 后 5s 模板／预览 POST＝0；文案「启用目录绑定不支持行级策略」 |
| SC-06 | RPDS-06 | **PASS** | 已授权 MCP `lucy_query` 成交（附录耗时，不入性能基线） |

→ **功能合同收口（S5）**。收口 ≠ 可上线；发布取证另走 X_REL。

## 遗留（外挂，不阻塞本条）

- **F1**：产品设计上的 `hive-connections.yaml` 与角色 ACL（`loadEnabledTablesByConnection`←ktx）尚未打通；本跑用 ktx `driver: hive` 夹具完成 Hive 臂。若主张「仅 Hive 配置面即可挂宽角色」，须另开缺口／REQ，**不在本条出口**。

## 浏览器交互证据记号

- 路由：角色行级策略管理页（宽／小／目录绑定）
- 视口：1920×1080
- 依据：UAT `2026-12-05-cursor-rpds-hive` 真实前台 Chrome；本收口记录引用该跑次。
