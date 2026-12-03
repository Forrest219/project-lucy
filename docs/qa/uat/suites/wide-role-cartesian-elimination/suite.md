# UAT-SUITE-WIDE-ROLE-CARTESIAN 宽角色行策略去笛卡尔积与治理全链路乘法放大消除

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-WIDE-ROLE-CARTESIAN` |
| 总账 | REQ-0172（承接 REQ-0157、补充 REQ-0171 `T01B`） |
| 合同 | [Spec](../../../../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) · [Plan](../../../../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md) |
| 合同版本 | v1.0 |
| 用例明细 | [cases.md](cases.md) |
| 夹具基线 | [fixtures.md](fixtures.md) |
| 判定 | [测试台](../../INDEX.md) |

## 环境门槛

- 本机隔离 Docker `target-3m`（`2C/4Gi`），须满足 [规模基线](../../scale-baseline.md) §1.3，并包含宽角色 `uat_role_wide_3k`（至少 200 张表共享同一条行策略谓词，且被 ≥ 20 个 Agent 引用）。
- 真实前台 Chrome `1920×1080`，浏览器里程碑耗时与接口耗时分列记录；`lean` 或共享表数 `< 33` 的小夹具一律记 `BLOCKED`，不得主张 PASS。
- 跑次须记录 `gitSha`、`gitDirty`、镜像摘要与改前／改后同负载对照数据。
- 每个有延迟硬门的条件至少 40 个有效样本，冷暖、快确认与严格复算分别统计。单题／单次冒烟只能作为分项证据。真实 MCP 回归关联 [MCP 问询性能套件](../mcp-inquiry-performance/suite.md) 与 [REQ-0171](../control-data-plane-decoupling/suite.md)。

## 必做用例

| 用例 | 合同 | 取证要点 |
|---|---|---|
| WRC-R0 | 基线预检 | `target-3m` 水位校验退出 0；确认 `uat_role_wide_3k` 存在 ≥200 张同组共享行策略表与 ≥20 个可达 Agent |
| WRC-01 | SC-01 / SC-02 | 前台 Chrome 编辑并保存 `uat_role_wide_3k`：抓包核验请求体组内 `predicates.length === 1`（无 `N×P` 复制、无伪 `sourceName`），预览与 `PATCH` 均 200，刷新后二次保存幂等 |
| WRC-02 | SC-01 / SC-02 | 200 表的 1／5 条谓词与绑定分桶计数，32／33 条、精确重复规范落盘、`eq`／单值 `in` 分开、模板与内联真实超限和诊断计数 |
| WRC-03 | SC-03 / SC-04 | 200 表 × 20 Agent，暖预览 P95 ≤ 1.5 秒；整段锁内快路径 P95 ≤ 100 ms。核验四入口及向导、旧确认回退、凭据生命周期、RACS 已记录操作重放、外部改盘和能力漂移 |
| WRC-04 | SC-05 | 200 表批量暖态 P95 ≤ 500 ms、每请求构建一次读模型、每规范来源加载一次；核对响应及逐键失败 |
| WRC-05 | SC-06 | 500 Agent 共享宽角色，成员集合与角色组合并集各构建一次。精确重复项折叠后，与金样本的授权、计数、排序与失败状态等价 |
| WRC-06 | SC-07 | 访问关系图在 3,000 表 × 200 角色夹具下孤儿统计与图折叠耗时 `P95 ≤ 300ms`，节点与边统计与改前金样本 100% 等价 |
| WRC-07 | SC-08 | `/admin/agents/:userId` 多表共享个人行限制编辑保存（`CTRL-01` 回归）保持线性无复制；同窗已授权 MCP 问数返回正确受限行 |
