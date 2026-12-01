# 错题：已知主路径回归被排进夜间高压，修复后第一笔授权写仍 503／500

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-01 |
| 标签 | `gate-gap` `ux-regression` `ops-delivery` `sev-high` |
| 环境 | 本机 Docker demo（WebUI `:55176`，2C/2Gi，target-3m 水位约 50 Agent／226 Role）；镜像 `gitSha` `63ed5f9…`；当日浏览器实操 |
| 相关 | [同日 lean／规模门禁](2026-12-01-lean-uat-missed-scale-process-stall.md) · [2026-11-26 大目录写窗](2026-11-26-large-catalog-role-write-blocks-display-reads.md) · [2026-11-23 名册 503](2026-11-23-roster-busy-and-mcp-latency.md) · REQ-0143（授权写活性，S1 未开发授权）· 当日会话：146／147／148 收口后日间未跑授权写探针 |
| 状态 | `open`（症状当日浏览器已复现；Day-0／长周期分层已写入 DEVELOPMENT，实现债仍 open） |

## 1. 症状与影响

- 治理方在角色详情为 `chatbi-analyst` 勾选新增表 `demo-mysql/dataforai/superstore_orders`，dryRun 预览 200；确认保存后 `PATCH /api/admin/roles/chatbi-analyst` 返回 **503** `PUBLISH_COORDINATOR_BUSY`（holder=`batch_import`），前台文案「有变更正在保存，请稍后重试」。
- 协调锁空窗后再确认：同路径 **500** `INTERNAL`／`Unexpected end of JSON input`（约 8.3s）；同期容器日志 `ktx mcp start … Killed`，随后 ktx 自愈 ready。健康检查仍可达。
- 影响面：授权写主路径第一次保存即可失败；与客户侧「加表／加 MCP 工具 → 503／超时」同族。MCP 工具授权同属 `role_policy_save`，争用／写路径不稳时同类失败。

## 2. 复现要点

1. 栈已 healthy 且带 target-3m 规模水位；浏览器登录本机 WebUI → `/admin/roles/chatbi-analyst` →「可访问的表」。
2. 勾选一张未授权表 →「保存权限配置」→ dryRun 确认对话框 →「确认保存」。
3. 同栈若另有 SPX／发布类 `batch_import` 占协调锁，确认写约 15s 后 503；锁释放后再写可撞上 MCP 被杀导致的 500。
4. 无需整晚 SPX／多小时 soak：单笔浏览器写即可证伪。

## 3. 根因

- **实现／运行时（当次）。** 发布协调器对重叠写零等待拒绝；规模栈上授权写成本高，与并发 `batch_import` 争锁；2Gi 水位下写路径可拖垮 `ktx mcp`（OOM 类 Killed），前端表现为 JSON 截断 500。
- **工程机制（本条主因）。** 日间把带宽交给 146／147／148 合同收口与「轻量核对」，把「角色加表／加工具是否仍 503」默认推迟到夜间高压清单。**把已知主路径回归的 day-0 探针误做成长周期稳定性实验。**
- **合同错位。** Spec／INDEX 绿的是当次 REQ 条目；错题本与客户已登记的授权写 503 没有强制成为「相关修复／demo 升级后的同日必跑探针」。REQ-0143 仍停在 S1，症状有立项、日间无强制执行口。

## 4. 为何漏检

- 验证分层用反：夜间大批量（数十分钟～小时级）被当成「发现 503 的地方」；日间缺少「规模水位保留、动作次数压到 5～10 分钟」的第一轮。
- 「环境已是 scale」≠「已知事故探针已跑」：水位在，固定动作（加 1 表／加 1 工具／同窗问数）未绑到修复完成出口。
- 日间栈上仍跑 SPX 占锁时，若不做干净窗下的浏览器保存，争用失败会被当成「夜间专属噪音」而不是 day-0 失败。
- 与 12-01 lean 放行错题同构：服务端「可重试忙」／健康 200 继续掩护用户主路径第一次就不可用。

## 5. 举一反三

1. **验证优先级：Day-0 第一梯队；长时间高频默认第二梯队。** 修复后先跑 day-0（规模水位可留，墙钟约 5～10 分钟）；3×10 分钟、1 小时 soak／全量 SPX 等不得抢先、不得代替第一轮。
2. **Day-0 按每个用例的核心逻辑做有针对性快验，且高度还原案发现场**（入口、绑定形态、量级、资源档与事故／错题对齐）；禁止 lean／健康检查冒充规模现场。
3. 错题本／客户已登记的主路径症状（尤其授权写 503 族），任何相关修复或 demo 升级后：**当日真实浏览器一笔加表或加工具**；失败即阻断，不进「留给夜间」。
4. 合同收口 ≠ 症状收口。INDEX／Spec 绿不能代替「已知回归探针 PASS」。
5. day-0 须在**干净写窗**（无并行 batch_import／长跑占锁）或显式记录争用；不得把「撞上自己的夜间脚本」当成唯一证据来源，也不得因此推迟探针。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 错题登记 | 完成 | 本条 |
| DEVELOPMENT：修复后 day-0（5～10 min）／长周期分层 | 完成 | 委托人授权；正文含「核心逻辑快验 + 高度还原案发现场」；见 DEVELOPMENT「修复后验证分层」 |
| 授权写 day-0 探针挂测试台或收口清单 | 未开 | 可挂 REQ-0143／既有 role-save／access-write 套件的短跑子集；登记 ≠ 开发授权 |
| 当次 503／500 根因修复 | 未授权 | 实现须另开／授权；本条只定流程债 |

## 7. 证据指针

- 浏览器：`PATCH /api/admin/roles/chatbi-analyst` → 503 `PUBLISH_COORDINATOR_BUSY`（holder `batch_import`）；再确认 → 500 `Unexpected end of JSON input`。
- 容器：`ktx mcp start … Killed`（entrypoint 日志）；随后 `/api/health` ktx `ready`。
- 流程上下文：当日 146／147／148 日间收尾将高压 seed／全量留给夜间；委托人要求不等夜间、浏览器实操后即复现。
