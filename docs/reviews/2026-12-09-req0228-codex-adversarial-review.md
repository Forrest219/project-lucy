# REQ-0228 Spec／Plan Codex 对抗评审记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0228 Spec／Plan Codex 对抗评审记录 |
| 文档类型 | Review |
| 版本 | v0.2（第 1–2 轮） |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Cursor Agent）整理；评审员 Codex CLI（codex-cli 0.173.0，`exec`，只读沙箱） |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261209-ops-observability-control-surface-spec.md)、[Plan](../plans/lucy-20261209-ops-observability-control-surface-plan.md)、[REQ-0228](../backlog/entries/REQ-0228-ops-observability-and-control-surface.md)；评审员对照真实代码静态核验 |
| 适用范围 | 委托人 2026-12-09 要求「最多三轮对抗性评审」；终稿确权的依据之一 |
| 输出位置 | `docs/reviews/2026-12-09-req0228-codex-adversarial-review.md` |

原始输出（提示、结果、日志）：`inbox/codex-review-0228/`（tmp，可删）。评审员声明：只做静态只读核验，未跑 Docker／真实 MCP／lint；漂移缓存持久化、503／504 落账、split-WAL 审计连续性、REQ-0220 稳定接口**未核实**。

## 第 1 轮（对 Spec v0.3／Plan v0.1）

**VERDICT: BLOCK**。14 条（3 BLOCKER、8 HIGH、3 MEDIUM）。作者抽查核实了 F1、F2、F4、F11 的关键断言（分派逻辑、保存规则、Owner 门禁、REQ-0176 Spec 无 reindex 字样），均成立；其余按评审员给出的证据采信，修订后交下一轮复核。

| # | 级别 | 要点 | 处置（Spec v0.4／Plan v0.2） |
|---|---|---|---|
| F1 | BLOCKER | 登记后仍无法经 MCP 调用：分派把所有非写工具送进概念处理器；`tools/list` 另有 descriptor；§3 伪代码仍是已否决的聚合 | **采纳**。D2 增三处接线；§3 重写；Plan A1.0；SC-03 同一真实 Token 验证 |
| F2 | BLOCKER | 空域运行时可匹配，但 Owner 保存 `asset_kinds:[]` 被拒；角色页只编辑 `allow.tools` | **采纳**。弃用空域，`runtime_status`／`diagnose` 归 `governance`（OQ-1）；新增 OQ-13（Owner 发权入口）；SC-03 增往返与错域负控 |
| F3 | BLOCKER | 默认状态读取会向 KTX 发探测并追加诊断文件；N-02／N-11 无现成缓存读接口 | **采纳**。首批只接无副作用读取；**取消首批 `on_demand`**；N-11 无缓存 → `unready`；SC-04 加源调用观测 |
| F4 | HIGH | 扩 `lucy_ops_reader` 会让该角色此后管理都须 Owner；探针调用污染 W0 用量 | **采纳**。独立探针角色 `lucy_ops_probe_reader`，不改 reader；新增 D13／SC-14；SC-09(b) |
| F5 | HIGH | wiki 库存绕过页面存在性保护；SC-05 与 SC-13 互斥；读取助手把异常折成 `undefined` | **部分采纳**。D12 明示这是**有意跨 ACL 披露**（符合委托人「放开」意图），分列 `corrupt`／`unreadable`；SC-05／13 统一；**新增 OQ-15 请委托人确认**，退路＝只列有权页面 |
| F6 | HIGH | ODC 组合可让未知被读成正常 | **采纳**。§2.1 真值表、`checked_at`、`as_of:null`、`summary.coverage_unknown`、`requested`／`returned` |
| F7 | HIGH | 43 个 ID 无重复无遗漏，但多题被分给提供不了完整事实的工具 | **采纳**。新增 §1.3 子事实登记（`covered`／`partial`／`unproven`）；N-06 唯一产出；发布权威复用 `readPublishAuthority`；Plan 不再说「覆盖 23 问」 |
| F8 | HIGH | `diagnose` 会把无证据误成无故障；ring 无稳定 `connectionId`／时间字段 | **采纳**。首批去掉 `connection_id`；`not_found` 仅限可证实完整读取窗口；K-09 首批不覆盖；SC-08 补负控 |
| F9 | HIGH | 覆盖水位与 E-07／E-08 事件范围未闭合 | **采纳**。水位按事件源／窗口／代次；E-07、E-08 拆事实；A-03 保持 `unknown` |
| F10 | HIGH | 动作类四个入口的权限、执行、幂等合同未接通；split-WAL 只放行 Wave A | **采纳**。D8 增「C 合同稿前置」逐动作表；SC-C2 补并发、同键异参、撤权、重启 |
| F11 | HIGH | **REQ-0176 并未承诺独立手动 reindex**；§9.4 排序自相矛盾；reload 须等排空；独立动作身份 | **采纳，且更正本方此前表述**：2026-12-09 此前「reindex 归 REQ-0176」有误；现为**未归属**（OQ-16）。§9.4 重排；SC-C4 补排空；动作身份独立 |
| F12 | MEDIUM | actor：禁列检查不足以约束新投影；无来源区分；§1.2 仍写「待裁定」 | **采纳**。D11 改独立受权 Source＋显式列白名单＋来源分类；`local-admin` 只按入口汇总；§1.2 修正 |
| F13 | MEDIUM | 验收自证（SC-06）；A1／A3 依赖矛盾；回滚留下不可保存角色 | **采纳**。SC-06 改独立夹具；A1 不依赖 REQ-0220；回滚顺序重写 |
| F14 | MEDIUM | 阶段码应为 S1；版本栏与状态行不一致；Plan 提前注册套件；画像遗漏 C 的下降 | **采纳**。S0→S1 全面镜像；版本一致；套件注册待授权；画像分 A／B 与 C |

