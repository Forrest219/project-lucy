# P0-7 核验回执 — A/B 开关默认裁定（G-A）

| 项 | 内容 |
|---|---|
| 日期 | 2026-12-08 |
| 裁定 | 委托人 xingchen 明示：**默认开启，给 agent 输入上下文**（产品默认＝候选 B）。 |
| 落地 | `contextAdoptionInstructionsEnabled()` 语义翻转：未设置＝开启（B）；仅 `0`／`false` 关闭为候选 A；`1`／`true` 显式开启。 |
| 变更 | `webui/server/proxy/mcp-proxy.ts:2743`（函数＋注释）；契约单测翻转（`mcp-proxy-instructions.test.ts` P1-77 默认块）。 |
| 单测 | `mcp-proxy-instructions.test.ts` 33/33 pass（exit 0）；P0-2 四文件套件 67/67 pass。日志：`p07-switch-default-tests.log`、`sc08-injection-tests.log`。 |
| 部署语义 | demo 容器与全仓部署配置均未设置该变量 → 翻转后产品默认即 B，无需任何部署面改动；显式 `=0` 即 UAT A 侧。 |
| UAT 影响 | SC-01 归因对照双侧均显式设值（A＝`0`，B＝默认或 `1`），实验机制不变；冻结构建即「产品默认＝B」的同一构建。 |
| 回退路径 | 若 SC-01／双宿主 UAT 判质量不达标，按 Plan P2 去向判 `S4.2` 修文本，必要时翻回默认。 |
