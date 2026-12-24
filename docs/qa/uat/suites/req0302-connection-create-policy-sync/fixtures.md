# UAT-SUITE-REQ0302-CONNECTION-CREATE-POLICY-SYNC 夹具说明

## 1. 环境与档位

> 最低充分夹具档与水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)。

- **套件档位**：`lean`（隔离容器 `lucy-uat-req0302`，WebUI `55302`）。
- **复用策略**：复用已有 named volume `compose_lucy-demo-data`（lean 基线）；不重灌。
- **跑后清理**：删除测试新增连接与密钥文件、还原 `ktx.yaml` 与 `admins.yaml`，`docker compose down` 保留卷。

## 2. 数据夹具

| 夹具 ID | 适用用例 | 构造 / 复用内容 | 清理要求 |
| --- | --- | --- | --- |
| `FIX-PCS-LEAN-VOLUME` | 全部 | 复用 `compose_lucy-demo-data`（demo-mysql + lucy-ops） | 跑后还原 `ktx.yaml`、`admins.yaml`，删除临时密钥 |
| `FIX-PCS-BURST-5` | `PCS-01`–`PCS-03` | 5 条临时 MySQL 连接（`uat0302<tag>b0..b4`，独立 host，`dryRun:false`），100ms 间隔发起 | 跑后还原 `ktx.yaml` 并删除 `.ktx/secrets/uat0302*` |
| `FIX-PCS-ADMIN` | 全部 | 临时设置 `compose_lucy-demo-data` 管理员密码用于 UAT 登录 | 跑后还原 `admins.yaml` |