## 第 2 轮（对 Spec v0.4／Plan v0.2）

**VERDICT: BLOCK**。F1–F14 复核：1 CLOSED（F12）／12 PARTIAL／1 OPEN（F6）；新发现 G1–G10（3 BLOCKER、5 HIGH、1 MEDIUM 另含 1 条治理项）。评审员未跑运行时，双角色、回滚与 reload 排空结论来自已读代码。

| # | 级别 | 要点 | 处置（Spec v0.5／Plan v0.3） |
|---|---|---|---|
| G1 | BLOCKER | 双角色 Agent：叠加探针角色后，Operator 对该 Agent 的普通改绑触发 Owner 门禁，SC-09(b) 无法兑现 | **采纳并改合同**：D7④ 明示已绑 Agent 的角色集变更须 Owner（既有门禁不改），P2 判 `↓`（仅限这类 Agent）；补偿＝Owner 代办或**专用零 Token 探针 Agent**；SC-09 拆 b1／b2 |
| G2 | HIGH | 仅加模板，Owner 无法绑定；现 ensure 只建 reader 且依赖统计连接 | **采纳**：D7③ 探针角色由 Owner 经既有 Role API 创建，不 ensure、不自动绑、不依赖统计连接；SC-03 增模板单独失败、统计连接故障仍可配置 |
| G3 | BLOCKER | 改 W0 谓词会拆散 W1／Q4 与 REQ-0226 冻结合同 | **采纳并撤回 D13 旧版**。作者核实：默认用量谓词只排除协议事件与评测探针，**既有 `lucy_ops_*` 调用本就计入**；改为不改谓词＋披露＋可过滤＋独立议题 OQ-14；SC-14 改为「不回归」 |
| G4 | HIGH | wiki 例外漏冻结页；坏 YAML 可被折成 `missing`；不可读子目录使总数不完整；隐藏计数退路仍披露存在性 | **采纳**：D12 加 `held`、`corrupt`／`unreadable` 分列、子目录不可读 → 总数 `partial`；退路改「可见页明细＋聚合类别计数」（与今日「规模」同级） |
| G5 | HIGH | ODC 真值表、伪代码与线级拒绝三套语义；`partial` 误作 `read_state`；`ops_not_granted` 为文本非结构化 | **采纳**：§2.1 重写（旧值 `ok`＋`stale`，不可交付 `unready`；`partial` 只属覆盖轴；线级错误映射表）；§3 伪代码补全字段；要求新探针的未授权拒绝结构化 |
| G6 | HIGH | `diagnose` 无写入水位与淘汰边界，无法证明窗口无记录；删连接过滤不构成授权边界 | **采纳**：D5 明示实例级工具；**不再产出 `not_found`**，改 `no_entries_observed`＋`coverage unknown`；E-09 拆两半 |
| G7 | HIGH | `covered` 仍把相邻信号当事实（H-04、A-08、P-05、N-05、pending 假零、§9.3 接口） | **采纳**：§1.3 逐行改正；`complete:false` 不得报 0；§9.3 改指 `readPublishAuthority` |
| G8 | BLOCKER | 独立动作身份须零 Token 专用 Agent；MCP 包装 reload 会自阻塞（提交 RPC 等自己的重载回执） | **采纳**：D8 落地顺序；**C3 运行时 reload 暂缓**，SC-C4 随之解锁；C1／C2 保留 |
| G9 | HIGH | SC 漏合法成交、冷开本地库写入；A1 无法独立退出；SC-13／14 在表外 | **采纳**：§4 重排并并入同表；新增 §4.1 切片×必过 SC；SC-C1 加合法成交、SC-C2 拆 preview／commit、SC-C3 用 `blocked`、SC-04 加冷开对照 |
| G10 | MEDIUM | 现行文字互斥（OQ-5／OQ-16、「本条不做写」、Plan 链接）；Plan 把确权写在 Codex 之后 | **采纳**：OQ-5 作废；OQ-16 只阻塞候选动作；REQ 措辞限定 A／B；终稿确权按 AGENTS.md |

