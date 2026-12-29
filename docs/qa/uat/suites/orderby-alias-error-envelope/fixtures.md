# 夹具 — `UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE`

| 项 | 值 |
|---|---|
| 档位 | `lean`（最低充分档；不启用 `target-10k`/`scale`） |
| Compose | `deploy/compose/docker-compose.demo.yml`，隔离项目名 `lucy-uat-req0284` 与独立端口（开跑前记录实际端口映射）；`docker compose down` 保卷 |
| 镜像 | 候选 `project-lucy:demo`（记录完整 `LUCY_GIT_SHA`、`LUCY_GIT_DIRTY=0`）；改前对照使用独立基线镜像/镜像标签并记录完整 SHA |
| KTX / 适配器版本 | 记录镜像内 KTX 实际版本（基线 2026-12-18 线上为 KTX 0.16.0）及上游适配器 contractVersion；映射 fixture 按 `(adapter,contractVersion,rawCode)` 冻结 |
| 语义目录 | 复用 demo 模板 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml`；缺少的确定性数据/隐藏列/多来源同名/明细未同步场景在隔离栈内追加小型测试来源与表（不入库，随隔离栈清理） |
| 身份 | 临时 owner 管理员 + 单源可见 Agent + 多源含同名类 Agent + 行权限受限 Agent + 无 `lucy_query` 工具权 Agent + 字段裁剪身份（含跨连接同名来源）；各自短期 MCP token；凭据只存隔离栈与 `inbox/req0284-uat/`，不入库、不在证据中写明文；跑后撤销 |
| 数据卷 | 改前/候选各自独立 named volume 或不可变快照；跑次结束 `docker compose down` 保留；确认弃用才 `down -v` |

## 测试夹具要素（确定性冻结，跑前写入 evidence）

1. **确定性数据集（示例，实际值随隔离夹具冻结后落 evidence）**：至少 1 张含中/英文业务维度（如 `flow_type`、`region`）与度量（doc_key/count）的表；行序刻意打乱，构造主排序键并列组（同 `flow_type` 多行，第二排序键值唯一且不同），并准备 `limit` 截断内外各一行；冻结完整预期有序行序列与独立 SQL 结果，**唯一第二排序键**避免并列顺序不确定。
2. **字段裁剪与隐藏列**：至少 1 个受限隐藏/未暴露列、1 个未授权列、1 个“未知列”对照（同一可见来源）；裁剪身份下合法混合排序请求；构造 `measures[].expr` 引用隐藏列的表达式依赖夹具；另准备无关来源存在裁剪配置的对照。
3. **多来源同名**：多源身份可见范围内两个来源各有同名列（如 `flow_type`/`region`），用于 SC-03 多来源歧义负控、SC-04 边界与 SC-05 跨连接同名。
4. **撤权与目录刷新**：可在隔离栈管理端对测试 Agent 执行授权编辑保存（撤权/恢复）；支持授权后、下发前、恢复等待可控等待点的撤权竞态；目录代次变化通过授权保存/目录刷新触发（不自动 reindex）；记录时序与零下游计数。
5. **明细未同步与原因映射**：按 `REQ-0212` 夹具口径构造四类发布权威夹具（`index_not_synced`/`recovery_pending`/`execution_unconfirmed`/`generation_mismatch`）及既有 `no_grain`/`row_identity_unproven`/`definition_invalid`/`definition_or_generation_unavailable`/`grain_not_exposed`、`detail_grain_internal_error`（REQ-0235 D2）对照；在隔离栈无法构造的类别登记 `BLOCKED`/缺口并注明，不得以单测替代主张 S5 PASS。
6. **上游失败注入（隔离可控）**：通过隔离可控上游/适配器替身（非生产凭据）执行：① 已登记 `(adapter,contractVersion,rawCode)` fixture（测试专用登记映射，验收后清理）；② 真实 KTX/Hive 纯文本 ORDER BY 失败（无结构化映射）；③ 上游自报 JSON `reason`/`code` 与文本含 `Access denied`/`timeout`/`ORDER BY`/隐藏表名/SQL/堆栈/凭据；注入记录恰好 1 次代理转发与 1 次返回，分别统计代理转发/编译/DB 执行次数；无自动重放。
7. **改前基线**：保留独立基线镜像/标签与独立数据卷或快照；同身份同数据、命中/未命中任务、等价合法请求基线，各 10 轮交替计时（MCP/API 分列）、调用次数、错误与恢复；避免撤权/同步污染对照。

## 清理与恢复

- 撤销所有临时 MCP token/凭据（记录撤销时间）；
- 恢复隔离栈测试配置（授权编辑/开关/适配器替身）；
- `docker compose down` 保卷并记录项目/容器清理证据，确认弃用数据后才 `down -v`；无遗留无主容器。

## 未覆盖 / 限制

- 若候选尚未包含 `REQ-0252 Step B`，SC-07 的 `originLayer` 与 SC-08 的 canonical 能力子集断言只能标注 NOT RUN（legacy 结果不得替代）。
- 若 `REQ-0212` 未合入，SC-09 标注 NOT RUN/BLOCKED。
- 本地 MySQL 重复投影名受引擎限制，按其既有规则如实记录结果，不承诺必定成交。
- 不新增超出 lean 档的数据规模；不跑 `target-10k`/`scale`。

<a id="upgrade-0451"></a>

## v0.45.1 · LUCY-058 · OAE-11～13

建合成财务表，列为项目、业务序号、金额及数值项目码（与项目一同显式分组）。乱序装入 (甲,20,7)、(乙,10,4)、(甲,20,5)、(丙,20,3)、(丁,30,8)；另加行策略排除的 (甲,20,100)。显式授权业务顺序，第二键以确定性数值项目码甲=1、乙=2、丙=3、丁=4 升序。治理方发布并显式选择获准度量 MIN(业务序号) 的结果别名作为首键，禁止代理自行补聚合。负控撤去度量绑定，按裸业务序号排序，即使数据相同也要拒绝。另将第二个甲的序号改成 40，仍用无证明定义，禁止隐式拆成两个甲。固定 limit=3 与 25 各成一组。缺少目标方言时标 BLOCKED。
