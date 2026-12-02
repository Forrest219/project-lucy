# 角色选择器须翻页拉齐正式 Role

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色选择器须翻页拉齐正式 Role |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 2026-12-02 规模档复现：`cscec8_jinan`／`cscec8_decor` 假「当前绑定（已失效）」；REQ-0145 名单分页；`AgentRoleField` unbound 判定；运行时探针 `page={1,50,210}`、角色在 page 5、`invalid:false` |
| 适用范围 | 功能合同（事故修复）。允许按本文件改选择器拉数。不代表可上线 |
| 输出位置 | docs/specs/lucy-20261202-admin-role-picker-paginate-all-spec.md |
| 稳定 ID | REQ-0163 |
| 台账号 | 无 |
| 阶段 | S3 |
| 状态 | **S3｜v1.0；委托人 2026-12-02「修正」＝终稿口径确认＋本条开发授权；实现中**。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 授权范围：选择器侧按 `page.total` 翻页拉齐正式 Role（或共享 helper），及相关单测／Day-0 验证。不授权改五个治理名单默认第一页契约、不授权新 API `pageSize`、不授权出包／上线 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-12-02 定稿实施基线：冻结选择器须翻页拉全；与 REQ-0145 名单页解耦 |

## 闭口层级

- 层级：功能合同（事故修复）
- 本条承诺：Agent 详情／新建、以及 Wiki／Skill／Object ACL 等**分配正式 Role** 的选择器，在正式 Role 总数 > 50 时仍能看到并正确识别已绑定的健康 Role；不得因只读到第 1 页而显示「当前绑定（已失效）」。
- 本条出口：SC-01–SC-04 有自动化或 Day-0 浏览器证据且判定通过。
- 不在本条出口：名单页仍一次画全集；服务端新增 picker 专用路由；可上线。
- 上线关系：本条收口不表示可上线

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 不操作选择器 | 无问数路径变化 | ＝ | SC-04 | — |
| P2 治理方 | 规模档下健康绑定被标「已失效」，易误删／无法保存 | 选择器含全部正式 Role；真失效仍标失效 | ↑ | SC-01–SC-03 | 真缺失／invalid 仍「已失效／待修复」 |
| P3 运维方 | 同 P2 | 同 P2 | ↑ | SC-01 | — |
| P4 管理层 | 无 | 无 | ＝ | 非目标 | — |

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 选择器须多请求翻页拉齐 | 治理方继续在 Agent／Wiki／Skill 选择器勾选已有正式 Role；名单页仍可只看 50 行＋搜索翻页 |
| 「已失效」仅表示不在正式全集或不健康 | 真删除的 Role 仍显示「当前绑定（已失效）」并可取消后另选 |

## 与既有 Spec 的关系

| 文档 | 关系 |
|---|---|
| [REQ-0145](lucy-20261201-admin-list-first-page-spec.md) | **不修改**五个名单默认第一页 50 行；本条只修选择器消费方 |
| [webui/docs/168-agent-role-set-admin-spec.md](../../webui/docs/168-agent-role-set-admin-spec.md) | 「当前绑定（已失效）」语义收窄为：不在正式 Role **全集**（或 invalid），而非「不在第一页」 |

## Terminology Compliance

Follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None.

Forbidden: 把分页截断说成「角色已删除」；用户文案禁用内部 `page`／`pageSize`。

Role id、Agent id 使用 `notranslate`／`translate="no"`。

## 冻结决策

| ID | 决策 |
|---|---|
| D1 | 修复落点＝客户端（或共享 helper）按 `data.page.total` 以 `page=1..ceil(total/50)` 迭代，直到累计行数达 total |
| D2 | 不新增可调 pageSize；不改名单 API |
| D3 | 无 `page` 元数据的旧响应视为单页已完整（兼容既有单测夹具） |
| D4 | 「已失效」仅当绑定 id 不在拉齐后的正式列表，或列表项 `invalid:true` |

## 验收

| ID | 标准 |
|---|---|
| SC-01 | 规模档（正式 Role > 50）下，绑定落在第 2+ 页的健康 Role 在 Agent 详情**不**显示「当前绑定（已失效）」 |
| SC-02 | 同绑定的另一 Agent（如 `cscec8_decor`）同样不假失效 |
| SC-03 | 故意绑定不存在的 Role id 时，仍显示「当前绑定（已失效）」且不可保存该选中态 |
| SC-04 | `/admin/roles` 名单默认仍只返回／绘制第一页 50 行（REQ-0145 不回归） |

## 非目标

- 服务端 `GET /api/admin/roles?all=1` 或提高 pageSize
- 改变 Role 列表页 UX／排序
- 清理规模档 UAT 夹具 Role
