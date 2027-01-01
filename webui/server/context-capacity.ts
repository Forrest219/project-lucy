/**
 * REQ-0374 — 服务端容量配置加载与统一判定入口。
 *
 * 配置文件默认位于 `<webuiRoot>/config/context-capacity.json`（可通过
 * `LUCY_CONTEXT_CAPACITY_CONFIG` 环境变量或入参覆写，便于隔离测试与配置版本切换）。
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assessCapacityWithConfig,
  assessMultiYamlWithConfig,
  validateContextCapacityConfig,
  type CapacityAssetKind,
  type CapacityAssessment,
  type ContextCapacityConfigLoadResult,
  type MultiYamlCapacityAssessment
} from "../shared/context-capacity.js";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CONTEXT_CAPACITY_CONFIG_PATH = path.resolve(
  THIS_DIR,
  "../config/context-capacity.json"
);

const loggedInvalidKeys = new Set<string>();

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function resolveContextCapacityConfigPath(explicitPath?: string): string {
  if (explicitPath) return explicitPath;
  const envPath = process.env.LUCY_CONTEXT_CAPACITY_CONFIG?.trim();
  if (envPath) return envPath;
  return DEFAULT_CONTEXT_CAPACITY_CONFIG_PATH;
}

export async function loadContextCapacityConfig(
  explicitPath?: string
): Promise<ContextCapacityConfigLoadResult> {
  const configPath = resolveContextCapacityConfigPath(explicitPath);
  let raw: string;
  try {
    raw = await readFile(configPath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") {
      return { kind: "not_configured", reason: `config not found: ${configPath}` };
    }
    const msg = err instanceof Error ? err.message : String(err);
    logInvalidOnce(configPath, `read error: ${msg}`);
    return { kind: "config_invalid", reason: `read error: ${msg}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logInvalidOnce(configPath, `parse error: ${msg}`);
    return { kind: "config_invalid", reason: `parse error: ${msg}` };
  }
  const validated = validateContextCapacityConfig(parsed);
  if (validated.kind === "config_invalid") {
    logInvalidOnce(configPath, validated.reason);
  }
  return validated;
}

function logInvalidOnce(configPath: string, reason: string): void {
  const key = `${configPath}::${reason}`;
  if (loggedInvalidKeys.has(key)) return;
  loggedInvalidKeys.add(key);
  console.warn(`[context-capacity] capacity_config_invalid (${configPath}): ${reason}`);
}

export function resetContextCapacityLogOnceForTests(): void {
  loggedInvalidKeys.clear();
}

export async function assessCapacity(
  kind: CapacityAssetKind,
  finalText: string,
  options?: { configPath?: string; configState?: ContextCapacityConfigLoadResult }
): Promise<CapacityAssessment> {
  const state = options?.configState ?? (await loadContextCapacityConfig(options?.configPath));
  return assessCapacityWithConfig(kind, finalText, state, sha256Text(finalText));
}

export async function assessMultiYaml(
  files: ReadonlyArray<{ path: string; text: string }>,
  options?: { configPath?: string; configState?: ContextCapacityConfigLoadResult }
): Promise<MultiYamlCapacityAssessment> {
  const state = options?.configState ?? (await loadContextCapacityConfig(options?.configPath));
  return assessMultiYamlWithConfig(files, state, sha256Text);
}
