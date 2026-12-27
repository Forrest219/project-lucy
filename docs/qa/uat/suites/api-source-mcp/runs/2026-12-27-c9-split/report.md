# REQ-0207 · C9 拆分栈负载与范围复验

2026-12-27，以下时间均为 UTC。产品和执行脚本取自 `4fd02befa1fc6204fbef10249528ca705ace93c4`。本机既有镜像 `project-lucy:req0207-4fd02befa`，ID 为 `sha256:d86eec8073752f77fc1db8a6c044fe3f06ddf90d0e67d18678d97ae2f12749d6`。仅记录 SC-04、09、15 对应的拆分部署子项。普通模式用于准备受控数据和角色，未用来替代拆分部署实测。MIP 另计。

## 环境与重现

检查端口、项目及命名卷均未占用后创建 `lucy0207splitc9`。本机回环端口依次为 Web 54371、MCP 54372、QA 54373。只使用本地镜像，未拉取或重建。按仓库治理夹具叠加 sqlite-demo、api-source-mcp 和 api-source-governance 三个 Compose 文件，先以普通模式执行 `seed.mjs --db --roles`，再同卷附加 demo.split 和 demo.split-wal，切换 Lucy。独立临时副本只替换客户端端口与 Compose 项目名。运行时核对 PID 1 为 lucy-supervisor、拆分与 WAL 读写均启用，资源限制 2 CPU、4 GiB。首次就绪轮询要求 MCP `/healthz` 返回成功状态，实际为 404。修正为 Web 健康和 MCP 可连接，随后以真实业务探针核验功能。

## 负载与审计

设置 `LUCY_API_UAT_GOVERNANCE=1`、`LUCY_0207_DEPLOYMENT=split` 及本轮完整候选摘要。执行 `load.mjs all`，脚本 SHA-256 与 C6 相同。按原始追踪号运行 `load-receipts.mjs split "$LUCY_0207_CANDIDATE"`，只读核对本项目 SQLite 审计库中的唯一交付、发送次数、字节与终态。无追踪号的客户端主动取消另核上游断连与补位。

[负载首轮](load-all-1798363553535.json) 09:25:53–09:28:15，30/30 通过。单次 3 秒阈内、外端到端 2860、3044 ms，累计 8 秒为 7697、8016 ms。混跑 8 个在途时，第 9 人 12 ms 被拒，SQLite 对照 511 ms、无权调用 15 ms、管理读取 9 ms。取消后 44 ms 释放，60 ms 补位完成时另有 7 个仍在途。独立取消 20 ms 释放。[审计回执](audit-load-split-1798363695810.json) 53/53 逐一一致，累计 71 次发送。

## 范围定义

负载结束后单独补[拆分范围](wide-split-1798363708392.json)。复用 C6 的 wide.mjs，摘要一致。仅在隔离 HTTPS 夹具的订单接口增加 S001 至 S126 测试标签，复制订单声明为 wide_demo.wide_order，加上原有华东、华西共 128 个范围，部署并重新启动合成上游。未更改 Lucy 产品、查询判据或原角色。执行 `wide.mjs split`，17/17 通过。16 页，单页最大 185822 字节；未指定范围时提示 4 个选项，共 82542 字节。篡改、跨会话、跨主体、撤权后旧标识均拒绝。发现过程出站 0，首末选项各执行 1 次，写入 0，在途 0。撤回本项角色授权并复位 QA。

[运行记录](runtime.txt)与[探针校验值](harness-digests.txt)供核对。完成后按原配置关闭本项目，保留专用命名卷。
