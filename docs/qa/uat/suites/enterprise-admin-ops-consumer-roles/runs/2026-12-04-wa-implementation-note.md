# REQ-0170 W-A 实施记录（非 UAT 跑次）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-04 |
| 波次 | W-A |
| 性质 | **实施进度笔记**；**不是**测试台 UAT 跑次；**不得**据此写 UAT PASS |
| 候选 | 工作区 `lucy-v0.40` 未提交实现（本笔记落笔时） |
| 开发授权 | [2026-12-04-req0170-development-authorization.md](../../../../reviews/2026-12-04-req0170-development-authorization.md) |

## SC 子项（实施面自检；浏览器 UAT 仍 NOT RUN）

| SC | 首次波次 | 实施面 | 浏览器／UAT |
|---|---|---|---|
| SC-01 | W-A | 术语 §4.17 对照 Spec §11 已补齐披露／禁令／W-A／W-C 边界 | AOC-01 NOT RUN |
| SC-02 | W-A | 账户页站点角色 Admin／Ops 显示名＋站点 vs 授权对照表 | AOC-01 NOT RUN |
| SC-03 | W-A | 新建授权角色向导用途说明（Explorer／全启用表；不可勾站点三档） | AOC-02 NOT RUN |
| SC-11 | W-A | 手册 H4「站点角色 vs 授权角色」＋ `/help?section=site-role-vs-access-role` | AOC-01 NOT RUN |
| SC-18a | W-A | API `owner`／`operator` 枚举与稳定错误码未改 | AOC-08 仅 18a 子项 NOT RUN |

未执行：SC-10、SC-18b／c；整项 AOC-08／SC-18 **不得**记通过。

## 门禁（开发验证，非 UAT）

- `cd webui && npm run lint:terminology` → passed（1321 files）
- Focused vitest（accounts／oidc／role-detail 等）→ 111 passed（实施子代理报告）

## 未做（预期留给后续波）

- W-B／W-C 运行时门禁与种子主称切换
- 真实前台 Chrome 1920×1080 与 Docker lean UAT
