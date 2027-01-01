# Lucy Test Layers And Release Gates

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy Test Layers And Release Gates |
| 文档类型 | Testing / Release Gate Spec |
| 版本 | v0.1 |
| 撰写日期 | 2026-06-21 |
| 适用范围 | Lucy runtime compatibility、platform smoke、business eval 和 release gate 分层 |

## 1. Principle

Lucy 的测试分三层，不能互相替代：

| Layer | Purpose | Owns |
|---|---|---|
| Runtime compatibility tests | 验证 bundled KTX runtime 在 Lucy Docker image 中可用 | KTX CLI、KTX Python runtime、KTX MCP tools、semantic-layer validate/query |
| Platform tests | 验证 Lucy 自身管理平台行为 | WebUI/API、MCP Proxy、auth/ACL/audit、Docker entrypoint/healthcheck |
| Business evals | 验证 agent 能用业务语义、wiki 和口径回答问题 | `evals/` cases、expected SQL/result/text、LLM/agent behavior |

跨层 / 主题类 E2E **先读** [`docs/qa/e2e-sop.md`](../qa/e2e-sop.md)（总指引 + 测试集分表索引），再打开对应分表；不替代上表三层模型。QA 地图见 [`docs/qa/README.md`](../qa/README.md)。

| 测试集 | 分表 | 层级侧重 |
|---|---|---|
| `E2E-WEBUI` | [`../qa/suite-webui-browser.md`](../qa/suite-webui-browser.md) | Platform（浏览器） |
| `E2E-ONBOARD-EVAL` | [`../qa/suite-semantic-onboard-mcp-eval.md`](../qa/suite-semantic-onboard-mcp-eval.md) | Platform + Business eval（含 Spider2 Pilot §14） |
| `E2E-AGENT` | [`../qa/suite-agent-mcp.md`](../qa/suite-agent-mcp.md) | Business eval / Agent（命令见本文件 §2–§3；Spider2 抽样见分表 §5） |

## 2. Current Commands

分区明细续轮工具工程检查入口：`node --test scripts/uat/hezhou-042/engineering.test.mjs scripts/uat/hezhou-042/local-structure.test.mjs scripts/uat/hezhou-042/materialize-local.test.mjs scripts/uat/hezhou-042/fixed-views.test.mjs scripts/uat/hezhou-042/materialize-native.test.mjs scripts/uat/hezhou-042/materialize-text.test.mjs`。六文件均为 deterministic 并登记 workflow-contracts，不访问 Docker／网络；实际物化是单独的受控 Compose 执行。101 项工具测试、15 来源数据资格及四视图物理证明不代替新镜像 MCP UAT，见[续轮交接](../reviews/2026-12-12-h42-optimization-round2.md)。

REQ-0255／0256 三线优化开发入口（统一镜像运行UAT后置）：`node --test scripts/uat/hezhou-042/engineering.test.mjs` 是无外部服务的前检／协议／夹具计划回归，登记 workflow-contracts；`node --test scripts/authoring-skills/partition-detail-compatibility.test.mjs` 运行 Python 3＋PyYAML 校验与现有 canonical Eval parser，本机依赖须齐备，当前CI未配PyYAML故不冒称daily已覆盖。作者CLI为 `python3 .cursor/skills/lucy-semantic-author/scripts/lint-semantic-yaml.py <path> [--mode upload|project] [--physical-manifest <json>] [--connection-id <id>] --json`，静态PASS不表示业务／运行验收。`node scripts/uat/hezhou-042/prepare.mjs --out <new-dir>`、`generate-fixtures.py`、`materialize-plan.mjs` 与显式local-only `preflight.mjs` 的详细参数见该目录README；准备和dry-run不物化原环境，不创建Lucy镜像。产品定向测试通过 `cd webui && ./node_modules/.bin/vitest run server/proxy/plain-detail-source-routing.test.ts server/proxy/published-plain-doris-detail.test.ts`，运行MCP／UAT-MIP另按测试台。[总Plan](../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md)。

`REQ-0254` 接入包工程入口（不依赖 Docker，不代表真实宿主 UAT）：`npm run test:lucy-connect` 运行私有存储、配置拥有项、CLI 生命周期、独立发行及短生命周期 loopback MCP 协议测试；`npm run package:lucy-connect -- build --out <目录>` 构建独立目录包，`npm run package:lucy-connect -- verify --dir <目录> [--sha256 <外部清单摘要>]` 验证清单及全部文件。测试仅使用合成凭据和临时用户目录；loopback 测试须允许本机监听。真实宿主首次问数、Docker 验证及本次 MIP 豁免见本套件测试台。

P1-58／59 首批入口：`RACS_WEB=http://127.0.0.1:<port> RACS_CONTAINER=lucy-racs-<name> RACS_SECRET_DIR=/private/tmp/<private-dir> node scripts/uat/racs-browser-functional.mjs inbox/p1-58-59-finalization-20261120/<run>`（真实前台Chrome）；夹具 `npx tsx scripts/uat/racs-fixture.mts <out> <1|2|5>`；候选／实例 `python3 scripts/uat/racs-candidate.py <name>`／`python3 scripts/uat/racs-instance.py <name> <fixture> <image> <port>`。`roles-agent-concurrency-scale.mts`与`racs-functional.mts`保留完整模块／事务入口，完整长测按委托人决议延期，未完成不得主张PASS。仅隔离本机，凭据不入库；无新增CI或发布入口。

