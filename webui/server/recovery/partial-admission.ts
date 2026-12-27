import { readFile } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { parse } from "yaml";
import { stableJson } from "../config-digest.js";
import { canonicalConfiguredTokenHashes, type AccessConfig } from "../proxy/identity.js";
import { LEGACY_ACCESS } from "./authority.js";

// Only a per-Agent difference can be partitioned. Both global security state
// and the live checkpoint must already have been verified by the caller.
export async function unchangedReaders(target: string, current: string): Promise<string[]> {
  const read = async (root: string) => {
    const raw = parse(await readFile(path.join(root, LEGACY_ACCESS), "utf8")) as AccessConfig;
    const { users, ...shared } = raw;
    const ids = new Set<string>(), keys = new Set<string>();
    for (const user of users) {
      if (!user.id || ids.has(user.id)) throw new Error("recovery_ambiguous_principal");
      ids.add(user.id);
      for (const token of user.tokens ?? []) {
        const hashes = canonicalConfiguredTokenHashes(token);
        if (hashes.length !== 1 || keys.has(hashes[0])) throw new Error("recovery_ambiguous_credential");
        keys.add(hashes[0]);
      }
    }
    return { users, shared, admins: await readFile(path.join(root, "webui/config/admins.yaml"), "utf8") };
  };
  const a = await read(target), b = await read(current);
  if (a.admins !== b.admins || stableJson(a.shared) !== stableJson(b.shared)) return [];
  const live = new Map(b.users.map(u => [u.id, stableJson(u)]));
  const db = new Database(path.join(target, ".ktx-ui/audit.sqlite"), { readonly:true, fileMustExist:true });
  try {
    const revoked = db.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash=?");
    return a.users.flatMap(u => {
      if (!u.object_generation || u.enabled === false || u.delegated_from || u.allow || live.get(u.id) !== stableJson(u)) return [];
      const roles = [...(u.roles ?? []), ...(u.role ? [u.role] : [])];
      if (!roles.length || roles.some(id => {
        const role = a.shared.roles?.[id];
        return !role?.allow || role.allow.ops !== undefined || !role.allow.tools?.length ||
          role.allow.tools.some(t => !["data_query_run","data_schema_get","data_catalog_list","data_session_begin"].includes(t));
      })) return [];
      return (u.tokens ?? []).flatMap(canonicalConfiguredTokenHashes).filter(hash => !revoked.get(hash));
    }).sort();
  } finally { db.close(); }
}
