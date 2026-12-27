import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet, apiPost, apiPut, type ApiError } from "../../lib/apiClient";

type Field = { name: string; type: string; referenced: boolean };
type Reference = { column: string; kind: string; name: string; filePath: string; location: string };
type Snapshot = {
  connectionId: string;
  schema: string;
  sourceName: string;
  inventoryColumns: Field[];
  references: Reference[];
  activeExcluded: string[];
  draftExcluded: string[];
  hasDraft: boolean;
  revision: string;
};
type Preview = {
  columns: string[];
  rows: unknown[][];
  rowCount: number | null;
  rowCountEstimated: boolean;
  truncated: boolean;
};
type Profile = {
  sampledRows: number;
  cacheHit: boolean;
  columns: Array<{
    name: string;
    nullRate: number | null;
    approxDistinct: number;
    topValues: unknown[];
    min?: unknown;
    max?: unknown;
    referenced: boolean;
  }>;
  pruningCandidates: Array<{ column: string; reasonLabel: string }>;
};
type RequestState<T> = { value?: T; pending?: boolean; error?: string };
type Session = {
  url: string;
  exposure: RequestState<Snapshot>;
  preview: RequestState<Preview>;
  profile: RequestState<Profile>;
  hidden: Set<string>;
  filter: "all" | "exposed" | "hidden" | "suggested";
  denied?: boolean;
  noInventory: boolean;
  save: { pending?: boolean; saved?: boolean; error?: string; stale?: boolean; conflicts?: Reference[] };
};

export function physicalTableScope(conn: string, schema: string, table: string, qualifiedName?: string) {
  // SQL Server may qualify physical names with the connection's database.
  // The service binds that database and accepts only schema + bare table.
  const names = (qualifiedName?.trim() || table).split(".");
  const parts = [conn, names.at(-2) ?? schema, names.at(-1) ?? ""];
  return {
    url: parts.every(Boolean) ? "/api/sources/" + parts.map(encodeURIComponent).join("/") : "",
    label: parts.join("."),
    key: parts.join("-")
  };
}

function initial(url: string): Session {
  return { url, noInventory: false, exposure: {}, preview: {}, profile: {}, hidden: new Set(), filter: "all", save: {} };
}

function probeFailure(error: ApiError) {
  if (error.status === 429 || error.code === "PROFILING_BUSY") return "当前探查任务较多，请稍后重试。";
  if (error.status === 504 || error.code?.includes("TIMEOUT")) return "数据探查超时，请稍后重试。";
  if (error.code === "PROFILING_ENGINE_UNSUPPORTED") return "此数据源暂不支持探查，仍可维护字段暴露。";
  return "无法完成数据探查，请检查数据源连接后重试。";
}

function checkScope(snapshot: Snapshot, url: string) {
  if (!snapshot?.revision || !Array.isArray(snapshot.inventoryColumns) ||
      !Array.isArray(snapshot.draftExcluded) || !Array.isArray(snapshot.activeExcluded) ||
      physicalTableScope(snapshot.connectionId, snapshot.schema, snapshot.sourceName).url !== url) {
    throw new Error("字段暴露返回的表或版本不一致。");
  }
  return snapshot;
}

