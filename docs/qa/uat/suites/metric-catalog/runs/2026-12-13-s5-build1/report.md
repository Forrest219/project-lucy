# 指标模块 S5 Build 1 基线报告

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-13 |
| 范围 | `REQ-0240`／`REQ-0241`／`REQ-0242`，0.42 指标模块 |
| 候选 | `project-lucy:metric-s5-build1-5265b5c7`；镜像 `sha256:427786464599523947e7da22597d30f937019dd36706f5ef20aad53e62139f1a` |
| 源码 | commit `5265b5c7`（干净 worktree；含 `0e79d8ce` 指标修复、`86962ecc` roles B4、`de939eae` Plan 索引） |
| Compose | `lucy-s5-build1-20261213`；WebUI `55248`，MCP `57848`，MySQL `53348` |
| 判定 | **Build 1 已执行项全部 PASS；S5 仍不可收口，剩余为未执行子矩阵/真实 Agent/降版/资源边界** |

## 1. 执行结果

| 证据 | 断言 | 结果 |
|---|---:|---|
| [build1-api.json](evidence/build1-api.json) | 23 | 23 PASS |
| [browser-uat.json](evidence/browser-uat.json) | 16 | 16 PASS |
| [browser-xlsx.json](evidence/browser-xlsx.json) | 100 行 | PASS |
| [browser-csv.json](evidence/browser-csv.json) | 100 行 | PASS |
| [build1-mcp-ff1.json](evidence/build1-mcp-ff1.json) | 10 | 10 PASS |
| [build1-mcp-ff0.json](evidence/build1-mcp-ff0.json) | 4 直调 | 4 denied |
| [build1-health-backup.json](evidence/build1-health-backup.json) | 14 | 14 PASS |
| [build1-import-submatrix.json](evidence/build1-import-submatrix.json) | 5 | 5 PASS |
| [browser-import-submatrix.json](evidence/browser-import-submatrix.json) | 5 | 5 PASS |
| [browser-resources.json](evidence/browser-resources.json) | 12 | 12 PASS |
| [browser-repair-dedupe.json](evidence/browser-repair-dedupe.json) | 3 | 3 PASS |
| [browser-abort.json](evidence/browser-abort.json) | 2 | 2 PASS |
| [browser-cancel.json](evidence/browser-cancel.json) | 2 | 2 PASS |
| [degrade-result.json](evidence/degrade-result.json) | 1 | 1 PASS |
| [ksxc-broken-agent.json](evidence/ksxc-broken-agent.json) | 1 | 1 PASS（KSXC 真实 Agent） |
| [browser-14b.json](evidence/browser-14b.json) | 5 | 4 PASS / 1 需映射后复验 |

已覆盖：

- `01–06`：空目录、渐进状态机、规范 YAML、路径/symlink/alias、字段保真、单文件失败、跨域移动第二次 rename 回滚。
- `07–12`：空态、错误/重试、零结果、四项录入、渐进绑定、Admin/Ops。
- `13`：产品 xlsx 模板下载、原生 xlsx 100 行、CSV 100 行、多工作表映射。
- `13/14c` 资源边界：ZIP 1000/1001、展开 50MiB/50MiB+1、64/65 列、10000/10001 物理行、640000/640001 扫描节点、10MiB/10MiB+1 文件均按边界接受/拒绝。
- `14a/14e/14f/14g`：坏容器、行错误定位、显式仅导有效行、零动作回执。
- `14d/14h/15d/15g`：501 行/2MiB 上限、篡改预检、预检后冲突、第二域 I/O 部分回执。
- `15b/15e`：提交防重（1 次请求）、坏文件修复后合法 xlsx 100 行成交。
- `15a/15c/15f`：提交中断诚实回执、解析取消零写入、输入保留。
- 降版：旧 0.41 镜像保留 `metrics/mcatdegrade.yaml` 字节不变，回到 Build 1 后完整字段可读。
- 真实 Agent：KSXC 调用 `metric_get` 得到 `broken_link`/`queryAllowed=false` 后未调用 `lucy_query`/`lucy_read_source`。
- `16–18`：语义层隔离、五类健康规则、500/2000 巡检三臂。
- `19–23`：FF=0/1 门禁、规范名/别名、ACL、纯文字投影、断链投影、合法查数。
- `24`：浏览器技术标识与本地门禁（typecheck/lint 已通过）。

## 2. 仍未执行 / 部分执行

| 用例 | 状态 | 缺口 |
|---|---|---|
| `14b` | 部分 | 空表头/缺负责人/合并表头已被阻断；重复表头在未完成列映射时只显示“请选择来源列”，需完成映射后复验具体错误 |
| `14h` | 部分 | 完整后端重验矩阵（缺失/篡改/错型 token、Admin 撤权等）未全跑 |
| `22` 真实 Agent | PASS | KSXC 已替代 Claude Code/Codex 完成断链行为验证 |
| 无治理权限 WebUI 身份 | 豁免 | 委托人明确该身份不使用本功能，不登录 |
| 降版 | PASS | 旧 0.41 镜像保留文件字节，Build 1 恢复后字段完整 |
| `25` MIP | 豁免 | 按委托人指示排除，需在 S5 记录登记 `mip exempt` |

## 3. 结论

Build 1 没有发现已执行项的产品失败；所有已执行断言通过。真实 Agent 已由 KSXC 通过，无治理 WebUI 身份按委托人豁免。S5 仍不能收口，因为 14b 重复表头需映射后复验、14h 完整矩阵未跑。

下一轮（Build 2）应只补这些证据；若发现产品缺陷再改代码，否则保持同一候选完成剩余矩阵。
