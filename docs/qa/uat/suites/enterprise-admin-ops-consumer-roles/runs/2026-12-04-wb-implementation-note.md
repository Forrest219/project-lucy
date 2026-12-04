# REQ-0170 W-B 实施记录（非 UAT 跑次）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-04 |
| 波次 | W-B |
| 性质 | **实施进度笔记**；**不是**测试台 UAT 跑次；**不得**据此写 UAT PASS |
| 候选 | 工作区 `lucy-v0.40` 未提交实现（本笔记落笔时） |
| 开发授权 | [2026-12-04-req0170-development-authorization.md](../../../../reviews/2026-12-04-req0170-development-authorization.md) |

## SC 子项（实施面自检；浏览器／Docker UAT 仍 NOT RUN）

| SC | 首次波次 | 实施面 | 浏览器／UAT |
|---|---|---|---|
| SC-05 | W-B | `parseAccessConfigText`／load 拒读 `admin_principal_id`，报路径；无静默映射 | AOC-04 NOT RUN |
| SC-06／15 | W-B | 全启用表／等价宽包 Owner 门禁（角色创建／复制／变更；Agent 绑定／仅宽包启停删；Token 签发／续期／吊销）；Ops dryRun 可预览角色／绑定 | AOC-05 NOT RUN |
| SC-20／21 | W-B | 统一首次写权谓词改用 `hasEffectiveControlPlaneWriteGrant`（含概念写）；扩权不重复吊销；WAL 与 HTTP 对齐 | AOC-17／18 NOT RUN；**LCR-07C 仍 NOT RUN／BLOCKED** |
| SC-13 | W-B | capability 元组并集沿用 AC-P0；过渡期不因 data+ops 同在拒绝；高危发权挂宽包／ops Owner 校验 | AOC-10 NOT RUN |
| SC-04／07／12／14／17 | W-B | 复用 REQ-0161 §5.2 共同提交／吊销围栏；单钥路径未加互斥；Token 生命周期 Owner 扩到统一写权 | AOC-03／06／09／11／16 NOT RUN；AOC-06 依赖 LCR **BLOCKED** |
| SC-19／AOC-14／15 | 远期 | **本波未做**互斥拆分迁移 | — |

## 门禁（开发验证，非 UAT）

- `npx vitest run server/__tests__/req0170-wb-runtime-gates.test.ts server/__tests__/req0161-first-grant.test.ts server/access-store/wal-joint-rows.test.ts` → 43 passed
- Grep：`admin_principal_id` 仅拒读实现／测试；`owner`／`operator` API 枚举未改

## 复核修复（Critical；非 UAT）

- WAL Token 快照 `holdsAllEnabledWide` 改为必填 boolean；路由侧缺失／非 boolean → **503 fail-closed**（禁止 `Boolean(undefined)→false` 放行 Ops 签发／续期／吊销）
- Token WAL `readSnapshot`：业务连接发现失败 → snapshot `null`（不得静默 `businessIds=[]` 放松等价宽包）
- `wal-joint-rows` 仍只封存**结构**宽包；等价宽包靠 HTTP／快照全量判定 + 上述 fail-closed；模块头已注明，避免结构-only 被当成可绕过 Owner 的缺口
- 回归：`admin-tokens-wal-port`（Ops+wide → OWNER_REQUIRED；缺字段 → 503）、`req0170-wb-runtime-gates`（空连接集危害／发现失败 `ok:false`／结构 vs 等价）

## BLOCKED／未做

- Docker lean demo 与真实前台 Chrome 1920×1080 UAT：**NOT RUN**
- LCR-07C 与 AOC-06／18 同候选独立证据：**仍 BLOCKED／NOT RUN**（不得发明 PASS）
- W-C：`lucy_admin` 对外主称「全启用表」、required／open 边界
- 手工拼出的「非 catalog_bound 但表选择器盖全启用表」等价宽包：仅在提供业务连接集时识别 catalog_bound 全覆盖；无连接上下文时只认 `lucy_admin`／`catalog_bound+*`
