import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "../../lib/apiClient";
import { validateConnectionId } from "../../lib/connectionId";
import { queryKeys } from "../../lib/queryKeys";
import { DiffViewer } from "../DiffViewer";
import { Button, SideDrawer, requestConfirm } from "../ui";

const PATH = "/api/admin/hive/connections";
type Auth = "none" | "nosasl" | "ldap";
type Saved = {
  id: string;
  host: string;
  port: number;
  defaultDatabase?: string;
  allowedDatabases: string[];
  enabledTables: string[];
  transport: "tcp" | "http";
  httpPath?: string;
  auth: { kind: string; username?: string };
};
type Table = {
  physicalTable: string;
  partitionStatus: "partitioned" | "unpartitioned" | "unknown";
  partitionKeys: Array<{ name: string }>;
};

export function HiveConnectionDrawer({ id, existingIds = [], onClose, onBack }: {
  id?: string;
  existingIds?: string[];
  onClose: () => void;
  onBack?: () => void;
}) {
  const saved = useQuery({
    queryKey: ["hive-connection", id],
    queryFn: () => apiGet<{ hive: Saved[] }>(PATH),
    enabled: Boolean(id)
  });
  const configuration = saved.data?.hive.find((entry) => entry.id === id);
  const [busy, setBusy] = useState(false);
  return (
    <SideDrawer open onClose={onClose} closeDisabled={busy} title={id ? "编辑 Hive 连接" : "新建 Hive 连接"} data-testid="hive-connection-drawer">
      {!id || configuration
        ? <HiveConnectionForm key={id ?? "new"} saved={configuration} existingIds={existingIds} onClose={onClose} onBack={onBack} onBusyChange={setBusy} />
        : <p role={saved.isError ? "alert" : "status"}>{saved.isError ? "无法读取 Hive 连接配置" : saved.data ? "Hive 连接不存在" : "正在读取连接配置"}</p>}
    </SideDrawer>
  );
}

