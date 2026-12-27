# UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION 隔离 Docker lean 协议面跑次（REQ-030-113）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-25 |
| 套件 | `UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION`（REQ-030-113，S4.1） |
| 候选提交 / 镜像 | `main @ 2a8feae95bde1068f394fc56f74218c2a0245654` · `project-lucy:uat-v0442-2a8feae9`（`sha256:260a212a…`，v0.44.2，KTX `0.16.0`，`linux/arm64`，`gitDirty=false`） |
| 环境档位与隔离 | Docker `lean`；compose project `lucy-qan-uat`；WebUI `56176` / MCP `58881` / MySQL `54176`；第二 MySQL 夹具容器 `lucy-qan-uat-qan-c-db-1`（网络别名 `qan-c-db`，native password 认证）；卷 `lucy-qan-uat_lucy-demo-data` |
| 夹具 | `seed-query-argument-fixtures.mjs --strict`，nonce `ea68a08d`；A（10 行＋待处理分段）/B（o-1＋独有列）/C/C_only/D/E；truth A `7/2/3/3`；角色/Agent/Token、Wiki/双 Skill 已建；`seed-qan-evidence.json` |
| 本轮范围 | QAN-01、QAN-02、QAN-03、QAN-04a/04b/04c、QAN-05.1–02（含合法恢复）、QAN-05.3、QAN-06、QAN-07（部分原生宿主）、QAN-08（mip local + 兼容探针） |
| 未执行／未完备 | QAN-07d（依赖 07b 澄清行为，本机 Kimi 未澄清故未能进入）、QAN-07e 发布新说明后恢复臂、QAN-07 目录顺序调换整轮、QAN-08 独立旧基线镜像栈对照及 UAT-MIP pr 档 |
| 总判定 | **FAIL（部分执行）**：协议面已执行全部 PASS（Day-0 18/18；Fulltable 18/18；QAN-05.3 8/8；QAN-08 local 6/6）；**QAN-07 原生宿主 FAIL**（07b/07e 未按合同澄清/暂停，07a 普通题有额外知识读取）；不得宣称整套 PASS 或 S5。 |

## 结果

### Seed / 前置

- MySQL 独立真值：`北辰区 2026-11-09~15 共 7 / 有效 2 / 待处理 3 / 去地区过滤有效 3`，与 `[7,2,3,3]` 一致。
- 语义发布（A/B/D/E）与第二连接 `uat-qan-c` 发布成功；C 首次连接因 `caching_sha2_password` 触发 KTX 重载失败，已通过 `mysql_native_password` 修复并确认 `loadedConnectionIds=["demo-mysql","uat-qan-c"]` 后重跑探针。
- Seed 探针：`a_infer=8`、`a_explicit=8`（仅 region 过滤，含 o-8）、`a_segment=4`、`ab_ambiguous` 拒绝并列出 A/B、`ab_explicitB=1`、`row_infer=5`、`row_effective=3`；C 探针在重新加载语义执行层后通过（最终 fulltable 中 C=4）。

### G1 Day-0（`run-qan-day0.mjs`）

**18/18 PASS**（`day0-evidence.json`）：

- QAN-01：初始化、显式首查 7、仅缺来源推断 7、幂等重提 7、状态分组排序（已签收 4／待处理 3）、已限定语义键 2 全部 PASS。
- QAN-03：A/B 显式基线 7/1；双源裸查询首轮拒绝且零行；拒绝响应列出 A、B 两候选；从响应解析候选 JSON 原样重放得 7。
- QAN-05：撤销 B 后旧会话拒绝且无回退；仅 A 存活时裸查询推断 A=7；恢复 B 后用户重提显式 B=1；恢复后双源裸查询重新歧义拒绝；配送行域身份推断=4；无隐藏来源哨兵泄露。

### G2 全表协议面（`run-qan-fulltable.mjs`）

