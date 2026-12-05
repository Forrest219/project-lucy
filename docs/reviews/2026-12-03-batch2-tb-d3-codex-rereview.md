# Batch 2／TB-D3 定向复审

| 字段 | 内容 |
|---|---|
| 日期／审阅人 | 2026-12-03／Codex CLI |
| 结论 | **有条件通过** |
| 基线 | `lucy-v0.40`，HEAD `f7ab54edcf5ab1485d0acf4b7f6fb3d942627e7a`；审阅当前含未提交修改及未跟踪文档的工作树 |
| 上轮基线 | [Batch 2 独立审阅](2026-12-03-batch2-tb-d3-codex-review.md)的 H-01／H-02／M-01／M-02／L-01–03 及最小修订清单 |
| 本轮修改 | 仅覆盖写入本复审文件；不代改被审文件，不改运行代码，不 commit／push |

## 结论

**H-01、H-02、M-01、M-02、L-01、L-02 已闭合；L-03 部分闭合，仅余一处“同文”修订记录残留。** 本轮剩余高 0、中 0、低 1 项；未发现新增阻塞反例。

用户重点核验的五项均成立：逐场景表覆盖上轮全部 13 行；进度板 UUID 不再作链接且 TB-D1 有真实 Spec 链接；三处 0170 镜像均为 v1.10；指定三处 0161 误写已改 v0.5；扩权规范正文与用例均明确“不重复整钥吊销，原有效单钥在复核生效后继续可用”。但不能据此将上轮七项全部记为闭合，唯一剩余条件见 L-03。

本结论只针对 TB-D3 文档修订，**不是 TB-D4，不放行 G-DOC-B1，不授予 0170／概念运行开发权限，不证明 UAT PASS、功能合同收口或可上线**。D2／D4 仍 TODO，见 `docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md:52–54`。

## 审阅基线与限制

- 按上轮最小清单逐项回读正文、Plan 出口、用例、现值镜像及具名 LCR 跑次；没有采用“已对齐／已核”自述替代证据。
- REQ-0161 Spec v0.5 文件与当前 HEAD 字节一致；权威为 `docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md:107–130`，其中 128–130 行是三组统一预期。
- 最小源码核验限工具分类：`webui/server/ops/control-plane.ts:50–134` 确认两项 Wave-1 写、三项概念只读、三项概念写及概念实例范围；不据此认定共同提交、凭据转换或恢复已实现。
- 本轮未执行构建、自动化测试、Docker、真实 MCP、浏览器、性能、故障注入、重启或 UAT。引用既有跑次只是核验文档状态，不是本轮运行验证。TB-D2、demo split、卫星需求及其他批次实现不在范围内。

## 历史发现闭合核验

| ID | 结果 | 当前证据与核验 |
|---|---|---|
| H-01 | **闭合** | `docs/reviews/2026-12-03-tb-d3-write-right-alignment.md:15–31` 有 13 场景及 Plan 出口；首次概念写归 06，已有写权扩权归 08；LCR-07A／07B 不再遗漏。逐行结果见下表。 |
| H-02 | **闭合** | `docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md:51` 已链接真实 REQ-0161 Spec v0.5 §5.2.1，文件及对应标题均存在。51、60、69、90、121–123 行 UUID 为代码文本会话标识，61 行以“同上”承接；原 8 处 UUID 链接已全部消除。只核验批次外来源标识的链接形态，不背书 N／T 批次结论。 |
| M-01 | **闭合** | `docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md:32`、`docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md:79` 均改为已有具名 Docker 跑次、LCR 整套 BLOCKED、07C NOT RUN，且局部结果不代替同候选独立证据。与 LCR suite 16、39、52 行及其跑次正文 5、29–33 行一致。 |
| M-02 | **闭合** | `docs/backlog/README.md:28`、`docs/governance/e2e-ledger.md:35`、`docs/qa/uat/INDEX.md:14` 均为 v1.10／S2／待开发授权／NOT RUN／≠可上线。逐字检查三行均包含 Spec 19 行的完整状态及阶段前缀。`docs/reviews/2026-12-03-permission-and-mcp-grant-final-review.md:48` 已将旧检查注明为当次快照，并记三处修订；本轮独立复验通过。backlog 的 v1.8 只保留为历史审阅指针。 |
| L-01 | **闭合** | `docs/design/design-2026-12-03-permission-and-mcp-grant-architecture.md:12,344`、`docs/reviews/2026-12-03-req0170-v19-sync-01-02.md:46` 均为 REQ-0161 Spec v0.5。架构 374 行是“概念 Spec v0.6、REQ-0161 v0.5”，不是 0161 误写；v19 记录 16 行概念历史 v0.6、LCR suite 7 行自身 v0.6 均应保留。 |
| L-02 | **闭合** | `docs/design/design-2026-12-03-permission-configuration-scenarios.md:167` 已写 REQ-0170 v1.10、文档终稿已确权、运行待开发授权、新增 UAT NOT RUN。 |
| L-03 | **部分闭合** | `docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:128` 已称等价摘要并指向唯一权威；D3 对照 10 行已称逐场景映射；扩权强句已统一。惟 Spec 412 行本次 TB-D3 修订记录仍写“同文”，详见剩余发现。 |