function HiveConnectionForm({ saved, existingIds, onClose, onBack, onBusyChange }: {
  saved?: Saved;
  existingIds: string[];
  onClose: () => void;
  onBack?: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const client = useQueryClient();
  const [id, setId] = useState(saved?.id ?? "");
  const [host, setHost] = useState(saved?.host ?? "");
  const [port, setPort] = useState(String(saved?.port ?? 10000));
  const [database, setDatabase] = useState(saved?.defaultDatabase ?? "");
  const supportedAuth = !saved || ["none", "nosasl", "ldap"].includes(saved.auth.kind);
  const [auth, setAuth] = useState<Auth>(supportedAuth && saved ? saved.auth.kind as Auth : "none");
  const [username, setUsername] = useState(saved?.auth.username ?? "");
  const [credential, setCredential] = useState("");
  const [diff, setDiff] = useState<string | null>(null);
  const [message, setMessage] = useState<ReactNode>("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const busy = pending !== "";
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  const [tables, setTables] = useState<Table[] | null>(null);
  const [enabled, setEnabled] = useState<string[]>(saved?.enabledTables ?? []);
  const route = `${PATH}/${encodeURIComponent(id)}`;

  const issue = validateConnectionId(id, saved ? [] : existingIds);
  const reachable = !issue && host.trim() && /^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535;
  const canSave = Boolean(reachable && /^[A-Za-z_][A-Za-z0-9_]*$/.test(database.trim())
    && (auth !== "ldap" || (username.trim() && (credential || saved?.auth.kind === "ldap"))));
  const connection = {
    id: id.trim(), host: host.trim(), port: Number(port), default_database: database.trim(),
    transport: saved?.transport ?? "tcp",
    ...(saved?.httpPath ? { http_path: saved.httpPath } : {}),
    allowed_databases: [...new Set([...(saved?.allowedDatabases ?? []), database.trim()])],
    enabled_tables: saved?.enabledTables ?? [],
    auth: auth === "ldap"
      ? { kind: auth, username: username.trim(), password_ref: `secret://hive/${id.trim()}/password` }
      : { kind: auth }
  };

  function change(action: () => void) {
    setDiff(null);
    setMessage("");
    setError("");
    action();
  }

  async function run(label: string, action: () => Promise<void>) {
    if (busy) return;
    setPending(label);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
    } finally {
      setPending("");
    }
  }

  // The write is already acknowledged by the API. Refetching the list also re-probes unrelated
  // connections, so the drawer must not wait for it before reporting the result.
  function refresh() {
    const options = { throwOnError: true };
    void Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.project }, options),
      client.invalidateQueries({ queryKey: queryKeys.connections }, options),
      client.invalidateQueries({ queryKey: queryKeys.sources }, options),
      client.invalidateQueries({ queryKey: ["hive-connection"] }, options)
    ]).catch(() => {
      toast.error("变更已保存，刷新连接列表失败", {
        action: { label: "重试刷新", onClick: refresh }
      });
    });
  }

  return (
    <div className="grid gap-4">
      <p className="notranslate" translate="no">HiveServer2 · 预期只读</p>
      {!supportedAuth ? <p role="alert">此连接使用专网认证，修改认证前请核对实例配置。</p> : null}
      <fieldset className="grid gap-3" disabled={busy}>
        <label>连接 ID<input className="pl-input" value={id} disabled={Boolean(saved)} onChange={(event) => change(() => setId(event.target.value))} /></label>
        <label>主机<input className="pl-input" value={host} onChange={(event) => change(() => setHost(event.target.value))} /></label>
        <label>端口<input className="pl-input" inputMode="numeric" value={port} onChange={(event) => change(() => setPort(event.target.value))} /></label>
        <label>数据库<input className="pl-input" value={database} onChange={(event) => change(() => setDatabase(event.target.value))} /></label>
        <label>认证方式
          <select className="pl-input notranslate" translate="no" value={auth} onChange={(event) => change(() => {
            setAuth(event.target.value as Auth);
            setCredential("");
          })}>
            <option value="none">NONE</option><option value="nosasl">NOSASL</option><option value="ldap">LDAP</option>
          </select>
        </label>
        <p className="text-sm text-muted-foreground">
          Kerberos、Knox 等企业专网认证属于 <span className="notranslate" translate="no">HIV25</span> 阶段，当前不支持。
        </p>
        {auth === "ldap" && <>
          <label>用户名<input className="pl-input" value={username} onChange={(event) => change(() => setUsername(event.target.value))} /></label>
          <label>密码<input className="pl-input" type="password" autoComplete="new-password" value={credential} onChange={(event) => change(() => setCredential(event.target.value))} /></label>
        </>}
      </fieldset>
      {error ? <p role="alert">{error}</p> : null}
      {pending ? <p role="status">{pending}</p> : message ? <p role="status">{message}</p> : null}
      {diff !== null ? <DiffViewer diff={diff} /> : null}
      <div className="flex flex-wrap gap-2">
        {onBack ? <Button variant="secondary" onClick={onBack} disabled={busy}>更换数据库类型</Button> : null}
        <Button variant="secondary" disabled={!canSave || busy} onClick={() => void run("正在连通测试…", async () => {
          const result = saved?.auth.kind === "ldap" && auth === "ldap" && !credential
            ? await apiPost<{ serverVersion: string }>(`${route}/test`, {})
            : await apiPost<{ serverVersion: string }>(`${PATH}/probe`, { connection, ...(credential ? { credential } : {}) });
          setMessage(<>连接测试通过 · <span className="notranslate" translate="no">HiveServer2 {result.serverVersion}</span></>);
        })}>连通测试</Button>
        {diff === null
          ? <Button disabled={!canSave || busy || !supportedAuth} onClick={() => void run("正在生成预览…", async () => {
            const result = await apiPost<{ diff: string }>(PATH, { connection, dryRun: true });
            setDiff(result.diff);
          })}>预览</Button>
          : <Button disabled={!canSave || busy} onClick={() => void run("正在连通测试并保存…", async () => {
            await apiPost(PATH, { connection, dryRun: false, ...(credential ? { credential } : {}) });
            toast.success(saved ? "连接修改已保存" : "连接已创建");
            refresh();
            onClose();
          })}>{saved ? "保存修改" : "确认创建"}</Button>}
      </div>
      {saved ? <section className="grid gap-3" aria-label="Hive 表清单">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => void run("正在同步分区画像…", async () => {
            const result = await apiPost<{ tables: Table[] }>(`${route}/sync-metadata`, { database: saved.defaultDatabase });
            setTables(result.tables);
            refresh();
            setMessage("分区画像已更新");
          })}>同步分区画像</Button>
          <Button variant="secondary" disabled={busy} onClick={() => void (async () => {
            if (!await requestConfirm({ title: "删除 Hive 连接", description: <span className="notranslate" translate="no">{saved.id}</span>, confirmLabel: "删除连接", tone: "danger" })) return;
            await run("正在删除连接…", async () => {
              await apiDelete(route);
              toast.success("连接已删除");
              refresh();
              onClose();
            });
          })()}>删除连接</Button>
        </div>
        {tables?.length === 0 ? <p role="status">库内未发现用户表</p> : null}
        {tables?.length ? <>
          <ul className="grid gap-2">{tables.map((table) => <li key={table.physicalTable}>
            <label className="flex flex-wrap gap-2">
              <input type="checkbox" checked={enabled.includes(table.physicalTable)}
                disabled={busy || table.partitionStatus === "unknown"}
                onChange={(event) => setEnabled(event.target.checked
                  ? [...enabled, table.physicalTable] : enabled.filter((value) => value !== table.physicalTable))} />
              <span className="notranslate" translate="no">{table.physicalTable} · {table.partitionStatus}
                {table.partitionKeys.length ? ` · ${table.partitionKeys.map(({ name }) => name).join(", ")}` : ""}</span>
              {table.partitionStatus === "unknown"
                ? <span>分区画像不可判定，不能启用，问数会被拒绝</span>
                : null}
            </label>
          </li>)}</ul>
          <div><Button variant="secondary" disabled={busy} onClick={() => void run("正在保存启用表范围…", async () => {
            await apiPut(`/api/connections/${encodeURIComponent(saved.id)}/enabled-tables`, { enabledTables: enabled, dryRun: false });
            refresh();
            setMessage("启用表范围已保存");
          })}>保存启用表范围</Button></div>
        </> : null}
      </section> : null}
    </div>
  );
}
