# Runs — `UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS`

本目录用于存放 `REQ-0286`（`UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS`）的隔离 Docker UAT 跑次记录。

当前状态（v1.3 / `v0.45.1`）：**PASS WITH FINDINGS** — [2026-12-30-req0286-v13-s5](2026-12-30-req0286-v13-s5/report.md)（候选 `df404f10d`／镜像 `project-lucy:req0286-s5` `sha256:25023cde…`／`gitDirty=false`：URD-R0、01–13 全通过，真实前台 Chrome `1440×900` 计时与截图、`mip local` 10 轮交替对照、19 套 Vitest 278/278 与 `pretest` 6/6 全绿，`down` 保卷 0 残留容器；离线无 Hive/Doris 容器与正式 `UAT-MIP` 归发布取证；≠ 可上线）。

历史跑次（v1.1 / v1.2）：[2026-12-22-req0286-v1p2-hotfix](2026-12-22-req0286-v1p2-hotfix/report.md)（v1.2 PASS） · [2026-12-20-req0286-lean-docker](2026-12-20-req0286-lean-docker/report.md)（Wave 1） · [2026-12-20-req0286-urd05-06-rerun](2026-12-20-req0286-urd05-06-rerun/report.md)（Wave 2 复验）。
