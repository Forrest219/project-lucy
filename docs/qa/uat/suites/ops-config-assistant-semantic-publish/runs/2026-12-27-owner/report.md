# 语义批次交接与原题复验

2026-12-27 上海时间。/admin/roles/new、/publish/workbench、/admin/accounts、/publish/history，真实前台 Chrome 1920×1080，SQLite lean，2 CPU、4 GiB。复验项目 lucy-s5-du2-179834883714731，提交 `366babd2b`，镜像 `sha256:b3fc636592cee68aaee2fd499c1c98db1da537416ecc660d4345c79853bd82e8`。复现以该版镜像标记为 project-lucy:ops-s5-casp-final，在仓库根运行 [run.sh](../../../../../../../scripts/uat/req0251/run.sh) publish。每轮新项目，down 保卷，运行凭据全部吊销。最后一轮另在原入口撤销委托、删除本轮发布助手和角色。

原候选 `a8b4f6982` [首试](first.json)在提交后的复核遇到 EXECUTION_RUNTIME_RELOADING，当轮未取得终态。[同镜像复试](retry.json)仅对明确的重载状态保留原键等待，三次后取得原发布回执。[含同步失败回执修复的复验](final.json)也三次得到重载中，原键返回同一发布 rel_20261227_052103_355_ecd234eb，succeeded、replayed 和 query_ready 已核实。首试脚本无法分辨受理与首次复核的报错点，后两轮分别记录。未替换用户，也未新建操作键。

建批与授权由隔离所有者承担，消费助手另设，仅授指定连接发布，签发由所有者管理接口完成。两人分工、故障及运维身份对照另见服务跑次。本轮候选含两表，将 orders 金额表达式乘二，people 等价改写。全量及 East 用户保持原身份和原题，分别从 6 笔 600、3 笔 300 到 6 笔 1200、3 笔 600，对照 SQLite 只读查询和固定变换核验。规范名预演、兼容名提交、规范名查回。撤销后原键被 ops_batch_not_owned 拒绝，原用户复问仍为 6 笔 1200。所有者有角色、委托和撤销三次确认，助手一次提交。运行中无人工重载。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 112 ms | 27 ms |

上表为角色范围预演。完整同窗接口耗时分列在 final.json 的 foreground 中。12 个点均可见且聚焦。单次观测不用于性能推断。

[逐项前台复核](../../../../../reviews/2026-12-27-req0176-browser.md)
