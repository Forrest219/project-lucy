# UAT-SUITE-REQ0321-AUDIT-30D-SUMMARY-TIMEOUT 夹具说明

- **环境档位**：`scale`（见 [`docs/qa/uat/scale-baseline.md`](../../scale-baseline.md) §0）。
- **卷复用**：默认复用本机已有百万行 Docker/OrbStack named volume（先执行 `scripts/uat/check-uat-scale-baseline.mjs` 确认 `access_log` ≥100 万行、30d 窗 ≥20 万行、容器限额 2C/2Gi），不重灌数据。
- **隔离运行**：使用 `docker compose -f deploy/compose/demo.yml -p lucy-req0321-scale ...` 独立项目名启动，挂载既有百万行卷；负控臂通过环境变量 `LUCY_AUDIT_SUMMARY_TIMEOUT_MS=1` 注入超时。
- **收尾要求**：跑次结束必须 `docker compose -p lucy-req0321-scale down`（严禁 `-v` 删卷）。
