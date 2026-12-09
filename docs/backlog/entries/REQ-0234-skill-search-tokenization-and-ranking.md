# REQ-0234：`lucy_skill_search` 分词与排序（整句问法召回）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0234`（合入 `lucy-v0.41` 时改号；原拟 `REQ-0230`，该号已被 ops 治理投影条目占用） |
| 类型 | `需求` |
| 优先级 | `P1`（待委托人裁定；不入既有核心分母） |
| 阶段 | `S1`（仅在未开 Spec 前暂记；开立 Spec 后以 Spec 头部「阶段」格为唯一事实源） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须按 `DEVELOPMENT.md` 完成：需求澄清 → 独立 Spec → 配对 Plan → 终稿确权 → 委托人另发开发授权 |

## 来源与背景

- 提出日期 / 来源：2026-12-09，REQ-0227 真实 A/B 跑次的差集；委托人同日裁定 OQ-7 走「另立 REQ」，不并入 REQ-0227。
- 现象（[跑次](../../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-docker-real-ab.md) §3 Skill）：`lucy_skill_search`（`webui/server/proxy/mcp-proxy.ts`）对整串小写查询对 name／title／triggers／description 做 `includes`，不分词、不排序。短触发词命中，整句 0 命中；夹具 Recall@5 5/13（38%），**英文整句同样 0 命中**（E05），所以与语言无关，REQ-0227 的 KTX 构建期补丁不覆盖。

## 期望方向（非实现承诺）

- 整句问法（中、英）能召回对应 Skill；召回不弱于短触发词问法。
- 不得只把分词套进 `includes` 的「或」逻辑：高频词（分析、数据、报表）会把无关 Skill 全捞出；需同时考虑字段权重（name／triggers > title > description）、命中覆盖率打分与结果截断，并配负控集。
- 授权不变：只在当前身份可见的 Skill 中检索。

## 非目标与边界

- 不并入 REQ-0227；不改 KTX 补丁。
- 本条会改 `webui/server/` 运行代码，须走完 Spec／Plan／终稿确权／开发授权后才可动代码。
- 用户画像：受影响为问数方；`↑／＝／↓` 判定待 Spec。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 差集来源：[REQ-0227](REQ-0227-bilingual-zh-en-retrieval-recall.md) Spec OQ-7
- 配对 Spec / Plan：待立项
