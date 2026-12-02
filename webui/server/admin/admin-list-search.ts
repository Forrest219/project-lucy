/** REQ-0145 — server-side search for paginated governance admin lists. */

export function normalizeAdminListSearchQuery(search?: string): string | undefined {
  const trimmed = search?.trim();
  return trimmed ? trimmed : undefined;
}

export type AgentListSearchRow = { id: string; name: string };

export function filterAgentsListBySearch<T extends AgentListSearchRow>(
  items: readonly T[],
  search?: string
): T[] {
  const q = normalizeAdminListSearchQuery(search);
  if (!q) return [...items];
  const normalized = q.toLowerCase();
  return items.filter(
    (item) =>
      item.id.toLowerCase().includes(normalized) || item.name.toLowerCase().includes(normalized)
  );
}

export type RoleListSearchRow = {
  id: string;
  description?: string | null;
  connections: readonly string[];
  tools: readonly string[];
  sourceNames?: readonly string[] | null;
};

export function filterRolesListBySearch<T extends RoleListSearchRow>(
  items: readonly T[],
  search?: string
): T[] {
  const q = normalizeAdminListSearchQuery(search);
  if (!q) return [...items];
  const normalized = q.toLowerCase();
  return items.filter((role) => {
    const hay = [
      role.id,
      role.description ?? "",
      ...role.connections,
      ...role.tools,
      ...(role.sourceNames ?? [])
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(normalized);
  });
}