| Command | Layer | Purpose |
|---|---|---|
| `python3 scripts/uat/core-availability-uat.py preflight\|run\|verify` | uat（本机隔离 Docker；核验可离线） | [标准复测手册](../qa/uat/suites/core-availability/retest.md)。固定校准或正式档位，实测反代、HTTP、纯 MCP 与 1883 表重载。独立核验原始回执、审计和清理，结果按 STD-01～05 归档。 |
| `python3 scripts/uat/core-availability-1883-soak.py --image IMG --out DIR [--mode formal] [--seconds 1800] [--cycle-seconds 150] [--io-control]` | uat（具名本机隔离Docker，人工执行） | CA-01整改入口：正式至少1800秒／12完整周期（默认每150秒，保留旧3600／300参数）、1883三重规模、20万合成审计；三探针／HTTP固定1Hz，普通MCP合计每5秒到达、有界并发、计划／漏发／终态／截尾可重算；CPU采样默认关闭，`--profile-seconds`只用于另窗短诊断。`--mode calibration`允许短校准，`--stop-after`仅校准停止路径，不能签正式PASS。显式`--contract-policy p1-69 --audit-evidence-copy`按确权SC03取证而仍保留失败分母；`--overall-seconds`为运行截止，另有有界`--cleanup-seconds`。FIFO真实终态／仅恢复路径与完整审计闭包单列；不签完整F61／F62／F63／R-CAV或客户结论。 |
| `python3 scripts/uat/core-availability-standard.test.py` | local（独立复测工具回归） | 本机环回真实转发／网关失败、请求回执绑定、证据哈希及正式档位反例。 |
| `python3 scripts/uat/core-availability-1883-soak.test.py` | local（验证工具回归） | 固定到达、有界并发、计数守恒、截止／真实本地进程回收、迟到探针全量分母、审计有效关联校验等工具反例；离线测试不代替Docker校准或产品UAT。 |
| `python3 scripts/uat/readyz-diagnostic-repro.py --baseline-image IMG --candidate-image IMG --out DIR [--seconds 120] [--verify-repair 或 --assess-only [--no-fault]]` | uat（本机隔离Docker；需具名执行授权，不进PR CI） | 默认复现旧版真实FIFO等待；`--verify-repair`验证5秒实际进程回收、120秒探针与两轮仅恢复路径的自动fresh；`--assess-only`验证真实导出／MySQL在途查询TERM／原卷恢复，`--no-fault`为诊断正常对照。仅局部，不覆盖完整F61/F62/F63。runner不在执行时改产品源码，原Spec承接授权修复；不改客户环境，不签发布结论。 |
| Docker 内 `/app/webui/node_modules/.bin/tsx /app/webui/scripts/row-policy-automatic-enforcement.mts unset`（另跑 `false`／`true`） | runtime + platform（P1-72） | 隔离候选源码与临时项目，真实 bundled KTX／demo MySQL，独立 SQL 对照行域及金额；13 项含默认成交／个人约束／伪造过滤／未包装拒绝／内部入口／explain。要求 demo-db 网络与 `/evidence` 可写挂载；不操作客户数据、不自动接入 CI。 |
| `node scripts/gates/ci-scope.mjs` / `--verify` | daily | 生成变更分级与检查清单，聚合前核对选择回执 |
| `node scripts/gates/vitest-shard-plan.mjs --check --shards 2` | daily | 使用项目 Vitest 分配器核对两片覆盖，`CI_TIER=ui` 限定前端及核心集合，`--ui-filters` 打印同源过滤项 |
| `npm run smoke:fast` | platform + tier 0 fast smoke | 快速静态规范、元数据契约、WebUI L1 及轻量握手（≤45s，PR 阻塞门禁） |
| `npm run smoke:full` | aggregate + tier 1 full smoke | 全量多数据源容器、License、Token 资产、发布回归、监控审计与 Agent E2E 就绪门禁 |
| `npm run lint:codename-freeze` | platform | REQ-0260 冻名静态门禁：扫描运行时与手册中的 `"Project Lucy"`、基线外 `lucy_*` 工具／调用别名、`X-Lucy-*` 头、`lucy_*` 协议顶层键与 `lucy-*` URI scheme；对比目标分支基线只减不增，基线读取失败即失败关闭。精确受控排除仅限 `scripts/gates/lint-codename-freeze.mjs` 与 `webui/config/codename-freeze-baseline.json`。配套 `npm run lint:codename-freeze:test`。规范出处：[`lucy-20261212-codename-stop-bleeding-spec.md`](../specs/lucy-20261212-codename-stop-bleeding-spec.md) SC-01 |
| `npm run lint:spec` | platform | spec drift checks for routes/API/skills/evals/access roles |
| `npm run lint:spec-suite` | platform | 日常与发布 CI 的共同静态门禁。依次运行 API／路由契约、全量 Spec／Plan 形态、UAT 判定、端到端台账勾连检查与 UAT 静态防回潮门禁。状态词表、状态漏斗和常青池阶段镜像已包含在全量形态检查中 |
| `npm run lint:uat-anti-greenwash` | platform | REQ-0317 UAT 静态防回潮门禁：递归扫描 `scripts/uat/**/*.{mjs,js,mts,ts,py}`（排除 `__tests__/` 与 `*.test.*`），拦截单一状态码负向排除洗绿（`status !== 502`／`!= 500`／`!== 503`，排除 `.filter(...)` 预筛与注释行）、宽泛 `.status < 500` 与裸 `docker inspect RestartCount/State.StartedAt`（无 `process-continuity-gate`／`stability-sentinel`／`req0310-continuity` 引用）；唯一行内豁免语法 `// anti-greenwash-allow: <rule> (<non-empty reason>)`（Python 用 `#`）。已治理 5 文件与新增脚本零基线豁免，存量历史脚本冻结在只减不增基线 `scripts/lint/uat-anti-greenwash-baseline.json`，原脚本修复后报 `STALE` 强制清理。配套 `npm run lint:uat-anti-greenwash:test`。规范出处：[`lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md`](../specs/lucy-20261225-req0317-uat-greenwash-and-continuity-gate-spec.md) `SC-08` |
| `npm run lint:version` / `npm run lint:version-target` / `npm run lint:version-target:test` | governance | [版本轴一期](../specs/lucy-20261118-version-axis-naming-spec.md)检查产品投影、受保护基线到候选树的转换和负例。日常 spec-checks 从基线加载目标检查器。无事件参数时只检查当前提交 |
| `npm run lint:future-version-merge-gate` / `:test` | governance / daily spec-checks | 未来版本合并门禁（REQ-0331）：读取 base `VERSION` 与 PR 新增／改动的目标版本声明；目标 `major.minor` 高于主干当前版本时默认失败并阻断 `spec-and-webui`，须白名单账号对当前 head 的 `APPROVED` review（`commit_id` 等于 head）或 `APPROVED: future-version <head SHA>` 评论确认 |
| `node --test --test-name-pattern=REQ-0334 scripts/lint-spec-docs.test.mjs` | platform | 日常 CI 的 spec-checks 在所有分级运行。`lint:spec-suite` 经 `lint:spec-docs` 验证适用域、正文编号、框架版本、存量清单和导航集合，输出变更影响。纯文档也需根目录 npm ci。WebUI pretest 共用 IA 检查。见[合同](../specs/lucy-20261228-core-standards-spec.md) §5。 |
| `npm run lint:spec-docs` | platform | Spec／Plan 文档**形态**门禁：索引登记、伪代码小节、元数据、Plan 必备小节、Design System／Terminology 小节模板形态、文件名（`filename`）、闭口层级（`close-layer`），并覆盖常青需求池（`docs/backlog/README.md`、`archive.md`）与版本范围视图（`docs/releases/v*-scope.md`）的 `metadata`／`status-vocab`／`stale-status`／`inventory-stage`。各模块 `<module>/docs/`（含子目录）里新的一位及以上数字流水号 Spec 直接失败。存量豁免冻结在 `docs/governance/spec-plan-doc-baseline.json`（只减不增）。**判定按 git 跟踪状态分流：已跟踪文件的基线外违规阻塞（exit 1），未跟踪的在途草稿只报 WARN 不阻塞**（见 `docs/governance/DEVELOPMENT.md`「门禁的判定范围（按 git 跟踪状态分流）」）。规范出处：`docs/governance/DEVELOPMENT.md`「新增 Spec / Plan 的落盘清单」与「功能闭口与发布取证」 |
| 设计系统临时决策检查（经 `lint:spec-docs` 接入，`checkDesignDecisions`） | platform | REQ-0401：`scripts/design-decisions.mjs` 导出 `checkDesignDecisions({root,today,env,staticOnly}) => {violations,notes}`，由 `scripts/lint-spec-docs.mjs` 全量 `scanRepo` 与单文件 `--file webui/docs/design-system/99-governance.md` 接入。**静态检查**：解析 99-governance 的「当前临时决策」「已升格临时决策（归档，编号保留供旧 Spec 引用）」「临时决策处置历史」「历史引用迁移」四表与六条冻结档案；校验表头与必填列（活动表 `编号｜范围｜失效条件｜负责人｜升级期限`，事件表 `编号｜次序｜动作｜日期｜原期限｜责任人｜复核人｜理由｜依据｜裁决｜承接｜验证｜差异｜影响｜下一步｜新期限`，迁移表 `原引用｜后继引用｜日期｜裁决`，不适用填横杠）、真实日历日期（按表头定位升级期限列，不要求重复「升级期限：」前缀）、活动编号唯一、事件键（编号＋从 1 连续递增次序）、期限衔接、处置日期不晚于 UTC 当日、仓内相对 Markdown 链接的文件与指定标题／显式锚点（含历史引用沿唯一无环迁移链可达），以及仅对最终活动项判断截至 UTC 当日的期限（规则沿用 `ds-td-expiry`，含当日有效）。**差分检查**：以事件 SHA 基线按编号保留历史前缀、重放新增事件，拒绝删事件、改期、归档复活、同序冲突与终止后追加；按引入时树核对新增引用、按最终树核对历史引用可达；跨步重放仅以最终树活动项对照当日期限。**入口与基线**：正式模式由 CI 明传 `LUCY_TD_MODE=formal`、`LUCY_TD_EVENT`（`pull_request｜push｜schedule｜workflow_dispatch`）、`LUCY_TD_BASE`、`LUCY_TD_HEAD` 并按事件语义核对对象可读，缺基线阻断、不得降级到静态；本地全量以可解析的 `origin/main` 与工作树对照，缺基线提示未评（`notes`）；无 Git 时独立函数仍执行静态检查并标注差分未评。**不降级**：缺治理文件、缺表或未跟踪文件的设计决策违规一律阻塞，不进入未跟踪 WARN 通道，也不走基线豁免。规范出处：[Spec](../specs/lucy-20270101-design-decision-exit-spec.md) · [Plan](../plans/lucy-20270101-design-decision-exit-plan.md) · [套件](../qa/uat/suites/req0401-design-decision-exit/suite.md) |
| `npm run lint:status-vocab` | platform | Spec／Plan「状态」行英文状态禁用词＋`Status` 表头门禁（P1-73／REQ-030-094 Wave A；建议书 §3.4）。与 `lint:spec-docs` **同一实现**（`--rule=status-vocab` 导出入口），无第二份词表；缺状态行归 `metadata`，本规则不报。规范出处：`docs/governance/DEVELOPMENT.md`「状态措辞用中文」与 [`lucy-20261122-spec-status-vocabulary-chinese-plan.md`](../plans/lucy-20261122-spec-status-vocabulary-chinese-plan.md) |
| `npm run lint:status-funnel` | platform | Spec「阶段」行阶段码（`S0` 草稿占位、在途 `S1`–`S4`／`S4.1`／`S4.2`、终态带 `S5`／`S5.func`／`S5.rel`／`S5.defer`／`S5.wont`／`S5.superseded`；顶层 `X_*` 已取消；坚持三台账分离，`S5`／`S5.func`＝功能合同收口 ≠ UAT PASS）／Spec 自身状态行阶段前缀自洽／S5·S5.func 未收口矛盾／S0·S1·S2 授权口令／S3–S4.2 未授权短语／状态行可上线·UAT 冒充／收口范围仅 S5·S5.func／闭口层级双向约束（D8／D8b）／Plan 镜像前缀门禁（P1-73／REQ-030-094 v1.5）。grandfather＝`docs/governance/spec-status-funnel-grandfather.json`：名单内无「开发授权已获得」口令且无「状态漏斗门禁：纳入检查」标记行即跳过；口令／标记行取消跳过。与 `lint:spec-docs` 同一实现（`--rule=status-funnel` 导出入口）。**0.30 总账主 Spec MIG（2026-11-22）与常青池解耦 R1 补迁（2026-11-25，净减 10 条）已迁一批出 grandfather**；未挂常青池的存量 Spec 仍可留名单。规范出处：[`lucy-20261122-spec-status-funnel-gate-spec.md`](../specs/lucy-20261122-spec-status-funnel-gate-spec.md) |
| `npm run lint:inventory-stage` | platform | 常青需求池「阶段」列须为合法阶段码（`CODE` 或 `CODE｜` 开头）；有主 Spec（链接文案 Spec／主 Spec）时与 Spec「阶段」格同码（P1-73 v1.3／D17；2026-11-25 常青需求池解耦修订）。与 `lint:spec-docs` 同一实现（`--rule=inventory-stage`）。现行扫描面＝`docs/backlog/README.md` 与 `docs/backlog/archive.md`（支持 `REQ-0113+`／`REQ-030-*`／`REQ-TE-*`／`REQ-CAL-*` 及加粗 ID 剥离）。历史回填入口 `npm run mig:funnel-inventory` 已归档为 0.30 一次性脚本。规范出处：同上 Spec D17＋DEVELOPMENT「开发台漏斗阶段码」 |
| `npm run pm:gaps` / `npm run pm:gaps:sync` / `npm run pm:gaps:check` / `npm run pm:gaps:test` | governance / PM（本机与发版管理，REQ-0195） | 跨版本 PM 实时 Gap 雷达与看板同步：默认按 `VERSION`（或 `--version vX.Y.0`）只读联表解析 `docs/releases/v*-scope.md`、常青需求池、各 Spec 头部、UAT `INDEX.md`、`database-support-matrix.md` 与 `data-sources.html`，实时输出核心分母、连接闸、体验闸消费者雷达及红黄 Gap 清单；`--sync` 刷新 Roadmap Checklist 的 `PM-AUTO-RADAR` 受控块；`--check` 校验常青池与范围单零漏挂且阻断表零手抄动态状态散文；`pm:gaps:test` 为离线单测。本机 PM 巡检工具，暂不新设独立 PR 阻塞 CI job |
| `npm run lint:url-driven-input` | platform | 扫描 `webui/src` 的受控文本输入框，判定其 `value` 是否源自路由状态（`useSearchParams`／`useParams` 派生变量），防止「输入法组合被打断」缺陷回流。判据是 `value` 的**来源**，不是 `onChange` 是否写 URL；**不设白名单**。规范出处：[`docs/specs/lucy-20261029-url-driven-input-ime-composition-spec.md`](../specs/lucy-20261029-url-driven-input-ime-composition-spec.md) §5.5 与 [`webui/docs/design-system/14-components-filter-input.md`](../../webui/docs/design-system/14-components-filter-input.md) |
| `npm run lint:capacity` / `npm run lint:capacity:test` | platform | REQ-0374 内置资产上下文容量与安装链门禁：核对 `webui/config/context-capacity.json` 与机器可读报告重推一致、官方 3+3 副本与新增引用文件字节一致且不超过建议值、`asset-authoring.md` 规则 ≤ 8 行且引用阈值与配置一致、引用键可解析且不缩权、历史摘要已入 `stock-digests.ts`；未配置时仅告警不阻断。规范出处：[`lucy-20270101-agent-context-capacity-guard-spec.md`](../specs/lucy-20270101-agent-context-capacity-guard-spec.md) §4、§7、SC-04、SC-10 |
| `npm run capacity:check -- <路径...>` | local / authoring | REQ-0374 本地自查命令：复用 `webui/shared/context-capacity.ts` 与 API 同构输出容量建议，正常／超限／未测量退出码 0，参数错误或文件不可读退出码 2（第一期不阻断） |
| `npm run capacity:probe` | research（离线／隔离本机，不进 PR CI） | REQ-0374 离线容量探针（支持 `--stub` 空跑与 `--only-combo` 分客户端验证），产出三层记录与机器可读报告供 `scripts/capacity/derive-threshold.mjs` 推导最保守建议值 |
| `npm --prefix webui run lint:copy-surfaces` | platform | 复制入口登记门禁（接入 `webui` 的 `pretest`）：所有调用 `copyTextToClipboard`／`copyTextWithToast` 的生产文件必须登记在 `webui/scripts/copy-surfaces.manifest.json` 且调用点数一致；除 `src/lib/clipboard.ts` 外禁止直接用 `navigator.clipboard`／`execCommand(`／`ClipboardItem`。**只证明入口都登记且每个 click 入口有子用例编号 `UAT-COPY-02x`，不证明复制可用**；可用性只认测试台 `UAT-SUITE-COPY-FAKE-SUCCESS`（真实粘贴读回）。**不设白名单豁免 helper 外直连。** |
| `node scripts/uat/wiki-upload-acl-recheck.mjs` | uat（人工，需已授权本机 demo Docker＋真实前台 Chrome，不进 PR CI） | P1-65 Wiki ACL 收口复核：R0／01–12 分支、headless=false＋可见／焦点与计时、逐写入严格 MCP 搜索／读取、清理套件专用页／Token／Agent。凭据经环境或仓库外文件，仅内存；0＝全通过且清理成功，1＝失败或残留；证据进 `wiki-upload-acl-adoption/runs/`。仅回环 demo，禁止客户环境与共享正式页清理。 |
| `node --test scripts/uat/wiki-mcp-assertions.test.mjs` | platform（本机） | MCP 断言负控回归：传输失败、错误页面、旧正文、泛化错误文本、非精确 key 均不得误判 Wiki 搜索／读取授权通过；不访问网络，不替代真实 UAT。 |
| `npm run uat:copy-probe` | uat（人工，需 demo Docker＋Playwright，不进 PR CI） | 复制按钮假成功探针（`UAT-SUITE-COPY-FAKE-SUCCESS`）：在**非回环明文 HTTP** 的真实 Chromium 里点每个复制入口并真实粘贴读回；真实签发并吊销一个探针 Token、用真实 MCP 查询造审计数据。退出码 0＝全 REAL，1＝存在假成功／静默，2＝环境不满足（含回环地址）。改动 `clipboard.ts`／任一复制入口、升 Chromium／Playwright、出包前跑。 |
| `npm --prefix webui run lint:button-feedback` | platform | 按钮反馈登记门禁（接入 `webui` 的 `pretest`）：B1 每个下载触发点（`.download =`／`<ApiDownloadLink`）必须登记在 `webui/scripts/download-surfaces.manifest.json` 且次数一致；B2 `click` 入口须对应 `UAT-BTN-*` 用例；B3 裸 `fetch` 必读 `.ok`；B4 服务端 `writeAccessYaml` 必须处理非 `committed` 终态；B5 禁止裸 API 下载链接。**只证明登记与写法，不证明下载可用**；可用性只认测试台 `UAT-SUITE-BUTTON-FEEDBACK`。 |
| `npm run uat:button-feedback` | uat（人工，需 demo Docker＋Playwright，不进 PR CI） | 下载／保存按钮反馈真实性探针（`UAT-SUITE-BUTTON-FEEDBACK`）：真实 Chromium 点每个下载入口并监听 `download` 事件；真实签发并吊销一个探针 Token，用同标签重复签发取真实 409。退出码 0＝无缺陷，1＝存在缺陷或吊销失败，2＝环境不满足。改动 `ApiDownloadLink`／任一下载入口、出包前跑。 |
| `npm run uat:cold-start -- <r0\|seed\|cold01…cold05\|all\|clean> [--new-image IMG]` | uat（人工，需本机 Docker Desktop＋`--privileged` 清页缓存，不进 PR CI） | 慢盘冷页缓存冷启动演练（`UAT-SUITE-COLD-START-SLOW-DISK`，P1-39）：旧 schema、20 万行审计库快照；blkio 限速（读写 30MB/s、读 300／写 100 IOPS）＋宿主 `drop_caches`；对照 0.25.0，候选镜像测首次升级、重启、稳态冲缓存与冷启动后主路径。退出码 0＝全过，1＝有项未过，2＝参数不满足。改动审计库 schema／索引／`getDb`、`inferred-turn-maintainer`、`app.listen` 之前的恢复步骤、出包前跑。热缓存单测与 CI 绿不能代替。 |
| `npm run security:baseline` | security + platform | token hash, wildcard ACL, deny tools, audit hooks, secrets exclusion baseline |
| `npm run smoke:p0` | platform | local build/test/spec/WebUI health/static SPA smoke（含 delivery-isolation 静态门禁） |
| `npm run smoke:p0:delivery-isolation` | platform（Lucy 硬门禁） | `.dockerignore` 排除 A3 路径；可选 `--check-images` 对 Lucy 镜像做 denylist；与 A3 是否启用无关 |
| `npm run smoke:p0:docker` | runtime + platform | Docker image build, compose up, `/api/health`, MCP proxy port, bundled KTX version；并检查 `project-lucy:p0-smoke` 与 `project-lucy:local` 无 A3 路径 |
| `npm run smoke:p0:headless-config` | customer config | verifies the recommended `/data/lucy` config package shape, secret references, semantic-layer/wiki/eval/access parseability, and compose override |
| `npm run smoke:p0:demo` | runtime + platform + customer path | demo MySQL, KTX connection/reindex/validate/query, Lucy MCP Proxy bearer token, `sl_read_source`, `sl_query`; same Lucy container also runs a SQLite file `connection test` and one `ktx sql` |
| `npm run smoke:p0:postgres-demo` | runtime + platform + customer path | PostgreSQL demo DB, KTX connection/reindex/validate/query, Lucy MCP Proxy bearer token, `sl_read_source`, `sl_query` |
| `npm run smoke:p0:business-eval` | business eval catalog | verifies core eval suites can be read by runner |
| `npm run uat:mcp-inquiry-performance -- --trigger <pr\|nightly\|release\|upgrade-pre\|upgrade-post\|optimization-ab\|soak\|long_follow>` | uat（P1-78 独立测程，供 PR、诊断和优化 A/B 对照） | MCP 问询端到端性能测程：隔离 compose 栈（`scripts/uat/lib/mcp-inquiry-performance-docker.mjs`，专用网络／卷／端口）＋真实 KTX／MySQL＋Public MCP；判定器／证据／独立 verifier 按 Spec §4–§6；SEED_ONLY／FAIL／BLOCKED／NOT RUN 均不得作为出包／升级性能 PASS（唯一例外 D22 有效 `waived`，只放行绑定候选） |
| `node scripts/e2e/run-mcp-inquiry-performance-formal.mjs --trigger nightly\|release` | uat（P1-78 正式流程） | 规模断言通过后运行真实 Agent、MCP 对照和 SOAK，LONG_FOLLOW 复用同一跑次链证据。正式验收缺口见端到端台账。 |
| `bash scripts/upgrade/upgrade-lucy.sh --mcp-perf` | uat（P1-78 Docker 保留升级） | 原卷、端点、身份及宿主指纹绑定 PRE／POST，比较 MCP、Agent、SOAK 与长追问。 |
| `node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger <t> [--lite] [--skip-runner] [--down]` | uat（P1-78 隔离栈编排） | 隔离栈 seed（大 Schema→access→MCP-PERF 身份→compat 身份→Wiki／Skill→审计行→WAL checkpoint）＋两档规模断言＋R0 自检；`--lite` 供 PR 档（PR 家族无规模档前置，compat 身份 only）；正式档必须全量 seed，不缩规模开跑 |
| `node scripts/uat/write-mcp-inquiry-performance-release-input.mjs --candidate-digest <sha256:…>` | release（P1-78 发布输入） | 从最近一次跑次证据产出候选绑定的 `results/mcp-inquiry-performance.json`＋gzip 原始尝试，供出包聚合器 verifier 复算 |
| `npm run smoke:p0:spider2-lite-eval` | business eval catalog (optional gated) | Spider2-lite Pilot suite list-cases; no StarRocks required；跑法见 [`../qa/suite-semantic-onboard-mcp-eval.md`](../qa/suite-semantic-onboard-mcp-eval.md) §14 |
| `npm run smoke:p1:spider2-lite-runtime` | runtime (optional gated) | `starrocks-r1` connection + `s2_*` validate + sandbox row probes; missing SR → blocked；同上 §14 |
| `npm run e2e:spider2-lite:sample` | business agent E2E (optional gated) | MCP-direct on Cursor `lucy-demo` token：Visible Scope + catalog s2_* + datapath；缺 Scope → blocked；跑法见 [`../qa/suite-agent-mcp.md`](../qa/suite-agent-mcp.md) §5 |
| `npm run spider2-lite:reseed-sandbox` | data hygiene | idempotent SQLite→`sandbox.s2_*` reseed；ONBOARD §14 Phase 1 |
| `npm run smoke:p0:customer` | customer/manual | verifies configured real DB path on this machine |
| `npm run smoke:p1:context` | context governance | semantic-layer inventory/readability and key wiki playbook evidence; optional KTX/proxy runtime checks |
| `npm run smoke:p1:skills` | skill governance | `SKILL.md` frontmatter, dependency references, runtime boundary, and eval `skill_version` coverage |
| `npm run smoke:p1:mcp-client-config:test` | skill / MCP client config | 仓库 `.mcp.json` 必须挂主面 `/mcp`；拒绝 legacy `lucy-skills`／`/mcp/skills`。规范见 [`docs/specs/lucy-20261111-mcp-client-skill-endpoint-fix-spec.md`](../specs/lucy-20261111-mcp-client-skill-endpoint-fix-spec.md) |
| `npm run smoke:p1:endpoint` | MCP lifecycle | authenticated proxy precheck, `initialize`, `tools/list`, and `lucy_read_source` forwarding metadata |
| `npm run smoke:p1:observability` | observability | generic `/api/observability` evidence; reports blocked if WebUI service is not reachable |
| `npm run e2e:agent` | agent database E2E | database-backed Lucy MCP control path plus main/Hermes/moz agent final-answer assertions; missing local tokens or agent adapters returns blocked evidence |
| `npm run e2e:agent:ceo-one-report` |主题级 agent E2E | CEO 一眼报类 SOW 可信 Eval/UAT gate 占位；当前跑 `data_agent_poc` suite，输出 trace/context/score artifact |
| `npm run e2e:agent:local-hermes` | real local Hermes E2E | repeatable local harness for Hermes workhorse + moz: generates runtime-only token hashes, starts KTX/WebUI/proxy, calls real Hermes, runs agent assertions, then cleans up |
| `npm run e2e:sow-trust-standard` | SOW trust E2E standard | runs real local Hermes E2E with default local trace links, then packages strict READY evidence for external SOW review |
| `npm run smoke:p1:agent-e2e` | compatibility alias | legacy command name for `e2e:agent`; do not treat stub/unit coverage as E2E acceptance |
| `npm run smoke:p1:agent-e2e:local-hermes` | compatibility alias | legacy command name for `e2e:agent:local-hermes` |
| `npm run smoke:p1:business-eval-full` | business eval full run | full Superstore, KX Financial, and Data Agent POC agent eval; requires agent/model/MCP environment |
| `npm run smoke:p1:starrocks-certification` | R1 StarRocks gated support | fail-closed certification wrapper; missing live StarRocks config writes blocked evidence |
| `npm run smoke:p1:release-readiness` | aggregate | runs P1 gates and writes aggregate evidence; use `--allow-blocked` only for pre-release evidence collection |
| `npm run audit:ktx-diff` | governance | regenerates KTX vs Lucy first/second-level directory and file diff audit |
| `npm run compat:ktx-upgrade -- --candidate <version>` | runtime + platform upgrade | validates a candidate bundled KTX version through Docker/demo/business gates |
| `cd webui && npm run e2e:release-ux` | platform, release-only | 发版前 WebUI 菜单壳层。按 `navigation.ts` 点击每个一级分组和二级入口，并打开 `/help`。断言当前菜单、页头、H1、页头动作数量、错误原文、禁止主标签和时间筛选。独立 Playwright 配置，只跑 Chromium 1920×1080，不进入 `@pr-smoke`、`e2e:contract:release` 或 `e2e:real`。不是 PR 阻塞项，通过也不能单独把客户包签成可生产。规范见 [`docs/specs/lucy-20261030-webui-release-ux-review-spec.md`](../specs/lucy-20261030-webui-release-ux-review-spec.md) |
| `npm run e2e:product -- --list` | product e2e entry | 列出主干或一个分支的文件、证据层级和配置。`--list` 不起 Lucy、不跑 Playwright。去掉 `--list` 才调度该目标。不是 PR 阻塞项，也不替代 `e2e:real:*` 或 `gate:customer-release`。规范见 [`docs/specs/lucy-20261102-e2e-independent-trial-scaffold-spec.md`](../specs/lucy-20261102-e2e-independent-trial-scaffold-spec.md) |
| `npm run concepts` | content governance（本机） | Concept Registry 一期 CLI：`scan`／`list`／`show`／`set-canonical`／`reject`／`summary`。不进 CI。规范见 [`docs/specs/lucy-20261108-concept-registry-ontology-lite-spec.md`](../specs/lucy-20261108-concept-registry-ontology-lite-spec.md) |
| `npm run concepts:test` | content governance（本机） | Concept Registry 单元／夹具测试（SC-01–SC-17）。不进 CI |
| `npm run concepts:check-diff` | content governance（本机） | Concept Registry 一期差分白名单（D19／SC-05／SC-08）。可选 `CONCEPTS_DIFF_BASE=<commit>`。不进 CI |
| `npm --prefix webui run perf:event-loop-relief` | event-loop relief perf（REQ-030-042） | 客户规模审计夹具上的 `/turns?hours=168` 与 60s 探针负载。证据写入 `docs/reviews/`。未达标不扩 worker。本条通过不表示可上线 |
| `npm --prefix webui run sweep:event-loop` | page/route event-loop sweep（REQ-030-052／P1-31） | 本机全真：`docker cp` demo 项目、`vite build`、客户规模审计夹具＋合成账本，量**全部页面**与**全部 GET 路由**对 `/api/livez` 的影响。约 8–15 分钟。证据写入 `inbox/`。测试台 [`UAT-SUITE-PAGE-SWEEP`](../qa/uat/suites/page-event-loop-sweep/suite.md)。通过不表示可上线 |
| `npm --prefix webui run sweep:event-loop:gate` | event-loop 门禁（`0.30` 候选构建，REQ-030-052） | 同上，另对照基线 `webui/scripts/page-event-loop-sweep.baseline.json`：**新增越线或新增未测路由／页面即退出码 1**；基线里已登记的越线不挡门禁，但 UAT-SWEEP-02 仍记 FAIL（P1-32／P1-33 整改后 `tracked` 已清零）。`SWEEP_STRICT=1` 时已登记越线也退出码 1。基线只减不增 |
| `npm --prefix webui run test:equivalence` | 等价守卫（P1-32／P1-33 / REQ-030-053／054） | vitest＋better-sqlite3 真库，秒级。冻结旧实现（`legacy/`）与改前金样本（`golden/`）对照新实现，输出须逐字等价；导出分片须让出事件循环；`equivalence-manifest.test.ts` 防止删 oracle。**改动 `webui/server` 里审计／对账／治理／访问关系图／概览读路径（受守卫文件见 [fixtures](../qa/uat/suites/audit-scale-equivalence-guard/fixtures.md)）必跑**，红灯不得合入；也包含在 `npm --prefix webui test` 里。只证明输出没变，**不证明不卡**（不卡看上一行门禁）。测试台 [`UAT-SUITE-EQUIV-GUARD`](../qa/uat/suites/audit-scale-equivalence-guard/suite.md)。通过不表示可上线 |
| `npm --prefix webui run perf:release-baseline -- --tier ci-small --output inbox/perf-baselines/<run>` | release perf（REQ-030-034） | WebUI Roles API＋source-map 计数＋MCP initialize／tools/list／wiki_search＋相对 D6；CI 小夹具。夹具分档见 [`docs/runbooks/release-perf-baseline-fixture-tiers.md`](../runbooks/release-perf-baseline-fixture-tiers.md)。本条通过不表示可上线 |
| `npm --prefix webui run perf:release-baseline -- --tier release-medium --output inbox/perf-baselines/<run> [--previous <report.json>]` | release perf（发版） | 发版中档夹具＋相对上版；无上版记 `baseline-seed`。正式副本见 `formal-seed` |
| `npm run perf:release-baseline:formal-seed -- --from inbox/perf-baselines/<run>` | release perf（正式种子） | 将通过报告晋升到 `inbox/perf-baselines/formal/<ver>-<sha>/` 并更新 `formal/LATEST`（SC-10） |
| `cd webui && npx vitest run server/__tests__/memory-probe-diagnostics.test.ts server/__tests__/heavy-work-capacity.test.ts server/__tests__/process-drain.test.ts` | unit／component（P1-61／62／63，本机） | 核心可用性三组：探针零请求 I/O 与诊断快照、重任务容量许可生命周期、进程关停准入屏障。只证明单元／组件合同；**不代替**测试台 `UAT-SUITE-CORE-AVAILABILITY`（F61／F62／F63／R-CAV），不进 PR 专用新 job（已由 `cd webui && npm test` 覆盖）。通过 ≠ UAT PASS ≠ 可上线 |
| `node --test scripts/runtime/process-drain.test.mjs scripts/runtime/docker-entrypoint.test.mjs scripts/runtime/ktx-reload-deadline.test.mjs` | platform／runtime（P1-63／69，本机） | entrypoint drain-first、退出码、预算、实际PID等待，以及重载过期请求不迟到重启／实际子进程剩余截止。`smoke:p0:docker-entrypoint:test`复用现有入口追加新deadline文件，无新增CI job；真实Docker TERM／重载仍须具名执行。通过 ≠ UAT PASS ≠ 可上线 |

