# REQ-0116 实现复核与交付

[需求](../backlog/entries/REQ-0116-auto-join-graph-inference.md) · [Spec](../specs/lucy-20261126-auto-join-graph-inference-spec.md) · [Plan](../plans/lucy-20261126-auto-join-graph-inference-plan.md) · [测试台](../qa/uat/suites/auto-join-inference/suite.md)

## 范围与结论

基线 `7dcf0af45`，首轮 `cda4fc7a9`，复核修正 `809222da3`。Join 任务自查，独立 API 任务与协调人提出复核意见。候选交付 S4.1。下表记录实现与自动化证据，Docker、真实前台、纯 MCP、共享路径专项及 REQ-0199 D6 联验结论由测试台登记。

| 发现 | 修正及实测 |
|---|---|
| 草稿预览存在 350 ms 窗口，刷新可能丢编辑并卸载成功提示 | `TableEditor.tsx` 以表单和原值直接比较；仅切表重置，刷新保留在途编辑。页面测试覆盖预览失败、采纳后显示新关系和发布入口。保留候选与手工配置可操作 |
| 忽略和保留的审计终态失败 | `join-suggestions.ts` 强制意图落盘和终态失败回滚，独立于旧候选全量写。SQLite 触发器注入终态故障，验证旧内容恢复和 rolled_back 状态。旧 PUT 采用同一协调锁，跨会话竞争待实测 |
| 外键分组混淆，复合键单列可能从其他来源复现 | `join-inference.ts` 双向排除复合边，无名外键按目标分组。回归覆盖审计、旧候选和命名。完整 Manifest 校验及暂存保留外键，实际导入和发布需 AJ-01 取证 |
| 审计候选过早截断 | `join-audit-worker.mjs` 只读访问最近 7 日内最新 2,000 条，工作线程就绪后 SQLite 打开、扫描和解析共用 120 ms 响应预算。原生写入器验证同连接标识与完整 SQL 长度，跨连接、截断和失败均排除，256 条相似字段名不能吞掉有效边 |
| 共享代次缓存和 YAML 引用 | `proxy/field-exposure.ts` 提取无缓存副作用的读取函数。磁盘代次缺失或损坏时推荐关闭，已固定的 MCP 缓存保持原对象。SQL Server 启用表匹配沿用目录大小写规则。共享引用在追加前拒写，兄弟表内容不变 |

## 自动化核验

- 首轮 5 个 Vitest 文件 56 项通过。修正后 7 个文件 118 项通过，覆盖 `join-inference`、`join-suggestions`、`joins-sidecar`、`semantic-layer.roundtrip`、`table-editor`、`field-exposure`、`field-exposure-sc12-sc13`。
- `tsc --noEmit`、`lint:design-system`、`lint:terminology`、`lint:spec` 及提交钩子通过。已有告警保留。
- `TableEditor.tsx:1323–1337,1488–1496` 自动发送带 `dryRun:true` 的 PUT 预览。候选 `index.ts:1669–1677` 只返回预览，真正写入入口在 1718。临时工程调用 `previewSourcePatch` 提议两处文件变化，调用前后均为两个文件，字节完全一致。实际浏览器请求体仍以 AJ-07 记录为准。

## 剩余验证

- `mip-pr-risk.mjs` 对基线与复核候选的差异返回 `[true, "shared runtime or MIP contract"]`，命中字段暴露共享读取。登记 MIP linked，关联[受影响场景](../qa/uat/suites/mcp-inquiry-performance/cases.md)，保留 AJ-06 局部对照。
- D6 仅有可选只读适配器。画像缺失时仅使用结构依据，样本单测不能证明已接通正式画像。外键必须有实际导入路径，审计需真实合法问数产生。未取得上述证据须如实保留缺口。

## 首轮联验后的修正

[首轮实测失败](../qa/uat/suites/auto-join-inference/runs/2026-12-27-aj-b.md) 有两项，详见 [B 轮代码复核](2026-12-27-req0116-cross-review.md)。以 [D 轮联验](../qa/uat/suites/auto-join-inference/runs/2026-12-27-aj-d.md) 为当前记录。

| 提交 | 修正 | 复核 |
|---|---|---|
| `7361faf16` | 补齐 Manifest 关联读取，按同批候选校验两端引用，工作台校验和手动重建锁内均复核 | 12 个测试文件 178 项通过，含同批删边与裁剪 |
| `3c8fe6fe1` | 采纳只写作者态私有字段。隔离模型和导出，拒绝批量注入、覆盖和复制草稿 | 专项 65 项通过。治理端显示待发布，KTX 加载器忽略私有字段 |
| `035d2cdbd` | 确认摘要、锁和查询暂停后才转换。按实际字节捕获索引消费证据，明确失败先回退，未知状态保留恢复日志。其他上传扫描草稿后仍显示待发布 | 联合 21 个测试文件 274 项通过。初次迭代曾有测试清理模块导入错误和类型缺失，修正后回归及类型检查通过 |
| `39f73acd3` | 正确区分待发布保存与预览规范化产生的空数组差异，改正关联存储位置提示 | 表编辑器 33 项，类型、设计系统、术语与真实前台通过 |

测试台继续保留 AJ-10 及受影响问询性能实测缺口。管理台存储、字段暴露和完整发布校验在不同分支有交叉，实际集成须再跑受影响路径。当前记录不代替合并后版本验证。

## 2026-12-27 真实 Agent 专项复验

[主干与候选同模型复验](../qa/uat/suites/auto-join-inference/runs/2026-12-27-agent-comparison.md)保留此前失败。只读夹具缺少语义定义读取，默认工具说明缺少字段限定指引，两项均在主干复现。独立静态复核 `e72e09959`、`6790199c2`、`8be6e6f09` 和 `bef77b936` 未发现代码阻断，范围限定为三表的合成只读夹具和默认工具描述。修复候选 MCP 340/340，正式 Agent 6 个会话正确、5 个失败、4 个未核实，两项稳定性监测均通过。主干两次 MCP 均 340/340，稳定性门槛拦截后续测程。合同仍为 S4.2，UAT FAIL。
