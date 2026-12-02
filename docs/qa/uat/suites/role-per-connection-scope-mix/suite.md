# UAT-SUITE-ROLE-CONN-SCOPE-MIX 角色按连接混用表范围

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ROLE-CONN-SCOPE-MIX |
| 文档类型 | Test Report |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Auto |
| Suite ID | `UAT-SUITE-ROLE-CONN-SCOPE-MIX` |
| 总账 | REQ-0152 |
| 关联 | [Spec](../../../../specs/lucy-20261201-role-per-connection-scope-mix-spec.md) · [Plan](../../../../plans/lucy-20261201-role-per-connection-scope-mix-plan.md) |
| 环境 | 本机 Docker demo **lean** 可测混用主路径与 UI；SC-07 扩权须能改 `enabled_tables` 并触发重编译。真实前台 Chrome 1920×1080（UI／保存用例）。浏览器耗时与接口耗时分列。SC-11 含已授权 MCP 问数 |
| 测试台 | [INDEX](../../INDEX.md)。尚无跑次 |
| 结果 | NOT RUN |
| 开发台 | Spec **S1**｜v0.1。**本分支暂不开发**。登记不等于执行 |

## 判定

- 不能证明「连接 A 跟随 + 连接 B 指定表」同时生效，不得 PASS。
- 打开跟随后其它连接指定表被清空，SC-06 失败。
- 只验 API、不跑浏览器保存／跟随确认，不得主张 UI 合同通过。
- 登记不等于执行；本分支未开发前保持 NOT RUN。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| RCSM-01 | SC-01 | 混用保存＋重载：A 跟随、B 指定表均在 |
| RCSM-02 | SC-02 | 落盘 YAML 为对象形 connections；无用 `source_scope` 表达混用 |
| RCSM-03 | SC-03 | 旧全跟随 Role 加载→保存收敛；能力不静默扩大 |
| RCSM-04 | SC-04 | 旧纯指定表 Role 加载／保存；能力不静默变化 |
| RCSM-05 | SC-05 | 跟随连接带 selectors → 拒绝且错误含 connection id |
| RCSM-06 | SC-06 | 浏览器：仅本连接清空；其它连接指定表保留 |
| RCSM-07 | SC-07 | 跟随连接启用表增长→扩权＋审计；指定表连接不扩权 |
| RCSM-08 | SC-08 | 行级仅 names 连接可配 |
| RCSM-09 | SC-09 | `lucy_admin` 全跟随不可拆；普通 Role 拒 `*` |
| RCSM-10 | SC-10 | 页说明与开关语义一致；无整角色误导 |
| RCSM-11 | SC-11 | MCP：跟随表与指定表可见性一正一反 |
| RCSM-12 | SC-12 | 全指定表与全跟随两条主路径仍可完成授权 |

## 跑次

尚无。本分支暂不开发；登记不等于执行。