### REQ-0180 作者工具命令与 CI（计划登记，尚未实现）

以下是 [Spec](../specs/lucy-20261203-customer-authoring-skills-spec.md) v0.3 的拟实施合同；不是当前可用命令，不能从此表推断代码或 CI 已存在。

| 拟建命令 | 固定入口与判定 | CI Mapping |
|---|---|---|
| `npm run authoring:check` | `node authoring-skills/scripts/check-kit.mjs --repo-root .`；只读比较源与五作者副本的文件集合／SHA，不能先重生成消差；检查器测试含改 reference、缺文件、多文件负例 | 授权后接入 `.github/workflows/lucy-ci.yml` 现有 `spec-and-webui` job；无模型调用，失败阻断；SC-02 |
| `npm run authoring:pack` | `node authoring-skills/scripts/pack-kit.mjs`；先执行同一只读源／副本检查，再构建制品并以 `--kit-root` 验解包清单／SHA；不改产品镜像 | 本机／作者包打包前硬门禁；SC-01／02，不新增客户发布 job |
| `npm run authoring:eval -- --suite <yaml> --expectations <json> --mcp-config <private-file> --output <result>` | `node authoring-skills/scripts/run-authoring-eval.mjs`；当前 canonical YAML＋摘要绑定 sidecar、精确工具映射、原始成功调用／服务端对应、参数指纹及数值；退出 0 不能替代通过 | 本条具名 UAT 本机执行，不进无模型的 daily CI；SC-08／09 |

