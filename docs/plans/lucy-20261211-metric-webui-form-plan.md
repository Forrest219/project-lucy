# Lucy v0.42 WebUI 轻量指标清单与 Excel 迁移 Plan（Spec 02）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.42 指标清单套件 2/4） |
| 稳定 ID | REQ-0241 |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-11 |
| 基于材料 | [Spec 02](../specs/lucy-20261211-metric-webui-form-spec.md) v1.2 · [需求正文](../backlog/entries/REQ-0241-metric-catalog-webui-and-csv-import.md) |
| 状态 | S5｜UAT PASS 已收口（2026-12-13 Build 2；[跑次](../qa/uat/suites/metric-catalog/runs/2026-12-13-s5-build2/report.md) · [收口记录](../reviews/2026-12-13-req0240-0241-0242-s5-closure-record.md)；候选 `b62fc065`。≠ 可上线；≠ 发布取证） |
| 授权边界 | 2026-12-11 委托人发放 Wave 1（01+02）开发授权（S3）并已独立确认新增 `/metrics` 入口，明确要求**在独立开发分支 `feat/v0.50-metric-catalog` 实施与验证，禁止合入 `lucy-v0.41`**；不接入 `publish-coordinator.ts` 与 KTX 重载流 |
| 验收 | Spec 02 SC-01–SC-15（后端 API 单测＋Playwright 真实前台 1920×1080 浏览器验证 E1–E9＋设计系统门禁） |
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

## 本轮原生 Excel 修订（2026-12-12）

委托人明确要求 0.42 原生 `.xlsx` 导入与格式校验，当前范围为 xlsx 主入口＋CSV 兼容，取代此前 CSV-only/xlsx 后置口径。历史授权与已落分支事实保留；合同修订当时仅改文档；后续原型收敛开发已补解析器、模板及预检/提交校验，具体见下方开发记录。完整 UAT 仍未执行，不回填为合同修订当时已实现。资源预算与技术顺序按 Spec 02 v1.2，不冒充 12-11 既有批准。

## 0.42 代码合流历史（2026-12-12）