M-01 的实际跑次证据为 `docs/qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md:5,29–33`；LCR 状态证据为 `docs/qa/uat/suites/lucy-config-control-plane-role/suite.md:16,39,52`。不推导其他未齐证的 LCR 分项通过。

## H-01：上轮 13 场景逐行复核

下表中的 D3 行号均指 `docs/reviews/2026-12-03-tb-d3-write-right-alignment.md`。各行的共同 0170 消费点为 Spec §3.4／SC-21 与 AOC-18（`docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:124–136,251`、`docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md:45`）。下表核验文档覆盖，**不是 UAT 结果**。

| 上轮场景 | D3 当前行 | 预期与独立用例核对 | 结果 |
|---|---|---|---|
| 仅数据面 → Wave-1 写 | 19／1a | 首次旧钥持久吊销后重签；LCR-07＋AOC-18 | 覆盖 |
| 仅概念只读 → Wave-1 写 | 20／1b | 只读不算已有写权；LCR-07C 的只读对照，未混用已有概念写分支 | 覆盖 |
| 两种无写起点 → 三项概念写，逐工具 | 21／1c | 概念 06 第 1–3 步分别覆盖两起点及 scan／set_canonical／reject，合法新钥 preview；不再错映 08 | 覆盖 |
| 已有概念写 → Wave-1 写 | 22／2a | LCR-07C 所有者复核、原有效单钥可 preview、不重复整钥吊销、运维拒绝无写入 | 覆盖 |
| 已有 Wave-1 写 → 概念写 | 23／2b | 概念 08 第 1–3 步复核实例级范围，原有效单钥继续合法使用 | 覆盖 |
| 完全失权后重授 | 24／3a | LCR-07A＋概念 06 第 3 步；08 第 4 步回到首次转换 | 覆盖 |
| 共享 Role 影响多个 Agent | 25／3b | LCR-07A＋概念 06 第 4 步，逐 Agent 满足不变量，整笔生效或安全拒绝 | 覆盖 |
| 普通凭据先提交 | 26／3c | LCR-07A＋概念 06 第 4 步及其引用协议，后到授予按最新状态拒绝直至旧钥持久吊销 | 覆盖 |
| 授予先提交 | 27／3d | 独立顺序行；LCR-07A 按最新权限处理后到凭据操作，概念列回指同一第 4 步 | 覆盖 |
| 吊销持久化失败 | 28／3e | LCR-07B＋概念 06 第 5 步；未确认授权不开放，不交付未完成凭据 | 覆盖 |
| 吊销成功、ACL／运行确认失败 | 29／3f | LCR-07B＋概念 06 第 5 步／Spec §4.1.1.2；吊销不可回滚 | 覆盖 |
| 授权已写、终态无法确认 | 30／3g | LCR-07B＋概念 06 第 5 步明确该故障点、持久意图和恢复围栏 | 覆盖 |
| 进程重启、恢复、重试 | 31／3h | LCR-07B＋概念 06 第 5–6 步；不复活已吊销 Token，确认前不交付凭据，恢复后合法路径可用 | 覆盖 |

独立用例正文已经回读：`docs/qa/uat/suites/lucy-config-control-plane-role/suite.md:36–39`、`docs/qa/uat/suites/ops-concepts/cases.md:176–185,194–199`；权威提交顺序及故障规则见 `docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md:98–105,128–130`。

Plan 出口也已核对：`docs/plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md:42,55–56,64` 承接步骤 4b／W-B 首次、W-C 复核及恢复；`docs/plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md:75,93,113` 承接 S8、同候选独立证据及恢复。D3 15 行的共同映射与各行 Plan 列合读，无上轮遗漏。

## 剩余发现

### L-03（剩余）｜低：本次修订记录仍称“同文”

`docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:412` 的本次 Batch 2／TB-D3 回填仍写：

> §3.4 显式挂载与 0161 §5.2.1 同文的三组统一预期。

该说法与本文件 128 行“等价摘要；完整判定、顺序及恢复不变量以该节为准”不一致。上轮最小清单明确包含“§3.4 三组标题**及本次修订记录**”（`docs/reviews/2026-12-03-batch2-tb-d3-codex-review.md:142`），所以本项尚未完整执行。这里是本批回填自述残留，不要求改写 v1.0–v1.9 历史设计经过。

影响仅为修订记录准确性；未发现其造成相反的吊销／扩权规范。剩余最小修订：将该末句改为“Batch 2／TB-D3：§3.4 明确为 REQ-0161 v0.5 §5.2.1 三组统一预期的等价摘要；完整判定、顺序及恢复不变量以该节为准。”核对这一处后才可将 L-03 登记为完全闭合。本轮按授权只写审阅文件，未代改。

## 未发现问题

- 扩权强句在下列现行正文及用例均存在：`docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:131`、`docs/specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md:80,143`、`docs/qa/uat/suites/ops-concepts/cases.md:198`、`webui/docs/00-product-terminology-standard.md:1098`、`docs/design/design-2026-12-03-permission-configuration-scenarios.md:85`。均以复核生效为前提保留原有效单钥，未再使用“不强制／不要求再次整钥吊销”弱句。失权重授例外仍在场景 85 行、概念 cases 199 行及权威组 3 中保留。
- 未发现将首次概念获写与已有写权扩权混为同一用例；概念 06／08 及 LCR-07C 的方向和前置相符。未发现把概念业务效果并入 REQ-0161 Wave-1 AC，见 D3 35–36 行及 0161 Spec 115–116、129 行。
- 文档授权与运行状态保持分开：0170 Spec 18–19 行仍 S2／待开发授权／NOT RUN；概念 suite 13–14、22、39 行区分历史 PASS 与新增 06–08 NOT RUN。进度板 D3 虽已预登记 DONE（53 行），本轮结论仍保留上述 L-03 条件，不据该登记反推七项全闭合。
- 画像与主路径补偿未被本次措辞修改删去：`docs/specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md:265–272` 保留四画像、P2 权限授权面下降的 Admin 代签／单钥装机补偿及 AOC-05／06／16；概念 cases 179、183、198 行仍要求合法凭据成功对照。这里只确认合同保留，不确认运行体验已通过。

## 补充验证

| 本轮实际执行 | 结果与边界 |
|---|---|
| 权威文件与 `git show HEAD:<path>` 字节比较 | 一致；REQ-0161 Spec v0.5 未漂移 |
| 上轮 16 份文件的内联 Markdown 本地路径检查 | 168 处路径引用，目标缺失 0；其中进度板 12 处路径均存在。检查不覆盖所有片段锚点或外部 URL；另定向确认 §5.2.1 标题存在 |
| UUID 形态检查 | 进度板 UUID 目标链接 0；保留 7 处代码文本 UUID，另有“同上”承接 |
| 0170 三镜像逐字比较 | backlog 28 行、e2e-ledger 35 行、INDEX 14 行均包含 `S2｜`＋Spec 19 行完整状态，均为 v1.10 |
| 三处 0161 版本与历史误报排除 | 指定三处均 v0.5；架构 374 行的 v0.6 属概念历史版本，未当作 0161 错误；LCR Suite 自身 v0.6 保留 |
| 逐场景结构及正文核验 | 1a–3h 共 13 行，无重复／遗漏；已回读对应规范、Plan 和用例，详见上表 |
| `git diff --check -- <上述16份文件及3处镜像文件>` | exit 0；只覆盖已有跟踪差分的空白检查，不替代未跟踪文件或语义核验 |
| 补充扫描三份索引的全部本地路径 | 合计 19 份文件共 1497 处引用，另见批次外缺失：`docs/backlog/README.md:170` 指向 `inbox/20261114-0130-uiux-standard-audit.md`；`docs/qa/uat/INDEX.md:68` 指向 `inbox/prepack-closure-20261122/05-p160-smoke/`。均非 0170／TB-D3 引用，不纳入本次闭合条件；不宣称全索引链接全绿 |
| 构建／运行／UAT | 本轮均未执行；历史跑次不算本轮验证 |

修订剩余 L-03 后只需定向核对该句；G-DOC-B1 仍由 TB-D2 完成后交 TB-D4 独立裁定。
