# Role 行权限 WebUI 保存不得放大谓词

| 元数据 | 内容 |
|---|---|
| 文档名称 | Role 行权限 WebUI 保存不得放大谓词 |
| 文档类型 | Spec |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 本机复现：`/admin/roles/uat_role_wide_3k?tab=tables` 勾选 `lucy-ops` 后保存 → `final_rows_limit_exceeded`；根因定位 `groupTableGrants` 按表展开谓词 + `serializeDraft` 去 `sourceName` 不去重；对照 Spec 100 §6、`rolePermissionDraft.ts`、`RoleDetail.tsx`；错题本 [2026-12-02-role-row-policy-webui-save-predicate-multiply.md](../lessons/2026-12-02-role-row-policy-webui-save-predicate-multiply.md)；委托人明示「记录本案，起草 Spec 入需求池，本次分支不解决」 |
| 适用范围 | 功能合同草稿。**本分支暂不开发**。入池与开立 Spec ≠ 终稿确权 ≠ 开发授权。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md |
| 稳定 ID | REQ-0157 |
| 台账号 | 无 |
| 阶段 | S1 |
| 状态 | S1｜v0.1 草稿。委托人确认入池并暂缓本分支开发；未终稿确权，未获开发授权。修前基线 FAIL（[rpws-r1](../qa/uat/suites/role-row-policy-webui-save-roundtrip/runs/2026-12-02-cursor-rpws-r1.md)）。 |
| 授权边界 | **禁止**在本分支／未获开发授权前改运行代码（`rolePermissionDraft`、`RoleDetail` 序列化、ACL 编译上限、种子夹具）。重启开发须重新终稿确权并另发开发授权 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-02 初稿。冻结「WebUI 写回不得把共享行策略谓词按表数放大」；登记触发条件、成功标准与本分支不开发。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：Role 经 WebUI 保存后，同行策略组的 `row_policy.predicates` 叶子数与业务语义保持「共享谓词」量级，不得因表数 N 变成 O(N) 假超限；≥33 张表共用一条 scoped 策略时保存与行策略预览须成功（在真未超 Spec 100 上限的前提下）。
- 本条出口：SC-01–SC-06 在获开发授权后有自动化／UAT 跑次且判定通过。
- 不在本条出口：放宽 Spec 100 真超限；连接混用（REQ-0152）；大目录 DOM 性能（REQ-0131）；本分支实现；可上线。
- 上线关系：本条收口不表示可上线

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不直接编辑 Role | 授权保存恢复后行策略不被写坏，问数 ACL 稳定 | ＝／弱 ↑ | SC-03、SC-05 | 编译仍 fail-closed；不得静默丢行策略 |
| P2 治理方 | 宽 scoped Role 在 WebUI 无法保存；误以为 lucy-ops／表太多 | 可在 WebUI 正常保存共享行策略 Role | ↑ | SC-01–SC-04、SC-06 | 真超限仍明示 `final_rows_limit_exceeded`，文案可区分写回错误（可选） |
| P3 运维方 | 只能手改 YAML 绕过 | 正式入口恢复为 WebUI | ↑ | SC-01、第一性原理 | 磁盘 YAML 直写路径语义不变 |
| P4 管理层 | 无直接操作 | 无新增管理口径 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 保存必须保持共享谓词语义，禁止 O(表×谓词) 写回 | 治理方继续用 Role 详情保存；不得要求改 YAML |
| 真超限仍 fail-closed（Spec 100） | 减少 OR 臂／谓词或拆 Role；错误码可保留 `final_rows_limit_exceeded` |

## 与既有 Spec 的关系

| 文档 | 关系 |
|---|---|
| Spec 100（`webui/docs/100-access-control-p15-agent-constraints-spec.md`）§6 | **不修改**硬上限；本条修的是 WebUI 写回畸变，不是放宽上限 |
| Spec 99／行权限管理相关 | 保留「多 names、共享 predicates」磁盘合法形态；本条保证 WebUI round-trip 不破坏该形态 |
| REQ-0129／REQ-0130 行权限 UX | 不改向导／模板产品面；本条只修保存序列化正确性 |
| REQ-0152 连接混用 | 正交；本条不依赖对象形 connections |

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None.

Forbidden:

- 把本事故写成「表太多不能配」或「须改 YAML」。
- 用户主文把写回 bug 说成「权限扩大被拒绝」而不提行策略。

`Role`、`row_access`、`row_policy`、`final_rows_limit_exceeded`、连接 id／表名保留 `notranslate`／`translate="no"`。

## 冻结决策