已有 `scripts/eval/eval-runner.mjs` 和 `scripts/eval/lucy-eval-runner.mjs` 不承担本条 PASS；本轮不修改它们或 package.json／workflow。实现后须将本计划登记改成真实可执行状态并保留同次输出。

### 2.1 Local Node / Native Addon Baseline

CI runs fresh installs on Node 22 (`actions/setup-node@v4 node-version: 22`), and local verification should use the same baseline. After switching Node versions or inheriting a stale `webui/node_modules`, run `npm --prefix webui ci` once to rebuild native addons such as `better-sqlite3`; then `npm --prefix webui test` should pass without a custom `PATH`. This was reverified on 2026-06-29 with local Node `v22.22.2`.

### 2.2 Trace 0.43 执行入口（2026-12-12 登记，2026-12-17 基础层交付）

以下入口的**基础 seed 层、真实入口探针与 Playwright 证据生成已实现**（`scripts/uat/atu-seed.mjs`、`scripts/uat/atu-browser-evidence.mjs`，单测见 `scripts/uat/__tests__/atu-seed.test.mjs`）；**真实矩阵执行仍需起隔离 compose 栈（`lucy-v043-trace`）并达 target-10k 规模档**，未跑绿前不得主张 PASS。源码/精确case集合/隔离基建/授权/独立oracle与退出码就绪后才能执行，缺一退出2。开发时将必要工具回归登记root-test-registry，不能先注册一个可空跑的PASS入口。

