# REQ-0142 去除敏感表硬编码与全域元数据门禁（阶段一）—— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0142 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok |
| 委托人 | xingchen |
| 基于材料 | Spec v1.3；UAT-UMG-01／02／03；同日单测 |
| 适用范围 | 功能合同收口。不等于可上线 |
| 输出位置 | `docs/reviews/2026-12-01-req0142-s5-closure-record.md` |

| 项 | 内容 |
|---|---|
| Spec | [去除敏感表硬编码与全域元数据门禁重构 Spec（阶段一）](../specs/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md)（收口后 v1.3／S5） |
| 台账号 | REQ-0142 |
| 层级 | 功能合同 |
| 结论 | SC-01–SC-13 有证据。UAT 套件 UMG-01／02／03 已观察并通过。本收口不等于可上线 |
| 授权链 | 2026-12-01 终稿确权 → 同日明示推进落地开发与 UAT → 同日批准按计划跑空白实例 UAT |

## 出口矩阵

| SC | 结果 | 证据 |
|---|---|---|
| SC-01 | 通过 | [UMG-01](../qa/uat/suites/unhardcode-meta-gate/runs/2026-12-01-umg-01-02.md)：无历史前缀、启用了 `lucy-ops` 的实例上，全覆盖角色可调用 `dictionary_search`；部分表角色不可见且被拒 |
| SC-02 | 通过 | 同上拒绝载荷含过滤后的 `nextTools`。实现阶段 `denial-repair-hint.test.ts` 覆盖新码与历史码 |
| SC-03 | 通过 | 实现阶段治理单测：空前缀不触发敏感源扩张；夹具声明前缀后按配置触发 |
| SC-04 | 通过 | `kx-acl.test.ts` 目录示例稳定、含 `lucy_query`、不含 `sl_query`；快路径降级为 `lucy_read_source` |
| SC-05 | 通过 | `unhardcode-literals.test.ts` 对运行时代码、seed、模板和 `scripts/` 的三处字面量为 0；豁免清单写在 Spec SC-05 |
| SC-06 | 通过 | 同日实现时 `cd webui && ./node_modules/.bin/tsc --noEmit` exit 0。本轮补跑字段暴露停用单测 1 passed |
| SC-07 | 通过 | 部分授权角色纯 MCP 走通 `lucy_catalog` → `lucy_read_source` → `lucy_query`。成功行的 `access_log.decision_reason` 不是全域元数据拒绝 |
| SC-08 | 通过 | 直调正文含「不影响已授权数据源查询」，并给出替代工具。逐表授权可读文案由实现阶段 `mcp-proxy-acl.test.ts` 覆盖 |
| SC-09 | 通过 | `scripts/upgrade/migrate-implicit-sensitive-prefix.test.mjs` 19 项通过。空白实例显式空数组未被升级脚本改写 |
| SC-10 | 通过 | [UMG-02](../qa/uat/suites/unhardcode-meta-gate/runs/2026-12-01-umg-01-02.md)：连接未覆盖、行权限有范围、字段暴露停用三种情形都隐藏全域工具，直调返回 `unscoped_metadata_requires_full_inventory` |
| SC-11 | 通过 | `kx-acl.test.ts` 热路径 `enabledTableReads === 0` |
| SC-12 | 通过 | 同文件快路径示例不含 `lucy_query`，完整路径含真实度量 |
| SC-13 | 通过 | [UMG-03](../qa/uat/suites/unhardcode-meta-gate/runs/2026-12-01-umg-03-roles.md)：参考模板只剩 `wiki_only`；接口 151ms，文档 DOMContentLoaded 16ms |

## 边界

- 不等于可上线。本机 demo `http://127.0.0.1:55176` 仍是收口前的镜像，没有为这处准入顺序改动重建。
- 字段暴露准入停用期间，`lucy_read_source` 仍返回 `field_exposure_unavailable`。这是既有停用准入，不是全域元数据拒绝。
- P1-88 已 PASS 的跑次不改写。空匹配一律隐藏的条款自本收口起被取代，现行期望以本套件为准。
- 阶段二（敏感度分级、上游结果过滤、`tools/list_changed`）不在本收口内。
