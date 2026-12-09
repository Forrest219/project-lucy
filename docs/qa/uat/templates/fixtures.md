# Fixtures — ＜suite＞

| 键 | 值 | 备注 |
|---|---|---|
| 夹具档 | `lean`／`scale`／`target-3m`／`target-10k` | **最低充分档**；选型 SOT＝[`scale-baseline.md` §0](../scale-baseline.md#0-环境档位选型leanscale) |
| 复用策略 | 复用已有卷／ensure 一次／小批量自建 | 万表默认复用；小批量自建测后清理；禁无故 `--force` |
| check 命令 | 例：`npm run uat:scale-baseline` 或 `…:check:target-10k` | lean 可写「不适用」；非默认栈设 `UAT_LUCY_CONTAINER`／`UAT_DEMO_DB_CONTAINER` |
| WebUI | `http://127.0.0.1:55176` | 以当次端口为准 |
| 登录凭据文件 | 路径 only | 勿粘贴密码 |
| 容器 | `compose-lucy-1` | 隔离栈写实际名 |
| 数据 | | |
