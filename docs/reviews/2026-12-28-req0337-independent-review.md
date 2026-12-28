# REQ-0337 独立终审与实施回执

[需求](../backlog/entries/REQ-0337-audit-fixture-cleanup.md) · [Spec](../specs/lucy-20261228-audit-fixture-cleanup-spec.md) · [Plan](../plans/lucy-20261228-audit-fixture-cleanup-plan.md)

2026-12-28，基线 main `7a3691e67`。独立评审人 independent_final 只读复核。R1 退回两项，分别为清理预算及失败恢复边界不明、台账号和四画像缺失。R2 核实 Spec、Plan 与单文件严格检查，确认仅对 ENOTEMPTY 额外重试两次（10、20 ms），恢复环境并保留原错，台账号与画像已补。结论 READY，阻断 0。v1.0 终稿确权 S2，依委托人同日明示排查与修复授权进入 S3。

## 复现

[PR #285](https://github.com/Forrest219/project-lucy/pull/285) 两轮分别见 [#854](https://github.com/Forrest219/project-lucy/actions/runs/52225896843) 与 [#855](https://github.com/Forrest219/project-lucy/actions/runs/52227592763)。前者的审计文件通过，后者 bob 用例的临时根 rmdir 报 ENOTEMPTY。两轮 WebUI 目录无差异。

在基线的 Node 24.13.1、macOS 隔离工作树，原 7 项均通过。观察目录删除开始时的文件操作，未发现可确认的在途写入。随后用进程内临时探针拦截递归删除的目录枚举，在根目录已经列出后、回调收到结果前创建一个零字节文件。每个根只注入一次。旧实现 7/7 均报 ENOTEMPTY，残留仅该空文件，逐一核实并清理。单次遍历遗漏迟到项即可触发同类失败。此实验没有辨认远端写入者。

## 实施及本地验收

修复范围只含 webui/server/__tests__。沿用 app.close 等待服务关闭及审计库、安全存储的现有关闭接口，串行执行恢复和删除。关闭失败不阻止后续清理，单个失败保留原错误，多个按发生顺序聚合。只对捕获的临时根重试，不重发请求。没有改生产代码、工作流分片或测试超时。

| 项目 | 2026-12-28 本地结果 |
|---|---|
| SC-01 | 相同真实目录注入，独立计数 7 次，原 7 项从全部 ENOTEMPTY 变为全部通过。新增测试使用真实非空目录触发 rmdir 错误，确认重新清理同一根且相邻目录仍可访问 |
| SC-02 | 新增文件 5/5。持续非空三次后抛出并仅增记次数，EPERM 一次透传。验证关闭失败仍恢复环境并删除目录、双错误按顺序保留 |
| SC-03 | 原 7 项真实 HTTP 及服务层断言不变。bob、alice、伪造请求头、系统身份、未认证与开放模式路径均通过 |
| SC-04 | 原 12 个调用文件和新增回归合计 13 文件、175/175。根目录 typecheck、lint:spec-suite 通过。无浏览器验收触发 |
| SC-05 | [集成验证 #858](https://github.com/Forrest219/project-lucy/actions/runs/52233122767) 同提交 20/20 成功，历史两轮不抵扣 |

复跑共享套件时在 webui 目录执行 `npm test -- $(rg -l 'webui-auth-fixture' server/__tests__ -g '*.test.ts' | sort)`。正式回归无需临时探针。

## S5 工程收口

2026-12-28，独立分支实现 `e077af5bd` 已集成至 `f179406464c38d12763d420dfd3d9d4d2c466c29`。[分片 2](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525367745) 原审计用例 7/7 通过，[分片 3](https://github.com/Forrest219/project-lucy/actions/runs/52233122767/job/161525367711) 清理回归 5/5 通过。[同提交完整回执](2026-12-28-req0334-engineering-acceptance.md#恢复验证)覆盖分级、四项保护与最终汇总。SC-01～05 闭合，未修改产品逻辑或放宽持续错误的失败出口。原远端具体写入者仍未知，如再次出现持续非空须按原错误排查。

## 并行编号核对

[CI #865](https://github.com/Forrest219/project-lucy/actions/runs/52235004098) 在收口提交 `8e0817196` 上 20/20 成功。同期主干 [PR #287](https://github.com/Forrest219/project-lucy/pull/287) 已占用原夹具分支临时使用的编号，另有在途 0336。合入 `a02b62b10` 后，夹具工程项统一登记为 **REQ-0337**。既有提交 `2325ea71b`、`e077af5bd` 的旧编号只用于追溯。主干维度列举归档及其裁定保持原样。除测试标题中的需求编号，测试实现和断言未变。
