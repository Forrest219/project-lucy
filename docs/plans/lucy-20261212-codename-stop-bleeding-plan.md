# 代号泄漏快速止血与未公开接口抢救 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1-draft |
| 日期 | 2026-12-12 |
| 稳定 ID | REQ-0260 |
| 目标版本 | v0.42.0 |
| 本次优化计划版本 | v0.42.0 |
| 优先级 | P0（人类 WebUI 与 Agent 显性可见面快速止血与抢救） |
| 状态 | S1｜配对 Spec 草案；委托人 2026-12-12 批准快速止血与抢救挂 v0.42.0 并授权起草套件；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档起草授权；禁止在获得终稿确权与开发授权前修改运行时代码、启动变更验证容器或登记 UAT 通过 |
| 验收 | [Spec](../specs/lucy-20261212-codename-stop-bleeding-spec.md) SC-01–SC-08；全部未执行 |

## 目标

在 `v0.42.0` 发版锁仓前完成零协议破坏的内部代号快速止血与未公开敞口抢救：落地 `lint:codename-freeze` 冻名静态门禁（冻结基线只减不增），清除 `/help` 中的 `"Project Lucy"` 立项全称与 MCP `initialize` 指令散文中的 `"Lucy"` 系统自称，并协同 `REQ-0242`（`metric_search`／`metric_get` 规范主名）、`REQ-0254`（解除接入包 `lucy-connect` 目录名死锁与支持 `--server-name`）在正式公开敞开前切断新增代号债务。

## 开工前置

1. 本套件与 `REQ-0242`／`REQ-0254` 抢救增补条款完成终稿确权（S2），并另行取得委托人运行开发授权（S3）。
2. 盘点现行 `v0.41.1`／`v0.42.0` 已暴露的 `lucy_*` 工具名、`X-Lucy-*` 响应头与 `lucy_eval_*` 键，生成只减不增的精确冻结基线表。
3. 最低充分夹具档 `lean`（遵循 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用已有 Docker named volume，不跑万表重灌。

## 后续实施步骤（开发授权后执行）

1. **冻名静态门禁**：新增冻名扫描脚本与正反单测，校验零 `"Project Lucy"` 运行时泄漏及零新增基线外 `lucy_*` 工具／头／协议键；同步在 `package.json`、`root-test-registry.json` 与 `docs/governance/test-layers-and-release-gates.md` 登记。
2. **帮助中心去立项代号**：清理 `webui/server/help-pages.ts` 与 `webui/server/help.ts` 中的 `"Project Lucy"`，接入 `loadBrandingConfigCached()` 生效产品标题并提供无异常中性回退。
3. **运行时指令散文中性化**：更新 `webui/config/data-qa-instructions.md` 及 `webui/server/proxy/` 动态指引拼装中的系统自称主语为「服务端／MCP 网关」，核对存量已上线工具名引用保持零漂移；当指标灰度开启时指引仅引用 `metric_search`／`metric_get`。
4. **联动抢救核对**：与 `REQ-0242`（指标工具规范名 + 旧名仅 `tools/call` 兼容）、`REQ-0254`（接入包清单校验替代目录名死锁 + `--server-name`）同候选联测，确保不留跨模块死角。

## 验收

按配对 Spec SC-01–SC-08 逐项取证：
- Day-0（第一梯队，5–10 分钟）：在 Docker `lean` 栈验证纯 MCP 握手 `instructions` 无代号自称且 `lucy_catalog` → `lucy_read_source` → `lucy_query` 真实查数成交；真实前台浏览器访问 `/help` 核对无 `"Project Lucy"` 并分列记录页面 `primaryReady` 体感耗时与 `/api/help` 接口耗时。
- 工程与联动门禁：冻名门禁正负控单测、`REQ-0242` SC-14 与 `REQ-0254` SC-21 联动断言、全量文档与术语门禁通过。

## 浏览器验证

- 路由：/help
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7
- 证据：未执行

## 完成定义

- 当前阶段（本轮）：完成 `REQ-0260` Spec／Plan 起草及 `REQ-0242`／`REQ-0254` 联动条款修订，标注 `v0.42.0` 版本标签并通过静态文档门禁；不改变运行代码与现有测试台判定。
- 功能收口阶段（后续授权实施后）：SC-01–SC-08 具备本机自动化、Docker 纯 MCP 正反对照与 `/help` 真实前台浏览器（含分列计时）证据，测试台登记通过后按治理推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| 清理 `instructions` 自称时误改了 `0.42` 现行工具名，导致模型调用未上线工具失败 | SC-04 强制断言指令内所有工具标识符均属于当次会话 `tools/list` 实际可见集合，并跑真实纯 MCP 查数成交 |
| `/help` 读取品牌配置失败导致登录故障时救急手册不可达 | `renderHelpEntryTitle` 对品牌读取全捕获并回退静态中性标题，SC-02 覆盖配置缺失／损坏负控 |
| 冻名门禁误伤历史兼容测试或允许基线静默膨胀 | 基线单列 JSON 并配单测锁死条目上限（只减不增），SC-01 正负夹具双重校验 |
