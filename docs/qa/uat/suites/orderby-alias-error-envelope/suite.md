# UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE — `lucy_query` 排序维度别名支持与 MCP 错误信封一致性

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ORDERBY-ALIAS-ERROR-ENVELOPE` |
| 总账 ID | `REQ-0284`（P1，`v0.44.0` 同列车非核心；不入既有核心分母） |
| 目标 | 证明 `lucy_query`/`lucy_explain_query`（含 canonical `data_query_run`/`data_query_explain` 能力子集）按冻结参数对象与阶段顺序实现维度排序别名确定性绑定、类型化引用统一消费者、隐藏/未知公开等价类与恢复重验、Schema 描述双 Profile 一致，以及以 `REQ-0259` 为唯一生产者的逐载体统一信封增量（含可信上游分类与 `REQ-0212`/`REQ-0235`/`REQ-0236` 明细联合合同） |
| 合同回链 | [Spec v0.6-draft](../../../../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md)（SC-01–SC-10）· [Plan v0.6-draft](../../../../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md) · 常青需求池 [REQ-0284](../../../../backlog/entries/REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md) · 勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| 当前判定 | **NOT RUN** · v0.6-draft（已清零 R5 全部阻断项，待复审确权 S2；未获开发授权，未执行） |
| 必做面 | MCP · strict · Docker lean · `mip local`（实际 diff 命中热路径/共享响应提交则升级 `mip linked`） |
| cases / fixtures / runs | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## 必做／可选

| 必做 | 可选 |
|---|---|
| OAE-R0（环境与基线冻结）、OAE-01（SC-01）、OAE-02（SC-02）、OAE-03（SC-03）、OAE-04（SC-04）、OAE-05（SC-05）、OAE-06（SC-06）、OAE-07（SC-07）、OAE-08（SC-08）、OAE-09（SC-09）、OAE-10（SC-10） | 无 |

## 执行顺序

1. **OAE-R0 环境与基线冻结**：启动隔离 Docker lean 栈，记录镜像摘要、完整 Git SHA、`gitDirty=false`、KTX 版本、`tools/list` 原始 Schema（`canonical` 与 `X-MCP-Tool-Profile: legacy` 两态）；准备单源可见 Agent、多源含同名类 Agent、行权限受限 Agent、无 `lucy_query` 工具权 Agent、字段裁剪身份；冻结改前基线（独立基线镜像，同题 3 次计时与调用次数）。**实际 diff 风险复核**记录是否需 `mip linked`。
2. **别名绑定、安全复验与冲突矩阵（OAE-01–05）**：通过真实 `/mcp` 执行 `lucy_query`/`lucy_explain_query`，覆盖确定性乱序数据集与独立 SQL 有序真值（`asc`/`desc`/缺省、双键含唯一第二排序键、有效 `limit`/分页边界）、阶段 5.5 非法维度目标零转发、类型化引用与字段裁剪身份混合排序、Hive/KTX/本地 MySQL 入口臂、幂等 `N(N(x))=N(x)` 与反向声明顺序、带点声明可达拒绝、重复别名裁决、恢复/撤权竞态、隐藏/未知配对逐项一致。
3. **失败信封、可信分类与双 Profile（OAE-06–09）**：本地零上游臂 + 真实上游恰好 1 次注入臂分类计数；可信适配器映射 fixture（初始空→`unknown`）与上游自报 `reason`/文本伪造负控；逐载体 JSON 路径矩阵与唯一 `feedback` 落位、非对象 `data` 本地标量 vs 上游占位、`explain` 成功 `isError` 省略、成功业务 `error` 零改写、六项审计映射与 `trace_id` 同值；`canonical`/`legacy` 能力子集与 `REQ-0205` 完整工具面独立验证、旧名直调/未授权/独立授权、非法 Profile 头、会话不漂移、`gateway_*`；`REQ-0212` 四类发布权威子码+`detail_grain_internal_error` 回归+聚合对照成功+同步后原请求成交。
4. **回归、MIP 对照与清理（OAE-10）**：`mip local`（或 `mip linked`）对照使用改前/候选**独立数据卷或不可变快照**，同身份同数据各 10 轮交替，命中/未命中与等价合法请求基线，MCP/API 分列计时、调用次数、错误与恢复；核心回归臂全过（任一 FAIL 阻断 S5）；撤销临时凭据、恢复测试配置、`docker compose down` 保卷与清理证明。

## 边界

- 本套件只覆盖纯 MCP 面与必要 API/存储约定；不评导航 IA 或浏览器计时（本条不触及用户可见页面；WebUI 浏览器验收归 `REQ-0212` 套件）。
- **子合同 A（SC-01～SC-05、SC-08、SC-10）与子合同 B（SC-06、SC-07、SC-09、SC-10）分列判定**，任一子合同未过不得申请 S5。
- SC-07 的公开信封 `originLayer === "mcp_gateway"` 与 SC-08 的 `canonical` 能力子集断言绑定 `REQ-0252 Step B` 候选；Step B 合入前最高只能判 S4.1。SC-08 的完整工具面仍由 `REQ-0205` 独立 manifest 校验，不得以“仅两个查询工具”替代。
- SC-09 依赖 `REQ-0212` 合入；若其未就位，SC-09 NOT RUN/BLOCKED。
- SC-10 核心回归臂任一 FAIL 阻断 S5；不得写“或按实测如实登记”替代通过判定。
- 禁止用 vitest／CR／读代码冒充本套件 PASS；跑次不得写入 Bearer 明文或未脱敏凭据。
- 登记本套件 **≠** 开发授权；**≠** 可上线；**≠** 发布取证。

## 环境档位

`lean`（最低充分档；隔离 Compose 项目名 `lucy-uat-req0284` 与端口，复用 demo 模板 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml` 与既有 named volume；仅补齐不满足的确定性夹具）。`mip local` 保留改前/候选真实 MCP 耗时、调用次数、错误与恢复对照；若实际 diff 触及 `acl.ts`/`field-exposure.ts`/共享授权屏障/全局响应提交/共享失败投影，按 `DEVELOPMENT.md` 升级 `mip linked`。会话结束必须 `docker compose -f deploy/compose/<file>.yml down`（保留 named volume），仅在确认弃用数据后 `down -v`。

