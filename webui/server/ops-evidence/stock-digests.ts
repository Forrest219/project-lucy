/**
 * Spec 20261104 §4.1 — 官方历史模板的 SHA-256 白名单。
 *
 * 旧实例上的官方资产（W0 Manifest／旧 Skill／旧 Wiki）与当前模板**字节不同**，
 * 但它们不是用户定制：升级时应自动覆盖到当前模板，而不是记冲突、也不改写
 * 用户真正改过的文件。
 *
 * 判定只看内容摘要：磁盘文件的 sha256 落在某资产的 stock 列表里 → 认定它是
 * 「曾随版本发布过的标准模板」→ 允许覆盖为当前模板。
 *
 * **维护规则**：此后每次改 `webui/config/ops-evidence/` 下对应模板，合入前必须把
 * **改前**当前模板 digest 追加进该资产的 stock 列表；单测断言「当前模板 digest
 * ∉ stock」（Spec 20261104 H5）。当前模板自己的 digest 永远不在 stock 里。
 *
 * 摘要只在本地算（Node 内置 crypto），不引入新依赖、不出网。
 */

import { createHash } from "node:crypto";

/**
 * 资产 id → 历史上曾随版本发布的标准模板内容 SHA-256。
 *
 * 首批登记的是本机现场复现到的旧版本：W0 Manifest（2 表）、旧 Skill、旧 Wiki。
 */
export const OPS_EVIDENCE_STOCK_DIGESTS: Readonly<Record<string, readonly string[]>> = {
  // W0 Manifest：仅 ops_calls / ops_call_tables。
  "semantic-layer/_schema": [
    "ed5f9f8b952950366fe563982e5c1ef98b127992195483a82552880cbac43ec4",
    // REQ-0312 之前的当前模板（12 源 Manifest）。
    "58a09d1b9fbf2785bfe410b73d215e32afb1c2a5ae76295446a47cc04b13dac9"
  ],
  "semantic-layer/ops_calls": [
    // REQ-0312 之前的当前 overlay（尚无 call_day_cst／query_* 度量）。
    "60e28be87259d9faefcf757f53b93bf39d0a8d4fc127c84ef222f6ed495f2c34"
  ],
  "skills/ops-questioning": [
    // W0 初版 Skill（runtime 残留可见）。
    "03c43e7b258a9116cc48e73a60fa3d37d0bf41bff998fd9f5a9c4317d5fbd4a4",
    // 2026-11 可问治理面过渡稿（触发词仍含「僵尸授权」）；未入 stock 时 ensure 误判定制不升级。
    "5789f67c309da6f8777aef1c88a1ea2498a3ba1b02533d13ab5ae09f784686e9",
    // 2026-11-07 v1.2.0（「闲置授权」）— 演示种子口径修订前的当前模板。
    "4421b61ea1317be9312d6409b67e2f8064481f6b6588de604a8a2715394b4bc3",
    // REQ-0228 A1.7 之前的当前模板（未含「混合问题与榜名」）。
    "52e2e529c5fef19bb7e4f50e15b3539539c0d88ebca7473fde9e8c62173e092c",
    // REQ-0228 A2 之前的当前模板（排除集与探针路由只含 A1 两个探针）。
    "66721966dedb768c5cebfde7201a1ab8299d810bfc2222fe3d929f7d9e972c9c",
    // REQ-0228 B 之前的当前模板（排除集与路由不含 lucy_ops_diagnose）。
    "24120a8b6bf1b1071adccf1f6a009ba6ad4ac5b27840d9a0c428c9e5c858b2e1",
    // REQ-0312 之前的当前 Skill。
    "b46513ce1daf340f9b1188c4eb6ef2511ea707d95831557f846d8f04cad32929"
  ],
  "wiki/ops-questioning": [
    "a286bcda4a18f0f4af28691b7e4d75f4d9973d7bb22a86d9001235ecc3fff2fe",
    // 演示种子口径修订前的 Wiki（与 2026-11 Docker volume 一致）。
    "d20b81b38c7eb62eefc3d3fbe3383e6adad1f17241557bd7701888ea8d53bb34",
    // REQ-0228 A1.7 之前的当前模板（未含「混合问题与榜名」）。
    "a29722354b0fc819f03d57a287362dd061afe04ed968ac93145be57c70562a51",
    // REQ-0228 A2 之前的当前模板。
    "919765aa44bc88279b727617c767ee7b941bdc5c419e0bbedbf84754a5ee4541",
    // REQ-0228 B 之前的当前模板。
    "bfb8de18d73ee3810f06a09e2b5db5d51442749017524da8be1807bf4ac043d3",
    // REQ-0312 之前的当前 Wiki。
    "985d95574611962b526d348e50d120565cce86ed7f2658f2e8a659491ff34567"
  ]
};

/** 本地 sha256 十六进制摘要。 */
export function sha256Hex(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex");
}

/** 某资产登记过的官方历史模板摘要（未登记时返回空列表）。 */
export function opsEvidenceStockDigests(assetId: string): readonly string[] {
  return OPS_EVIDENCE_STOCK_DIGESTS[assetId] ?? [];
}

/**
 * 磁盘内容的摘要是否命中该资产的官方历史模板白名单。
 *
 * 未登记的资产（overlay 等）永远返回 false —— 它们的旧版本没有被登记，
 * 只能按「字节不同即冲突」处理。
 */
export function isOpsEvidenceStockDigest(assetId: string, digestHex: string): boolean {
  return opsEvidenceStockDigests(assetId).includes(digestHex);
}
