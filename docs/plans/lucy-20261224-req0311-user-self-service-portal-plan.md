# REQ-0311：面向普通用户的自助工作台（User Portal）实施计划

| 字段 | 值 |
| --- | --- |
| 文档类型 | 实施计划 Plan |
| 稳定 ID | `REQ-0311` |
| 版本 | `v0.2` |
| 阶段 | S4.2 |
| 状态 | S4.2｜终稿已确权，开发授权已获得。2026-12-24 隔离 Docker lean UAT **FAIL**（[跑次](../qa/uat/suites/user-self-service-portal/runs/2026-12-24-cursor-req0311-lean-docker/report.md)）：USP-01／USP-15 失败，其余未全量或 BLOCKED；UAT-MIP NOT RUN。≠ 功能合同收口；≠ 可上线 |
| 架构对齐 | AUTH-01 · AUTH-03 · AUTH-07 · AUTH-08 · 治理面 §2 |
| 目标版本 | `v0.46.0` |
| 授权边界 | 2026-12-24 开发授权已获得。按 Wave 1–4 实施运行代码、配置与已确认导航；合并、发版与上线另行确认 |
| 验收 | 完成 4 个实施波次、单测/集成测试、`UAT-SUITE-USER-SELF-SERVICE-PORTAL` 全量通过及 1440×900 浏览器逐项核验后，方可申请收口 |
| 关联 Spec | [`lucy-20261224-req0311-user-self-service-portal-spec.md`](../specs/lucy-20261224-req0311-user-self-service-portal-spec.md) |
| 关联 UAT | [`UAT-SUITE-USER-SELF-SERVICE-PORTAL`](../qa/uat/suites/user-self-service-portal/suite.md) |
| 确权依据 | 2026-12-24 · [S2 终稿确权与导航独立确认记录](../reviews/2026-12-24-req0311-s2-final-review.md) |
| 最后更新 | 2026-12-24 |
| 独立审阅 | [S1 v0.1 审阅记录](../reviews/2026-12-24-req0311-s1-review.md) · [v0.2 复审](../reviews/2026-12-24-req0311-s1-v02-review.md) |

> **[2026-12-28 投入决定](../backlog/entries/REQ-0311-user-self-service-portal.md#来源与背景)**　优先核实约定的 Owner 入口，按 USP-01／15 在同一候选对账。保留 OIDC、权限、故障恢复及其余必测，禁止据三个探测地址推导新入口。 [验证步骤](../qa/uat/suites/user-self-service-portal/cases.md#验证边界)

## 1. 目标

为 v0.46.0 交付独立门户和 Owner 绑定管理。以 Spec §3–5 为身份、状态、API 和 IA 的唯一合同。全程保留原管理员及无门户身份的纯 MCP 路径。

## 2. 开工前置

- 2026-12-24 已完成 S2 终稿确权，冻结 v0.2 全部设计取舍。委托人已独立确认 Spec §5 的四入口、帮助复用及数据权限和工具权限两个 Tab。
- 2026-12-24 委托人已授予 S3 开发授权。分支 `cursor/req0311-user-portal-s3-f7d4`，开工基线 `origin/main` `5008bb58`，随后合入 `cef9262a` 与 `70c4ddc1`。
- 从最新 origin/main 建单任务短分支，PR 回 main。核对权限 v1.0、治理面 v1.1、MCP v0.10-draft 及 ADR、ADJ 漂移。先验证原管理员、OIDC、既有纯 MCP 和治理门禁。
- Docker lean 复用隔离 named volume，小批量新建专用数据。mip linked，按[性能套件](../qa/uat/suites/mcp-inquiry-performance/suite.md)另核权限路径所需基线，开工及合入前复核，不把门户夹具当性能基线。

## 3. 分波次实施方案

### Wave 1 身份与绑定（B1、B4）

在 auth/account-state、guard、routes、oidc-routes 接入独立门户主体，保留 admins-store 的控制台枚举和恢复条件。治理 WAL 增加账号、会话版本、Agent 实例、绑定批次及唯一约束。管理账号写锁覆盖两类账号，禁止跨域重名和重复 OIDC。按方法遍历路由，测试四种模式、未绑定、旧会话、最后 Owner 和并发唯一性。门户对外写入口保持关闭，直到 Wave 2 完成。

### Wave 2 凭证、权限与日志（B1–B5）

1. 在 admin/tokens、runtime/split-wal-write-runtime、access-store/wal-joint-rows 和授权变更入口实现提交时复核、额度与归属、关闭批次、审计发件箱及恢复。角色、目录和导入均核受影响集合。保留首次写权转换、Owner 门禁与发送屏障。覆盖 USP-05、06、12、13、15、16 的故障与并发断言。
2. 在代理身份匹配与审计写入间传递不透明 token_id。存量日志不猜测归属。迁移前备份，验证新字段为空时旧客户端可用、重启后撤销仍在、未关闭批次不能回退。核对审计延迟和重复投递。
3. 实现 /api/me/* 五类接口，使用已发布读模型与递归白名单。验证权限未知、发布中、日志结果映射、分页、配置无缓存和旧会话在响应前失效。通过后才开放门户联调。

### Wave 3 门户和账号管理

按已确认的 Spec §5 清单，在实施时同批更新 06-navigation-ia.md、术语表、App.tsx、navigation.ts、pages/me 与 pages/admin/AdminAccounts.tsx。按 E1–E45 实现角色分流、来源范围、禁用自撤、解绑影响确认和一次性复制下载。专业术语、对象名加翻译防御。真实前台验证，不用角色切换后门。运行组件测试及 npm run lint:design-system。

### Wave 4 UAT 与复核

执行 USP-R0 和 USP-01–USP-17。按用例重置，关联 UAT-MIP 真实跑次并保留纯 MCP 对照。逐项回填 Q1–Q6、计时与脱敏证据。按实际结果更新三台账，区分功能合同、UAT 和上线判定。

## 4. 验收

自动化测试覆盖路由表、事务、迁移、并发、失效、投影及前端交互。执行 npm run lint:spec-docs、npm run lint:inventory-stage、npm run lint:e2e-ledger、设计系统及导航门禁。真实前台 Chrome 1440×900 逐页记录导航至 primaryReady、交互完成与 API 耗时，失败样本单列。

## 5. 完成定义（DoD）

SC-01–16 全部有证据。套件全通过，受影响 MIP 场景已实测且通过，无未解决阻断。只证明本功能合同。

## 6. 风险与缓解

| 风险 | 验证与恢复 |
|---|---|
| 换绑泄露、旧会话重放 | USP-12、13 证明批次隔离及响应前复核，异常暂停该批次 |
| 高权变更遗漏、提交后故障 | USP-06、16 验证不发布危险代次，恢复未完成操作，Owner 核验撤销后再放行 |
| 读模型或日志泄露 | USP-07–09 递归检查白名单，证据不完整返回未知 |
| 迁移回退丢失吊销记录 | 停止新签发，Owner 关闭活动批次，核对撤销清单和审计后再回退，禁止直接恢复旧凭证快照 |
| 热路径回退 | USP-11、17 对照原客户端与门户身份，性能失败单列并阻断收口 |

## 浏览器验证

- 路由：/me、/me/tokens、/me/permissions、/me/audit、/admin/accounts
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36、E37、E38、E39、E40、E41、E42、E43、E44、E45
- 证据：未执行