| 拟交付命令 | 层级 / 责任 | 交付与失败规则 |
|---|---|---|
| `node scripts/uat/iqc-fixtures.mjs check/seed/oracle/cleanup --manifest <file> --out <dir>` | 隔离UAT基建；IQC | [fixtures](../qa/uat/suites/inquiry-question-capture/fixtures.md)；check只读，其他动作绑定本run隔离项目/卷。文件未交付不能当现有工具 |
| `node scripts/uat/iqc-suite-runner.mjs --profile v043 --manifest <file> --expected <file> --case all --strict --out <dir>` | 纯MCP/真实宿主；IQC | 精确R0/01–12；0=所选必做全PASS，1=FAIL，2=缺前置/BLOCKED/SKIPPED/集合不全；宿主另由iqc-host-capture.mjs采真实日志 |
| `node scripts/uat/ior-v043-runner.mjs prepare-baseline/check/run --profile v043 --manifest <file> --case all --strict --out <dir>` | 纯MCP/API/数据库独立oracle；IOR | 旧runner保持历史矩阵；本wrapper待开发，精确R0/01–22、独立IOR-v043槽，12不得沿历史恒SKIP；[执行合同](../qa/uat/suites/lucy-io-full-record/fixtures-ior.md) |
| `node scripts/uat/atu-fixtures.mjs check/seed/oracle/cleanup --manifest <file> --out <dir>` / `node scripts/uat/atu-suite-runner.mjs --profile v043 --manifest <file> --expected <file> --case all --strict --out <dir>` | 真实前台WebUI+API+并行合法MCP；ATU | 入口待实现；[suite](../qa/uat/suites/audit-inquiry-trace-upgrade/suite.md)精确R0/01–13+ATU-D/ATU-E（E1–E20汇总）；页面与API分列计时，fixture预写清单不从被测筛选生成 |
| `node scripts/uat/qcf-fixtures.mjs check/seed/oracle/cleanup --manifest <file> --out <dir>` / `node scripts/uat/qcf-suite-runner.mjs --profile v043 --manifest <resolved> --expected <metadata-expected> --case all --strict --out <dir>` | 后端/纯MCP企业消费采集底座；QCF | 待交付，精确R0/01–13；fixture check按prepare/resolved分阶段，候选结果不能作预检输入；[fixtures](../qa/uat/suites/question-cost-capture-foundation/fixtures.md)。增加消费者/资产/动作/版本/覆盖金样，无报告看板，不以typed金样冒充生产producer；严格退出0=全必做通过、1=FAIL、2=缺前置/集合不全或SKIP |

