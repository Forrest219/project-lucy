/**
 * REQ-0228 A2.3／D12 — `lucy_ops_wiki_inventory`：Wiki 页面**清单**（只读，无副作用，绝无正文）。
 *
 * 委托人 2026-12-09 裁定：运维可看列表（含其无权读取的页与冻结页），不可看正文。
 * 每行＝页面键、目录、更新时间、ACL 状态类别（不返回角色名）、`sl_refs` 是否缺失、`held`。
 *
 * 两个相互独立的完整度：
 * - 枚举完整度 `list_completeness`：逐目录隔离；单个子目录失败不丢整次枚举，`total:null`；
 * - 冻结投影完整度 `hold_projection`：不可读时保留全部行与精确 `total`，每行 `held:"unknown"`。
 *
 * 本模块自带枚举与读取，**不复用** `walkMarkdown`（吞掉 readdir 错误）与 `readWiki`（把异常折成空串），
 * 也不调用 `loadContentPaths`（会创建目录）。正文读取仍走 `wiki_read`，其可见性不受影响。
 */
import type { Dirent } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { parseObjectAcl } from "../../proxy/context-acl.js";
import { parseMarkdownFrontmatter } from "../../markdown-frontmatter.js";
import type { ProbeItemDef, ProbeRawRead } from "./odc.js";
import type { ReadDirFn } from "./semantic-inventory.js";

export interface WikiHoldView {
  available: boolean;
  held: ReadonlySet<string>;
  /**
   * m3（REQ-0228 评审修复）— 冻结库是否真实存在并被投影读取过。
   * `false`＝安全库尚不存在，冻结投影「可用且为空」是未经实际验证的假设；
   * 披露为 data.hold_store_present，供客户端区分「验证过为空」与「无库未验证」。
   */
  storePresent: boolean;
}

export interface WikiInventoryDeps {
  projectRoot: string;
  now: () => Date;
  wikiRoot: string;
  readdir: ReadDirFn;
  readFile: (file: string, encoding: "utf8") => Promise<string>;
  stat: (file: string) => Promise<{ mtime: Date }>;
  readHolds: () => Promise<WikiHoldView>;
  /** 返回行数上限；超出时披露 `rows_truncated`，不静默丢页。 */
  maxRows?: number;
}

export const WIKI_INVENTORY_ITEM_IDS = ["pages"] as const;
export const WIKI_INVENTORY_MAX_ROWS = 2_000;

export async function defaultWikiInventoryDeps(projectRoot: string): Promise<WikiInventoryDeps> {
  const [{ resolveContentPaths }, { securityStoreExists }, { readWikiAccessHolds }] = await Promise.all([
    import("../../paths.js"),
    import("../../security/instance.js"),
    import("../../wiki-access-holds.js")
  ]);
  return {
    projectRoot,
    now: () => new Date(),
    wikiRoot: (await resolveContentPaths(projectRoot)).wiki,
    readdir: (dir, options) => readdir(dir, options),
    readFile: (file, encoding) => readFile(file, encoding),
    stat: (file) => stat(file),
    // 安全库尚不存在 ⇒ 不可能有冻结记录；不为读清单而创建数据库。
    // 保持 hold_projection:"ok"，但披露 hold_store_present:false（未经验证的空）。
    readHolds: async () => {
      if (!(await securityStoreExists())) return { available: true, held: new Set<string>(), storePresent: false };
      const projection = await readWikiAccessHolds();
      return { available: projection.available, held: new Set(projection.keys), storePresent: true };
    }
  };
}

type AclState = "missing" | "empty" | "all" | "roles" | "corrupt" | "unreadable";

interface WikiRow {
  key: string;
  directory: string;
  updated_at: string | null;
  acl_state: AclState;
  sl_refs_missing: boolean | null;
  held: boolean | "unknown";
}

type RawRow = Omit<WikiRow, "held">;