| ID | 决策 |
|---|---|
| D1 | **触发条件**＝同一 `connection`+`schema`+相同行策略键下，scoped 表数 N≥33，经 WebUI（或等价序列化）保存／预览；与是否勾选 `lucy-ops`、总表是否 2000、是否 `lucy_admin` **无关** |
| D2 | **写回不变量**：保存后 `tableSelectors` 中该组的 `predicates.length`（剥 `sourceName` 后去重）须等于业务谓词条数，不得 ≈N |
| D3 | **修复落点**优先前端序列化（`groupTableGrants`／`serializeDraft` 或等价单写出口）；服务端可加防御性去重，但不得只靠放宽上限 |
| D4 | **真超限仍拒绝**；禁止截断 arms／抽样 predicates 后放行 |
| D5 | **本分支暂不开发**；下次列车／另发开发授权后再实现 |

## 1. 问题

磁盘合法配置：

```yaml
names: [t_00001, …, t_00200]   # N=200
row_access: scoped
row_policy:
  predicates:
    - field: c0
      op: eq
      value: 1                 # 1 条
```

WebUI 保存后变成约 N 条无 `sourceName` 的重复谓词 → 编译单臂叶子 ≈N → N>32 → `final_rows_limit_exceeded`。WebUI 作为正式配置面不可用。

## 2. 目标与非目标

### 2.1 目标

1. Round-trip 后共享 scoped 选择器谓词条数稳定为业务谓词数。
2. `uat_role_wide_3k` 类夹具（或等价 ≥33 表共享 1 谓词）经 Role 详情保存成功（其它校验通过时）。
3. 回归测试锁定「N 表 × 1 谓词」不被放大。
4. 文档／错误归因区分写回 bug 与真超限。

### 2.2 非目标

- 本分支改代码或客户包 hotfix。
- 放宽 Spec 100 常数。
- 解决宽 Role「失效授权 2300」目录水位漂移（可另案）。
- 导航／行权限向导改版。

## 3. 成功标准（草案）

| ID | 标准 |
|---|---|
| SC-01 | 给定 N≥33 表、共享 1 条 eq 谓词的 Role，WebUI dryRun／保存返回成功（无其它独立校验失败时），不得 `final_rows_limit_exceeded` |
| SC-02 | 保存后 YAML／读回：该选择器 `predicates` 去重后长度为 1（或等于原业务谓词数），不得为 N |
| SC-03 | 编译后每源 FinalRows 单臂叶子数 = 业务谓词数（无 Agent constraints 时） |
| SC-04 | 仅全部行、2000 表勾选：行为与修前一致，不引入新失败码 |
| SC-05 | 故意构造 >32 条**互异**真谓词或 >16 OR 臂：仍 `final_rows_limit_exceeded` |
| SC-06 | 自动化：`serializeDraft`／`buildTableAllow` 单测覆盖 N=33 与 N=200；可选浏览器烟测宽 scoped 保存 |

## 核心流程（伪代码）

以下只表达 SC-01–SC-05 的写回约束，具体实现留待开发授权。

```text
对每个角色草稿表选择器：
  保留表名集合和已有行策略分组
  将同组表分支的共享谓词归并为组级业务谓词
  仅归并完整字段、操作符和值等价的谓词
  保留不同作用域和不同 OR 臂的边界
以同一份候选配置执行预览与保存：
  按既有编译上限拒绝真正的超限
  保存后读回并确认业务谓词数与每源编译语义均保持一致
```

## 4. 建议实现方向（非授权）

1. `groupTableGrants` 写 YAML 时不要按 `names` flatMap 复制谓词；或  
2. `serializeDraft` 在剥离 `sourceName` 后按 `(field,op,value/values)` 去重；或  
3. 抽「唯一写出口」同时满足草稿 UI 与磁盘形状。

任选须通过 SC-01–SC-06；推荐 1 或 3，避免依赖隐式去重掩盖其它放大路径。

## 5. 测试台

- [UAT-SUITE-ROLE-ROW-POLICY-WEBUI-SAVE](../qa/uat/suites/role-row-policy-webui-save-roundtrip/suite.md) 已登记修前基线，[rpws-r1](../qa/uat/suites/role-row-policy-webui-save-roundtrip/runs/2026-12-02-cursor-rpws-r1.md) 复现 `final_rows_limit_exceeded`。
- 获开发授权并修复后，通过正式 Role 保存入口执行套件，分别记录前台浏览器与 API 计时。

## 6. 开放问题

| ID | 问题 | 默认倾向 |
|---|---|---|
| OQ-1 | 用户可见文案是否区分「写回放大」与「真超限」 | 实现期可选；不挡 SC-01 |
| OQ-2 | 服务端是否防御性去重 | 可作为 defense-in-depth，主修仍在写出口 |