本版CSCP/TRC门见 [统筹Plan](../plans/lucy-20261212-trace-development-handoff-plan.md)，复用其原测试入口和失败纪律；文档可交付开发不代表测试工具、基建、产品UAT或发布已通过。

## 3. Required P1 Release Baseline

Required before a customer headless Docker release candidate:

```bash
npm run security:baseline
npm run smoke:p0:docker
npm run smoke:p0:headless-config
npm run smoke:p0:demo
npm run smoke:p0:postgres-demo
npm run smoke:p0:business-eval
```

Required before claiming **release performance evidence**（REQ-030-034／发版列车 P4-9；本条通过不表示可上线）:

```bash
npm run perf:release-baseline -- --tier release-medium \
  --output inbox/perf-baselines/<run> \
  --previous inbox/perf-baselines/formal/LATEST/report.json
npm run perf:release-baseline:formal-seed -- --from inbox/perf-baselines/<run>
```

Required before promoting P1 governance capabilities to verified:

```bash
npm run smoke:p1:context -- --with-ktx --proxy-url <lucy-mcp-url> --token <token>
npm run smoke:p1:skills
npm run smoke:p1:endpoint -- --proxy-url <lucy-mcp-url> --token <token> --connection <id> --source <source>
npm run smoke:p1:observability -- --url <webui-url>/api/observability
npm run e2e:agent
npm run e2e:agent:ceo-one-report
npm run smoke:p1:business-eval-full -- --require-mcp-token
npm run smoke:p1:release-readiness
```

`e2e:agent` expects `LUCY_E2E_MAIN_TOKEN`, `LUCY_E2E_HERMES_TOKEN`, `LUCY_E2E_MOZ_TOKEN`, `LUCY_E2E_MOZ_EXPECTED_ROLE`, and `LUCY_E2E_AGENT_COMMANDS` on machines that validate all three local agent paths. It writes canonical machine evidence to `inbox/p1-agent-e2e-evidence.json`, a human-readable report to `inbox/p1-agent-e2e-report.html`, and redacted agent/MCP artifacts to `inbox/p1-agent-e2e-artifacts/`. The `smoke:p1:agent-e2e` name remains only as a compatibility alias.

On Forrest's local machine, the repeatable Hermes/moz path is:

```bash
npm run e2e:agent:local-hermes
npm run package:sow-trust-evidence -- --strict
```

That wrapper generates one-run tokens in memory, writes only their hashes to ignored `inbox/p1-agent-e2e-local-access.yaml`, starts KTX MCP and Lucy WebUI/proxy with `LUCY_ACCESS_CONFIG_PATH`, runs `e2e:agent -- --profile hermes --profile moz`, writes canonical evidence to `inbox/p1-agent-e2e-hermes-moz-evidence.json`, writes the human report to `inbox/p1-agent-e2e-hermes-moz-report.html`, writes wrapper evidence to `inbox/p1-agent-e2e-local-hermes-run.json`, and stops services it started. Hermes profile configs must reference `LUCY_E2E_HERMES_TOKEN` and `LUCY_E2E_MOZ_TOKEN`; the wrapper does not read or print `.ktx/secrets/` contents. Its evidence declares `gateKind: e2e`, `agentRuntime: hermes`, `stub: false`, and runtime profiles for workhorse/moz.

### 3.1 SOW Trust E2E Standard

CEO 一眼报 / SOW 可信 Eval/UAT 对外展示必须使用以下可复跑标准：

```bash
npm run e2e:sow-trust-standard
```

展开后等价于：设置默认 `LUCY_E2E_TRACE_BASE_URL=http://127.0.0.1:5174/api/observability/logs?traceId={traceId}`，执行 `npm run e2e:agent:local-hermes`，再执行 `npm run package:sow-trust-evidence -- --strict`。需要接入其他 trace UI 时，可显式覆盖 `LUCY_E2E_TRACE_BASE_URL`。

标准输出物：

| Artifact | Path | Standard |
|---|---|---|
| Machine evidence | `inbox/ceo-one-report-sow-trust-evidence-package/real-hermes-moz-evidence.json` | `status=pass`, `stub=false`, `agentRuntime=hermes-local-real` |
| Human report | `inbox/ceo-one-report-sow-trust-evidence-package/real-hermes-moz-report.html` | Summary 以 `100% (x/y)` 展示 rate 与样本量 |
| Manifest | `inbox/ceo-one-report-sow-trust-evidence-package/manifest.json` | `status=READY` |
| Per-case artifacts | `inbox/ceo-one-report-sow-trust-evidence-package/real-hermes-moz-artifacts/*.json` | 含 `traceId`, `score`, `failureClassification`, `semanticQueries`, `wikiContextEvidence`, `lucyMeta`, `finalAnswer` |

机器验收条件：

- `package:sow-trust-evidence -- --strict` 返回 0，且 manifest `status` 为 `READY`。
- Run summary 必须包含 rate 的分子、分母和值：`passedChecks/totalChecks/passRate`、`scorePassCases/scoreTotalCases/scorePassRate`、`tracedCases/agentCaseCount/traceCoverageRate`、`uniqueTraces/agentCaseCount/traceUniquenessRate`、`artifactCompleteCases/artifactTotalCases/artifactCompleteness`。
- Access control 必须包含 `allowPass/allowTotal/allowPassRate` 与 `denyPass/denyTotal/denyPassRate`。
- HTML Summary 必须展示 `通过率 100% (34/34 checks)`、`评分通过率 100% (2/2 cases)`、`Trace 覆盖 100% (2/2 cases)`、`Deny 拦截率 100% (12/12 hits)`、`Allow 放行率 100% (8/8 hits)` 这一类带基数形态；具体数字随 case 数变化，但格式不能退化为裸百分比。
- 若设置 `LUCY_E2E_TRACE_BASE_URL`，artifact 摘要里的 traceId 必须渲染为可点击链接；未设置时仅展示 traceId。
- `context_required` case 必须有 `wikiContextEvidence`；当前 local Hermes KX gate 没有 context-required case 时，summary 应显示 `contextRequiredCases=0` 且 `contextEvidenceCoverage=true`，不得伪造非空 context evidence。

该标准是对外 SOW 证据标准；`npm run e2e:agent:test`、stub proxy 单测、dry-run 和 smoke test 只能证明 harness，不可替代真实 Agent + Lucy/KTX MCP E2E。

### 3.2 Headless Customer Config Package Standard

客户 Docker headless 交付默认采用 **标准 Lucy image + `customer-config/` bind mount 到 `/data/lucy`**。部署 readiness 必须能说明同一份 `/data/lucy` 配置事实源覆盖数据库连接、semantic-layer、wiki、eval、skills、agent access 和 runtime state。

静态 gate：

```bash
npm run smoke:p0:headless-config -- --root customer-config.example
```