F-PARTIAL 中仍明示待核、不宣称已覆盖的：F9（E-07／E-08 分母与丢失判定）、F3 的缓存读口跨进程归属（OQ-17）。

## 第 3 轮（对 Spec v0.5／Plan v0.3）——**最后一轮（上限三轮已用尽）**

**VERDICT: BLOCK**。F1–F14＋G1–G10 复核：4 CLOSED（F1／F2／F12／G2）／20 PARTIAL／0 OPEN；新发现 H1–H9。原始输出见 `inbox/codex-review-0228/round3-result.md`（tmp，可删）。评审员未跑运行时，结论来自已读代码。

| # | 级别 | 要点 | 处置（Spec v0.6／Plan v0.4；**未经 Codex 复核**） |
|---|---|---|---|
| H1 | HIGH | 默认用量定义保住了，但业务排名仍会误判；W1 聚合已丢工具维度 | **采纳**。D13 增业务排名合同（`ops_calls` 明细过滤或披露「不可算」）；SC-14 三条固定流水；清除 W0 排除残留与 P4 免污染表述 |
| H2 | HIGH | 对象版本协议下，连未改角色集的 PATCH 也要 Owner；专用 Agent 缺迁移步骤 | **采纳并核实代码**（`agents.ts` 对象版本分支）。D7④⑤、P2、SC-09 b1／b2／b3、SC-10 双凭据 |
| H3 | BLOCKER | ODC 伪代码过不了 SC-01／02／03；线级错误缺全集 | **采纳**。§2.1 单一信封＋逐项失败／超时／禁止／未返回；§3 伪代码重写；线级错误五类及客户端呈现；SC-01／03 固定 JSON 正负例 |
| H4 | HIGH | `diagnose` 重叠编码与假起点 | **采纳**。D5 优先级数组、`truncated`、`earliest_scope`；B.2 新增只读读口；SC-08 补例 |
| H5 | BLOCKER | wiki 收敛分支仍泄露存在性；SC-13 不能同时服务两政策 | **采纳**。D12 拆分支 Y（默认，无隐藏计数）／X（须 OQ-15）；SC-13a／13b |
| H6 | HIGH | `covered` 仍允许旧验证、坏历史、未拆分库存冒充 | **采纳**。N-05／N-06／N-10 收紧；`complete:false` 固定组合；N-05 reindex 记录类型须先指定 |
| H7 | BLOCKER | C3 暂缓在范围与验收里同时成立和失效 | **采纳**。活动动作固定三项；SC-C4 与独立 reindex 各自保留解锁条件；Plan 完成定义同步 |
| H8 | HIGH | 切片矩阵可漏副作用、缺源夹具自证 | **采纳**。§4.1 逐切片补 SC 与正向夹具；SC-04 分开归因（探针读路径 vs 标准访问审计） |
| H9 | MEDIUM | 阻塞项与依赖口径仍不一致 | **采纳**。OQ 逐项标唯一阻塞对象；§9.4 去 W0 前置；Plan 去 OQ-8 阻塞；Plan 验收加 `lint:inventory-stage` |

**结论**：三轮对抗评审均为 BLOCK。**v0.6 修订未经 Codex 复核，不得写成「已通过评审」或「终稿确权」**。终稿确权须委托人明示，或另行授权再跑 Codex（须委托人开口）。

## 第 4 轮（委托人特批；对 Spec v0.7／Plan v0.5）

**VERDICT: BLOCK**。H1–H9＋仍 PARTIAL 的 F／G 复核：新增 CLOSED 6 项（H7、F3、F10、F11、G3、G8），其余 PARTIAL，0 OPEN；新发现 J1–J9（3 BLOCKER：J1／J2／J4；4 HIGH：J3／J5／J6／J7；2 MEDIUM：J8／J9）。评审员按「文档合同是否足以授权后续立项」评，不要求实现已存在。原文见 `inbox/codex-review-0228/round4-result.md`（tmp，可删）。**本轮后作者尚未做任何修订。**

