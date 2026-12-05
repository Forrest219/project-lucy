# REQ-0142 去除敏感表硬编码与全域元数据门禁重构（阶段一）· 追溯性配对 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0142 追溯性配对 Plan |
| 文档类型 / 版本 | Plan（追溯性补录）／v1.0 |
| 日期 | 2026-12-01 |
| 状态 | S5.func｜功能合同已收口（2026-12-01，与 Spec 状态行同码镜像）。本文件为追溯性补录，不是实施授权记录；≠ 可上线 |
| 授权边界 | 实施授权链见 Spec 头部与[收口记录](../reviews/2026-12-01-req0142-s5-closure-record.md)「授权链」：2026-12-01 终稿确权 → 同日明示推进落地开发与 UAT → 同日批准空白实例 UAT。本 Plan 仅作 lint 配对补录，不新增授权 |
| 验收 | Spec SC-01–SC-13，逐条证据见收口记录「出口矩阵」；UAT 套件 UMG-01／02／03 已观察并通过 |
| 配对 Spec | [去除敏感表硬编码与全域元数据门禁重构 Spec（阶段一）](../specs/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md)（v1.3／S5） |
| 输出位置 | docs/plans/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-plan.md |

## 背景

REQ-0142 为对抗性审批驱动的架构重构：2026-12-01 当日完成终稿确权、开发授权、实现、单测与 UAT 并 S5 收口，实施按 Spec 与同日对抗性审查记录直接执行，未单独落盘 Plan 文件。本文件为满足 Spec/Plan 配对形态门禁（`lint:spec-docs` interaction-contract 豁免规则）的追溯性补录，事实源为 Spec v1.3 与[收口记录](../reviews/2026-12-01-req0142-s5-closure-record.md)；除形态补录外不引入新承诺。

## 目标

与 Spec 目标一致：去除 `dataforai.kx_` 等敏感表硬编码与全域元数据门禁重构（阶段一），受限角色纯 MCP 问数零拒绝、全覆盖角色按真实配置放行，运行时代码/seed/模板/脚本敏感字面量清零（SC-05 豁免清单显式列出）。

## 开工前置

开工前置＝Spec v0.3 复审通过（委托人 B1–B5／M1–M3 审阅意见对照现网代码复核）＋ 2026-12-01 终稿确权＋开发授权（见收口记录「授权链」）。

## 实施摘要（追溯）

- 服务端权限判定重构：`webui/server/proxy/acl.ts`、`mcp-proxy.ts`——全域元数据工具按连接范围全覆盖判定，拒绝载荷含过滤后 `nextTools`，直调文案含替代工具建议（SC-01／02／08）。
- 治理/风控判定口径统一：`audit-trace-span.ts`、`audit-classification.ts`、`role-templates.ts` 等敏感前缀消费方改用统一谓词（SC-03／05）。
- 升级脚本 `scripts/upgrade/migrate-implicit-sensitive-prefix.mjs`：隐式敏感前缀显式化，空白实例显式空数组不改写（SC-09）。
- 目录示例与热路径：`kx-acl.test.ts` 覆盖示例稳定性与快路径降级（SC-04／11／12）。

## 验收

验收＝Spec SC-01–SC-13 逐条挂证（证据见[收口记录](../reviews/2026-12-01-req0142-s5-closure-record.md)「出口矩阵」）＋ UAT-UMG-01／02／03（[UMG-01/02](../qa/uat/suites/unhardcode-meta-gate/runs/2026-12-01-umg-01-02.md) · [UMG-03](../qa/uat/suites/unhardcode-meta-gate/runs/2026-12-01-umg-03-roles.md)）＋ 同日 `tsc --noEmit` exit 0。结果：全部通过，2026-12-01 S5 功能合同收口。

## 完成定义

完成定义＝Spec 头部「状态」行：S5｜功能合同已收口（2026-12-01）。**≠ 可上线**；发布取证按产品线 0.35.0 流程另行推进。

## 风险与回滚

| 风险 | 处置 |
|---|---|
| 全覆盖判定误放行 | SC-10 三情形（连接未覆盖／行权限有范围／字段暴露停用）隐藏全域工具并有 UAT 证据 |
| 升级脚本误改实例配置 | SC-09 空白实例显式空数组不改写；19 项单测覆盖 |
| 历史拒绝码断档 | `denial-repair-hint.test.ts` 覆盖新码与历史码（SC-02） |

## 浏览器验证

不适用：本 Spec 为豁免 Spec（见其「交互合同豁免」节）——仅重构 MCP Proxy 运行时权限判定、拒绝提示、目录示例及服务端治理/风控判定口径，不改变用户可见 WebUI 表面；既有页面、导航、路由、表单、按钮均不变。
