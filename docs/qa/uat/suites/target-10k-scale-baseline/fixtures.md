# T10K fixtures

本套件**不**另立规模数字。开跑与判定一律引用：

- 全局 SOT：[`docs/qa/uat/scale-baseline.md` §1.4](../../scale-baseline.md)（`target-10k`）
- 合同：[`lucy-20261204-target-10k-scale-baseline-spec.md`](../../../../specs/lucy-20261204-target-10k-scale-baseline-spec.md) §2
- 承继下限：§1 全局档＋§1.3 `target-3m`（不得降低）

## 夹具标识（草案；与 Plan 冻结表同码）

| 标识 | 用途 |
|---|---|
| `uat_role_wide_5k` | 宽权限 Role；显式 `names` ≥5,000 |
| `uat_role_catalog_bound` | 目录绑定对照（复用 0138） |
| `uat_role_small` | 小 Role 10–50 表（复用 0138） |
| `uat_scale_mysql_xl` | 发现侧 XL 库（默认 12,000 表；`UAT_SCALE_XL=1`） |
| marker | 卷内 scale seed marker 含 **`profile=target-10k`**（可与 `profile=target-3m` 并存） |

### 多 profile marker（M-2）

- `check`／`ensure --profile target-10k` **只解析** `profile=target-10k` 是否匹配本档水位。
- **不要求** `target-3m` marker 文件存在；若仅有 3m marker／水位，T10K-02／SC-04 必须非零。
- 检测顺序建议：读 marker → 若 profile≠target-10k 则忽略跳过逻辑并全量核验 → 再按 §1.4 硬项 COUNT。

## 命令入口（实施后；登记期可 BLOCKED）

```bash
npm run uat:scale-baseline:ensure:target-10k
npm run uat:scale-baseline:check:target-10k
# 或
node scripts/uat/ensure-scale-baseline.mjs --profile target-10k
node scripts/uat/check-uat-scale-baseline.mjs --profile target-10k
```

## 禁止

- 在 lean／未 ensure 的 scale／仅 `target-3m` 栈上主张本套件 PASS。
- 在 fixtures 或跑次中手写与 §1.4 冲突的表数下限。
