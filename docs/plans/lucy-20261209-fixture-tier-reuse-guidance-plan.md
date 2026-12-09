# 夹具选档与万表复用引导

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan（治理优化） |
| 版本 / 日期 | v1.0 / 2026-12-09 |
| 状态 | S5｜v1.0 文档已落地（2026-12-09；委托人已批准执行；仅改文档与既有 Agent 入口规则；零运行代码） |
| 授权边界 | **文档／规则开发授权已获得**：允许改 `docs/qa/uat/*`、`docs/governance/DEVELOPMENT.md`、`AGENTS.md`、既有 `.cursor/rules` 短指针；**禁止**改产品运行代码；**本批不改** `seed-target-10k.mjs`／ensure／check 算法 |
| 验收 | 四档 + 复用优先可读；check 失败分流写清；模板／跑次写档位；DEVELOPMENT 落盘清单 #23；既有 cursor rules 同码；`lint:spec-docs`＋`lint:spec-suite` 绿 |

## 目标

从起草根上消除「普通功能默认走 target-10k 重 seed」：按功能真实需要选**最低充分夹具档**；万表压测底座优先复用本机已灌 named volume（OrbStack／Docker Desktop）；小批量专属夹具可自建测后清理；只有规模合同明确要求且**数据水位**未达标时才 `ensure`／seed。

水位数字与命令展开以 [`docs/qa/uat/scale-baseline.md`](../qa/uat/scale-baseline.md) §0 为唯一 SOT；其余文档只放短指针，不维护第二套数字。

## 开工前置

1. 探查结论已确认：水位 SOT 已有 lean 默认与 marker 跳过；起草层缺四档／复用优先；`check:target-10k` 同时断言数据与 HostConfig 资源，易误判为需重灌。
2. 委托人已原则批准并吸收四项落地隐患（资源／数据分流、锚点兼容、漏网入口、cursor rules 不打架、Task 0 前置、全量 lint 兜底）。
3. 本 Plan 文件已落盘并登记 `docs/plans/README.md` 后，方可改 `AGENTS.md` 等治理入口。

## 方案锁定

- **文书 + 模板 + 并入既有 Agent 规则**（不新建第三条常驻／碎片 `.mdc`）。
- **不做**：改 ensure／seed／check 实现；`lint:spec-docs` 夹具档机器规则；批量改写历史套件 INDEX「必做环境」；把 OrbStack 写成唯一运行时。

## 实施步骤

### Task 0：本 Plan 落盘与登记

1. `npm run new:plan -- fixture-tier-reuse-guidance` 生成并写入正文。
2. 登记 [`docs/plans/README.md`](README.md)。
3. `node scripts/lint-spec-docs.mjs --file docs/plans/lucy-20261209-fixture-tier-reuse-guidance-plan.md`。

### Task 1：`scale-baseline.md` §0 四档 + 复用优先 + check 分流

1. 标题扩为四档；保留兼容锚点 `<a id="0-环境档位选型leanscale"></a>`。
2. 选型表：`lean`／`scale`／`target-3m`／`target-10k`；禁止抬档。
3. 小批量自建 vs 压测底座复用边界。
4. check 前置（`DOCKER_CONTEXT`／`UAT_LUCY_CONTAINER`／`UAT_DEMO_DB_CONTAINER`）；数据水位 FAIL vs 资源限额 FAIL 分流（后者只挂 overlay 保留卷，严禁重灌）。

### Task 2：短指针同步 + 模板

1. `CONVENTIONS.md`／`INDEX.md`／`docs/qa/uat/README.md` 同步四档短指针。
2. `templates/fixtures.md`／`templates/run-record.md` 必填夹具档与复用字段。

### Task 3：DEVELOPMENT #23 + AGENTS + 既有 rules

1. DEVELOPMENT「夹具档与复用」短节 + 落盘清单第 23 条。
2. `AGENTS.md` 短指针。
3. 并入 `lucy-docker-cache-rebuild.mdc` 与 `lucy-spec-plan-shape.mdc`；不新建第三条 rule。

### Task 4：全量门禁兜底

1. 单文件 `lint:spec-docs`。
2. `npm run lint:spec-suite`。

## 验收

- §0 单独可读完选档、何时 seed、何时只挂资源 overlay、何时自建小夹具。
- CONVENTIONS／INDEX／UAT README／fixtures／run-record 无「仅两档」漂移；旧锚点不断链。
- DEVELOPMENT #23；AGENTS 指针；两条既有 cursor rules 已同步；无新碎片 rule。
- `node scripts/lint-spec-docs.mjs --file docs/plans/lucy-20261209-fixture-tier-reuse-guidance-plan.md` 退出 0。
- `npm run lint:spec-suite` 退出 0。

## 完成定义

- 四档选型与「复用优先／禁无故重灌／数据 vs 资源分流」在 scale-baseline §0 与 CONVENTIONS 同码可见。
- 新 fixtures／run-record 模板强制夹具档；DEVELOPMENT／AGENTS／既有 cursor rules 引导起草与执行不再默认 target-10k seed。
- 零产品代码、零 seed／check 行为变更、零历史套件必做环境批量改写。
- 两道 lint 门禁绿。

## 风险

| 风险 | 缓解 |
|---|---|
| check 资源 FAIL 被当成需重灌 | §0 强制分流文案；docker-cache-rebuild 规则同句提醒 |
| 标题改四档导致锚点断链 | 保留 `<a id="0-环境档位选型leanscale">` |
| 新建 cursor rule 增加常驻负担／打架 | 并入既有两条，不新建 |
| 先改 AGENTS 违 Plan Mode | Task 0 最先落盘本 Plan |
| 只改文档仍抬档 | #23＋spec-plan-shape＋§0；二期再议 lint |

## Non-Goals

- 不改 `check-uat-scale-baseline.mjs`／`seed-target-10k.mjs`／ensure。
- 不加夹具档 `lint:spec-docs` 机器规则。
- 不重写正当钉 10k 的压测／规模套件。
- 不要求必须安装 OrbStack。
