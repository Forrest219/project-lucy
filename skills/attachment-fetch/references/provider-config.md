---
title: provider 受限配置约定
---

# provider 受限配置约定（凭证隔离）

取件脚本对 `base_url` 与 `bearer` 的加载顺序（同名 provider 环境变量优先）：

1. **环境变量**：`ATT_PROVIDER_<NAME>_BASE_URL` 与 `ATT_PROVIDER_<NAME>_BEARER`
   （`NAME` = provider 标识大写、`-` 转 `_`；如 provider `att-approval` →
   `ATT_PROVIDER_ATT_APPROVAL_BASE_URL` / `ATT_PROVIDER_ATT_APPROVAL_BEARER`）。
2. **本地配置文件**（备选）：JSON 文件，路径经 `ATT_FETCH_PROVIDERS_FILE` 指定，
   权限必须 `chmod 0600` 或 `0400`（否则 `CONFIG_INSECURE` 拒绝读取）：

```json
{"providers": {"<name>": {"base_url": "http://gateway.example.internal:8791", "bearer": "..."}}}
```

## 硬约束

- provider 标识只接受 `^[a-z0-9][a-z0-9-]*$`；令牌按标识静态映射，**严禁按 URL 猜测凭证**。
- 凭证与 base_url **绝不**出现在：SKILL 正文、Agent 对话、stdout/stderr、日志、结果 JSON、
  语义层描述、Wiki、引用视图。脚本报错信息也不携带它们。
- `base_url` 必须 `http(s)://` 开头；生产应使用提供方签发的独立凭证，与 Lucy MCP token
  **互不可换**。
- UAT 夹具环境变量命名示例见 `examples/attachment-ref-demo/README.md`（测试常量，非真实凭证）。
