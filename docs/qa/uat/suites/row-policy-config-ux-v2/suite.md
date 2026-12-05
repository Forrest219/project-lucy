# UAT-SUITE-ROW-POLICY-CONFIG-UX-V2 — 行权限配置交互主路径升级

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ROW-POLICY-CONFIG-UX-V2` |
| 总账 | REQ-0193 |
| 合同版本 | Spec／Plan v0.2（S1 草案） |
| 关联 | [Spec](../../../../specs/lucy-20261205-row-policy-config-ux-v2-spec.md) · [Plan](../../../../plans/lucy-20261205-row-policy-config-ux-v2-plan.md) · [正文](../../../../backlog/entries/REQ-0193-row-policy-config-ux-v2.md) |
| 环境 | 本机 Docker demo lean；真实前台 Chrome 1920×1080（浏览器耗时与 API 耗时分列，元素核对证据落 `docs/reviews/`）；含未授权已启用表、已有全行角色 Agent、多角色授权表与 `catalog_bound` 角色夹具；真实纯 MCP 问数 |
| 结果 | **NOT RUN**（S1｜v0.2 草案；终稿未确权；未获开发授权。套件已登记，尚未执行。登记≠执行。≠ 功能合同收口；≠ 可上线） |

## 必做用例

| 用例 | Spec | 判据 |
|---|---|---|
| RPUX-R0 | 前置 | 记录镜像身份、gitSha、环境档位、测试 Agent、未授权已启用表与多角色表夹具状态 |
| RPUX-01 | SC-01 | 向导 Step 2 无 prefill 时可通过已启用表目录级联下拉选择连接／Schema／表（含尚未被任何角色授予的启用表）并支持搜索；有 prefill 时正确回填且可改选 |
| RPUX-02 | SC-02 | 向导 Step 3 列出目标表物理字段且无硬编码 `"region"`；字段加载失败或 0 物理列时阻断预览并展示明确错误 |
| RPUX-03 | SC-03 | `value-candidates` 受支持表非阻塞返回 ≤200 个候选值（达上限展示截断提示）；不支持引擎／超时／失败时诚实降级「候选暂不可用，请手填」且手填可落库 |
| RPUX-04 | SC-04 | 已有角色 Agent 走 `append_role` 保留原角色并展示通俗并集风险提示；`replace_roles` 须显式勾选确认才替换；确认步改 `roleId` 须重新预览后方可提交 |
| RPUX-05 | SC-05 | 行权限视图基于 `scopedRoleCount` 展示混合授予消歧文案；单表详情点击角色「编辑此表行权限」直达 `/admin/roles/:roleId?tab=rowPolicy&...` 并自动打开对应表抽屉（含大表折叠与 `catalog_bound`/未授权表非阻塞提示） |
| RPUX-06 | SC-06 | 角色行级策略面板勾选多表批量套用模板：可绑定表更新草稿模板（覆盖旧模板且保留内联、不直接写盘），不可绑定表跳过并明示原因 |
| RPUX-07 | SC-07 | 模板页详情区直接点击「编辑选中模板」进入编辑态；按钮对齐 `pl-btn` 规范；两步预演与正式保存／删除合同不变 |
| RPUX-08 | SC-08 | 配置前后各执行一次受限与全行 Agent 的纯 MCP 问数，行过滤生效且合法路径成交 |

## 跑次

尚无。
