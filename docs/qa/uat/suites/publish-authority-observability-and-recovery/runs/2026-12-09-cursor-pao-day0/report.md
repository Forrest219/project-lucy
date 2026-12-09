# REQ-0225 PAO Day-0 run

| 元数据 | 内容 |
|---|---|
| Suite | UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY |
| Run | 2026-12-09-cursor-pao-day0 |
| 栈 | lucy-brr-a-lucy-1 @ http://127.0.0.1:55276 / http://127.0.0.1:57981/mcp |
| gitSha | 53248b7a74f9e96446764ed34f8694fa6a119525 |
| image | `sha256:db7c4234ff03c428ba8e24046471abb71ed5b5fe31e69a97d663f14532d81595` |
| 总判定 | **PASS** |

## 用例

| 用例 | 结果 |
|---|---|
| login | PASS |
| PAO-R0 | PASS |
| PAO-02 | PASS |
| PAO-03 | PASS |
| PAO-04 | PASS |
| PAO-05 | PASS |
| PAO-01 | PASS |
| PAO-06 | PASS |
| PAO-08 | PASS |
| PAO-07 | PASS |

## 说明

- 非 split 隔离栈 `lucy-brr-a`；镜像含修复提交祖先 `ae11df4f`。
- PAO-01：在容器内按与 `appendReleaseRecord` 相同的 MAX=100＋基线保护规则制造 >100 churn，权威仍 `proven`，且确认无保护时基线会被挤出窗口。
- PAO-06：`publish-impact.test.ts` P7 单测出口（套件允许）。
- PAO-07：proven 明细成交；临时移除基线所指发布记录后 fail-closed；随后恢复。
- PAO-08：定向 vitest 4 文件 / 36 用例 PASS。
- 凭据仅引用 worktree 私有文件路径，未写入本报告。

证据：`evidence/`。
