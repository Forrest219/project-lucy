# REQ-0254 接入 Skill 实施与 CR

| 项目 | 记录 |
|---|---|
| 日期／授权 | 2026-12-12；委托人明确授权“落地开发并进行 CR，暂不进行 docker” |
| 关联 | [Spec](../specs/lucy-20261212-lucy-connect-skill-onboarding-spec.md) · [Plan](../plans/lucy-20261212-lucy-connect-skill-onboarding-plan.md) · [测试台](../qa/uat/INDEX.md) |
| 代码基线 | `lucy-v0.42`，本轮记录时 HEAD `6318230a`；工作区含委托人其他在途修改，本条仅处理 REQ-0254 范围；未提交 |
| 当前边界 | 接入实现与 CR 完成，开发台 S4.1 待验；本机自动化不代替 Docker、真实模型宿主首问或 UAT-MIP |
| 运行条件 | Node.js `24.18.1`；原生命令配置基线 Codex `0.175.0`、Claude Code `2.1.317`；只使用临时隔离目录与合成凭据 |

## 实施结果

维护源为 [client-skills/lucy-connect](../../client-skills/lucy-connect/README.md)。接入包版本 `0.1.0` 独立于 Lucy 产品 `0.42.0`，无外部 npm 依赖。

- `SKILL.md` 负责安装、宿主生效、首问引导和恢复，不复制问数规则、企业目录或业务 Skill 正文。
- 私有 profile 绑定实例、客户端配置的 canonical 位置与个人凭据；状态和列表不输出密钥、密钥前缀或凭据引用明细。
- 客户端用原生命令登记无凭据的 Node stdio 命令；独立版本化 runtime 读取私有 profile，按原协议连接 `/mcp`，每进程独立 session。桥接支持 JSON／有限 SSE、初始化顺序、并发、取消和有界超时，不自动重试业务工具请求。
- 安装／轮换／升级／冲突恢复／卸载与遗留锁修复已实现。仅卸载 Skill 保留连接与运行依赖；明确移除连接时验证原配置位置和拥有项，不吊销服务器 Token。
- `doctor` 只返回独立握手和工具发现诊断，不冒充宿主 `tools_ready` 或 `query_verified`。不修改 Lucy Proxy、ACL、导航或任何 WebUI 页面。

## CR 与发现闭环

执行了 Codex CLI `review`（限定本接入代码及配对文档），并由独立 Agent 进行两轮代码复核与一次按实际 Skill 的前向执行。CLI 首轮报告具体缺陷，不作为通过或 UAT；修复后逐项补测试并独立复核，当前没有未处理的阻塞发现。

| 发现 | 修复与回归证据 |
|---|---|
| 新包复用旧 runtime，升级未落到实际桥接代码 | 每次核对候选版本与完整性；更换完全自有的原生登记；失败恢复原 profile／登记；`cli.test.mjs` 升级及失败回退 |
| 原生登记失败仍报配置完成 | 初态改为 `registration_pending`，核实原生登记后才 `reload_pending`；重试复用私有凭据 |
| 拥有项未覆盖 Codex transport 内未知字段 | 原生适配逐层严格核对；用户修改不自动移除；`native.test.mjs` 双层字段／外部新项回归 |
| `initialized` 通知未完成，后续工具发现抢先到达 | 控制消息屏障；延迟通知回归同时确认普通查询仍并发；`bridge.test.mjs` |
| 配置位置变化后删除仍被原 namespace 引用的凭据 | 保存并核对 canonical `clientNamespace`；`cli.test.mjs` A→B 位置变化保留凭据及原连接 |
| 异常退出留下永久写锁 | 显式 `repair-lock`，仅对可证明已退出的本工具 PID 修复；隔离旧 inode，不删后来的新锁；`store.test.mjs` 5 项恢复回归 |
| 显式隐藏输入轮换仍复用旧 Token | `--replace-credential` 无文件时进入隐藏 TTY；真实流输入回归 |
| 从 Skill 自身卸载时把当前目录与自身摘要比较 | 以 profile 保存的安装摘要核对；合法重打包替换后拒绝自动删除；self-source 回归 |
| 错误反射本机路径、认证原因泛化、Claude 手工指引不可执行 | 使用受控错误类型／固定包错误，保留 MCP 故障分类；提供对应客户端模板，不虚构 add-json stdin 输入 |