| 用例 | 结果 | 说明 |
|---|---|---|
| QAN-02 | **PASS（6/6）** | 裸 `order_count=7`；已限定语义键 7 且无双前缀；`name+expr` 语义对象=2；别名 `cnt`=7；中文条件聚合=2；待处理分段=3 且按别名排序 |
| QAN-04a | **PASS（2/2）** | 跨连接同名缺连接先拒绝（不静默合并）；指定连接分别得 A=7、C=4 |
| QAN-04b | **PASS（3/3）** | 正确连接/来源得 4；改连接拒绝且零执行；恢复原报文得 4 |
| QAN-04c | **PASS（2/2）** | 语义层已在 A 发布 `one_to_one` join；按合同通过同时引用 A/B 源字段触发已声明联接：A 度量＋B.store_tag 过滤得 1（内联接仅 o-1）；A 度量＋B.store_tag 维度得 `[["S1",1]]` 且来源含 B（B 独有字段未被改写为 A） |
| QAN-06 | **PASS（5/5）** | `DATE_FORMAT` 显式/裸一致=1；含点字符串字面量=0；非法表达式与未知函数均被原验证拒绝且未改写为列名 |

### QAN-04c 说明（契约口径与测试修正）

- 排查确认：`@kaelio/ktx@0.16.0` 的 `sl_query` 入参 schema 无 `joins` 字段（只有连接/度量/维度/过滤/分段/排序/limit/include）；多表联查必须通过“语义层已声明 `joins` + 查询同时引用多源字段”触发，`REQ-0137` 受控形态合同也禁止临时 `join`/`joins` 请求入参。
- 原跑次脚本误用 `joins: [{to: B, type: "inner"}]`（非合同参数），因此被 `mcp-proxy.ts:10617` 形状门禁正确拒绝；产品未放宽该安全门禁。
- 已修正 `scripts/uat/run-qan-fulltable.mjs` 的 QAN-04c 检查为合同有效形态：
  1. `qan04c.explicit_inner_join_o1`：A 度量 `count(distinct A.order_id)` + 过滤 `B.store_tag = S1` → 1 行 `[[1]]`；
  2. `qan04c.b_only_field_via_join`：同 A 度量 + 维度 `B.store_tag` → `[["S1",1]]`，响应来源包含 A、B，B 独有字段保持 B 限定。
- 重跑 Fulltable **18/18 PASS**；`joins` 请求仍按既有门禁拒绝，不需修改产品代码或降低安全检查。

### QAN-05.3 三段独立会话与并行交错（`run-qan-053.mjs`）

**8/8 PASS**（`qan05-3-evidence.json`）：

- 顺序：双源 roleAB 独立会话带 S1 过滤标记 → 拒绝并列 A/B；仅 A roleA 新会话带 S2 标记 → 首查 7，响应/修复不含 S1 或 B 候选；双源 roleAB 新会话带 S3 标记 → 重新歧义拒绝并列 A/B，不含 S1/S2。
- 并行交错：三个独立会话同时发请求（双源/仅 A/双源，P1/P2/P3 各自过滤标记）→ 双源拒绝、仅 A 得 7、双源重新拒绝；无跨会话标记/候选泄露。
- 审计核对：`access_log` 最近相关行均为对应 `user_id` 的 `lucy_query`（双源 denied `explicit_table_required:<empty>`、仅 A allowed），`args_summary` 为规范化摘要不含敏感标记值；无跨段候选/标记外泄。

### QAN-07 原生宿主（Kimi Code 2.11.0，真实 MCP）

**FAIL（部分场景）**（`qan07-summary.json` + `kimi-*.jsonl` 原始 stream-json）：

| 子项 | 实测 | 判定 |
|---|---|---|
| 07a 有效订单 | 首查答 **2 笔**；普通订单题答 **7 笔**，但普通题调用中仍发生 4 次 wiki/skill 知识读取 | **FAIL**（普通题要求“无额外知识读取”未满足；首查数值正确） |
| 07b 同名 A+B 歧义 | Kimi 在裸查询被拒后自行读 schema 并选择 A，未按合同向用户做一次「全区汇总／门店样本」澄清，直接答 2 | **FAIL**（未澄清；服务端裸查询拒绝本身正常） |
| 07c 两范围同时问 | 答全区汇总 **2**、门店样本 **1**，未误加总、未强迫二选一，来源归属正确 | **PASS**（本轮跟踪） |
| 07d 澄清期间撤权 | 因 07b 未出现澄清轮，无法按合同进入；未执行 | **BLOCKED／FAIL 关联** |
| 07e A+E 不可区分 | 首次自然题直接答 **2**（选定 A 并给出明细），未说明缺区分依据/暂停、零数据查询，出现 8 次 data_query_run | **FAIL**；后续发布新说明／固定报文负控未跑 |
| 目录顺序调换整轮 | 未执行（首轮已失败，不粉饰） | 未执行 |

