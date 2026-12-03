# 访问治理：Agent／Role 治理分组目录 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 访问治理：Agent／Role 治理分组目录 Plan |
| 文档类型 | Plan |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-03 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261203-governance-group-directory-spec.md) v0.1-draft；REQ-0171；委托人确认方案 A 且暂不开发 |
| 适用范围 | S1 登记配套草案。本轮**仅文档**；不实施 |
| 输出位置 | docs/plans/lucy-20261203-governance-group-directory-plan.md |
| 稳定 ID | REQ-0171 |
| 状态 | S1｜v0.1-draft 草案。已入池并与 Spec 同码。待终稿确权与开发授权。委托人 2026-12-03 明示暂不开发 |
| 授权边界 | 入池与起草 ≠ 终稿确权 ≠ 开发授权。缺闸门禁止改 access 模型、Admin API、Agent／Role 名单页、ACL／proxy |
| 验收 | Spec SC-01–SC-07；元素 E1–E36。测试台 not_registered |

## 目标

- 为治理方在 Agent／Role 名单提供共享「治理分组」树，支持百级以上对象的浏览与归类。
- 分组只影响 WebUI 导航与筛选；ACL／MCP 行为不变。
- 保持 REQ-0145 名单第一页合同与主路径搜索／直达详情。

## 开工前置

- Spec 终稿确权（关闭开放项：删除语义、批量改挂是否入出口、字段命名）。
- 术语标准写入「治理分组／未分组」。
- 委托人另发开发授权。
- 测试台挂 UAT 套件并勾连 REQ-0171（主张 PASS 前须有跑次）。

## 实施顺序（仅授权后；本轮不执行）

1. 扩展 `access-config` 类型与读写校验：`governance_groups`、对象 `governance_group_id`；保证 ACL 编译忽略。
2. Admin API：分组 CRUD；名单查询参数与先滤后切；并发门禁沿用 RACS。
3. WebUI：`AgentList`／`RoleList` 页内树与筛选；详情归属编辑；空态与错误文案。
4. 单测／契约测：深度、成环、忽略字段、分页合取。
5. 规模档浏览器 UAT（SC-01–SC-06）＋纯 MCP 对照（SC-05／SC-07）。

## 验收

环境为本机 Docker Compose／demo；SC-06 必须规模档。前台浏览器固定 `1920×1080`，浏览器与 API 耗时分列。

| 验收面 | 夹具和操作 | 证据 |
|---|---|---|
| 空字典与主路径 | lean 或清空分组字段；打开两名单；搜索与翻页 | SC-01；E1／E2／E10／E11 |
| 树深度与拒绝 | 创建三级；尝试第四级与成环 | SC-02 |
| 挂载与筛选 | 规模档或夹具挂 Agent／正式 Role；按节点含子孙筛选 | SC-03；E6／E15 |
| 搜索合取 | 后页对象＋分组筛选后 search 命中并进详情 | SC-04；E5／E14 |
| ACL 不变 | 有分组元数据 vs 剥离后同 Token MCP／查询对照 | SC-05／SC-07 |
| 规模第一页 | `uat:scale-baseline` 退出 0；分组筛选下名单第一页 | SC-06 |
| 详情改挂 | Agent／正式 Role 详情改挂读回；参考模板不可挂 | E19–E36 |

## 完成定义

- Spec 终稿确权且开放项关闭；术语标准已落词。
- 开发授权已另发；实现与 Spec 字段／忽略 ACL 约定一致。
- E1–E36 前台浏览器证据齐全；SC-01–SC-07 逐项有可核验证据；测试台有跑次且未把 lean 冒充 SC-06。
- **本轮文档落盘不等于完成定义满足**；完成定义仅在授权后的实现与验收阶段适用。

## 风险

| 风险 | 缓解 |
|---|---|
| 分组筛选误做成页内过滤 | 合同强制服务端合取后切页；UAT 用后页对象证明 |
| 字段泄漏进 ACL | SC-05 对照；proxy 单测断言忽略 |
| 与「组织／目录」术语混淆 | 落术语标准；UI 禁用组织／部门主标签 |

回滚：移除 UI 与 API 表面后，保留或剥离 YAML 字段均可；剥离后须满足 SC-05。

## 非本 Plan

- 不实施 B／C（权限继承、IdP 同步）。
- 不改导航 IA 事实表。
- 不排入本分支开发直至授权。

## 浏览器验证

- 路由：/admin/agents、/admin/roles、/admin/agents/:userId、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36
- 证据：未执行
