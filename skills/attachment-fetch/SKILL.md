---
name: attachment-fetch
title: 单据附件受控取件（provider 网关窄接口）
version: v0.1
owner: xingchen
domain: attachment
status: draft
description: >
  自主 Agent（Claude Code / OpenClaw / Hermes 等价形态）从 Lucy 查询到「附件引用」后，
  通过本窄接口 Skill 凭隔离的提供方凭证取件到本地临时文件，再做本地解析或转发。
  Lucy 只暴露引用（元数据 + 相对取件路径 fetch_url）；取件发生在提供方网关，不经 Lucy。
triggers:
  - 附件
  - 取件
  - fetch_url
  - attachment
  - 合同正文
  - 回单
dependencies:
  - references/provider-config.md
eval_coverage: []
publish_targets:
  - claude-code
  - openclaw
  - hermes
---

# 单据附件受控取件（窄接口）

你拿到了一行**附件引用**（`doc_id`、`attachment_id`、`file_name`、`fetch_url`、
`is_readable`、`unreadable_reason`、`content_digest`、`digest_algo`）。本 Skill 负责把
「引用」变成「本地文件」，只做这一件事。

## 防幻觉硬约束（必须先读，永远优先）

1. `is_readable=false`、取件失败或摘要校验失败时，**严禁**根据 `file_name`、`source_category`
   或任何元数据**推测附件正文内容**；如实披露：`附件未读取（原因：unreadable_reason 或错误码），
   请回源系统查看原件`。
2. 严禁把 `provider_bearer`、任何 token、base_url 凭证参数写入对话、工具回显、日志或文件正文。
3. 严禁自行用 `curl`/`wget`/浏览器自由拼接取件地址；**只能**调用本 Skill 的脚本。
4. 严禁向网关响应中的任何 `3xx` 跳转目标发送 `Authorization`（脚本已 fail-closed 拦截；
   不要试图绕过）。
5. `content_digest` 校验失败 = 附件可能已更新或传输异常：**丢弃文件**，禁止解析或转发，如实披露。

## 调用方式（唯一入口）

```bash
node scripts/fetch-attachment.mjs \
  --provider <provider> \
  --fetch-url "<相对路径 fetch_url>" \
  [--digest-algo <md5|sha256> --digest <小写hex>] \
  [--out <目录>]
```

- `provider`：提供方标识（如 `att-approval`、`att-treasury`），用于在受限配置中查找
  `(base_url, bearer)`。配置来源与环境变量约定见 [references/provider-config.md](references/provider-config.md)。
- `fetch_url`：**只接受相对路径**（`^/[a-zA-Z0-9._:/-]+$`，不含 `..`、`?`、`#`、协议头）；
  其余一律被拒（`INVALID_FETCH_URL`）。
- 引用行中 `content_digest` 非空时必须传 `--digest-algo` 与 `--digest`。

## 返回合同（单行 JSON，绝不包含凭证与 base_url）

成功：

```json
{"ok": true, "provider": "att-approval", "fetch_url": "/v1/...",
 "local_path": "/tmp/att-fetch-xxx/ATT-...xxxxxxxx", "mime_type": "application/pdf",
 "size_bytes": 3141, "digest": {"algo": "sha256", "hex": "..."}}
```

失败（exit code 1，`error.code` 枚举）：

| code | 含义 | 你的动作 |
|---|---|---|
| `INVALID_FETCH_URL` | 路径不合合同 | 放弃取件，如实披露 |
| `AUTH_FAILED` | 提供方凭证无效（401） | 停止重试，披露凭证失效 |
| `NOT_FOUND` | 404（可能撤权/不存在/被排除） | 披露「附件不可取」，不猜测原因细分 |
| `TOO_LARGE` | 413 超限 | 披露超限，指引回源系统 |
| `RATE_LIMITED` | 429 超有界退避后仍限频 | 稍后重试或披露限频 |
| `UPSTREAM_ERROR` | 502/网络/超时 | 披露暂不可读，可稍后重试 |
| `REDIRECT_BLOCKED` | 网关返回 3xx（合同违约） | fail-closed；报告「网关违反不重定向合同」 |
| `DIGEST_MISMATCH` | 摘要失配 | 丢弃文件；披露传输异常，回源查看 |
| `CONFIG_MISSING` / `PROVIDER_NOT_CONFIGURED` / `CONFIG_INSECURE` | 本地配置缺失或不安全 | 找管理员配置，不自行发明凭证 |

## 取件之后

- 解析：用本地工具解析 `local_path`（PDF/Word/Excel 均可）；回答时引用文件中的**实际文本**。
- 转发：按用户编排把原件发到目标渠道（不在本 Skill 职责内）。
- 落盘在黄区：临时目录可能含敏感内容，完成后按会话清理。