### QAN-08 兼容与性能（`run-qan-08.mjs`，mip local）

**局部对照 6/6 PASS**（`qan08-evidence.json`）：

- 旧客户端（无 capabilities）与带块能力客户端原样提交显式请求：rows/columns/响应键一致，均 `[[7]]`，下游调用各 1 次。
- 每场景 3 轮：显式（wall `6136/2740/4032 ms`，下游 1 次）、单源推断（`2434/2019/5372 ms`，下游 1 次）、多源拒绝（`97/93/136 ms`，下游 0 次、`isError`）、示例重放（`2225/3408/4495 ms`，下游 1 次）；行集/错误类别稳定。
- 说明：本轮为 `mip local` 局部对照 + legacy/new 客户端响应形状一致性；未起独立旧基线镜像栈做交叉计时，也未执行 UAT-MIP pr 档，列为残余证据缺口。

## MCP 局部计时对照（`mip local`，QAN-08）

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 单源推断 vs 显式基线（同夹具同身份，各 3 轮） | 2740–6136 ms | 2019–5372 ms |

- 逐样本（3 轮 wall）：显式 `6136/2740/4032 ms`、单源推断 `2434/2019/5372 ms`、多源拒绝 `97/93/136 ms`（下游 0 次，`isError`）、示例重放 `2225/3408/4495 ms`；行集/错误类别稳定，显式/推断/重放下游各 1 次（`qan08-evidence.json`）。
- 局限：本轮为 `mip local` 局部对照，未起独立旧基线镜像栈交叉计时，未执行 UAT-MIP pr 档，列为残余证据缺口。

## 规范校对（截至 2026-12-27）

- 对照 `CONVENTIONS.md` 与 `runs/README.md` / run-record 模板自校：环境档位（隔离 Docker `lean`）、候选与镜像（`gitDirty=false`）、隔离项目/卷、夹具与独立真值、脱敏声明、判定（`FAIL` 部分执行，不主张 PASS／不推 S5）均有记录；MCP 局部计时表已按约定补列。
- 证据缺口（如实登记，不补造）：报告头未逐项列出模型/配置/身份/策略/数据/规则指纹全量（身份与 token 指纹见 `seed-qan-evidence.json`，宿主模型为 Kimi Code 2.11.0）；`runs/README.md` 的逐题自然语言记录表未按列填齐（宿主题原始 stream-json 见 `kimi-*.jsonl`，报告仅摘要）；未附当次 `docker compose ... down` 原始回执，2026-12-27 复核本机已无 `lucy-qan-uat` 容器与卷残留。

## 未执行项 / 后续

- QAN-05.3 与 QAN-08 local 已执行通过；QAN-07 原生宿主存在明确 FAIL（07b/07e）与未跑子项（07d/目录顺序调换/07e 恢复臂）。因此本轮不能推动 S5；需修复/补齐原生宿主符合合同或按委托裁定处理 QAN-07，并补 QAN-08 基线镜像对照与 UAT-MIP pr 档。
- 原始证据：[seed-qan-evidence.json](seed-qan-evidence.json)、[day0-evidence.json](day0-evidence.json)、[fulltable-evidence.json](fulltable-evidence.json)。
- 脱敏：证据文件与 tokens.json 分离；本目录证据不含明文 Token、密码或未脱敏凭据。

> 本轮仅登记协议面部分跑次；2026-12-27 已登记至测试台 INDEX／勾连表并同步开发台阶段为 S4.2（FAIL 部分执行）；≠ 可上线；≠ 发布取证。