async function describePage(deps: WikiInventoryDeps, abs: string, key: string): Promise<RawRow> {
  const directory = path.posix.dirname(key) === "." ? "" : path.posix.dirname(key);
  let updatedAt: string | null = null;
  try {
    updatedAt = (await deps.stat(abs)).mtime.toISOString();
  } catch {
    updatedAt = null;
  }
  let raw: string;
  try {
    raw = await deps.readFile(abs, "utf8");
  } catch {
    return { key, directory, updated_at: updatedAt, acl_state: "unreadable", sl_refs_missing: null };
  }
  try {
    const { data } = parseMarkdownFrontmatter(raw);
    const acl = parseObjectAcl(data.allowed_roles, Object.prototype.hasOwnProperty.call(data, "allowed_roles"));
    const refs = Array.isArray(data.sl_refs) ? data.sl_refs.filter((ref) => typeof ref === "string" && ref.trim()) : [];
    return {
      key,
      directory,
      updated_at: updatedAt,
      acl_state: acl.state,
      sl_refs_missing: acl.state === "corrupt" ? null : refs.length === 0
    };
  } catch {
    // YAML／引擎解析失败：ACL 状态不可判定，**不得折成 missing**。
    return { key, directory, updated_at: updatedAt, acl_state: "corrupt", sl_refs_missing: null };
  }
}

type Walked = { rows: RawRow[]; unreadableDirs: number };

/** 返回 false 仅当**根目录**读失败（非 ENOENT）；子目录失败只计数并继续。 */
async function walk(deps: WikiInventoryDeps, dir: string, base: string, out: Walked, isRoot = false): Promise<boolean> {
  let entries: Dirent[];
  try {
    entries = await deps.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isRoot) return (error as NodeJS.ErrnoException).code === "ENOENT";
    out.unreadableDirs += 1;
    return true;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const abs = path.join(dir, entry.name);
    const rel = path.posix.join(base, entry.name);
    if (entry.isDirectory()) await walk(deps, abs, rel, out);
    else if (entry.isFile() && entry.name.endsWith(".md")) out.rows.push(await describePage(deps, abs, rel));
  }
  return true;
}

async function readPages(deps: WikiInventoryDeps): Promise<ProbeRawRead> {
  const walked: Walked = { rows: [], unreadableDirs: 0 };
  if (!(await walk(deps, deps.wikiRoot, "", walked, true))) {
    return { outcome: "unreadable", reasons: ["wiki_root_unreadable"] };
  }
  let holds: WikiHoldView;
  try {
    holds = await deps.readHolds();
  } catch {
    // 到这里只可能是 securityStoreExists() 为 true 之后读投影失败，库本身存在。
    holds = { available: false, held: new Set(), storePresent: true };
  }
  return finish(deps, walked, holds);
}

function finish(deps: WikiInventoryDeps, walked: Walked, holds: WikiHoldView): ProbeRawRead {
  const sorted = [...walked.rows].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const cap = deps.maxRows ?? WIKI_INVENTORY_MAX_ROWS;
  const truncated = sorted.length > cap;
  const pages: WikiRow[] = sorted.slice(0, cap).map((row) => ({
    ...row,
    held: holds.available ? holds.held.has(row.key) : "unknown"
  }));
  const listComplete = walked.unreadableDirs === 0;
  const reasons: string[] = [];
  if (!listComplete) reasons.push("dir_unreadable");
  if (!holds.available) reasons.push("hold_projection_unreadable");
  if (truncated) reasons.push("rows_truncated");
  const problemPages = sorted.some((row) => row.acl_state === "corrupt" || row.acl_state === "unreadable");
  if (problemPages) reasons.push("pages_with_problems");
  const complete = listComplete && holds.available && !truncated;
  return {
    outcome: "value",
    as_of: deps.now().toISOString(),
    finding: complete && !problemPages ? "normal" : "attention",
    coverage: complete ? "observed" : "partial",
    ...(reasons.length > 0 ? { reasons } : {}),
    data: {
      total: listComplete ? sorted.length : null,
      enumerated_count: sorted.length,
      list_completeness: listComplete ? "complete" : "partial",
      unreadable_dirs_count: walked.unreadableDirs,
      hold_projection: holds.available ? "ok" : "unreadable",
      hold_store_present: holds.storePresent,
      rows_truncated: truncated,
      pages
    }
  };
}

export function wikiInventoryDefs(deps: WikiInventoryDeps): ProbeItemDef[] {
  return [{ id: "pages", sourceKind: "content_files", coverageSensitive: true, read: () => readPages(deps) }];
}
