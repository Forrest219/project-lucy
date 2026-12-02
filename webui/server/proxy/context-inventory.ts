import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { loadContentPaths } from "../paths.js";
import { loadAllSkillsFresh } from "../skills/loader.js";
import type { SkillAsset } from "../skills/types.js";
import type { ContextInventoryEntry } from "./context-policy.js";
import { skillToContextAsset } from "./skill-acl.js";
import { listMarkdownKeys, resolveWikiPage } from "./wiki-acl.js";

/**
 * Metadata-only view of every Wiki / Skill object's authorization facts (no body text).
 * Used for contextPolicyVersion, Role delete / create reference checks and the migration scan.
 * Unreadable or symlinked files are skipped here and are never readable by an Agent either.
 * `skills` 允许调用方复用一次已加载的全量 Skill 清单（REQ-0151：消除单请求内双扫描）；
 * 未提供时仍默认 loadAllSkillsFresh() 重扫，保持既有新鲜度语义。
 */
export async function listContextInventory(skills?: SkillAsset[]): Promise<ContextInventoryEntry[]> {
  const entries: ContextInventoryEntry[] = [];
  for (const skill of skills ?? await loadAllSkillsFresh()) {
    const asset = skillToContextAsset(skill);
    entries.push({ kind: "skill", id: skill.uri, acl: asset.acl, status: skill.status, fileVersion: skill.file_version });
  }
  const wikiRoot = (await loadContentPaths()).wiki;
  let keys: string[] = [];
  try {
    keys = await listMarkdownKeys(wikiRoot);
  } catch {
    keys = [];
  }
  for (const key of keys) {
    const page = await resolveWikiPage(key);
    if (!page) continue;
    entries.push({
      kind: "wiki",
      id: page.key,
      acl: page.metadata.acl,
      fileVersion: page.fileVersion,
      ...(page.metadata.visibility ? { legacyVisibility: page.metadata.visibility } : {})
    });
  }
  return entries;
}

// REQ-0151（方案 a）— 管理只读 enrichment 走可失效快照缓存：轻量目录 mtime 检活命中，
// 未命中（含外部改盘）才全量重扫；WebUI 写路径显式 invalidateEnrichmentSnapshot() 兜底。
interface EnrichmentSnapshot {
  signature: string;
  skills: SkillAsset[];
  entries: ContextInventoryEntry[];
}

let enrichmentSnapshot: EnrichmentSnapshot | null = null;
let enrichmentInFlight: Promise<EnrichmentSnapshot> | null = null;
/** 代际计数：写路径失效时递增，重建闭包只在代际未变时发布，防 stale 快照覆盖（REQ-0151 CR MAJOR-1）。 */
let enrichmentGeneration = 0;

/** WebUI 写路径（Skill／Wiki／ACL）保存后调用，保证下一请求即使 mtime 粒度撞车也重建。 */
export function invalidateEnrichmentSnapshot(): void {
  enrichmentSnapshot = null;
  enrichmentGeneration += 1;
  enrichmentInFlight = null;
}

/** 轻量检活签名：两棵内容树的相对路径＋mtime，仅 stat 不读内容不解析。 */
async function contextDirSignature(): Promise<string> {
  const { skills: skillsDir, wiki: wikiRoot } = await loadContentPaths();
  const parts: string[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const relFull = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        await walk(full, relFull);
      } else if (entry.isFile()) {
        try {
          const m = await stat(full);
          // size 参与签名：降低同毫秒改写撞车概率（CR P2）。
          parts.push(`${relFull}:${m.mtimeMs}:${m.size}`);
        } catch {
          parts.push(`${relFull}:unreadable`);
        }
      }
    }
  };
  await walk(skillsDir, "");
  await walk(wikiRoot, "");
  parts.sort();
  return parts.join("|");
}

/**
 * 带检活的 enrichment 快照（skills 元数据 + 上下文清单）。
 * 命中签名 → 直接复用；未命中 → 全量重扫一次并缓存（并发请求合并在途重建）。
 * `?fresh=1` 语义由 mtime 检活天然覆盖：外部改盘立即反映到随后请求。
 */
export async function loadEnrichmentSnapshot(): Promise<EnrichmentSnapshot> {
  // 代际必须在任何 await 之前捕获：写失效可能插在签名计算与重建之间。
  const generation = enrichmentGeneration;
  const signature = await contextDirSignature();
  if (enrichmentSnapshot && enrichmentSnapshot.signature === signature) {
    return enrichmentSnapshot;
  }
  if (enrichmentInFlight) return enrichmentInFlight;
  let rebuild!: Promise<EnrichmentSnapshot>;
  rebuild = (async () => {
    try {
      const skills = await loadAllSkillsFresh();
      const entries = await listContextInventory(skills);
      const snapshot: EnrichmentSnapshot = { signature, skills, entries };
      // 重建期间发生过写失效（mtime 撞车窗口）则不发布，下一次请求按新代际重算签名。
      if (generation === enrichmentGeneration) {
        enrichmentSnapshot = snapshot;
      }
      return snapshot;
    } finally {
      // 只清自己那一次在途句柄，避免误清新代际的重建。
      if (enrichmentInFlight === rebuild) enrichmentInFlight = null;
    }
  })();
  enrichmentInFlight = rebuild;
  return rebuild;
}

export interface RoleContextReferences {
  skills: string[];
  wiki: string[];
}

/** Objects whose explicit ACL names `roleId` (a `*` grant references no role). */
export function contextReferencesToRole(entries: ContextInventoryEntry[], roleId: string): RoleContextReferences {
  const refs: RoleContextReferences = { skills: [], wiki: [] };
  for (const entry of entries) {
    if (entry.acl.state !== "roles" || !entry.acl.roles.includes(roleId)) continue;
    (entry.kind === "skill" ? refs.skills : refs.wiki).push(entry.id);
  }
  refs.skills.sort();
  refs.wiki.sort();
  return refs;
}

export function hasContextReferences(refs: RoleContextReferences): boolean {
  return refs.skills.length + refs.wiki.length > 0;
}

export interface RoleWikiAccessSummary {
  discoverEnabled: boolean;
  readEnabled: boolean;
  declared: string[];
  discoverable: string[];
  readable: string[];
  declaredWithoutChannel: string[];
}

/** Read-only effect of ONE role on Wiki pages (Role detail): object ACL AND that role's own channel tool. */
export function summarizeRoleWikiAccess(
  roleId: string,
  tools: string[],
  entries: ContextInventoryEntry[]
): RoleWikiAccessSummary {
  const discoverEnabled = tools.includes("wiki_search");
  const readEnabled = tools.includes("wiki_read");
  const declared = entries
    .filter((entry) => entry.kind === "wiki" && (entry.acl.state === "all" || (entry.acl.state === "roles" && entry.acl.roles.includes(roleId))))
    .map((entry) => entry.id)
    .sort();
  return {
    discoverEnabled,
    readEnabled,
    declared,
    discoverable: discoverEnabled ? declared : [],
    readable: readEnabled ? declared : [],
    declaredWithoutChannel: discoverEnabled && readEnabled ? [] : declared
  };
}
