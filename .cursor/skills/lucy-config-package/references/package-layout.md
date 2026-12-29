# 上传包目录约定

只用于新建。已有来源、Wiki、业务规程按[存量维护](../../lucy-semantic-reviewer/references/maintenance.md)分离原件、请求和预览。

默认输出到用户桌面或指定目录：

```text
lucy_upload_<domain>/
  README.md                          # 中文导入说明
  <schema>.yaml                      # Schema Manifest
  <source>.yaml                      # 每个 source 一个 overlay
  wiki/global/<playbook>.md          # 业务 Wiki
  skills/domains/<domain>/<name>.skill.md  # 按需新建业务规程草稿
  evals/<domain>/eval/<domain>-eval-cases.yaml
```

将独立依据、报告与原始快照保存在候选目录外。作者工具、密钥和审查材料不随业务资产上传。语义 lint 只扫描语义 YAML，不能把规则文件当作来源。零语义的独立 Wiki 可跳过前两步，省略不存在的来源。

## 导入 Lucy

1. **连接**：`ktx.yaml` 已声明 connection + schema；表在 `enabled_tables`。
2. **语义**：Publish Workbench 上传 Manifest + overlays → Dry-Run → 发布。
3. **Wiki**（需要时）：打开 `/wiki`，上传 `wiki/global/*.md`，核对 `sl_refs` 和对象 `allowed_roles`；引用不授予权限，既有对象保留原 ACL 并按预检采用。
4. **业务 Skill**（需要时）：检查草稿、依赖和空授权。通过目标实例支持的管理流程单独审阅，授权和发布分别确认。禁止直接写入服务内容目录。
5. **Eval**（需要时）：先按目标版本的 canonical parser 校验，再走实例现有导入入口；导入形状通过和 runner 业务断言通过分别记录。

## connection / sl_refs 格式

```text
<connectionId>/<schema>/<source_or_table>
示例：mysql-aliyun/chatbi/ai_intl_country_daily
```

作者文件夹的生成和静态通过不等于已发布生效。对原业务身份验证来源读回、预览／取全及必要上下文可读；分区固定视图的运维资产另列，不由语义包虚构。
