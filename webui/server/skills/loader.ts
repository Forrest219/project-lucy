import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { loadContentPaths } from "../paths.js";
import { readContextFile } from "../fs-safe.js";
import { parseObjectAcl } from "../proxy/context-acl.js";
import { parseOwner } from "./owner.js";
import type { SkillAsset, SkillFrontmatter } from "./types.js";

const FRONTMATTER_REGEX = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

let skillsCache: SkillAsset[] | null = null;
let lastLoadedTime = 0;
// REQ-0160 — the listing cache aligns with the frontend `staleTime: 60_000`
// (Spec SC-08: bounded ≤ 60s; never `Infinity`). Writers still call
// `invalidateSkillsCache` and authorization paths keep `loadAllSkillsFresh`.
const CACHE_TTL_MS = 60_000;
// Review fix (REQ-0160 r2): generation guards the backfill — a scan started
// before a write must never repopulate the pre-write snapshot — and the
// inflight promise merges concurrent misses into a single disk scan.
let skillsGeneration = 0;
let skillsInflight: Promise<SkillAsset[]> | null = null;

export function invalidateSkillsCache(): void {
  skillsCache = null;
  lastLoadedTime = 0;
  skillsGeneration += 1;
  skillsInflight = null;
}

export function parseSkillMarkdown(rawContent: string, filePath: string, projectRoot: string): SkillAsset | null {
  const match = FRONTMATTER_REGEX.exec(rawContent.trimStart());
  if (!match) {
    return null;
  }

  const [, yamlStr, bodyContent] = match;
  let parsed: Partial<SkillFrontmatter>;
  try {
    parsed = parse(yamlStr) as Partial<SkillFrontmatter>;
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || !parsed.name) {
    return null;
  }

  const relativePath = path.relative(projectRoot, filePath);
  // Infer domain from path if not explicitly provided in frontmatter
  let inferredDomain = parsed.domain;
  if (!inferredDomain) {
    const parts = relativePath.split(path.sep);
    const domainIdx = parts.indexOf("domains");
    if (domainIdx !== -1 && parts[domainIdx + 1]) {
      inferredDomain = parts[domainIdx + 1];
    } else if (parts.length > 1) {
      inferredDomain = parts[1]; // e.g. skills/warehouse/SKILL.md -> warehouse
    } else {
      inferredDomain = "global";
    }
  }

  const name = String(parsed.name).trim();
  const domain = String(inferredDomain).trim();
  const title = parsed.title ? String(parsed.title).trim() : name;
  const version = parsed.version ? String(parsed.version).trim() : "1.0.0";
  const status = parsed.status === "published" || parsed.status === "deprecated" ? parsed.status : "draft";
  // Spec §4.1: a non-array / non-string / mixed-wildcard value is corrupt (denied at runtime,
  // rejected on save), never interpreted as shared.
  const declaredAcl = parseObjectAcl(parsed.roles_allowed, Object.prototype.hasOwnProperty.call(parsed, "roles_allowed"));
  const roles_allowed_invalid = declaredAcl.state === "corrupt";
  const roles_allowed = Array.isArray(parsed.roles_allowed)
    ? parsed.roles_allowed.map(r => String(r).trim()).filter(Boolean)
    : [];
  const triggers = Array.isArray(parsed.triggers)
    ? parsed.triggers.map(t => String(t).trim()).filter(Boolean)
    : [];
  const eval_cases = Array.isArray(parsed.eval_cases)
    ? parsed.eval_cases.map(e => String(e).trim()).filter(Boolean)
    : [];

  const prereq = parsed.prerequisites || {};
  const prerequisites = {
    sources: Array.isArray(prereq.sources) ? prereq.sources.map(s => String(s).trim()).filter(Boolean) : [],
    measures: Array.isArray(prereq.measures) ? prereq.measures.map(m => String(m).trim()).filter(Boolean) : [],
    wiki_docs: Array.isArray(prereq.wiki_docs) ? prereq.wiki_docs.map(w => String(w).trim()).filter(Boolean) : [],
  };

  const uri = `lucy-skill://${domain}/${name}`;
  const description = parsed.description
    ? String(parsed.description).trim()
    : `${title} - ${domain} domain governed skill SOP`;

  // L25-04: the owner is a free-text label, but it is NOT stringified like the
  // fields above. A non-string / over-long / control-character value is a corrupt
  // declaration: it is disclosed as `owner_invalid` and never shown as a label.
  const owner = parseOwner(
    parsed.owner,
    Object.prototype.hasOwnProperty.call(parsed, "owner")
  );

  return {
    name,
    title,
    version,
    domain,
    status,
    roles_allowed,
    ...(roles_allowed_invalid ? { roles_allowed_invalid } : {}),
    prerequisites,
    triggers,
    eval_cases,
    description,
    owner: owner.value,
    ...(owner.invalid ? { owner_invalid: true as const } : {}),
    uri,
    relativePath,
    filePath,
    content: bodyContent.trim(),
    raw: rawContent,
    file_version: createHash("sha256").update(rawContent).digest("hex"),
  };
}

