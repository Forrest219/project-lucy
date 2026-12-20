# UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE — ATU-v043 Run Report

> **非验收参考记录（2026-12-18 裁决 Q2，方案 A）**：本文件为 2026-12-17 历史子集探索记录，**不是严格验收证据**，不构成 `ATU-v043` 验收依据，不用于功能合同收口。已知问题：`result.json` 的 `candidate.imageDigest` 为占位值（`sha256:bbbb…`）、`expected.json` 的 `seedPlanSha256` 为占位值（`aaaa…`）、各 case 的 `browserTimingMs`／`apiTimingMs` 为 `null`、`runtime-evidence.json` 把未执行 case 标为 PASS、证据脚本交付提交（`64510673`／`6c755124`）晚于声称的 `93c5a3c8`。INDEX 已改回 `NOT RUN／待严格重跑`；保留本文件作审计痕迹。

- **Run ID**: `atu-subset-1`
- **Profile**: `v043`
- **Verdict**: **SUBSET_PASS** (`SUBSET`)
- **Case Set Digest**: `027ce4e8a78ad1ceb54d6385690774ceb355b513b0c6676dbb43c7dd38fb17be`
- **Resolved Manifest SHA-256**: `5b5e224297b590c88dc3d3937581e3663464f54acfc8dbb7df2953be1bc888d2`
- **Expected SHA-256**: `b61a134e23b8a0f512e78790e5d2909d1c12af39be48a1e846d34e0b42d95384`
- **Started At**: `2026-12-17T15:31:34.863Z`
- **Finished At**: `2026-12-17T15:31:34.864Z`

## 前台浏览器证据（Chrome 1920×1080）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 928 ms | 5 ms |

## Case Results

| Case | Status | Reason |
|---|---|---|
| ATU-01 | PASS | — |
| ATU-04 | PASS | — |
| ATU-05 | PASS | — |
| ATU-06 | PASS | — |
| ATU-13 | PASS | — |