基础代码合入 `lucy-v0.42` 时的 S3、原生 Excel 待补及 Mac 锁屏阻塞只描述早期合流历史，已被后续实现与本轮 Docker 前台跑次取代，不得当作现值；原授权、源分支与工程检查见[合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。当前阶段与实测差异见头部及[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 原型收敛开发授权（2026-12-12）

委托人已认可 Readdy V7 的整体布局，明确“批准建议授权进行开发落地，暂时不建 Docker”。本批按 [跨页一致性审阅](../reviews/2026-12-12-metric-catalog-readdy-prototype-review.md) 在 `lucy-v0.42` 落地：保留单主表、双状态、三区渐进编辑与分步导入，复用现有 PageHeader、Data Grid、按钮及浮层；保持现有 `/metrics` 和已确认导航。

执行顺序为主页面与抽屉收敛、原生 Excel/CSV 模板与受限解析、必要的规范化预检/提交协议、静态与定向测试、隔离本地开发夹具中的真实前台浏览器检查。新增解析依赖限定为流式 ZIP 与 SAX XML 工具，不导入 Readdy 的独立组件、样式或状态管理。本批不启动或构建 Docker，不创建测试账户；本地夹具使用临时目录与现有开放模式路由合同，不连接现有实例或数据库。阶段仍为 S3，开发夹具检查不替代完整 Docker UAT 或发布取证。

## 本轮 Docker UAT 进展（2026-12-12）

原生 `.xlsx`、模板、受限解析与统一预检／提交已实现；真实 Docker 前台完成 XLSX／CSV 各 100 行导入并读回。继承的规范 Schema／字段往返与跨域移动第二次 rename 失败恢复仍实测失败（MC-G01–MC-G03）；完整 SC-06、SC-13–SC-15 格式、资源、故障与恢复矩阵尚待验，不以局部成功代替整套通过。阶段进入 S4.2。证据与测试判定见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；未收口。

## 夹具与验证约定

- 最低充分档：`lean`；选型事实源为 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。普通功能与权限验收使用少量指标/语义层夹具。REQ-0242 巡检性能另设 `scale` 局部性能臂：按合同小批量自建 500 指标＋2000 表元数据，不能用 lean 功能样本推定性能通过；不要求 target-3m／target-10k。
- 复用策略：优先复用本机 Docker compose 已有 named volume；专属小批量夹具在测试目录隔离创建，测后移除。本任务不执行 ensure、seed 或重灌已有数据。
- Compose 显式项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project>`；一次性用例用 `run --rm`，执行会话结束 `down` 并保留 named volume。

## 目标

基于 REQ-0240 的共享契约与原子存储层，交付独立 Fastify CRUD/导入/只读绑表选项接口（`webui/server/metrics.ts`）与 WebUI `/metrics` 轻量指标清单页（单主表 + 三区渐进侧滑抽屉 + 原生 Excel / CSV 导入弹窗），让业务方 30 秒内录入草稿指标、批量迁移旧 Excel 字典，同时支持治理方按需只读绑定语义层源表而不触碰发布流。

## 开工前置

1. REQ-0240（Spec 01）代码已在独立分支落地；迁入 v0.42 前核对差异、依赖与授权范围，尚未合流不记为当前列车已实现。
2. ~~委托人完成 Spec 02 终稿确权（S2），裁定 O2–O3~~ → **已满足（2026-12-11 推进至 S2）**；Q1–Q6 已在独立分支合同记为通过。本轮原生 Excel 合同取代 CSV 首版边界，Q1–Q6 已于2026-12-12按v1.2完成本次文档设计审查，测试台格式/恢复矩阵仍须实测；不把 12-11 记录当新分支已验。
3. ~~委托人对 `/metrics` 侧边栏导航 IA 变更（O1）给出独立明示确认~~ → **已满足（2026-12-11 委托人明示确认新增 `/metrics` 入口）**。
4. 2026-12-11 已发放 `REQ-0241` 开发授权（S3）；Q1–Q6 既有合同已通过，`/metrics` 导航清单已独立确认，不重复申请既有授权。

## 实施步骤

以下为待实现/待复验清单，不表示当前运行代码已经完成：

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 实现按域粒度写锁（跨域移动按字典序双锁防死锁）与 7 个 Fastify API（CRUD、`import-csv`、`binding-options`），接入 Admin 写 / Ops 只读鉴权守卫 | `webui/server/metrics.ts`、`webui/server/index.ts`（仅挂载路由） | 后端单测：SC-01、SC-05、SC-06、SC-07 |
| 2 | 实现前端 `/metrics` 列表页（搜索框遵守 IME 防中断、治理状态/绑表进度/业务域筛选、空态双引导、行操作） | `webui/src/pages/Metrics.tsx`、`webui/src/lib/metrics-api.ts` | 组件单测；`npm run lint:url-driven-input` |
| 3 | 实现三区渐进编辑抽屉（基础口径默认展开 4 必填、表与语义绑定折叠区级联下拉、Agent 避坑与校验折叠区）与 `button-feedback-honesty` 状态保护 | `webui/src/components/metrics/MetricDrawer.tsx` | 组件单测；SC-03、SC-04、SC-05、SC-10 |
| 4a | 复用同一导入Modal，原生xlsx主入口＋CSV兼容；下载xlsx模板（指标清单＋填写说明），选单一可见sheet/首行映射/明确忽略额外列，4必填、域标识示例、源坐标与隐藏/筛选行计数 | `webui/src/components/metrics/MetricImportModal.tsx`、模板工具 | SC-06、SC-14、E6/E9 |
| 4b | 惰性可取消worker；先容器中央目录预筛再有界流式解码，实际50MiB/1000条目，实际坐标64列/10000行/640000节点；禁止先按!ref物化整本；文本/公式/错误值/合并作用域矩阵 | 导入worker/纯解析模块（路径在实施时确定） | SC-14、SC-15；不安装依赖作为文档通过条件 |
| 4c | 统一规范JSON到兼容导入接口；2MiB/500非空行/字段长度与ID服务端重验，强制draft/unbound；默认行错零写/显式allowPartial（已有/受保护冲突按skip跳过不要求partial）；稳定错误分类；预检指纹失效与最终锁内重验 | `webui/server/metrics.ts`、`webui/src/lib/metrics-api.ts` | SC-06、SC-13；认证/废弃竞态负控 |
| 4d | 区分解析/预检取消与已发正式写入；写盘按域原子，故障回执列真实已写/失败/待重试，第二域失败不得假报全成功或零写 | 导入前后端及存储回执 | MC-G03、SC-15、E3/E4/E7 |
| 5 | 路由注册与（获独立确认后的）导航菜单入驻，所有技术字段 DOM 补齐 `translate="no"` | `webui/src/app/App.tsx`、`webui/src/app/navigation.ts`、`webui/docs/00-product-terminology-standard.md` | `npm run lint:design-system`、`npm run lint:terminology`、`npm run lint:ia-boundary`、`npm run typecheck` |
| 6 | 本机 Docker lean 栈执行真实前台浏览器 Playwright 验证（1920×1080），覆盖 E1–E9 并记录页面与 API 耗时，证据落盘 `docs/reviews/` | `docs/reviews/` 浏览器验证证据 | SC-02–SC-10、SC-13–SC-15、E1–E9；本轮已执行真实 Docker 前台局部路径，完整矩阵仍待验 |

## 浏览器验证

- 路由：/metrics
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 本轮前台局部证据与完整合同槽说明

上方机器可解析的“证据：未执行”仅指完整 E1–E9 合同矩阵尚未执行齐全，不表示本轮无浏览器跑次。真实 Docker 前台已执行局部路径，原生 XLSX／CSV 各100行导入成功，分列计时及未完成项见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；不将局部成功填成完整矩阵通过。

## 先前本地浏览器开发检查（历史）

原型落地阶段只做隔离本地前台开发检查，范围、实际默认桌面视口、各项结果及页面/API 分列计时见[开发记录](../reviews/2026-12-12-metric-webui-implementation.md)。当时未建 Docker 是历史约束；委托人其后已授权隔离 Docker 与临时身份，本轮前台跑次见上方证据，仍不主张完整 E1–E9 全部通过。

## 早期浏览器阻塞历史

早期合流的 Mac 锁屏与不创建账户限制只描述[历史合流跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-v042-merge-smoke/report.md)，已被委托人后续 Docker／临时身份授权与本轮真实前台验证取代，不得当作当前阻塞。保留历史证据，不将后续成功回填为早期通过；当前进展与未完成矩阵见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 合同差异与本轮实测

- `MC-G03`：跨域移动第二次 rename 故障已实测留下半写、未恢复原状态，须修复后按 SC-01 复验；多域导入也逐文件写，第二域I/O失败可已部分提交。导入不新增全批事务承诺，按 SC-15 核对实际已写/失败/回执/恢复；预检零写不等于I/O故障零写。
- `MC-G04`：原生 xlsx 是 0.42 必做功能。本轮已补 xlsx 模板、受限解析、格式校验和规范化预检协议，已在真实 Docker 前台完成 XLSX／CSV 各100行导入并读回；完整 SC-06、SC-13–SC-15 格式/恢复/规模矩阵仍待对应 UAT，不能用 CSV 或局部样本替代。
- 本轮已同步路由、导航图标、`admin/ui-usage.ts`、IA 事实表与系统手册；仅实现已确认 `/metrics` 清单，未增加其他导航。

## 验收

以 Spec 02 SC-01–SC-15 为准：
- 后端 CRUD、写锁、JSON字段重验/预检一致性与零发布耦合由单测和集成测试验证；后端只收JSON，不声称验证了原文件ZIP/公式/合并事实。
- 原生xlsx与CSV各100条真实样本按SC-06验证解析→自动预检与确认后写盘→页面完成的机器处理累计≤10秒；解析、浏览器端到端、后端API分列，写明阶段起止点，人工选表/映射/确认等待单列。
- 按SC-14覆盖文件/容器/映射/单元格/隐藏行/资源边界；按SC-15从坏文件拒绝走到合法模板成交，验证解析/预检可取消及正式请求回执真实性。文件10MiB、规范JSON2MiB、500行分别给拆批路径，不截断文字。
- WebUI `/metrics` 必须在本机 Docker lean 栈上以真实前台浏览器（1920×1080）逐项核对 E1–E9 并记录分列耗时，证据写入 `docs/reviews/`；单测通过不代替浏览器验证。

## 完成定义

- 后端 API、列表页、三区编辑抽屉、原生xlsx/CSV导入与xlsx模板全部落地，SC-01–SC-15 与静态门禁全绿。
- 真实前台浏览器覆盖 E1–E9 并在 `docs/reviews/` 留证。
- 形成收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 语义层缓存异常或目录为空时阻断业务录入纯文字指标 | `/api/metrics/binding-options` 异常降级返回 `{ connections: [], degraded: true }`，仅在折叠区提示不阻塞保存（SC-05） |
| 批量导入误覆盖已认证/废弃口径或旧预检被重用 | 服务端白名单、锁内重验与实际候选动作核对，默认skip且保护certified/deprecated；任一文件/表/映射/内容/策略变化使旧预检失效（SC-06／13） |
| 压缩伪小文件先展开占满内存 | 中央目录仅预筛；实际流式展开/共享字符串/扫描节点在通用库建整本对象前有界；worker可terminate与恢复，不能当作内存限额（SC-14／15） |
| 旧工作簿格式不符令合法治理方无路可走 | 给实际单元格/中文原因/修复建议与xlsx模板；只检查映射区，纯文字公式不当Excel公式，隐藏/筛选行计数透明；坏格式后合法模板成交（SC-15） |
| 正式请求发出后取消网络却假称未写 | 可取消只限解析/预检；正式写入必须等待实际回执或刷新核对，不声称已撤销事务（SC-15） |
| 跨域编辑指标时双文件写入出现死锁或半写 | 按 `domain` 字典序双锁只解决竞争，不证明事务；MC-G03 要求第二次写入故障注入与恢复验证，无重复/丢失后再通过 SC-01（SC-01） |
| 导航 IA 变更未经独立确认即合入 | 列为硬开工前置 #3，未确认前不得修改 `navigation.ts`（SC-09） |

## 修订记录

| 版本 | 日期 | 记录 |
|---|---|---|
| v1.2 | 2026-12-12 | 按委托人本轮要求纳入原生xlsx与格式校验，替代CSV-only现值；实施步骤/SC-13–15/失败恢复/资源预算补齐，保持S3和NOT RUN，不修改运行代码 |
| v1.1 | 2026-12-12 | 将独立分支合同导回0.42，代码未合流；当轮CSV首版说明现由v1.2要求替代，保留为历史 |

## 原型落地开发验证历史（2026-12-12）

页面/抽屉/导入解析和交互/真实指标 API 与存储定向测试 52/52，typecheck、build、五项 UI 静态门禁通过；button-feedback 存在未改动角色管理文件的既有 B4 失败。构建后的真实前台已跑通纯文字新建、坏 xlsx 拒绝后重选合法文件、Excel/CSV 映射预检确认、认证保护和零结果恢复，前端/API 计时分列。该开发阶段未建 Docker、未创建账户，临时服务已关闭；这是历史快照，后续隔离 Docker 实测已进行，当前返工与完整矩阵见头部及本轮跑次。详见[开发记录](../reviews/2026-12-12-metric-webui-implementation.md)。
