/**
 * REQ-0228 A2.2 — `lucy_ops_semantic_inventory`：语义层文件**计数**（只读，无副作用）。
 *
 * 只数文件名，不读文件内容；响应不含连接目录名、文件名或路径。
 * `<语义层>/<连接>/_schema/*.yaml` ＝ Manifest；`<语义层>/<连接>/*.yaml` ＝ overlay。
 * 单个连接目录读失败只让该目录缺席并显式披露（partial），不丢掉其余计数；根目录读失败 → unready。
 */
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { ProbeItemDef, ProbeRawRead } from "./odc.js";

export type ReadDirFn = (dir: string, options: { withFileTypes: true }) => Promise<Dirent[]>;

export interface SemanticInventoryDeps {
  projectRoot: string;
  now: () => Date;
  semanticRoot: string;
  readdir: ReadDirFn;
}

export const SEMANTIC_INVENTORY_ITEM_IDS = ["counts"] as const;

export async function defaultSemanticInventoryDeps(projectRoot: string): Promise<SemanticInventoryDeps> {
  const { resolveContentPaths } = await import("../../paths.js");
  return {
    projectRoot,
    now: () => new Date(),
    // 纯解析：不创建目录（区别于 `loadContentPaths`）。
    semanticRoot: (await resolveContentPaths(projectRoot)).semanticLayer,
    readdir: (dir, options) => readdir(dir, options)
  };
}

const isYaml = (entry: Dirent) => entry.isFile() && entry.name.endsWith(".yaml") && !entry.name.startsWith(".");

async function readCounts(deps: SemanticInventoryDeps): Promise<ProbeRawRead> {
  let top: Dirent[];
  try {
    top = await deps.readdir(deps.semanticRoot, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { outcome: "unreadable", reasons: ["semantic_root_unreadable"] };
    top = [];
  }
  let manifestFiles = 0;
  let overlayFiles = 0;
  let connectionDirs = 0;
  let unreadableDirs = 0;
  for (const entry of top) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    connectionDirs += 1;
    const connectionDir = path.join(deps.semanticRoot, entry.name);
    try {
      const children = await deps.readdir(connectionDir, { withFileTypes: true });
      overlayFiles += children.filter(isYaml).length;
      if (children.some((child) => child.isDirectory() && child.name === "_schema")) {
        try {
          manifestFiles += (await deps.readdir(path.join(connectionDir, "_schema"), { withFileTypes: true })).filter(isYaml).length;
        } catch {
          unreadableDirs += 1;
        }
      }
    } catch {
      unreadableDirs += 1;
    }
  }
  const complete = unreadableDirs === 0;
  return {
    outcome: "value",
    as_of: deps.now().toISOString(),
    finding: complete ? "normal" : "attention",
    coverage: complete ? "observed" : "partial",
    ...(complete ? {} : { reasons: ["dir_unreadable"] }),
    data: {
      manifest_files: manifestFiles,
      overlay_files: overlayFiles,
      connection_dirs: connectionDirs,
      unreadable_dirs_count: unreadableDirs
    }
  };
}

export function semanticInventoryDefs(deps: SemanticInventoryDeps): ProbeItemDef[] {
  return [{ id: "counts", sourceKind: "content_files", coverageSensitive: true, read: () => readCounts(deps) }];
}
