# REQ-0252 单一工具注册表与持久操作兼容迁移

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0252` |
| 类型 | 需求 |
| 优先级 | P0（沿用原版优先级） |
| 阶段 | S4.1 |
| 独立终审 | [目录补修终审与阻断项复核](../../reviews/2026-12-29-req0252-catalog-v0451-s2-independent-review.md) · 2026-12-29 |
| 目标版本 | [v0.45.1](../../releases/v0.45.1-scope.md)（仅目录三项） |
| 本次补修 | [Spec](../../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) · [Plan](../../plans/lucy-20261229-catalog-filter-and-cursor-plan.md) · [UAT](../../qa/uat/suites/req0252-catalog-filter-and-cursor/suite.md) · BLOCKED · [第一批跑次](../../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-batch1-s4.md) · [V0 复验](../../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-v0-recheck.md) · [边界补测](../../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-boundary.md) · [交接复核](../../reviews/2026-12-29-req0252-v0-independent-review.md) |
| 原合同 | v0.44.0（计划标签） · S5 · 2026-12-19 收口和原跑次保留 |
| 原版关联制品 | [Spec](../../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) v1.0 · [Plan](../../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) · [S5 收口记录](../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |
| 授权边界 | 2026-12-29 委托人授权启动 v0.45.1 第一批 REQ-0252，仅限目录参数声明、授权筛选及游标分页。原 S5 及历史验收记录保持不变。同日追加授权推进至 S4，限本项运行验收、合同内整改及复验，不含其他需求或发布。 |
| 原版授权记录 | 2026-12-18 委托人批准定稿并依次推进 Wave 1–4 落地至 S5；2026-12-19 委托人确认 Wave 4 UAT 证据并批准 S5 收口（`9cac3e3a` / `29bcfc18` / `f823cd9d` / `3ea0ca24` / `ee7fb08f`）；≠ 可上线；≠ 发布取证 |

## 来源与背景

### 2026-12-29 · v0.45.1 目录补修

- 任务：复用下方 Comate 20525 和 [REQ-0357](REQ-0357-business-source-discovery.md) 的目录前置。让严格客户端按实际声明发现授权来源并继续取页。
- 证据：[原合同差异复核](../../reviews/2026-12-29-req0252-catalog-contract-gap-review.md)在四个代码快照中都观察到空参限定。连接和检索参数可归一化，未接通实际筛选与游标续页。只改客户端参数拼写无法补齐这条链。
- 决定：继续。沿用 REQ-0252，仅将参数声明、按授权筛选和游标分页作为本次主合同。若同身份实测发现已有路径完整兑现，保留对照并停止重复建设。0357 另管页内描述分配。批量读定义、默认内联新鲜度和其他历史条款不随本次补修迁入。

### 原版背景

承接 [总纲 v0.10](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) 的四核心用户场景、已拍板 ADR-01～04 及职责分工。功能边界与 Before／After 见配对 Spec；不重开已收口基线，完整承接 `v0.42` 指标规范名与 `v0.43` `REQ-0278`／`REQ-0282` 元数据主路径合同。

### 2026-12-29 · Comate 问询 20525 补证

- 任务：纯 MCP 用户需要在长目录里筛选来源，并读取定义。受控原件为 KSC 问询 20525（LUCY-053），见同案《现场复核》和 audit-20525.csv，仓内仅保留脱敏摘录。
- 证据：目录无参成功（188911，90,023 字节），客户端两次带 keyword 报 input_invalid，未见对应 Lucy 审计。调查时 0.44.2（6f59e66d6）同机另一身份的 tools/list 显示 data_catalog_list 无属性且禁止额外参数。即使改用合同的 query 也无法通过。主干 21e5b9b0a 的工具投影离线校验同样仅空参通过。另见 data_schema_get 必填 sourceName，单传 sources 数组校验失败，批量读是旁证，原用户没有尝试。
- 决定：继续跟踪原合同差距，暂不开发。后续按同身份实际 tools/list 校验后再 tools/call，核对 query 过滤、limit／cursor 翻页与 1–4 源批读，保留无参目录和单源读取，验证受限用户不能扩大范围。若仅客户端缓存旧声明则转查客户端。保留原 S5 及历史验收判定。目录三项后续按上方补修跟踪，批读另验。

工具声明与候选发现分开判断。见 [REQ-0357](REQ-0357-business-source-discovery.md) 和[专题 V0、V1](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)。仅证明分页可用，不能证明自然语言可发现目录后部的相关来源。

### 2026-12-29 · 原合同与主干复核

[四快照对照与验收差异](../../reviews/2026-12-29-req0252-catalog-contract-gap-review.md)确认本地目录声明只接受空参。参数可翻译，目录构建未见筛选与游标分页闭环。单源参数校验仍要求来源名，批读与内联静态新鲜度另验。按[0357 前置表](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq)跟踪目录声明、授权匹配和连续取页，保留历史 S5 与原版本归属。

## 原版期望方向

以稳定 `capability_id` 单一工具注册表统一工具分类、最小主能力准入、预算、问询追踪归因、角色工具双轨配置与协议投影；标准 MCP 会话默认切换至零代号 `canonical` 工具面（保留 `X-MCP-Tool-Profile: legacy` 逃生与 `tools/call` 旧别名兼容），通过 `instructions` 历史规程旧名映射桥、全响应面（含错误与续查恢复回执）工具名同源派生及错误信封 `originLayer` 中性化，确保 P1 问数用户零改配无感升级。

## 非目标与边界

不改当前运行配置、Token、导航或测试结论；不开放裸 SQL、无范围授权、多副本高可用或自动回滚。计划标签不表示开发授权或上线通过。

## 关联

- [常青需求池](../README.md)
- [REQ-0251 职责分授](REQ-0251-ops-duty-separation-and-mcp-alignment.md)

## 2026-12-29 增量复验

[实测记录](../../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-v0-recheck.md) · [边界补测](../../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-boundary.md)。候选 ff60df1db 已独立复核三项 V0，可交接定向入口。万表授权集两次各 5000 项无重漏。专项 MIP 和在途撤权仍待验，保留历史 S5。

[边界补测](../../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-boundary.md)。补测已覆盖实际淘汰、双进程续页、全局降级与恢复、待发撤权、繁忙与取消。万表容量、宿主预算停止和专项 MIP 仍未闭合。
