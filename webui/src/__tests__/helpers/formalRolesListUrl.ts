/** Match REQ-0163 formal-role list URLs with or without `page=`. */
export function isFormalRolesListUrl(url: string): boolean {
  const [path, qs = ""] = String(url).split("?");
  return path === "/api/admin/roles" && new URLSearchParams(qs).get("includeTemplates") === "false";
}
