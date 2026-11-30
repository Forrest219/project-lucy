/**
 * REQ-0132 §2.4 正交双纪元的共享基础设施（0132 未落地时的同构内嵌版）。
 *
 * `catalogEpoch`（纯目录代次）与 `permissionGeneration`（权限代次）语义唯一引用
 * REQ-0132 §2.4；REQ-0133 Phase A/B 与 REQ-0132 都从这里 import 同一套模块级
 * 计数器。0132 合入持久化事件表时，本模块归并为读取入口。
 *
 * 刻意保持最小面：只有 bump + get，不落盘、不发事件、不做持久化恢复。
 */

let catalogEpoch = 0;
let permissionGeneration = 0;

export function getCatalogEpoch(): number {
  return catalogEpoch;
}

export function getPermissionGeneration(): number {
  return permissionGeneration;
}

export function bumpCatalogEpoch(): number {
  catalogEpoch += 1;
  return catalogEpoch;
}

export function bumpPermissionGeneration(): number {
  permissionGeneration += 1;
  return permissionGeneration;
}
