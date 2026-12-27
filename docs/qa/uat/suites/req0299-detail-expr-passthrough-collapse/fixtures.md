# UAT 夹具说明：`UAT-SUITE-REQ0299-DETAIL-EXPR-PASSTHROUGH-COLLAPSE`

- **夹具档**：`lean`（水位定义与选型唯一引用 [`docs/qa/uat/scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)）。
- **复用策略**：隔离 Compose 项目 `lucy-uat-0299-0294` + `demo-db`（MySQL 8.4）小批量自建 `dataforai.req0299_dup_orders`（5 行含重复与 `NULL` 重复）及 `req0299_dup_orders.yaml`（`grain: [grp]` + `amount_yuan: amount / 100`）；同步复用既有 `superstore_orders` 作 `mip local` 局部对照。
