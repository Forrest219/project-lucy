# REQ-0225 PAO Day-0 run

| 元数据 | 内容 |
|---|---|
| Suite | UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY |
| Run | 2026-12-09-cursor-pao-day0 |
| 栈 | lucy-brr-a-lucy-1 @ http://127.0.0.1:55276 / http://127.0.0.1:57981/mcp |
| gitSha | 53248b7a74f9e96446764ed34f8694fa6a119525 |
| image | `sha256:db7c4234ff03c428ba8e24046471abb71ed5b5fe31e69a97d663f14532d81595` |
| 总判定 | **FAIL**（证据不足；原 PASS／S5 主张已撤回） |

## 用例（事后审阅）

| 用例 | 原记 | 审阅后 |
|---|---|---|
| login | PASS | 可保留 |
| PAO-R0 | PASS | 可保留 |
| PAO-02 | PASS | 可保留（API 只读臂） |
| PAO-03 | PASS | 可保留 |
| PAO-04 | PASS | 可保留（激活态确认；非 grain-only） |
| PAO-05 | PASS | **不足**：空重建，未触 SC-05／P8 |
| PAO-01 | PASS | **自证无效**：`churn.mjs` 绕开 `appendReleaseRecord` |
| PAO-06 | PASS | **不足**：无 vitest 落盘 |
| PAO-08 | PASS | **不足**：无 vitest 落盘 |
| PAO-07 | PASS | 最终臂可保留；证据目录含失败残渣，须清理后重采 |

## 说明

- 非 split 隔离栈 `lucy-brr-a`；镜像含修复提交祖先 `ae11df4f`。
- 2026-12-09 审阅 Request Changes；委托人确认撤回 S5。本跑次保留为失败底账，**不得**支撑 INDEX PASS 或功能合同收口。
- 待补证：真实追加路径的 PAO-01、grain-only PAO-05、PAO-06／08 命令输出、清理残渣。详见 [撤回说明](../../../../../reviews/2026-12-09-req0225-s5-closure-record.md)。

证据：`evidence/`（含待清理残渣，勿当作全绿凭证）。