客户真实配置包 gate：

```bash
npm run smoke:p0:headless-config -- --root customer-config --require-secret-files
```

机器验收条件：

- `deploy/compose/docker-compose.customer-config.yml` 将 `./customer-config` bind mount 到 `/data/lucy`。
- `ktx.yaml` 不含 `CHANGE-ME`，连接密码只使用 `file:` secret 引用；真实客户包加 `--require-secret-files` 时 secret 文件必须存在。
- `semantic-layer/` 至少包含一个 `_schema` manifest 与一个 overlay YAML。
- `wiki/` 至少包含一个 Markdown context 文档。
- `evals/` 至少包含一个可解析且非空的 `*-eval-cases.yaml`。
- `webui/config/access.yaml` 至少包含一个 role 和一个 user，token 只允许 `sha256:` hash，不允许明文 token 字段。

该 gate 只证明客户配置包可交付；它不能替代数据库 `connection test`、`admin reindex`、`sl validate`、ACL smoke 或 SOW trust E2E。

Agent E2E acceptance requires real agent runtime execution. Unit tests such as `npm run e2e:agent:test` and proxy smoke tests can protect the harness and ACL logic, but they do not satisfy the database-to-agent E2E standard.

If the machine lacks agent/model secrets, a running WebUI service, Lucy proxy token, local agent adapters, or StarRocks live config, the relevant P1 gate must write `blocked` evidence rather than returning a fake pass. `npm run smoke:p1:release-readiness -- --allow-blocked` is only for collecting a pre-release evidence bundle while known external dependencies are still unavailable.

Optional but recommended before customer-facing validation:

```bash
npm run smoke:p0:customer
```

Repository quality gates that may still run in CI, but are not customer headless usage paths:

```bash
npm run smoke:p0
npm run audit:ktx-diff
```

Optional Agent Chat (A3) is **not** part of this customer source bundle. Packaging and live smokes live in the Lucy repository for maintainers only; they are **not** headless / SOW hard gates and are **not** runnable from the customer bundle. Obtain A3 as a separate optional add-on if needed.
`npm run smoke:p0` includes WebUI build/test/static SPA checks. Those checks protect repository quality and future governance UI work; they do not mean WebUI is a customer standard entry point for this release.

Required before changing bundled KTX version:

```bash
npm run compat:ktx-upgrade -- --candidate <version>
```

## 4. Runtime Compatibility Gates

| Gate | Pass Criteria |
|---|---|
| KTX version | image returns expected `@kaelio/ktx <version>` |
| KTX Python runtime | `ktx sl query --execute` runs without interactive runtime install |
| Connection | `ktx connection test <connection-id>` passes |
| Reindex | `ktx admin reindex --force` exits 0 |
| Semantic validate | `ktx sl validate <source> --connection-id <connection>` exits 0 |
| Semantic query | `ktx sl query --execute` returns rows |
| MCP tools | required tools are present in `tools/list` |

Current KTX `0.16.0` MCP `tools/list` does not expose `sl_validate`; validate is covered by CLI.

Candidate KTX versions are injected with `KTX_VERSION` and `LUCY_EXPECTED_KTX_VERSION`; the compatibility wrapper does not edit source files.

## 5. Platform Gates

| Gate | Pass Criteria |
|---|---|
| WebUI build | `webui npm run build` exits 0 |
| WebUI tests | `webui npm test` exits 0 |
| API health | `/api/health` returns `{ ok: true }` |
| Docker compose config | `docker compose config` exits 0 |
| Entrypoint syntax | `bash -n scripts/runtime/docker-entrypoint.sh scripts/runtime/docker-healthcheck.sh` exits 0 |
| MCP Proxy auth | valid bearer token can initialize an MCP session |
| MCP Proxy ACL | denied tools are hidden from `tools/list` |
| MCP Proxy forwarding | `sl_read_source` and `sl_query` succeed via Lucy Proxy |

## 6. Business Eval Gates

P1 baseline:

- Eval YAML files are parseable.
- Expected case count is non-zero.
- Runner can list Superstore and KX Financial suites.

Full business eval, requiring agent/model credentials:

```bash
npm run eval -- --cases evals/superstore/eval/superstore-eval-cases.yaml --format md
npm run eval -- --cases evals/kx_financial/eval/kx_financial-eval-cases.yaml --format md
npm run eval -- --cases evals/data_agent_poc/eval/data_agent_poc-eval-cases.yaml --format md
```

Full eval should run in an environment with:

- Agent CLI installed and authenticated.
- MCP endpoint reachable.
- Required bearer token available.
- Target DB or demo DB available.

## 7. Failure Triage

| Failure Area | First Check |
|---|---|
| Docker build fails | Dockerfile dependency install, Docker Hub auth, build args |
| Container starts but health fails | `docker compose logs -f lucy` |
| KTX query asks to install runtime | image missed `ktx admin runtime install --yes --feature core` |
| MCP 401/403 | bearer token hash in `access.yaml`, ACL role, token revocation |
| `sl_query` returns no rows | DB seed/config, semantic-layer source, segment/filter |
| Eval catalog fails | YAML schema or runner path drift |

## 8. CI Mapping

