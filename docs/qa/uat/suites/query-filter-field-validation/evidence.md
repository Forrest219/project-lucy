# REQ-0291 历史验证索引

2026-12-24 整理。[#175](https://github.com/Forrest219/project-lucy/pull/175) 及[定向测试源码](../../../../../webui/server/__tests__/query-filter-field-validation.test.ts)覆盖 segment 误用、未知列、合法列与度量、嵌套过滤、目录不足及反馈。PR 中自报的本地测试与 CI 检查分开引用，见[时间线](../../../../reviews/2026-12-24-req0291-authorization-history.md)。[现场执行手册](../../../../runbooks/20261220-v662110f1-field-verification-closure-runbook.md)仅用于定位用例。

受控原件在「升级相关 / 70-升级后验证」对应日期版本目录，查 `README.md`、能力验证分析报告 FP-11 和 `证据/FP-11-REQ-0291-0284/` 下的身份目录。下列数字为联合组结果，包含 0284 排序用例。摘要依次为 003、004、005 的 `*-response.raw.txt` SHA256 前 16 位，已对照各归档根 `SHA256SUMS.txt`。

| 日期 / Lucy / Git / dirty | FP-11 联合组 | 身份目录 | 原件摘要 |
|---|---|---|---|
| 12-22 / 0.44.0 / `15bfc3c3` / false | 5/5 | `admin/` | `c10f2352c43876e6`、`dbd3221add8ef756`、`96ee2cb9d6fd861a` |
| 12-23 / 0.44.1 / `e8178717` / true | 6/6 | `mcp-admin/` | `25f558d5475cf766`、`a09e1a967875bd1d`、`4335af88c6171a48` |

两轮 KTX 均为 0.16.0。003、004 分别返回 `filter_field_is_segment`、`invalid_filter_field`，可见 `retryable=false`、`fix_input` 和未执行标记。005 改用 `segments` 后返回结构化结果。仅支持 SC-01、02 及 SC-05 响应侧的部分断言。

未证明 SC-03 的合法列完整对照、SC-04 受限身份强制过滤、SC-05 实际下发与审计落库或 SC-06 兼容范围。第二轮为脏构建，不外推为干净标签或当前主干结论。原始请求、响应及行值不入库。