// Keep samples out of shared query caches. Switching editor tabs retains local
// changes, but changing the physical target invalidates every in-flight read.
export function useFieldPruning(url: string, enabled: boolean, quick = false, referencesKey?: readonly unknown[]) {
  const [session, setSession] = useState(() => initial(url));
  const current = session.url === url ? session : initial(url);
  const controller = useRef<AbortController | null>(null);
  const { exposure, profile, hidden, filter, save } = current;
  const snapshot = exposure.value;
  const dirty = !!snapshot && (snapshot.draftExcluded.length !== hidden.size ||
    snapshot.draftExcluded.some(column => !hidden.has(column)));

  function patch(fields: Partial<Session>) {
    setSession(prev => prev.url === url && !prev.denied ? { ...prev, ...fields } : prev);
  }

  function fail(raw: unknown, action: "exposure" | "preview" | "profile" | "save") {
    const error = raw as ApiError;
    // Duties are independent. A probe denial must not revoke an authorized
    // editor's inventory, or discard a separate in-progress draft.
    if (error.status === 401 || (error.status === 403 && action === "exposure")) {
      patch({ ...initial(url), denied: true });
    } else if (error.status === 403) {
      const message = action === "save" ? "当前账号没有保存字段暴露草稿的权限，已保留本次修改。"
        : action === "profile" ? "当前账号没有生成字段画像的权限。" : "当前账号没有查看样本预览的权限。";
      patch({ [action]: { error: message } });
    } else if (action === "save") {
      const stale = error.code === "FIELD_EXPOSURE_REVISION_CHANGED";
      const detail = error.detail as { conflicts?: Reference[] } | undefined;
      const conflicts = Array.isArray(detail?.conflicts) ? detail.conflicts : [];
      patch({ save: { stale, conflicts, error: stale
        ? "其他人已更新配置。请重新读取最新草稿后再修改。"
        : conflicts.length ? "以下字段仍有引用。请保留这些字段，或先移除对应引用再重试。"
          : "未能确认草稿已保存，请重试或重新读取当前草稿。" } });
    } else if (action === "exposure") {
      if (error.code === "FIELD_INVENTORY_EMPTY") {
        patch({ ...initial(url), noInventory: true });
      } else {
        patch({ exposure: { error: "未能读取字段暴露配置，请核对表结构与源库连接。" } });
      }
    } else {
      patch({ [action]: { error: probeFailure(error) } });
    }
  }

  async function probe(action: "preview" | "profile") {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || current.denied) return;
    patch({ [action]: { pending: true } });
    try {
      if (action === "preview") {
        const value = await apiPost<Preview>(url + "/preview", { limit: 20 }, { signal });
        if (!signal.aborted) patch({ preview: { value } });
      } else {
        const value = await apiPost<Profile>(url + "/profile",
          { sampleRows: 1000, refresh: !!profile.value }, { signal });
        if (!signal.aborted) patch({ profile: { value } });
      }
    } catch (error) {
      if (!signal.aborted) fail(error, action);
    }
  }

  async function read() {
    // Late results from a previous inventory cannot repopulate this one.
    controller.current?.abort();
    controller.current = new AbortController();
    const signal = controller.current.signal;
    setSession({ ...initial(url), exposure: { pending: true } });
    try {
      const value = checkScope(await apiGet<Snapshot>(url + "/field-exposure", { signal }), url);
      if (signal.aborted) return;
      patch({ ...initial(url), exposure: { value }, hidden: new Set(value.draftExcluded) });
      if (quick) void probe("preview");
    } catch (error) {
      if (!signal.aborted) fail(error, "exposure");
    }
  }

  useEffect(() => {
    setSession(initial(url));
    return () => controller.current?.abort();
  }, [url]);

  useEffect(() => {
    // Re-check references on clean re-entry or an accepted Join. A local
    // edit keeps its original revision for the server's conflict check.
    if (url && enabled && !dirty && !save.pending) void read();
  }, [url, enabled, referencesKey]);

  const fields = useMemo(() => {
    const stats = new Map(profile.value?.columns.map(column => [column.name, column]));
    const suggestions = new Map(profile.value?.pruningCandidates.map(item => [item.column, item.reasonLabel]));
    const active = new Set(snapshot?.activeExcluded);
    const draft = new Set(snapshot?.draftExcluded);
    const references = new Map<string, Reference[]>();
    for (const ref of snapshot?.references ?? []) {
      const list = references.get(ref.column) ?? [];
      list.push(ref);
      references.set(ref.column, list);
    }
    return new Map(snapshot?.inventoryColumns.map(field => {
      const stat = stats.get(field.name);
      const refs = references.get(field.name) ?? [];
      const locked = field.referenced || stat?.referenced || refs.length > 0;
      return [field.name, {
        ...field, stat, refs, locked, suggestion: locked ? undefined : suggestions.get(field.name),
        active: !active.has(field.name), draft: !draft.has(field.name), exposed: !hidden.has(field.name)
      }];
    }));
  }, [snapshot, profile.value, hidden]);

  const accepted = useMemo(() => {
    if (!snapshot || filter === "all") return null;
    return new Set([...fields.values()].filter(field =>
      filter === "exposed" ? field.exposed : filter === "hidden" ? !field.exposed : !!field.suggestion
    ).map(field => field.name));
  }, [fields, snapshot, filter]);

  function edit(excluded: Set<string>) {
    if (!save.pending) patch({ hidden: excluded, save: save.stale ? save : {} });
  }

  async function persist() {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted || !snapshot || save.pending || !dirty || save.stale) return;
    patch({ save: { pending: true } });
    try {
      const result = await apiPut<{ results: Snapshot[]; activated: false; dryRun: boolean }>(
        url + "/field-exposure",
        { mode: "replace", excludedColumns: [...hidden], expectedRevision: snapshot.revision, dryRun: false }
      );
      if (signal.aborted) return;
      if (result.activated !== false || result.dryRun !== false || result.results.length !== 1) {
        throw new Error("未确认草稿状态。");
      }
      const value = checkScope(result.results[0], url);
      patch({ exposure: { value }, hidden: new Set(value.draftExcluded), save: { saved: true } });
    } catch (error) {
      if (!signal.aborted) fail(error, "save");
    }
  }

  return { ...current, fields, accepted, dirty, read, probe, persist, edit,
    setFilter: (value: Session["filter"]) => patch({ filter: value }) };
}

export type FieldPruning = ReturnType<typeof useFieldPruning>;
