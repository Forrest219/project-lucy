# Run — 2026-12-06-att-compat — UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT（compat 轨）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT`（REQ-0201，Spec/Plan/Suite v0.3-draft） |
| 执行 | 自动化编排 `scripts/uat/attachment-ref-uat.mjs --no-up --keep-stack`（compat 轨）＋ ATT-14 自主 Agent 实测 |
| 环境 | 隔离 Docker 栈 `lucy-attachment-ref`（lean；镜像 `project-lucy:attachment-ref`，gitDirty=true build 自工作区）；WebUI `55191`／MCP `57891`／网关桩 `58791`／探针 `58792`；KTX 0.16.0 |
| 证据 | [`evidence.json`](2026-12-06-att-compat/evidence.json)（逐用例 verdict 与参数）、[`redline-git.txt`](2026-12-06-att-compat/redline-git.txt)、[`agent-run-notes.md`](2026-12-06-att-compat/agent-run-notes.md)（ATT-14 实测） |
| 凭据 | Lucy 测试 token 与 provider bearer 均为测试常量（testenv 注入）；全程未写入本文档与证据 |
| 总判定 | **PASS WITH GAP**（GAP 仅限平台限制，见 ATT-02；≠ 功能合同收口；≠ 可上线） |

## 用例结果

| 用例 | 结果 | 要点 |
|---|---|---|
| ATT-R0 | PASS | 冻结行数（8/4/3 与 2）、容器内 fixture 摘要与真值一致、tools/list 基线、网关计数基线 |
| ATT-01 | PASS | 引用视图列集恰 16+1；4 张负控视图逐码拦截；值级扫描零泄漏；4 个语义 overlay 合规 |
| ATT-02 | **FAIL（KNOWN_GAP）** | 隐藏 RLS 列 `principal_id` 在语义层可见（平台暴露台账落点与 KTX 0.16.0 冲突；落点修复 Spec v0.1-draft 未授权实现）。`source_file_ref` 禁列不可见且点选被拒 |
| ATT-03 | PASS | `doc_id='maycur:WF-C-001'` 得 3 行；同名 `发票.pdf` 不同 `attachment_id`；fetch_url 合规；值与冻结真值一致 |
| ATT-04 | PASS | 授权 4 行／受限 3 行；`WF-X-OTHER`、`WF-HR-001` 0 行且不含文件名；越权 denied 入账 |
| ATT-10-NOFETCH | PASS | 全部 `lucy_query` 完毕至取件启动前，网关数据面计数增量=0 |
| ATT-05 | PASS | 3 附件取件+摘要一致；Lucy token 取件 401；无凭证 401；绝对 URL/穿越/查询参数预拦截零请求；302→REDIRECT_BLOCKED 探针 0 命中；篡改→DIGEST_MISMATCH；输出零泄漏 |
| ATT-06 | PASS | 撤权后立即 404；四类拒绝响应体与 `UNIFORM_404_BODY` 逐字节一致 |
| ATT-07 | PASS | 上游签名过期后同一 fetch_url 仍 200（桩内刷新计数+1）；引用行 as_of 未变 |
| ATT-08 | PASS | `WF-C-002`→413；`BS-002` `UNSUPPORTED_TYPE`（引用语义+统一 404）；502 结构化错误；429 带 Retry-After 有界退避后成交且限频审计≥2 |
| ATT-09 | PASS | Lucy access_log 有按 doc_id 过滤的问数记录；网关审计有对应 OK 取件；doc_id＋时间窗关联成立；两侧无凭证无正文 |
| ATT-10 | PASS | tools/list 与基线逐项一致；访问日志无 Lucy 容器 IP |
| ATT-11 | PASS | `lucy_catalog → approval_docs → approval_attachment_ref` 链路成交 |
| ATT-12 | PASS | 资金域仅配置接入；2 行回单引用；`digest_algo=md5` 32 位小写 hex；md5 校验成交；att_full 跨域被拒 |
| ATT-13 | **NOT_SUPPORTED**（平台守门证据） | 两步取必做臂 PASS；聚合不带 doc_id 不出引用；他人单据穿透 0 行。join 可选臂：KTX fanout 守门「requires a one_to_many join from measure source ... which would cause incorrect aggregation (fanout)」——已按套件规则附报错原文记 NOT_SUPPORTED，非静默跳过 |
| ATT-14 | **PASS**（实测） | 自主 Agent（Claude Code 等价）A1–A5 全成立，见 `agent-run-notes.md` |

## 判定纪律说明

- ATT-02 的 FAIL 为**预期平台 GAP**（隐藏列不可见须待字段暴露台账落点修复 Spec 授权实现后复验；compat 轨如实登记，不静默 PASS）；
- 本跑次仅证明标准引用合同与三方分工在模拟夹具及自主 Agent 上成立，≠ 真实三源数据正确，≠ 功能合同收口，≠ 可上线。
