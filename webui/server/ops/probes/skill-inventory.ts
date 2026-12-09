/**
 * REQ-0228 A2.2 — `lucy_ops_skill_inventory`：Skill 文件**计数**（只读，无副作用；Spec SC-05「skill 仅计数」）。
 *
 * 递归枚举内容根下的 Skill 目录，按既有解析器（`parseSkillMarkdown`）判断是否为 Skill；
 * 响应不含 Skill 名称、路径或正文。读失败的目录／文件显式计数并降为 partial，不折成 0。
 */
import type { Dirent } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parseSkillMarkdown } from "../../skills/loader.js";
import type { ProbeItemDef, ProbeRawRead } from "./odc.js";
import type { ReadDirFn } from "./semantic-inventory.js";

export interface SkillInventoryDeps {
  projectRoot: string;
  now: () => Date;
  skillsRoot: string;
  readdir: ReadDirFn;
  readFile: (file: string, encoding: "utf8") => Promise<string>;
}

export const SKILL_INVENTORY_ITEM_IDS = ["counts"] as const;

export async function defaultSkillInventoryDeps(projectRoot: string): Promise<SkillInventoryDeps> {
  const { resolveContentPaths } = await import("../../paths.js");
  return {
    projectRoot,
    now: () => new Date(),
    skillsRoot: (await resolveContentPaths(projectRoot)).skills,
    readdir: (dir, options) => readdir(dir, options),
    readFile: (file, encoding) => readFile(file, encoding)
  };
}

type Tally = { skills: number; other: number; unreadableFiles: number; unreadableDirs: number };

async function walk(deps: SkillInventoryDeps, dir: string, tally: Tally, isRoot: boolean): Promise<boolean> {
  let entries: Dirent[];
  try {
    entries = await deps.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isRoot && (error as NodeJS.ErrnoException).code === "ENOENT") return true;
    if (isRoot) return false;
    tally.unreadableDirs += 1;
    return true;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(deps, abs, tally, false);
    } else if (entry.isFile() && (entry.name.endsWith(".md") || entry.name.endsWith(".markdown"))) {
      let raw: string;
      try {
        raw = await deps.readFile(abs, "utf8");
      } catch {
        tally.unreadableFiles += 1;
        continue;
      }
      if (parseSkillMarkdown(raw, abs, deps.projectRoot)) tally.skills += 1;
      else tally.other += 1;
    }
  }
  return true;
}

async function readCounts(deps: SkillInventoryDeps): Promise<ProbeRawRead> {
  const tally: Tally = { skills: 0, other: 0, unreadableFiles: 0, unreadableDirs: 0 };
  if (!(await walk(deps, deps.skillsRoot, tally, true))) return { outcome: "unreadable", reasons: ["skills_root_unreadable"] };
  const complete = tally.unreadableFiles === 0 && tally.unreadableDirs === 0;
  return {
    outcome: "value",
    as_of: deps.now().toISOString(),
    finding: complete ? "normal" : "attention",
    coverage: complete ? "observed" : "partial",
    ...(complete ? {} : { reasons: ["unreadable_entries"] }),
    data: {
      skill_files: tally.skills,
      non_skill_markdown_files: tally.other,
      unreadable_files_count: tally.unreadableFiles,
      unreadable_dirs_count: tally.unreadableDirs
    }
  };
}

export function skillInventoryDefs(deps: SkillInventoryDeps): ProbeItemDef[] {
  return [{ id: "counts", sourceKind: "content_files", coverageSensitive: true, read: () => readCounts(deps) }];
}