| # | 级别 | 要点 | 类别 |
|---|---|---|---|
| J1 | BLOCKER | ODC：`not_returned` 项伪代码推不出；`diagnose` 成功项缺 `stale`；线级错误未固定到实际响应层（ACL 文本／控制面结果／IPC 包装）；SC-02 与旧缓存分支互斥 | 文档可修 |
| J2 | BLOCKER | `diagnose`：仅传 `request_id` 时伪代码可读出别的请求；容量淘汰与「从未写入」不可区分；读文件抛错被「否则 ok」覆盖 | 文档可修 |
| J3 | HIGH | wiki：冻结投影失败与目录不可读共用「总数 partial」，SC-13 无法分别断言 | 文档可修 |
| J4 | BLOCKER | pending `complete:false` 要求 `observed_count` 但无可证正数；基线待验证被错报为扫描不完整；`stale_verification` 与 `stale_cache` 不对应 | 文档可修 |
| J5 | HIGH | 「业务用量」已有术语登记＝默认用量；过滤榜复用该名称；`lucy_ops_%` 用 LIKE 时下划线为通配符 | 文档可修（过滤榜须独立命名） |
| J6 | HIGH | 专用形态迁移后旧 Token 可能仍可读探针；D7 表尾「工具授了而表未授→forbidden」可被误读 | 文档可修 |
| J7 | HIGH | Plan A1.7 的 SC-10 依赖 B 的活态臂；A2 一个可读夹具即可放过其余工具；REQ 仍写「覆盖 25 问」 | 文档可修 |
| J8 | MEDIUM | Plan 目标仍把运行时 reload 与活动动作并列；SC-C2 只挂两个 reload | 文档可修 |
| J9 | MEDIUM | OQ-8／OQ-17 按 Plan 文义可阻塞整个 A；第 4 轮特批未同步到 Plan／索引 | 文档可修 |

**需委托人知悉（已裁定方案的代价，非 BLOCKER）**：跨 ACL 列表会暴露页面存在性与键／目录业务词；叠加形态给已绑 Agent 增加 Owner 代办成本；探针轮询会进入默认用量并可能改变榜次。另：Codex 指出**目标版本仍待裁定**。

**Codex 判断**：C 切片三动作出口可与 A／B 分开单列；A／B 的 ODC、诊断、pending 合同仍有同一夹具得到不同结果的情形，故不予终稿确权。

### 第 4 轮处置（Spec v0.8／Plan v0.6；**四轮已用尽，修订未经 Codex 复核**）

委托人 2026-12-09 裁定：先修 J1–J9（仅文档，不再跑 Codex），修完再由委托人判断是否确权；目标版本 `v0.41.0`。

| # | 处置 |
|---|---|
| J1 | **采纳**。信封由独立 `requested` 构造；`not_returned` 并入 `unready`；`diagnose` 补 `stale:false`；旧缓存可交付（仅 `cacheDeliverable`）与实时失败回退（一律 `unready`）规则唯一；线级错误固定为 L1／L2／L3 三层，SC-03 以真实 MCP 响应抓取为基准 |
| J2 | **采纳**。显式传 `request_id`；ENOENT／读失败／超时分开；淘汰与「从未写入」不可区分时保持 `unknown`，仅读口给出淘汰边界字段才出 `retention_limited`；SC-08 增「仅 ID 不返回他请求」 |
| J3 | **采纳**。枚举完整度与冻结投影完整度分开；子目录失败不丢整次枚举；SC-13 分项断言 |
| J4 | **采纳**。无可证正数 `pending_total:null`；`scan_truncated`／`baseline_unverified`／`scan_error` 各有固定组合与夹具；N-06 `stale_verification` 字段固定 |
| J5 | **采纳**。保留「业务用量」＝默认榜；过滤榜独立命名「不含控制面调用榜」；排除集用登记工具名集合，不用 `LIKE`；SC-14 四项断言 |
| J6 | **采纳**。D7 表尾改逐工具判断；SC-09 b3 增迁移后凭据边界与旧 Token 撤权负控；Operator 恢复管理仅在无其它 `allow.ops`／委托时承诺 |
| J7 | **采纳**。A1.7 只验已交付活态臂；每新增工具需可读正控；A3 每字段独立夹具；共享回归并入 §4.1；REQ 的「25 问」改为通道归属 |
| J8 | **采纳**。Plan 目标引用 D8 三动作并单列暂缓项；SC-C2 逐动作断言（canary 须逐项写裁剪理由） |
| J9 | **采纳**。OQ 以 Spec §8 单表为准、Plan 只引用；OQ-8／17／10 阻塞对象写清；第 4 轮特批同步到 Spec／Plan；目标版本 `v0.41.0`（REQ、backlog、`v0.41.0-scope.md` 镜像） |
