# IFF-R0 resolved manifest（2026-12-13）

| 项 | 值 |
|---|---|
| 候选 HEAD | `38545b730c62a31dc1a1af6e8a9d9cacb80ab27d`（feat/v043-inquiry-feedback，基线 802a6346＋0259 运行增量） |
| gitDirty | false（工作树 ~/Projects/lucy-v043-iff） |
| 镜像 | project-lucy:uat-0259 sha256:67e75f4054d66ac9025934b7a1cbd675dd6921bd5707828c932c0447ccfc2348（arm64，ELF 断言通过） |
| 修前对照镜像 | project-lucy:demo（d5bdcb37a8fbcd2450e0ae859ca6074c08318313，lucy-v0.42 主干，无 0259 运行增量） |
| compose | project=lucy-iff-0259；文件 deploy/compose/docker-compose.demo.yml＋私有 override（~/Projects/lucy-v043-iff-uat/compose-iff-0259.yml，仅 image tag）；端口 mysql 54306／webui 56176／MCP 58881；卷 lucy-iff-0259_lucy-demo-data |
| 运行时 | lucyVersion 0.42.0 · bundledKTX 0.16.0 · KTX runtime ready · Node 容器内 22（image node:22-bookworm-slim） |
| 宿主 | Claude Code＝kscc 1.3.8（本机别名，真实 CLI 会话）；模型版本在 IFF-15 时记录 |
| 身份 | iff_uat_admin（owner，bootstrap 认领）；QA 合法窄权限 qar_zh_demomysql（demo_readonly，token 私有文件 ~/Projects/lucy-v043-iff-uat/tokens-iff.txt，不入库不打印） |
| 独立真值 | superstore_orders.total_sales=1459476.0953；order_count=1000（lucy_query 受治理定义现算，见 r0-legal-path.log） |
| 出口清单 | docs/reviews/2026-12-12-req0259-failure-exit-coverage.md（静态盘点＋工程回归，非 UAT） |
| 合法主路径 | initialize 200＋instructions；catalog 11 工具；read_source 200；query 200 golden 命中 → PASS（r0-legal-path.log） |
| 密钥 | manifest 与证据不含 token/密码；私有文件 0600 于 UAT 目录 |
