# 2026-12-03 Batch 0 本机 demo Day-0（宽 Role 预览）

**范围：** Batch 0 宽 Role 预览止血的 scoped Day-0（CDP-08／WRC-01／RWD-D0 共享预览主因）。**≠** 整包 UAT PASS／≠ 可上线／≠ G-DAY0 最终共享候选。

## 环境

| 项 | 值 |
|---|---|
| WebUI | `http://127.0.0.1:55176` |
| MCP Proxy | `http://127.0.0.1:57881` |
| 镜像 `BUILD_REVISION` | `94435e47…`（早于 `f7ab54ed`） |
| Batch 0 代码 | bind-mount：`row-policy-preview.ts`／`acl.ts`／`roles.ts`（`inbox/compose-demo-batch0-mount.yml`） |
| 数据卷 | `compose_lucy-demo-data`（保留 scale；含 `uat_role_wide_3k`） |
| 全量 `demo:upgrade:scale` 重建 | **未完成**（BuildKit `cache_from` DaoCloud HEAD 挂起；`APT_MIRROR` 证书失败）。改用现镜像＋挂载 |

## 前置事故与恢复

1. 本机登录文件 symlink 断裂 → 已从 UAT `.credentials.env` 恢复到 `Projects/config-for-agents/lucywebui logi.txt`（scrypt 核验匹配；回复不复述口令）。
2. `uat:scale-baseline:ensure` 写入失败，弄坏 `access.yaml`（重复 key @6621，`policy_degraded_global`）。已从 `access.yaml.bak-202612031504-…` 恢复；策略 `healthy=true`。

## 实测

| 步骤 | 结果 |
|---|---|
| 管理员登录（本机） | PASS |
| 打开 `uat_role_wide_3k`（2800 表／200 行策略／1 Agent） | PASS |
| 勾选 `lucy_freshness` →「保存权限配置」触发预览 | **PASS**：dryRun 抽屉出现（新增工具 `lucy_freshness`，表／行策略无变）；`POST /api/admin/roles/preview-row-policy` ≈ 1.5 s（资源计时） |
| 控制面替换／OOM | **未发生**：10 分钟日志无 `webui-replace`；预览前后 node RSS 约 332–465 MiB（低于既往 640 MiB 替换线） |
| 「确认保存」落盘 | **未成交**：可见 `PATCH …/uat_role_wide_3k` HTTP 200（≈1.0 s），但 `access.yaml` 工具仍为三件套、版本未变、页仍「未保存」。已放弃修改，避免脏草稿残留 |
| 健康 | 结束后 `/api/health` `status=ok`，`policy.healthy=true` |

## 判定

| 套件点 | 判定 | 说明 |
|---|---|---|
| 宽 Role 预览主因（Batch 0） | **局部 PASS** | 预览成交且无控制面替换；相对既有 FAIL 跑次为正向 |
| WRC-01 全项 | **未闭** | 缺确认落盘／二次幂等／载荷 `predicates.length` 抓包 |
| CDP-08／RWD-D0 全项 | **未闭** | 同上；纯 MCP 合法问数本跑次未单独记 |
| INDEX／G-SUITE-* | **不升格** | 仍按既有 FAIL／BLOCKED；本跑次只作 Batch 0 预览止血证据 |

## 原始观察

- 浏览器页：`/admin/roles/uat_role_wide_3k?tab=tools`
- 容器：`compose-lucy-1`；控制面 PID 持续为同一 `node --import tsx server/index.ts` 世代（无 replace 日志）
