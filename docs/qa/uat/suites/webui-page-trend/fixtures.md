# UAT-WPT 夹具与环境

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-WPT 夹具与环境 |
| 文档类型 | Checklist |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude |

## 环境

| 项 | 值 |
|---|---|
| 档位 | 本机 Docker demo **lean**（`deploy/compose/docker-compose-demo.yml`；无规模前置） |
| WebUI | `http://127.0.0.1:55176`（`LUCY_WEBUI` 可覆盖） |
| 浏览器 | 系统 Chrome 前台（`channel:"chrome"`），1920×1080，`document.visibilityState` 须为 visible |
| 凭据 | 只走环境变量 `LUCY_ADMIN_ID`／`LUCY_ADMIN_PASSWORD`（来源 `config_for_agents/lucy-local-webui.txt`，不写入仓库、不回显） |
| 档位声明 | `LUCY_PAGE_TREND_TIER`（缺省 lean） |

## 夹具

- 本套件**不预置**规模夹具：lean 模板自带约 3 角色／数 Agent／superstore 业务表即够测量。
- 写操作全部由模块自建 `uat_wpt_` 前缀对象（连接／Agent／角色×3），每轮清理读回，跑次结束 teardown 删除夹具角色；跑次开头先清上次遗留。
- 加表／加工具的目标表／工具来自运行时查询（`/api/connections/:id/tables`、`/api/admin/mcp-tools`），缺候选即该模块失败，不凑数。
- 夹具角色基线只授 `lucy_catalog`（非 table-touching，规避 `allow.connections` 必填）；角色 ID 每跑次唯一（服务端 DELETE 后 roleId 永久墓碑化）。

## 已知环境约束

- **晋升门禁要求工作树干净且实例 gitSha 与工作树一致**。工作树存在并行在途改动、或 demo 镜像落后 HEAD 时，`seed` 会如实拒绝——这是设计内行为（WPT-02 判据 3），不得为凑绿而重建容器或提交他人改动。重建 demo（`npm run demo:upgrade`）须另行授权。

## 命令

```
npm run perf:page-trend [-- --rounds 20 | --module <id> ...]
npm run perf:page-trend:compare [-- --report <path>]
npm run perf:page-trend:writes [-- --rounds 20 | --module <id> ...]
npm run perf:page-trend:seed -- --from inbox/webui-page-trends/<run>
```
