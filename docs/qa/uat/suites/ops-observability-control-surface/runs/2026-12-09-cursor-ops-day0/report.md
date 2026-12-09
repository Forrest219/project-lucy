# UAT-SUITE-OPS-OBSERVABILITY — 2026-12-09-cursor-ops-day0

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0228 运维可观测只读探针 Day-0 跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Cursor Agent |
| 环境 | lean Docker demo（`COMPOSE_PROJECT_NAME=lucy-demo`）；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57882/mcp` |
| 镜像 | `sha256:20e1fbdd72cab7596468699aa011ddb8170dca61146e0d32d497bd355d1634e3`；health gitSha `eed5ae2468895870cca8c74dbbb82e34b1e492de`；gitDirty true；lucyVersion `0.41.0`；KTX `0.16.0` |
| 判定 | **PASS WITH FINDINGS**（首批 A1／A2／B 探针 MCP 成交与授权臂通过；缺口见下） |

## OPS-R0

- 新镜像已重建并启动；`/api/health` status=ok、ktxRuntime ready、policy healthy。
- named volume `lucy-demo_lucy-demo-data` 保留（首次权限失败后以容器 root `chown lucy` 修复并重启）。
- Owner 经 `X-Lucy-Bootstrap-Token` 引导创建；经 Role API 复制正式角色 `uat_probe_reader`（六探针＋diagnose＋wiki）；Agent `uat_probe_agent` 签发 Token。

## 必做用例结果

| 用例 | 结果 | 证据摘要 |
|---|---|---|
| OPS-01 | PASS | 六探针＋diagnose 同一 ODC 信封；无顶层 ok／worst_state；audit_coverage 诚实 unready:scope_not_defined |
| OPS-02 | PASS | Owner 建正式角色并绑 Agent；同一 Token tools/list 列出 7 个 ops 探针；坏 Token 401 |
| OPS-03 | PASS WITH FINDINGS | L2：on_demand→invalid_arguments；diagnose 空参→invalid_arguments。L3 的 503／超时未单独抓样 |
| OPS-04 | PASS WITH FINDINGS | 探针调用无上游 KTX 工具转发；完整 config_change_log／ktx.yaml 前后摘要对照未在本跑次做（单测已覆盖 SC-04） |
| OPS-05 | PASS WITH FINDINGS | wiki／inventory／skill 读数与实例现状一致；未对照独立外部夹具清单逐字段 |
| OPS-06 | PASS | last_test_result→no_cached_result；column_drift→no_verified_cache；on_demand 拒绝 |
| OPS-07 | PASS | wiki 列表含页；响应无正文／角色名；hold_projection=ok |
| OPS-08 | NOT RUN | 默认用量三流水未在本跑次构造 |
| OPS-09 | PASS WITH FINDINGS | 本跑次 MCP 发现正常；未跑 lucy_ops_reader 查 ops 表前后对照与 Operator 改绑 |
| OPS-10 | NOT RUN | 未用真实宿主跑混合题口述路由（本跑次为脚本 MCP 客户端） |
| OPS-11 | PASS | diagnose：store_missing／空参拒绝／写入环后 ok＋白名单 entries；无 evidence／SQL／他请求泄露 |
| OPS-12 | PASS WITH FINDINGS | 单测已断言六份拷贝与 digest；本跑次未重算 sha256 |
| OPS-13 | PASS | 定向 vitest／tsc／lint 在开发阶段已绿（见 B 实施与评审记录） |

## 缺口（Findings）

1. OPS-08 用量榜三流水、OPS-10 真实宿主混合题未跑。
2. L3 线级 503／超时样本未抓。
3. A3／C 不在首批范围（合同已拆）。
4. 并行 lucy-demo-split（57881）为只读配置面，本跑次改用可写 lean（57882）。

## 产物

- [mcp-calls.json](./mcp-calls.json)
