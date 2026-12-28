# REQ-0335 独立终审与实施回执

[需求](../backlog/entries/REQ-0335-audit-fixture-cleanup.md) · [Spec](../specs/lucy-20261228-audit-fixture-cleanup-spec.md) · [Plan](../plans/lucy-20261228-audit-fixture-cleanup-plan.md)

2026-12-28，基线 main `7a3691e67`。独立评审人 independent_final 只读复核。R1 退回两项，分别为清理预算及失败恢复边界不明、台账号和四画像缺失。R2 核实 Spec、Plan 与单文件严格检查，确认仅对 ENOTEMPTY 额外重试两次（10、20 ms），恢复环境并保留原错，台账号与画像已补。结论 READY，阻断 0。v1.0 终稿确权 S2，依委托人同日明示排查与修复授权进入 S3。

## 复现

[PR #285](https://github.com/Forrest219/project-lucy/pull/285) 两轮分别见 [#854](https://github.com/Forrest219/project-lucy/actions/runs/52225896843) 与 [#855](https://github.com/Forrest219/project-lucy/actions/runs/52227592763)。前者的审计文件通过，后者 bob 用例的临时根 rmdir 报 ENOTEMPTY。两轮 WebUI 目录无差异。

在基线的 Node 24.13.1、macOS 隔离工作树，原 7 项均通过。观察目录删除开始时的文件操作，未发现可确认的在途写入。随后用进程内临时探针拦截递归删除的目录枚举，在根目录已经列出后、回调收到结果前创建一个零字节文件。每个根只注入一次。旧实现 7/7 均报 ENOTEMPTY，残留仅该空文件，逐一核实并清理。单次遍历遗漏迟到项即可触发同类失败。此实验没有辨认远端写入者。