原生命令没有对任意外部编辑器的 CAS 保证。安装、升级和删除前须停止同一客户端配置的并发编辑，检测冲突则保留现值；文档和测试不把本工具锁描述成跨外部写者原子性。

## 自动化与制品核验

| 检查 | 实际结果 |
|---|---|
| `LUCY_CONNECT_NATIVE_SMOKE=1 npm run test:lucy-connect` | **63／63 通过**，无跳过；含真实原生配置命令的隔离 add→replace→remove，不使用真实客户端配置 |
| 前向冷启动 | 两种客户端登记边界下，新 Node 进程 initialize→tools/list→tools/call 取得合成金额 `300` 和 `fixture.orders` 来源；删除 Skill、原包及输入凭据文件后再冷启动仍通过。这是本机协议／生命周期证明，不是模型宿主 UAT |
| root 注册表 | `node --test scripts/gates/root-test-registry.test.mjs` **7／7 通过**；新入口为 `scripts/client-skills/lucy-connect.test.mjs`，显式加载六组测试；顺带移除原注册表两条完全相同的重复项，未改变其门禁归属 |
| Skill 形态 | skill-creator `quick_validate.py` 通过 |
| 文档与勾连 | 本项 Spec／Plan 单文件严格校验、`lint:spec-suite`、术语、IA、e2e 勾连及 `git diff --check` 通过；全库检查仍披露其他并行未跟踪文档的形态告警及37条历史 UAT 证据告警，本条无对应违规 |
| 独立包 | 本机目录包 `inbox/req0254-lucy-connect-0.1.0`，9 个 payload 文件；外部清单摘要核验通过，未公开分发 |

本轮构建的 `release.json` SHA-256：`4de0bff187ab839b5afcddd29b20c285333402807ea5c5704f8c02967feef3d7`。清单不自 hash，外部摘要作为核对锚；后续修改 payload 须重建清单，不复用本摘要。

包构建／验证、工程测试命令已登记到 [测试门禁](../governance/test-layers-and-release-gates.md)。文档严格校验、状态镜像、三台勾连、术语与 IA 检查另在本次交付执行；旧 UAT 证据告警不改写为本条结果。

## 未执行与后续验收

- 按委托人要求，本轮没有进行 Docker，未启动或留下本功能容器。
- [产品 UAT 套件](../qa/uat/suites/lucy-connect-skill-onboarding/suite.md) 仍为 **NOT RUN**，没有虚构 `runs/`。真实模型宿主从安装到首问的完整认证、权限／行策略和纯 MCP 产品对照、真实 UAT-MIP 仍须后续执行。
- Windows／Cursor 自动安装、GET 闲时订阅流、任意 MCP 服务端兼容均不在本轮支持声明；手工 MCP 路径保留。
- 本机独立包未发布到公共渠道，不把本轮 CR 或自动化通过描述为功能合同收口、UAT 通过或发布放行。

## 追加 Docker／真实宿主验证（2026-12-12）

委托人后续授权覆盖本机隔离Docker与Claude Code。新增[正式报告](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-12-claude-docker/report.md)：63项工程回归最终全通过；真实Claude安装/首问/四态及Codex五次问数有实证；0.1.0合成凭据读取失败保留，0.1.1指导差集独立CR与受限宿主秘密扫描通过。当前产品UAT仍FAIL（401宿主分类；拒绝后行为需复测），其他必做臂及MIP仍BLOCKED。本节更新最新状态，不回写此前“暂不Docker”历史授权。

## 后续修复复验（当前）

委托人批准修复后，Claude Code协助开发、测试与CR；最新0.2.6、106项工程测试及真实两宿主恢复证据见[修复CR](2026-12-12-req0254-remediation-cr.md)与[当前跑次](../qa/uat/suites/lucy-connect-skill-onboarding/runs/2026-12-12-remediation/report.md)。现值S4.1／完整UAT BLOCKED；此前FAIL为历史，不再代表修复后现值，亦未被删除。
