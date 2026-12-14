# Lucy v0.42 WebUI 轻量指标清单与 Excel 迁移 Spec（Spec 02）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec（v0.42 指标清单套件 2/4） |
| 稳定 ID | REQ-0241（[需求正文](../backlog/entries/REQ-0241-metric-catalog-webui-and-csv-import.md)） |
| 版本 | v1.3 |
| 日期 | 2026-12-11 |
| 阶段 | S5 |
| 状态 | S5｜UAT PASS 已收口（2026-12-13；[Build 2 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-13-s5-build2/report.md) · [S5 收口记录](../reviews/2026-12-13-req0240-0241-0242-s5-closure-record.md)；候选 `b62fc065`；原生 xlsx／CSV 导入、字段保真与跨域移动失败恢复及完整矩阵实测通过，真实前台各 100 行导入成功；MIP 按委托人豁免；目标列车 v0.42.0。≠ 可上线；≠ 发布取证） |
| 目标版本 | v0.42.0（P0 核心能力·Wave 1） |
| 配对 Plan | [`lucy-20261211-metric-webui-form-plan.md`](../plans/lucy-20261211-metric-webui-form-plan.md) |
| 前置依赖 | REQ-0240 / [`lucy-20261211-metric-catalog-schema-spec.md`](lucy-20261211-metric-catalog-schema-spec.md)（Spec 01） |
| 实施主体 | Lucy：`webui/server/metrics.ts` 独立 Fastify 路由 + `webui/src/pages/Metrics.tsx` 独立指标清单页。不接入 `publish-coordinator.ts` 重发布链路 |
| 授权边界 | 2026-12-11 委托人已独立确认新增 `/metrics` 侧边栏入口并发放 Wave 1 开发授权（S3），在独立分支 `feat/v0.50-metric-catalog` 实施与验证，禁止合入 `lucy-v0.41` |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「导航信息架构变更：委托人独立确认」「WebUI 新建／改版页」 |
| 本次优化计划版本 | v0.45.0（仅后继职责分授增量） |
| 本次优化批次 | P0 关联基线；增量以 REQ-0253 为准 |


## v0.45 职责分授后继合同（2026-12-12）