日常工作流执行范围见[日常 CI 分级](release-ci.md#日常-ci-分级req-0274)。下表列出各项选中后的命令。

| Job | Commands |
|---|---|
| readyz-diagnostic-repro（人工，当前无CI job） | 上述Python命令；仅在委托人授权的隔离本机执行；不能签署整套F61/F62/F63或发布PASS |
| core-availability-1883-soak（人工，当前无CI job） | 上述正式1800秒／12周期或显式calibration入口；仅同次授权的具名资源与合成数据，CPU短采样／真实I/O故障另窗、全部失败保留；不签整套UAT或发布PASS；离线工具回归仅local，无新增CI job |
| ci-scope / ci-required | 计算适用档，核对选择回执、分片回执与所有作业结果。缺失、取消、跳过、失败均阻断 |
| spec-checks / vitest（日常） | 治理与构建并行于两片 `npm test -- --shard=N/2`。各片保留 pretest 和单 worker，文档档只记录 Vitest 免检。`spec-checks` 的 `lint:spec-suite` 步骤以 `LUCY_TD_MODE=formal`、`LUCY_TD_EVENT`（`github.event_name`）、`LUCY_TD_BASE`（PR 取事件 base SHA，push 取事件 before）、`LUCY_TD_HEAD`（PR 取事件 head SHA，其余取 `github.sha`）传入设计系统临时决策正式基线（REQ-0401）：PR 以事件 base 为目标、事件 head 为候选来源并核对待合入合成工作树，push 比较 before 与实际提交，定时与手动由检查函数以检出提交和第一父提交做单步回归；`fetch-depth: 0` 保证基线对象可读，缺基线阻断 |
| spec-and-webui（日常汇总，发布直接执行） | `npm run lint:spec-suite`（内部依次执行 `lint:spec`、`lint:spec-docs`、`lint:uat-verdict`、`lint:e2e-ledger`、`lint:uat-anti-greenwash`）、`npm run lint:url-driven-input`、`cd webui && npm test`。P1-61／62／63 的运行时 Vitest 仍由 WebUI 测试运行，entrypoint PID 及 drain 顺序由本机 `node --test scripts/runtime/process-drain.test.mjs scripts/runtime/docker-entrypoint.test.mjs` 验证 |
| uat-anti-greenwash（经 lint:spec-suite 接入 spec-and-webui） | `npm run lint:uat-anti-greenwash`：拦截 `scripts/uat/` 单一状态码负向排除、宽泛 `.status < 500` 与裸 `docker inspect` 洗绿反模式；存量基线只减不增，STALE 强制清理，未基线违规阻断 PR 与发布门禁（REQ-0317 `SC-08`） |
| capacity-lint（REQ-0374） | `npm run lint:capacity` 与 `npm run lint:capacity:test`（内置资产容量、官方副本、安装链、报告重推与 7 类变异负例）；`capacity:probe` 仅离线本机研究不进 PR CI |
| security-baseline | `npm run security:baseline` |
| docker-smoke | `npm run smoke:p0:docker`（含 delivery-isolation 双镜像 denylist） |
| delivery-isolation | `npm run smoke:p0:delivery-isolation`（Lucy 硬门禁；亦由 `smoke:p0` 调用） |
| headless-config | `npm run smoke:p0:headless-config` |
| demo-db-smoke | `npm run smoke:p0:demo`（数据库/演示冒烟，**不是**真实用户 E2E） |
| postgres-demo-db-smoke | `npm run smoke:p0:postgres-demo`（同上） |
| real-e2e | 受保护 runner：同一候选 digest 部署到隔离单副本 K8s 后执行 `e2e:real:security` / `e2e:real:management` / `e2e:real:agent`（Spec 20261018 §6） |
| mcp-inquiry-performance-pr（lucy-ci.yml，ci-required 必过） | [风险筛选](../../scripts/gates/mip-pr-risk.mjs)按 PR 合并差异或 main 推送差异识别共享热路径和测程合同，普通项仅返回筛选结果，不产出 MIP PASS。未知基线保守选中，差异读取失败阻断。定时任务由独立 nightly 覆盖。评审须补判新增路径和性能承诺，自动筛选未覆盖时在 PR 同步前加 `mip-required` 标签或以同候选手动勾选 `mip_required`，核对实测后合入。选中才执行 `node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger pr --lite --ci-baseline`，按同环境 [PR 认可基线](../qa/uat/suites/mcp-inquiry-performance/baselines/README.md) 逐组比较，绝对与相对判定均须 PASS。专项 A/B 另验 |
| mcp-inquiry-performance（每日 workflow `lucy-mcp-inquiry-performance.yml`） | 全量 seed、两档断言及 R0 后执行正式入口 `--trigger nightly`。真实 Agent 与 MCP 各自计样，SOAK 与 LONG_FOLLOW 共享跑次和链证据。基线只读。 |
| mcp-inquiry-performance-release（lucy-release.yml） | 对候选镜像执行正式入口 `--trigger release`，按实际 runId 和 digest 打包原始尝试与正式报告。发布聚合器按现行门禁复算。 |
| customer-release-readiness | **客户发布唯一聚合门禁**：`npm run gate:customer-release`，由唯一 verifier 校验证据与签名归档；所有客户发布分支依赖它 |
| business-eval-catalog | `npm run smoke:p0:business-eval` |
| p1-context | `npm run smoke:p1:context -- --strict-runtime` in a prepared KTX/proxy environment |
| p1-skills | `npm run smoke:p1:skills` |
| p1-mcp-client-config | `npm run smoke:p1:mcp-client-config:test` |
| p1-endpoint | protected secret environment: `npm run smoke:p1:endpoint -- --proxy-url <url> --token <token>` |
| p1-observability | service environment: `npm run smoke:p1:observability -- --url <url>/api/observability` |
| p1-agent-e2e | protected local agent environment: `npm run e2e:agent` |
| p1-agent-e2e-local-hermes | Forrest local protected agent environment: `npm run e2e:agent:local-hermes` |
| sow-trust-e2e-standard | Forrest local protected agent environment: `npm run e2e:sow-trust-standard` |
| p1-business-eval-full | protected model/MCP secret environment: `npm run smoke:p1:business-eval-full -- --require-mcp-token` |
| p1-release-readiness | `npm run smoke:p1:release-readiness` |
| ktx-diff-audit | `npm run audit:ktx-diff -- --out inbox/ktx-lucy-diff-$(date +%F).md` |
| ktx-upgrade-compat | `npm run compat:ktx-upgrade -- --candidate <version>` |
| customer-real-db | manual or protected secret environment: `npm run smoke:p0:customer` |
| release-ux-structure | **不是 CI / PR 阻塞项**。发版前手工执行 `cd webui && npm run e2e:release-ux`。不进入 `spec-and-webui`，也不签发客户发布。通过只证明夹具上点击侧栏后的页头壳层 |
| pm-release-gap-radar（本机／PM 巡检，当前无独立 CI job） | `npm run pm:gaps`、`npm run pm:gaps:check`、`npm run pm:gaps:test`（REQ-0195）；只读校验与实时调阅发版列车 Gap，不签发 UAT PASS 或客户发布 |

GitHub Actions implementation: `.github/workflows/lucy-release.yml`.

日常 `spec-checks` 与发布 `spec-and-webui` 使用同一 Spec 门禁。发布显示名沿用 `release / spec-and-webui`。日常由选中分片的 pretest 执行术语和 URL 检查，发布保持原顺序。

本地 hooks 按变更路径触发同一 Spec 门禁。pre-commit 从暂存区读取更改及删除，pre-push 根据 Git 传入的每个 ref 和两端提交确定检查范围。新增 ref 或本机缺少远端基点时按推送提交的整棵树确定范围。检查在临时 Git 快照中使用本机已安装的依赖，保留 UAT 文档及登记，压缩证据、图像和视频按需由专项验证读取。

For customer signoff, treat `security-baseline`, `docker-smoke`（含 delivery-isolation）、`headless-config`, `demo-db-smoke`, `postgres-demo-db-smoke`, and `business-eval-catalog` as the headless gate set. **Headless gates are necessary but never sufficient for a customer release**: the customer release additionally requires `real-e2e` + `customer-release-readiness` on the same candidate digest (Spec 20261018 §8.3); a green headless set can not be presented as an E2E pass. Optional Agent Chat smokes are maintainer-only and are stripped from the customer source bundle. `spec-and-webui` checks are internal quality gates.

P1-65 Wiki ACL 收口复核入口（2026-11-20）：上述 `wiki-upload-acl-recheck.mjs` 是已授权后手动执行的 demo／前台浏览器 UAT，不映射到 CI job；断言 helper 的 Node 测试为本机补充，不新增 required check。

### MIP 增量复核

PR 风险筛选决定本次 CI 必跑项。功能验收按[实际影响](spec-and-ledger-governance.md#acceptance-scope)界定，选中 PR 档不自动追加完整发布测程，未选中也不能免除已触发的专项。

普通功能继续在本套件记录局部对照，无需设置审阅名单或准备专项夹具。以下机制仅用于共享代理文件被保守选中时的隔离复核、已测越线的逐项归因。执行边界见 [DEVELOPMENT](DEVELOPMENT.md#mip-分级验收)。示例和反例见 [workflow 合同测试](../../scripts/gates/lucy-ci-workflow.test.mjs)。

**可信来源**　管理员可在 GitHub 仓库变量 `MIP_REVIEWERS` 登记独立性能复核者的登录名，以逗号分隔。PR 筛选使用只读权限查询 GitHub Reviews。仅采信名单内、非 PR 作者、真实用户对当前 head 的最新有效批准，批准时间须在七天内。复核者在批准正文中单独写一行对应声明，核对候选实际差异、跑次和证据摘要。批准后重新运行同一 PR 检查。未配置、读取失败、审阅超一页、撤销、基线或候选变更、过期、摘要不符均不授予降档。手动强制、`mip-required`、推送及正式任务不使用隔离降档。

**隔离复核**　仅适用于唯一生产文件为 `webui/server/proxy/mcp-proxy.ts` 的局部分支。另可附测试和证据。共享控制、响应提交及混合生产差异保留专项。功能跑次目录只新增一份 `mip-isolation.json`，含 `base`（40 位 SHA）、`file`、`branch`、`reason`、`sharedImpact=false` 与 `controls` 数组。每条列出 `kind`（须覆盖 matched、unmatched、denied、recovered）、`scenario`、`runId`、`attemptsSha256`、`controlMs`、`candidateMs`、`correct=true`、`regression=false`。复核者核对原始记录后写 `MIP-ISOLATED <base SHA> <JSON 文件原始字节的 SHA-256>`。CI 核验 [审阅与摘要](../../scripts/gates/mip-review.mjs)。通过只表示采用局部计时。对真实共享路径和明确承诺仍须强制触发专项。

**单项归因**　`node scripts/gates/mip-pair.mjs <单组 JSON>` 复算 PR 单并发指标。按 `base`、`head`、`scenario`、`identity`、`temperature`（warm 或 cold）及 `metric` 分组。暖态 initialize 用 P50，denial、simple、complex 分别用拒绝和首条正确结果 P95，agent-simple、agent-complex 按 D6、D8。小样本 Agent 不报正式 P95。其余指标继续由完整判定器复核。`runs` 按 A、B 或 A、B、B、A 排列，每项含提交 `sha`、独立 `runId`、剔除产品标识后其余环境与题库等可比维度的 `fingerprint`、`attemptsSha256`、原始毫秒数组 `ms`、`planned`、`errors`、`unknown`、`sentinel`。两项摘要均为 SHA-256。异常或缺证不得推为存量。

独立复核者可在批准正文写 `MIP-ATTRIBUTION <单行 JSON>`。除上述输入，还须给出 `affectedFile`、`cause`、`issue`、`owner`、`retest`、`releaseImpact`，确认 `unrelated=true` 和 `commitmentBreached=false`。CI 分列 REGRESSION、UNRESOLVED、NO_INCREMENT、REVIEW_REQUIRED 与已复核的 EXISTING。只对确认的场景登记存量，保留所有原始结果。增量结论不能消除当次专项的失败退出码。PR lite 不执行模型调用，D11 的真实 Agent 须另附。版本发布、升级、nightly、基线和 D22 维持原合同。