## 证据与总判定

按[测试台约定](../../CONVENTIONS.md)判定：每条用例保留脱敏 MCP 报文（**原始 JSON-RPC 回包**，非宿主展示文本）、独立 SQL 真值与有序行序列/聚合真值对照、JSON Schema 与六项映射校验输出、审计摘要（原始/规范化 `order_by` 摘要、内部等价类，无敏感值）、`mip local`/`linked` 对照表（隔离快照说明、命中/未命中与等价基线、各 10 轮、MCP/API 分列）、清理与凭据撤销/配置恢复证明。逐项全过且清理完成才可登记 PASS；有 Finding 按约定登记 `PASS WITH FINDINGS` 并写明范围。

## 风险与未覆盖

- `REQ-0252 Step B` 未合入时 SC-07/SC-08 的中性化/canonical 断言只能部分执行，须显式标注，不得用 legacy 结果替代 canonical 结论。
- 多连接/跨 Schema 同名列、带点声明、granularity、字段裁剪身份、撤权/目录刷新竞态：若 lean 夹具不足，按 Spec §2.2 以隔离小批量夹具或定向单测补充并标注；SC-04/SC-05 负控不得降级为纯单测草率判 PASS。
- KTX 版本差异可能影响上游 ORDER BY 错误文案；上游分类验收以“适配器结构化类型/码”为准而非文案子串，并记录 KTX/适配器版本；初始无结构化映射的真实 KTX 文本失败必须落 `unknown`。
- 本地 MySQL 重复投影名受引擎限制；重复声明“可绑定”不等于引擎必可执行，MySQL 引擎臂按 Spec §2.3 确定性拒绝规则纳入断言。