本条 `v0.42.0` 基础范围、原授权及 MC-G 差异编号保留；当前 S4.2 实测返工状态以头部与 Docker 跑次为准。本次仅添加 v0.45.0 计划标签；未来按职责授权的指标读取、普通维护、绑定及认证／废弃／删除，统一由 [REQ-0253 Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 与 [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) 承接。0241 基线的 Admin-only 写接口表不是未来职责分授规则，亦未被本次直接改变运行权限。0242 原 MCP 发现仍遵守 Agent 同源 ACL，不用 WebUI 账号职责替代。

后继实现须先补齐本条原存储一致性、字段往返及巡检等相关 MC-G 差异；不得把当前多文件逐次替换当作已实现事务，或用新职责需求替代旧差异收口。后继读投影、跨域移动、预演／幂等／中断恢复的增量验收以 0253 的 SC 为准；基线原 SC 与已有证据不重编号。本段仅登记 v0.45 后继合同，不实施该增量或其 UAT；不替代本条 v0.42 当前跑次。

## 0.42 范围与证据边界（2026-12-12）

- 委托人于 2026-12-12 将 REQ-0240、REQ-0241、REQ-0242 纳入 `v0.42.0`。保留原文件身份与 2026-12-11 独立分支授权历史；REQ-0243 仍为 `v0.50.0` 的 S1 草案，不随本批开发。
- 本次将 `origin/feat/v0.50-metric-catalog`（核对提交 `4405f686`）既有文档导回 `lucy-v0.42`，只对齐范围与合同。实现提交 `817ff773`（Wave 1）、`8b0917d4`（Wave 2）在前序文档导回时仍独立；本轮已将基础代码合入 `lucy-v0.42`，保留后续合同差异与未验收事实。
- 文档导回时的 S3／`NOT RUN` 是历史快照，已由本轮 Docker 实测取代，不得当作现值；分支既有单测与静态门禁仍不替代 UAT。当前 S4.2 与未完成矩阵见[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。
- 测试关联：[套件](../qa/uat/suites/metric-catalog/suite.md) · [用例](../qa/uat/suites/metric-catalog/cases.md) · [夹具](../qa/uat/suites/metric-catalog/fixtures.md)。SC 编号按对应 Spec 分别解释，不跨 Spec 合并为同一编号。
- 共享差异编号与完整性结论见 [2026-12-12 套件完整性审查](../reviews/2026-12-12-metric-spec-suite-completeness-review.md)；`MC-Gxx` 在三份 Spec／Plan 与测试台间共用，不另派同义编号。

## 原生 Excel 范围修订（2026-12-12 本轮）

委托人明确要求 0.42 面向常用 Excel 的治理方支持原生 `.xlsx`，并约束文件格式与校验。**当前合同改为原生 `.xlsx` 主入口、CSV 兼容入口**，取代先前“首版仅 CSV／xlsx 后置”的现值口径；先前记录仅作历史。本次资源预算与解析流程是此合同的实施约束，不回填为 2026-12-11 的用户批准事实。合同修订时独立分支仅有 CSV；其后委托人批准原型收敛开发，本轮已在 0.42 工作区补原生 xlsx、模板、受限解析与统一预检/提交协议。开发测试和本地前台检查见[落地记录](../reviews/2026-12-12-metric-webui-implementation.md)；本轮真实 Docker 前台已完成 XLSX／CSV 各 100 行导入；MC-G04 的完整格式／恢复矩阵尚待验，不能把局部成功写成整套通过。见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 0.42 代码合流历史（2026-12-12）

基础代码合入 `lucy-v0.42` 时的 S3、原生 Excel 待补及 Mac 锁屏阻塞只描述早期合流历史，已被后续实现与本轮 Docker 前台跑次取代，不得当作现值；原授权、源分支与工程检查见[合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。当前阶段与实测差异见头部及[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 本轮 Docker UAT 进展（2026-12-12）

原生 `.xlsx`、模板、受限解析与统一预检／提交已实现；真实 Docker 前台完成 XLSX／CSV 各 100 行导入并读回。继承的规范 Schema／字段往返与跨域移动第二次 rename 失败恢复仍实测失败（MC-G01–MC-G03）；完整 SC-06、SC-13–SC-15 格式、资源、故障与恢复矩阵尚待验，不以局部成功代替整套通过。阶段进入 S4.2。证据与测试判定见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；未收口。

## 夹具与验证约定

- 最低充分档：`lean`；选型事实源为 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。普通功能与权限验收使用少量指标/语义层夹具。REQ-0242 巡检性能另设 `scale` 局部性能臂：按合同小批量自建 500 指标＋2000 表元数据，不能用 lean 功能样本推定性能通过；不要求 target-3m／target-10k。
- 复用策略：优先复用本机 Docker compose 已有 named volume；专属小批量夹具在测试目录隔离创建，测后移除。本任务不执行 ensure、seed 或重灌已有数据。
- Compose 显式项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project>`；一次性用例用 `run --rm`，执行会话结束 `down` 并保留 named volume。

## 闭口层级

- 层级：功能合同
- 本条承诺：在 WebUI 提供轻量级「指标清单」管理页面与独立 Fastify CRUD API，支持业务人员通过单屏轻量表单录入指标（30 秒内完成）、通过原生 Excel（`.xlsx`）或兼容 CSV 批量导入旧字典、经格式校验和预检生成 `draft` 草稿，并支持数据治理方按需展开折叠区单向只读选择 `semantic-layer/` 源表、`measures`、`segments` 与 `columns` 完成渐进绑表。
- 本条出口：SC-01–SC-15（后端 API 单测 + 真实前台浏览器 Playwright 交互与计时验证 + `npm run lint:design-system` 通过 + `lint:spec-docs` 通过）。
- 不在本条出口：旧式 `.xls`、含宏 `.xlsm`、加密工作簿解析、断链巡检告警与 MCP 运行时工具（见 Spec 03）、`evals/` 联动与审计回流（见 Spec 04）、将指标清单接入发布工作台全量同步流、移动端窄屏适配。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md) and inherits Spec 01 terminology.

New terms:

- 指标清单（`Metric Catalog`）：WebUI `/metrics` 页面主标题与导航提案名。
- 基础口径 / 表与语义绑定（可选） / Agent 避坑与校验（可选）：三区渐进表单的固定分区标题。
- 绑表进度（`unbound` / `partial` / `bound`）：页面展示为「未绑表 / 部分绑定 / 已绑表」。
- Excel 指标模板：可下载的 `.xlsx` 工作簿，包含「指标清单」数据工作表与「填写说明」；不表示上传后自动认证。
- 导入预检：在写盘前查看工作表、表头映射、逐行问题与拟执行动作；预检成功不等于已导入。
- 仅导入有效行：治理方在看到全部行错误后显式选择的部分导入策略；默认关闭，不静默丢行。

Forbidden:

- 把 `/metrics` 页面称为「指标平台」「指标中心」「统一计算台」。
- 把「Excel / CSV 导入草稿」描述为「自动发布」或「已生效指标」。

工作表名、单元格地址、技术错误码、文件名与扩展名属于技术标识，DOM 必须防翻译；产品错误同时给中文原因与可执行修复建议。

所有技术标识（`name`、`connection`、`source`、`measure_ref`、`default_segments`、`eval_case_id`）DOM 节点必须带 `translate="no"`。

## Design System Compliance

### Referenced Specs

- [`webui/docs/design-system/25-new-page-blueprint.md`](../../webui/docs/design-system/25-new-page-blueprint.md)
- [`webui/src/components/ui/`](../../webui/src/components/ui/)（优先复用既有 Button / Input / Select / Drawer / Table / Badge / Tag 原语）
- [`docs/specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md`](lucy-20261128-design-system-enforcement-and-primitives-spec.md)

### What This Change Follows

- [ ] 遵循 `25-new-page-blueprint.md`：`PageHeader`、`AsyncRegion`、共享 Drawer、`.pl-data-grid`／`DataGrid`、`RowMoreMenu`；删除使用带影响说明的 `ConfirmDialog`，不堆砌仪表盘 KPI 卡片。
- [ ] 复用 `webui/src/components/ui/` 原语与 Token，提交前通过 `npm run lint:design-system`。
- [ ] 技术标识字段（`name`、`source`、`measure_ref`、`default_segments`）统一添加 `translate="no"`。
- [ ] 遵循 `button-feedback-honesty`：提交中按钮禁用防重、保存失败就地展示诚实错误并保留用户输入。
- [ ] Excel 导入沿用同一 Modal 的分区/级联控件；工作表与映射为表单控件，不新增菜单或页内分页 Tab；解析可取消，失败不清掉其余可用页面。

### Exceptions (If Any)

- 无。本页不引入自定义图表库或独立色彩体系。

### Follow-up Needed

- v1.2 原生Excel交互合同已于 2026-12-12 完成本次 Codex 文档设计审查，Q1–Q6通过；这不替代浏览器 UAT，运行实现与测试台仍未完成，也不回填为12-11历史批准。

- **导航 IA 变更（已获委托人独立确认，2026-12-11）**：依据 `AGENTS.md`「导航 IA 变更（强制）」，委托人已独立明示确认在「语义与知识治理」一级分组下新增二级菜单项「指标清单」（路由 `/metrics`），**不嵌入**发布工作台核心三栏流；既有独立分支已获开发授权；本轮合流已同步既有确认清单的侧边栏、路由、IA 事实表、用量映射与手册，没有新增其他导航。

## 交互合同

- 路由：/metrics
- 基准页：/skills
- 一件事：维护指标清单草稿与认证口径，支持单屏轻量录入、原生 Excel / CSV 批量导入旧字典，以及按需展开折叠区只读绑表。
- 状态：首访：首次进入且目录不存在时展示空态双引导（新建第一条指标与导入旧字典）；空：清单无指标时面板内写明原因并提供双引导入口；加载：首屏与筛选刷新期间列表区展示骨架加载态，Excel 解析/预检显示进行状态并允许取消，旧预检期间禁确认；错误：列表请求失败时面板内写明原因并提供重试按钮，绑表选项失败时仅在折叠区降级提示不阻塞基础口径保存，导入文件/格式/行错误在弹窗内列原因与修复并保留重选文件或下载模板路径；0 条：搜索或筛选无命中时写明当前筛选条件无匹配指标并提供一键清空筛选；成功：列表展示指标与治理信息，点击行或编辑打开三区侧滑抽屉；部分：指标处于未绑表或部分绑定态，或导入存在冲突/行错时，通过绑表进度与逐行报告说明未完成部分，行错默认禁确认，已有/受保护冲突按默认skip或保护策略跳过，显式仅导有效行只针对行错。
- 主动作：页头动作组仅「新建指标」为 primary（「导入 Excel / CSV」为次按钮）；侧滑抽屉与导入弹窗各自最多一个 primary 提交按钮；不做将指标清单接入发布工作台全量同步流，不做导入自动发布为已认证指标。
- 决定信息：列表行展示中文名、英文标识、同义词胶囊、业务域、治理状态、绑表进度（含源表与量度引用）、负责人与最近更新时间；抽屉头部展示当前治理状态与绑表进度；导入预检展示文件/可见工作表/表头映射/4必填要求、隐藏及筛选行计数、有效/冲突/受保护/错误条数和单元格地址/原因/修复建议；长说明可展开或悬停读取；变更使旧预检失效。
- 术语：本条新增「指标清单」「基础口径 / 表与语义绑定（可选） / Agent 避坑与校验（可选）」「绑表进度」（已登记于本 Spec Terminology Compliance），其余沿用已登记治理控制台术语。
- 台账：无新台账
- 状态维度：治理状态（草稿 / 已认证 / 已废弃）与绑表进度（未绑表 / 部分绑定 / 已绑表）相互独立展示，同一状态维度不得互相否定。

## 元素清单

- E1｜/metrics｜首访｜首次进入且目录不存在时展示空态双引导面板｜提供「新建第一条指标」与「导入旧字典」入口，无报错弹窗
- E2｜/metrics｜空｜清单无指标时展示空态说明面板｜面板内写明当前尚无指标记录，并展示双引导入口
- E3｜/metrics｜加载｜列表加载、Excel 解析与预检进行区域｜列表输入不丢失；导入解析可取消，进行中/失效预检不能确认，取消不写盘
- E4｜/metrics｜错误｜列表/绑表失败区与导入错误报告｜原因与重试就地展示；坏格式提供下载xlsx模板/重选修复路径，语义异常不阻塞纯文字录入，所有失败均不假报已导入
- E5｜/metrics｜0 条｜搜索或筛选无命中时展示空结果说明面板｜面板内写明当前筛选条件无匹配指标，并提供一键清空筛选
- E6｜/metrics｜成功｜指标清单表格、三区渐进编辑抽屉与 Excel / CSV 导入弹窗｜点击行或编辑打开侧滑抽屉，4 项人工必填（指标名称、业务域、口径说明、负责人；英文标识可自动生成）即可保存草稿；合法原生xlsx模板/旧工作簿单表映射/兼容CSV可导入，折叠区按需只读级联绑表
- E7｜/metrics｜部分｜未绑表/部分绑定徽章与导入逐行报告｜分别列行错及已有/受保护冲突；行错默认禁确认，已有/受保护冲突按skip/保护策略跳过不要求allowPartial，显式仅导有效行只针对行错；核对实际成功/跳过/错误数
- E8｜/metrics｜主动作｜页头「新建指标」primary 按钮、抽屉保存 primary 按钮与导入确认 primary 按钮｜同一动作组最多一个 primary，结构错/未预检/预检失效时禁确认，提交中禁用防重，不做自动发布或接入发布工作台同步流
- E9｜/metrics｜决定信息｜指标行核心列（中文名、英文标识、同义词、业务域、治理状态、绑表进度、负责人、更新时间）与导入预检汇总｜所有技术标识防翻译；导入可见所选表、映射、源单元格、错误/修复/部分策略及受保护条目，长文本可展开，抽屉展示双状态

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 1. 后端 API 契约（`webui/server/metrics.ts`）

所有接口独立挂载于 Fastify，使用按 `domain` 粒度的写锁（参照 `wiki-write-queue.ts` / `ktx-yaml-write-lock.ts` 思路）与 Spec 01 的原子写盘，**不调用** `publish-coordinator.ts`、`ktx-mcp-reload.ts` 或 `content-mirror.ts`。

| Method & Path | 用途 | 权限要求 | 关键行为与约束 |
|---|---|---|---|
| `GET /api/metrics` | 列出指标清单 | 治理只读（Admin / Ops） | 支持查询参数 `domain`、`status`、`bindingStatus`、`q`（大小写不敏感匹配 `display_name`/`name`/`synonyms`/`description`）；目录不存在返回 `{ items: [], domains: [], counts: { total: 0, certified: 0, bound: 0 } }` |
| `GET /api/metrics/:id` | 获取单条指标详情 | 治理只读（Admin / Ops） | 按 `id`（`<domain>.<name>`）返回完整 `LucyMetricItem`；不存在返回 `404` |
| `POST /api/metrics` | 新建单条指标 | 治理写（Admin） | 用 `metric-schema.ts` 校验；自动补全 `id` 与 `updated_at`；重复 `id` 返回 `409`；校验失败返回 `400` 结构化字段错误（见统一包络） |
| `PUT /api/metrics/:id` | 更新单条指标 | 治理写（Admin） | 支持修改业务字段、切换治理状态、增删表绑定；跨域移动时按字典序双域加锁原子更新源/目标两文件（防死锁） |
| `DELETE /api/metrics/:id` | 删除单条指标 | 治理写（Admin） | 从对应 `<domain>.yaml` 移除；不存在返回 `404` |
| `POST /api/metrics/import-csv` | 批量导入草稿 | 治理写（Admin） | 请求体上限 2 MiB、单次上限 500 行（超限返回 `413`）；支持原生xlsx解析后的规范化行 JSON（保留旧CSV接口兼容）和 `dryRun=true` 预检；默认 `allowPartial=false`，逐行错误默认零写；最终在锁内重验字段与冲突；落盘强制 `draft` + `unbound`；默认跳过冲突行且绝不静默覆盖 `certified` 条目 |
| `GET /api/metrics/binding-options` | 获取绑表下拉选项 | 治理只读（Admin / Ops） | **只读**读取现有 `semantic-layer` 缓存（`catalog-yaml-cache.ts`），返回 `{ connections, degraded, message? }`，失败时返回 `200 { connections: [], degraded: true }` 绝不阻塞基础口径保存 |

接口统一使用 Lucy Fastify 包络：成功为 `{ ok: true, data: <业务结果> }`，错误为 `{ ok: false, error: { code, message, detail? } }`。上表的对象形状是 `data` 内的业务结果；非法字段校验在 `detail` 返回字段级 `issues[]` 数组，由前端保持字段级反馈，不打印未经处理的内部错误。MCP 工具的协议外层另由 Proxy 负责，不复用此 HTTP 包络定义。

### 1.1 Excel / CSV 模板与工作表契约（Normative）

- **主入口**上传原生 `.xlsx`；兼容 `.csv` 文件或 CSV 文本。扩展名与实际 OOXML/文本内容须一致，以后缀＋ZIP/OOXML必要结构识别；浏览器 `File.type` 为空或 `application/octet-stream` 不能单独拒绝合法xlsx，也不能只信MIME/改后缀；普通ZIP或改后缀CSV均须拒绝。`.xls`、`.xlsm`、加密、损坏或伪装文件明确拒绝，并给“另存为 `.xlsx`／下载 Excel 指标模板后重填”的修复路径；不执行 Excel 公式、宏或外链，也不发送外链网络请求。
- **下载模板**为 `.xlsx`，默认可见数据表名「指标清单」，另有「填写说明」工作表；7 列固定顺序：`指标名称`、`英文标识`、`业务域`、`同义词`、`口径说明`、`业务公式`、`负责人`，填写区域预设为文本类型。可同时下载兼容 UTF-8 BOM CSV 模板。说明/隐藏/其他工作表不自动合并到指标数据。
- **4 项必填**为指标名称、业务域、口径说明、负责人。导入业务域为空必须报行错，不能静默写成 `general`；业务域使用 Spec 01 的合法技术域标识（如 `sales`，显示名可为“销售”），模板列出已有域标识/格式示例；旧字典填写“财务”等中文域值时定位原单元格，要求选择已有合法域或明确填写合法新标识，预览同时显示原值与拟用规范值，不擅自猜域。英文标识可按既有 slug 规则自动生成，但预览标明生成值并由治理方确认。同义词可选，支持中英文逗号/分号分隔。
- **旧工作簿**可显式选择 1 个可见工作表，表头固定为所选表第 1 行。存在可见「指标清单」时默认选中，否则让用户选择；未选表或没有可见表不能预检。不自动合并多个表，隐藏表不作为导入目标。首行若是标题或合并表头则不猜数据起点，提示复制到模板第1行表头下再导入。
- **表头与映射**：先去 BOM、首尾空白，再按标准列名建议映射，用户可将旧列名映射到标准字段。参与映射的表头为空/重复、缺必填映射、同一源列被映射到多个字段或同一目标字段收到多个源列时拒绝；额外列须明确列为“忽略”并确认，不能静默猜列或合并。完全空白的尾列忽略；显式忽略列不参与业务数据校验。
- **数据范围**为所选表中已映射列，包含被隐藏/筛选掉的非空行，均计入导入上限；预览单列这些行数并提示不想导入的行应先删除。全空白行忽略，源工作表名、实际 Excel 行号/列号/地址保留用于反馈；不把数据压紧后的序号当原始行号。
- **单元格约束**：表头及已映射数据区域不能包含合并单元格；映射数据单元格只接受文本或空值，数字/日期/布尔等类型不擅自转成标识，须报出地址并提示按模板文本录入。保留文字与前导零，不截断合法长文本；按共享 Schema 检查长度/格式。实际 Excel 公式节点（即使有缓存值）与 Excel 错误值为行错，不执行、不采信缓存；提示“复制后选择性粘贴为值，并按文本模板校验”。`业务公式` 中纯文本 `=SUM(...)` 可以保留为文字。说明表、未选表、显式忽略列中的样式/公式/合并不误判为业务行错误。

### 1.2 资源限制与解析顺序

以下数值是本轮合同的实施预算，须在实现与 UAT 中证明，当前未通过实测：

| 层次 | 限制与顺序 | 超限后的可执行路径 |
|---|---|---|
| 原始文件 | 读取前检查 `.xlsx`／`.csv` 文件 ≤10 MiB；随后校验实际文件类型，不仅凭 MIME | 指明文件过大/格式不符，拆小工作簿或下载模板，不能后台继续解析 |
| xlsx 容器预检 | 先读 ZIP 中央目录；条目 ≤1000、各条目声明解压大小累计 ≤50 MiB；拒绝加密/非法容器与不可信结构后才进入解压 | 整批零写，提示工作簿展开过大/结构异常及拆分重存模板路径 |
| 实际解码 | 在通用解析器构造整本对象前，按条目流式解压并计量**实际**累计输出 ≤50 MiB；不能只信中央目录声明。共享字符串等也计入总量，不能先无界物化 | 超界立即中断并释放 worker/缓冲；整批零写，不能先全量展开后才报错 |
| 工作表扫描 | 所选表实际坐标 ≤64 列、≤10000 物理行；实际扫描节点/单元格 ≤640000。按实际坐标/节点计数，不按夸大 `dimension`／`!ref` 铺矩阵，也不单凭虚高声明范围拒绝；只读取必要的表/关系/字符串数据，未选工作表不构建单元格对象 | 提示列/行范围过大，复制需要的数据到模板或拆批；不自动裁掉范围外内容 |
| 业务数据 | 去全空白行后 ≤500 行；标准字段全部满足共享长度/标识约束；规范化 JSON 请求 ≤2 MiB | 分别说明“500 行上限”或“规范化请求 2 MiB 上限”，给拆批路径；不能截断字段或静默丢行 |

解析器与 `.xlsx` 模板生成器按需惰性加载；解析在可终止 worker 中运行，主页面可继续响应，提供取消/重选；worker超时或崩溃归为可恢复解析失败，释放任务并可从模板重试，不让页面持续锁死。文件、工作表、映射或内容改变时取消旧任务，丢弃旧任务迟到消息；解析/预检取消或失败不能写盘；正式导入请求发出后不承诺可取消事务，终止网络不能提示“已取消且未写”，必须等待实际回执或刷新核对真实结果。worker 是响应性手段，不替代以上解压/扫描/对象分配边界；解析依赖选型与实现留在开发阶段，不以本次文档修改安装第三方库。

### 1.3 预检、错误分层与最终提交

- **统一协议**：原生 xlsx 在前端解码为标准 7 字段与源位置组成的行 JSON，通过兼容的 `POST /api/metrics/import-csv` 提交；保留原 CSV 请求语义，也可在不破坏旧客户端的前提下采用等价稳定接口。后端仅接受白名单业务字段/源位置，独立重验权限、必填、类型、长度、500 行、2 MiB、同批重复 ID 与已有条目冲突，不信任前端的 `valid`、规范化标记或统计。落盘强制 `draft + unbound`，不接受上传文件自授认证/绑定状态。原ZIP/公式/合并等文件事实由浏览器文件准入验证；后端只收JSON，不能声称重验了未收到的文件事实，源坐标/前端摘要不构成安全或校验证据。
- **零写预检**：`dryRun=true` 不创建或改写任何指标文件。文件/容器/结构错误（含映射不合、合并与资源超限）整批零写；逐行字段/类型/公式/错误值问题默认阻止确认，`allowPartial=false` 时任一行错误整批零写。用户看到全部问题后显式选择“仅导入有效行”（`allowPartial=true`），才可提交服务端重验后的有效集合。
- **错误报告**逐条给 `{ sheet, row, column, address, code, reason, suggestion }` 与拟执行动作；文件级错误无单元格地址时明确级别，不伪造坐标。至少区分文件类型/加密损坏、资源上限、表头映射、合并、公式/错误值、单元格类型、必填/格式长度、批内重名、已有冲突和受保护条目；用中文原因与修复建议，不只抛解析库异常。
- **预检新鲜度**绑定文件指纹、工作表、映射、规范化内容/候选集摘要、冲突策略和 `allowPartial`；任一改变即清掉旧报告并禁确认，要求重新预检。客户端报告不能替代最终服务端校验。
- **最终重验**先验 Admin 写权限，再在按域有序锁内读取最新指标目录，重新校验全部行/候选动作与冲突；若数据变化使用户确认过的动作集合失效，零写返回实际变更报告，要求重新预检。只有最终报告对应的有效集合可写入，响应列实际导入、跳过、受保护和错误数，不能沿用旧 dryRun 数字冒充完成。
- **冲突策略**：`skip` 默认跳过已有 ID；`overwrite_draft_only` 只能覆盖当前仍为草稿的条目。`certified` 与 `deprecated` 始终受保护，无论预检后是否发生并发变更。原生 xlsx 与 CSV 使用完全相同的保护/错误/权限策略。
- **写盘故障边界**：上述格式/结构/行错“零写”是提交前校验保证，不代表多域导入已有全批事务。导入按域有序锁＋单文件原子写；若后续域发生 I/O 失败，必须核对并诚实返回实际已写/失败/待重试集合、保留恢复/重试路径，不能把部分成功报告为全成功或“零写”。跨域移动仍遵守原 SC-01 的原状态恢复合同，差异统一记 MC-G03。

### 1.4 稳定错误分类与展示

字段/ID 校验沿用 Spec 01 的 `METRIC_SCHEMA_INVALID`（字段级 issues）与 `METRIC_ID_DUPLICATE`；文件与预检新增以下稳定分类，不依赖解析库异常文案。每条仍须有中文原因、源位置（适用时）与修复建议。

| 分类码 | 适用情况 |
|---|---|
| `METRIC_IMPORT_FILE_UNSUPPORTED` | 不支持扩展名、实际类型不符或伪装文件 |
| `METRIC_IMPORT_FILE_ENCRYPTED` | 加密工作簿，提示移除密码后另存xlsx |
| `METRIC_IMPORT_WORKBOOK_INVALID` | ZIP/OOXML损坏、缺必要结构或没有可选可见工作表 |
| `METRIC_IMPORT_LIMIT_EXCEEDED` | 资源超限，`detail.limitKind` 区分文件/条目/解压/坐标/扫描/业务行/JSON限制 |
| `METRIC_IMPORT_MAPPING_INVALID` | 参与映射表头空/重复、缺必填、映射歧义、未确认忽略列 |
| `METRIC_IMPORT_MERGED_CELL` | 所选表表头或映射数据区存在合并单元格 |
| `METRIC_IMPORT_FORMULA_CELL` | 实际Excel公式单元格，不采信缓存结果 |
| `METRIC_IMPORT_CELL_ERROR` | Excel错误值单元格 |
| `METRIC_IMPORT_CELL_TYPE` | 映射字段为非文本类型或不合字段类型 |
| `METRIC_IMPORT_PREVIEW_STALE` | 文件/映射/内容/策略或服务端候选动作发生变化，需重新预检 |

已有/受保护ID冲突作为动作 `skip`／`protected_conflict` 报告，并不自动成为需要 `allowPartial` 的行错误；格式/字段/同批重复等行错才进入 `rowErrors`。不能把所有“未导入”统称校验失败。

## 2. WebUI 页面与三区轻量表单设计

### 2.1 列表页（`/metrics`）
- **顶部工具栏**：
  - 搜索框（即时搜索中文名、英文名、同义词、口径说明）；
  - 双维度快捷筛选：`治理状态`（全部 / 草稿 / 已认证 / 已废弃）× `绑表进度`（全部 / 未绑表 / 部分绑定 / 已绑表）+ `业务域` 下拉；
  - 主操作按钮：`新建指标`、`导入 Excel / CSV`。
- **列表列定义**：指标名称（含同义词胶囊）、业务域、治理状态徽章、绑表进度（已绑表时展示 `source.measure_ref`）、负责人、最近更新、行操作（编辑 / 认证 / 废弃 / 删除）。
- **空态设计**：目录尚无指标时，提供清晰的「新建第一条指标」与「导入 Excel / CSV」双引导，无营销装饰。

### 2.2 三区渐进表单（Drawer / 侧滑抽屉，不跳离列表上下文）

| 分区 | 默认展开 | 字段 | 控件与交互 |
|---|---|---|---|
| **1. 基础口径** | **展开** | `display_name`（必填）、`name`（自动生成 `snake_case` 可改）、`domain`（可新建下拉）、`synonyms`（Tag 回车录入）、`description`（必填）、`business_formula`、`format`（数值/货币/百分比 + 小数位）、`governance.owner`（必填，记住上次值）、`governance.status` | 满足 4 项人工必填（指标名称、业务域、口径说明、负责人；英文标识可自动生成）即可保存为 `draft`，业务人员 30 秒内完成录入 |
| **2. 表与语义绑定（可选）** | **折叠** | 开关「绑定到语义层表」→ 展开：`connection`、`source`（级联下拉自 `/api/metrics/binding-options`）、实现方式单选（下拉选已有 `measure_ref` 或手写 `expression.sql`）、`default_segments`（多选标签）、`default_time_dimension`（优先标出 `role: time` 列）、`allowed_dimensions`（多选） | 未开启时 `binding.status = unbound`；仅选源表未写公式时自动标为 `partial`；填写完整标为 `bound` |
| **3. Agent 避坑与校验（可选）** | **折叠** | `ai_context.instructions`、`ai_context.caveats`（逐条添加负向约束）、`verified_queries`（典型问法列表 + 可选 `eval_case_id`） | 为 Spec 03（MCP）与 Spec 04（Evals）预留结构化录入入口 |

### 2.3 Excel / CSV 批量导入向导（同一 Modal）

1. 下载 `.xlsx` 标准模板或上传原生 `.xlsx`；CSV 作为兼容选项。就地说明支持格式、7 列/4 必填与 500 行上限，格式错误可重选或下载模板修复，列表及纯文字录入继续可用。
2. 容器预检通过后在 worker 解析，选择 1 个可见工作表、检查首行映射并确认忽略的额外列；展示实际行地址、自动生成英文标识和隐藏/筛选行计数。解析可取消，不新增菜单或分页 Tab。
3. 运行 `dryRun`；报告有效/错误/冲突/受保护数量与每行原因和修复。结构错误不能确认；行错默认不能确认，看到完整报告后可显式“仅导入有效行”。已有/受保护冲突按skip/保护策略跳过，不要求allowPartial。长信息可展开读取。
4. 文件/表/映射/内容/策略一改即作废预检。最终提交时按钮禁重复，服务端在锁内重验后写盘为 `draft + unbound`；失败保留修复上下文，成功以实际报告回显，不自动发布或认证。

## 3. 核心流程（伪代码）

```text
# ---- 独立 CRUD 保存（零耦合 publish-coordinator）----
on PUT /api/metrics/:id (payload):
  requireAdminWrite(identity)                            # Ops 只读；先裁权限再写盘
  validated = parseMetricItem(payload)                  # Spec 01 shared schema
  old = loadMetricById(id)
  if not old: return 404 structuredNotFound()
  domains = sortUnique([old.domain, validated.domain])
  with orderedDomainWriteLocks(domains):
    snapshots = readDomainBytes(domains)
    changes = removeOldAndUpsertNew(snapshots, old, validated)
    validateAllDomainDocuments(changes)
    try:
      persistChangesWithFailureRecovery(changes)         # 跨域双文件合同；MC-G03 尚未修复
    catch writeError:
      restoreOriginalDomainBytes(snapshots)
      return structuredWriteFailure()                  # 原状态不变，不返回成功
  return 200 validated                                  # 不触发 ktx reload / publish

# ---- 只读绑表选项 ----
on GET /api/metrics/binding-options:
  # 复用既有只读缓存，失败时降级返回空列表＋提示，不阻断纯文字录入
  sources = readSemanticLayerOverlaySummariesReadOnly(contentPaths)
  return 200 { connections: groupByConnection(sources) }

# ---- 原生 xlsx 受限解析；全部阶段取消/失败均不写盘 ----
on importFileChanged(file):
  cancelPreviousWorkerAndInvalidatePreview()
  if file.bytes > 10MiB: return fileErrorWithRepair()
  if actualType(file) not in [OOXML_XLSX, UTF8_CSV]: return supportedFormatRepair()
  if type == OOXML_XLSX:
    directory = readZipCentralDirectoryBeforeInflate(file)
    assertSafeUnencryptedContainer(directory, maxEntries=1000, maxDeclaredBytes=50MiB)
    worker = startLazyCancelableWorker(jobId)
    workbookMeta = streamDecodeRequiredParts(file, actualByteBudget=50MiB)
    selectedSheet = requireOneVisibleSheet(workbookMeta)
    header = readFirstRowWithinCoordinateBudget(selectedSheet, cols=64, rows=10000, cells=640000)
    mapping = requireUnambiguousMapping(header, requiredFields=4, confirmIgnoredColumns=true)
    rows = decodeMappedTextCellsWithSourceAddresses(selectedSheet, mapping)
    # 不执行公式/宏/外链；真实公式/错误值是行错；合并/容器/映射超界是结构错
  else:
    rows = parseCsvTextWithEquivalentFieldAndSourceRules(file)
  rows = discardAllBlankRowsButRetainHiddenFilteredDataRows(rows)
  assertBusinessBudget(rows, nonblankRows=500, normalizedJsonBytes=2MiB)
  if jobId != currentJobId: discardResult()
  candidateFingerprint = hash(file, selectedSheet, mapping, normalizedRows, policies)
  showPreviewInputs(rows, generatedIds, hiddenFilteredCounts)

# ---- 后端统一预检/提交；前端是否解析成功不构成授权或校验凭据 ----
on POST /api/metrics/import-csv ({ rowsOrCsv, dryRun, conflictPolicy="skip", allowPartial=false, previewContext }):
  requireAdminWrite(identity)
  assertRequestBytesAtMost(2MiB)
  rows = normalizeWhitelistedFieldsServerSide(rowsOrCsv)   # 不接受自授 certified/bound
  assertNonblankRowsAtMost(500)
  if invalidJsonShape(rows): return zeroWriteErrorReport() # 不声称重验原ZIP/公式事实
  with orderedDomainWriteLocks(candidateDomains(rows)):
    latest = loadLatestMetricCatalog()
    report = validateTypesRequiredLengthsDuplicatesAndConflicts(rows, latest, conflictPolicy)
    if dryRun: return 200 reportWithCandidateContext(report) # 零写
    if previewContext no longer matches candidateActions(report):
      return 409 zeroWriteReportRequiringNewPreview(report)
    if report.rowErrors and not allowPartial: return 400 zeroWriteReport(report)
    toWrite = report.currentlyValidAndExplicitlyConfirmedRows
    assert every existing certified/deprecated item is protected
    forceDraftAndUnbound(toWrite)
    written = []
    for domainBatch in groupByDomain(toWrite):
      try:
        atomicSaveOneDomain(domainBatch)
        written.push(actualWrittenRows(domainBatch))
      catch ioError:
        return honestPartialIoFailure(written, failedDomain, pendingDomains, recoverySteps)
        # 未承诺多域导入事务；不可误报全成功或全部零写，MC-G03
  return 200 actualImportSummary(report)
```

## 4. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 纯 MCP 查数与报告查看路径独立运行 | 本 Spec 不改 MCP Proxy 与报告路径，行为完全一致 | ＝ | SC-11（未修改 `webui/server/proxy/`） | — |
| P2 治理方 | 指标字典停留在外部 Excel，需人工对照语义层表结构维护 | 可在 WebUI 通过轻量表单、原生xlsx与CSV导入维护指标；格式不合可定位修复或用模板恢复，默认行错不写与显式有效行导入可区分，按需绑表不触发重发布阻塞 | ↑ | SC-01–SC-08、SC-13–SC-15 | — |
| P3 运维方 | WebUI 增删页面需保证不拖慢首屏与发布流程 | 指标路由独立、无常驻后台轮询，零新增运维部署步骤 | ＝ | SC-09、SC-10 | — |
| P4 管理层 | 无法在平台内直观查看指标清单与绑表覆盖现状 | 可在列表页按治理状态与绑表进度筛选查看指标盘点情况 | ↑ | SC-02、SC-06 | — |

## 5. 验收与完成定义（SC-01–SC-15）

使用 Docker compose lean 夹具；WebUI 表面必须执行真实前台浏览器 Playwright 验证并记录首屏与交互耗时：

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | `GET/POST/PUT/DELETE /api/metrics` 完整 CRUD 与并发写锁测试通过；跨域第二次写入失败时源/目标均保持移动前字节与逻辑状态，无重复/丢失；非法输入返回 `400`，重名返回 `409` | 后端单测 |
| SC-02 | 前台浏览器打开 `/metrics` 首屏渲染正常，空态与非空态均可按治理状态、绑表进度、同义词关键字筛选（记录页面与 API 耗时） | Playwright 浏览器验证 |
| SC-03 | 业务快速路径：仅填基础口径 4 项人工必填（指标名称、业务域、口径说明、负责人；英文标识可自动生成）保存 `draft` 成功，页面即时回显并落盘 YAML | Playwright 浏览器验证 |
| SC-04 | 渐进绑表路径：展开折叠区，`/api/metrics/binding-options` 正确加载 `demo-mysql.superstore_orders` 的 `measures`、`segments` 与 `columns`，保存为 `bound` 成功 | Playwright 浏览器验证 |
| SC-05 | 语义层加载失败或为空时，绑定区降级提示，基础口径纯文字录入仍可正常保存（主路径可用性优先） | 单测 + 浏览器验证 |
| SC-06 | 原生 `.xlsx` 与 CSV 各导入 100 条合法指标：预检准确报告冲突/行错与受保护项；解析→自动预检与确认后写盘→页面真实完成的机器处理累计 ≤10 秒（不计人工选表/映射/确认等待），强制 `draft + unbound`，不覆盖已认证/废弃条目；解析、浏览器端到端、后端 API 耗时分列，记录各阶段起止点与累计口径，人工等待单列 | 后端单测 + 真实前台浏览器计时 |
| SC-07 | 在 `/metrics` 执行新建/编辑/删除时，验证 `semantic-layer/` 文件零变更，且未触发 `publish-coordinator` 或 `ktx` 重载 | 集成测试 |
| SC-08 | `npm run lint:design-system` 零报错；技术字段 DOM 含 `translate="no"` | 门禁 |
| SC-09 | 未获导航 IA 独立确认前不合入运行时侧边栏改动；确认后侧边栏可达 `/metrics` 且无权限账号被拒绝 | 浏览器验证 |
| SC-10 | 首屏与表单交互均遵循 `button-feedback-honesty`（提交中禁用防重、失败诚实报错） | Playwright 浏览器验证 |
| SC-11 | 本 Spec 差分不修改 `webui/server/proxy/` 与 `semantic-layer/` | 差分检查 |
| SC-12 | `lint:spec-docs` 通过 | 门禁 |
| SC-13 | 文件/表/映射/内容/策略/候选集改变使旧预检失效；dryRun及提交前校验错误零写；最终服务端锁内独立重验，覆盖预检后草稿转认证/废弃或新增冲突的竞态，不信前端 valid/认证状态/旧统计 | 后端故障/并发单测 + 浏览器验证 |
| SC-14 | §1.1–1.3 的原生xlsx/CSV格式、4必填、表头映射、文本类型/前导零、真实公式与文字公式、错误值/合并作用域、隐藏筛选行、类型伪装/损坏加密及10MiB/ZIP1000项/50MiB实际展开/64列/10000行/640000节点/500业务行/2MiB JSON边界矩阵可检出；下载xlsx模板可直接填写上传，结构错零写 | 受限解析单测 + 后端单测 + 浏览器验证 |
| SC-15 | 坏格式/结构/超限被拒后，错误包含工作表/实际坐标/代码/原因/修复建议；用户重选或下载模板、改正后合法xlsx可成交；行错默认零写，显式仅导有效行才部分成交；可取消解析/预检且迟到结果不复活旧预检；正式写入不假称可撤销；第二域I/O失败报告实际已写/失败并可恢复重试，列表/纯文字/MCP主路径仍可用 | 真实前台浏览器恢复旅程 + 后端零写核对 |

## 合同差异与本轮实测（2026-12-12）

| GAP | 规范合同 | 当前实现与实测 | 闭合要求 |
|---|---|---|---|
| MC-G03 | 跨域移动失败恢复原状；多域导入按域原子并诚实报告写盘部分失败 | MCAT-06 第二次 rename 故障实测跨域移动未恢复原状态，留下半写；多域导入的后续域 I/O 失败回执仍须独立完成矩阵，不以该移动失败推定所有导入故障结果 | SC-01 验移动回滚；SC-15 对第二域导入I/O失败核对实际写盘/回执/恢复，不把预检零写或写锁当全批事务 |
| MC-G04 | 0.42 必须有原生xlsx主入口、xlsx模板与§1.1–1.3完整校验；CSV兼容 | 原生 xlsx／模板／受限解析／统一预检已实现；本轮真实前台 XLSX／CSV 各 100 行导入成功。完整格式、资源、冲突和故障恢复矩阵仍待验 | 按 SC-06、SC-13–SC-15 补齐完整矩阵；不得用 CSV 或100行局部成功代替全部原生xlsx验收 |

## 6. 待裁定项（Open Questions）

| 编号 | 问题 | 候选方案 | 裁定／默认倾向 |
|---|---|---|---|
| O1 | **导航 IA 独立确认**：是否在「语义与知识治理」一级分组下新增二级入口「指标清单（`/metrics`）」？ | A. 新增二级入口「指标清单」；B. 暂不改侧边栏，仅通过直达链接或二级页签灰度 | **已裁定＝A**（2026-12-11 委托人独立明示确认「需要增加入口」） |
| O2 | Ops 角色对 `/metrics` 的权限边界？ | A. Admin 可读写，Ops 只读浏览（隐藏新建/编辑/导入按钮）；B. Admin 与 Ops 均可读写 | **已裁定＝A**（2026-12-11 随 Wave 1 终稿确权采纳默认 A） |
| O3 | 0.42 原生Excel导入及解析边界 | 原生 `.xlsx` 主入口＋CSV兼容；前端惰性可取消worker受限解析为统一JSON，服务端独立重验 | **现行要求：原生xlsx纳入0.42**（2026-12-12 委托人明确要求）；取代先前CSV首版/xlsx后置口径；具体资源预算为本轮实施合同，旧结论只保留历史 |

## 7. 变更记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.2 | 2026-12-12 | 按委托人本轮要求纳入原生xlsx主入口与CSV兼容、模板/格式/资源/预检/恢复合同，替代CSV-only现值；新增SC-13–SC-15；合同修订时 MC-G04 待实现、未合流／未UAT 是历史快照，后续实现与当前阶段见头部 |
| v1.3 | 2026-12-13 | UAT Build 2 PASS 后按测试台收口推进 S5（收口记录已落盘）；头部与全部镜像同批登记，2026-12-12 FAIL 保留不改写 |
| v1.1 | 2026-12-12 | 纳入 v0.42.0；导回独立分支合同并保持 S3，登记测试台待执行与代码未合流；补齐夹具复用和文档一致性要求 |
| v1.0 | 2026-12-11 | 委托人批准 Wave 1（01+02）零运行时风险管理面方案，O1–O3 全部闭合，推进至 S2（终稿已确权，待 Q1–Q6 评审与 S3 开发授权） |
| v0.3-draft | 2026-12-11 | 回写委托人独立明示确认 O1＝A（在「语义与知识治理」下新增 `/metrics` 二级入口） |
| v0.2-draft | 2026-12-11 | 补齐 REQ-0241 与配对 Plan 关联、API 权限矩阵、CSV UTF-8 BOM 与冲突保护策略、O1–O3 待裁定项 |
| v0.1-draft | 2026-12-11 | 初版草案落盘：确立独立 Fastify CRUD API、三区渐进表单、CSV 批量导入与只读绑表联动，标注导航 IA 需独立确认 |

## 2026-12-12 原型收敛开发历史记录

委托人已批准[一致性审阅建议](../reviews/2026-12-12-metric-catalog-readdy-prototype-review.md)并授权落地，明确暂时不建 Docker。本轮复用 Lucy 原有组件与导航，完成指标页、渐进编辑及原生 Excel/CSV 导入开发；52 项定向测试、类型检查与构建通过，真实前台隔离夹具已验证录入、坏文件恢复、导入及保护路径。按钮反馈检查存在无关角色管理代码的既有 B4 失败；当时完整 UAT 尚未执行，S3 是该开发阶段历史快照；当前已进入 Docker 实测失败返工的 S4.2，见头部与本轮跑次。详细范围、分列计时和限制见[开发记录](../reviews/2026-12-12-metric-webui-implementation.md)。