async function scanDirectoryForSkills(
  dir: string,
  projectRoot: string,
  accumulator: SkillAsset[],
  skillsRoot: string = dir
): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) {
        continue;
      }
      await scanDirectoryForSkills(fullPath, projectRoot, accumulator, skillsRoot);
    } else if (entry.isFile() && (entry.name.endsWith(".md") || entry.name.endsWith(".markdown"))) {
      try {
        // Spec §4.5: symlink-free, open-time identity checked read.
        const relative = path.relative(skillsRoot, fullPath).split(path.sep).join("/");
        const { content: rawContent } = await readContextFile(skillsRoot, relative);
        // `projectRoot` here is the parent of the skills directory, so the
        // stored path stays `skills/...` for both domain inference and writes.
        const skill = parseSkillMarkdown(rawContent, fullPath, projectRoot);
        if (skill) {
          accumulator.push(skill);
        }
      } catch {
        // Skip unreadable files
      }
    }
  }
}

export async function loadAllSkills(customSkillsDir?: string, customProjectRoot?: string): Promise<SkillAsset[]> {
  const now = Date.now();
  if (skillsCache && now - lastLoadedTime < CACHE_TTL_MS && !customSkillsDir && !customProjectRoot) {
    return skillsCache;
  }

  if (!customSkillsDir && !customProjectRoot) {
    if (skillsInflight) {
      return skillsInflight;
    }
    const generationAtStart = skillsGeneration;
    let scan: Promise<SkillAsset[]> | null = null;
    scan = (async () => {
      try {
        const skillsDir = (await loadContentPaths()).skills;
        const results: SkillAsset[] = [];
        await scanDirectoryForSkills(skillsDir, path.dirname(skillsDir), results);
        // Backfill only when no write invalidated the cache while scanning.
        if (generationAtStart === skillsGeneration) {
          skillsCache = results;
          lastLoadedTime = Date.now();
        }
        return results;
      } finally {
        if (skillsInflight === scan) {
          skillsInflight = null;
        }
      }
    })();
    skillsInflight = scan;
    return scan;
  }

  const skillsDir = customSkillsDir ?? (await loadContentPaths()).skills;

  const results: SkillAsset[] = [];
  await scanDirectoryForSkills(skillsDir, path.dirname(skillsDir), results);

  return results;
}

/** Authorization paths must see the on-disk ACL, not the 60 s listing cache (Spec §4.4). */
export async function loadAllSkillsFresh(): Promise<SkillAsset[]> {
  invalidateSkillsCache();
  return loadAllSkills();
}

export async function getSkillByUri(
  uri: string,
  customSkillsDir?: string,
  customProjectRoot?: string,
  options: { fresh?: boolean } = {}
): Promise<SkillAsset | null> {
  const skills = options.fresh ? await loadAllSkillsFresh() : await loadAllSkills(customSkillsDir, customProjectRoot);
  const normalized = uri.trim();
  return skills.find(s => s.uri === normalized) ?? null;
}

export async function getSkillByName(
  name: string,
  customSkillsDir?: string,
  customProjectRoot?: string,
  options: { fresh?: boolean } = {}
): Promise<SkillAsset | null> {
  const skills = options.fresh ? await loadAllSkillsFresh() : await loadAllSkills(customSkillsDir, customProjectRoot);
  const normalized = name.trim().toLowerCase();
  return skills.find(s => s.name.toLowerCase() === normalized) ?? null;
}
