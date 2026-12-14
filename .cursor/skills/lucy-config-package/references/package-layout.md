# 上传包目录约定

默认输出到用户桌面或指定目录：

```text
lucy_upload_<domain>/
  README.md                          # 中文导入说明
  <schema>.yaml                      # Schema Manifest
  <source>.yaml                      # 每个 source 一个 overlay
  wiki/global/<playbook>.md          # 业务 Wiki
  evals/<domain>/eval/<domain>-eval-cases.yaml
```

## 导入 Lucy

1. **连接**：`ktx.yaml` 已声明 connection + schema；表在 `enabled_tables`。
2. **语义**：Publish Workbench 上传 Manifest + overlays → Dry-Run → 发布。
3. **Wiki**（需要时）：打开 `/wiki`，上传 `wiki/global/*.md`，核对 `sl_refs` 和对象 `allowed_roles`；引用不授予权限，既有对象保留原 ACL 并按预检采用。
4. **Eval**（需要时）：先按目标版本的 canonical parser 校验，再走实例现有导入入口；导入形状通过和 runner 业务断言通过分别记录。

## connection / sl_refs 格式

```text
<connectionId>/<schema>/<source_or_table>
示例：mysql-aliyun/chatbi/ai_intl_country_daily
```

作者文件夹的生成和静态通过不等于已发布生效。对原业务身份验证来源读回、预览／取全及必要上下文可读；分区固定视图的运维资产另列，不由语义包虚构。
