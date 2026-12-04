# REQ-0170 W-C 实施记录（非 UAT 跑次）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-04 |
| 波次 | W-C |
| 性质 | **实施进度笔记**；**不是**测试台 UAT 跑次；**不得**据此写 UAT PASS 或 Spec 收口 |
| 候选 | 工作区 `lucy-v0.40` 未提交实现（本笔记落笔时） |
| 开发授权 | [2026-12-04-req0170-development-authorization.md](../../../../reviews/2026-12-04-req0170-development-authorization.md) |

## SC 子项（实施面自检；浏览器／Docker UAT 仍 NOT RUN）

| SC | 首次波次 | 实施面 | 浏览器／UAT |
|---|---|---|---|
| SC-08 | W-C | 模板／demo 种子／手册／Agent 绑定区对外主称「全启用表」；Platform Explorer／平台探索为兼容旧称；机器 ID `lucy_admin` 保留，不升站点 Admin | AOC-07 NOT RUN |
| SC-09 | W-C | `lucy_ops_reader`／`lucy_config` 模板说明标明授权角色／配置助手能力包，非第四站点角色 | AOC-07 NOT RUN |
| SC-10 | W-C | `normalizeWebuiAdminRole`＋`siteRoleFromWebuiAdminRole`；create／patch 伪造枚举 → `ADMIN_ROLE_INVALID` 失败关闭，不回退 Ops；YAML 未知／缺失仍使 auth unavailable | AOC-08 SC-10 子项 NOT RUN |
| SC-18a | 复核 | API `owner`／`operator` 枚举未改；显示名仍只映射 Admin／Ops | AOC-08 18a 复核 NOT RUN |
| SC-18b | W-C | required 账户页披露双站点角色路径（Admin／Ops）；不为 Explorer／全启用表／配置助手新增登录枚举 | AOC-13 NOT RUN |
| SC-18c | W-C | open 账户页／手册明示「不提供账户隔离」，不能借 open 宣称权限门禁通过 | AOC-13 NOT RUN |

## 已有 vs 本波新增

- **已有（W-A／W-B）**：术语 §4.17、账户／向导文案、宽包／写权运行时门禁、`normalizeWebuiAdminRole` 读盘失败关闭。
- **本波新增**：模板／种子主称切换；工具包非第四档说明；create／patch 枚举失败关闭；required／open 诚实边界文案；`siteRoleFromWebuiAdminRole`；focused W-C 测试。

## 门禁（开发验证，非 UAT）

- Focused vitest：`req0170-wc-primary-names`＋`webui-admin-auth`＋`admin-accounts`＋`agent-list`＋`agent-detail` → **129 passed**
- 连带：`ensure-system-formal-roles`／`ops-evidence-role-template` → 17 passed；`customer-default-system-roles-contract` → 4 passed（顺手补回术语「客户种子／ensure…／缺失时缺则创建见」合同句，避免既有契约测红）
- `cd webui && npm run lint:terminology` → passed（1323 files）
- Grep 复核：API role 枚举仍为 `owner`／`operator`；新增稳定码仅 `ADMIN_ROLE_INVALID`（伪造枚举拒绝，未改既有码）

## BLOCKED／未做（诚实）

- Docker lean demo 与真实前台 Chrome 1920×1080 UAT：**NOT RUN**
- W-B MIP 两组（SC-16／AOC-12）：**仍属 UAT**，本波**不**伪造 MIP PASS
- LCR-07C 与 AOC-06／18 同候选独立证据：沿用 W-B 笔记，**仍 BLOCKED／NOT RUN**
- 存量客户已落盘 formal Role 的 `description`：**不**由 ensure 静默改写（仅新模板／demo 种子／缺则创建走新主称）
- 导航 `navigation.ts`：**未改**
- 整套 AOC／功能合同收口：**未主张**
