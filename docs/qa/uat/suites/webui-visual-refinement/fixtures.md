# 夹具与执行边界

- 夹具档：**lean**。复用已有 named volume，不抬到 `scale`／`target-3m`／`target-10k`。
- 使用隔离 Compose 项目名。启停一律 `docker compose -f deploy/compose/<file>.yml` 并显式项目名。会话结束 `down` 并保留 named volume。
- 前台 Chrome 桌面 `1440×900` 与 `1280×800`；`1920×1080` 仅作视觉评审。默认不做移动窄屏。
- 记录候选 Git SHA、镜像 ID、容器端口、浏览器墙钟与 API 耗时。
- 不读取、不输出真实 Token、数据库口令或登录密码。
- MIP：免独立专项。本套件不主张问数暖态性能。
- 当前登记状态为 NOT RUN。套件登记不等于执行，也不构成 S3 开发授权。

## v0.4 对照夹具

2C/4Gi，优先复用隔离 lean 卷。先检查现有数据，不因资源差异重灌。准备三个 Agent（含 east_agent，全部启用，两项暂不可查，权限待确认）及正常授权对照。另以超过单页容量的小样本验证本页筛选。J3 有效域与缺失对象分开，不对失败表单提交。未满足条件的用例保留 NOT RUN。
