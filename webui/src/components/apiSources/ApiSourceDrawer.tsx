import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, ConfirmDialog, DataGrid, SideDrawer, StatusPill, type OverlayReturnFocusTarget } from "../ui";
import { ApiError } from "../../lib/apiClient";
import {
  semanticGrantIssue, sourceApi, sourceFailure, type ApiContract, type ApiInput, type ApiSource, type ImportedOperation,
  type SourceAction, type SourcePreview, type SourceReceipt, type SourceValidation
} from "../../lib/apiSources";
import { ApiContractForm, initialContract } from "./ApiContractForm";

const actions = { publish: "发布", rollback: "回退", disable: "停用", delete: "删除" };
const sources = { user: "用户提供", policy: "策略范围", page: "内部分页", constant: "固定常量" };
const outcomes = {
  pending: "运行待确认，请按操作号查询进度。",
  active: "运行已生效，待授权。请在授权角色中选择业务范围。",
  disabled: "已停用。当前操作不再接受查询。",
  aborted: "提交已中止。请刷新并重新核验。",
  deleted: "已删除。重新创建同名操作必须另行授权。",
};

function Disclosure({ label, items }: { label: string; items: string[] }) {
  return <details open={items.length <= 4} className="rounded-md bg-bg-muted p-3 text-xs">
    <summary className="cursor-pointer font-medium">{label}（{items.length}）{items.length > 4 && " · 展开全部"}</summary>
    <ul className="mt-2 grid gap-1 break-all">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
  </details>;
}

function OperationSummary({ contract: c }: { contract: ApiContract }) {
  return (
    <div className="grid gap-3" data-testid="api-operation-summary">
      <dl className="grid grid-cols-2 gap-3 break-words rounded-md border border-border-default p-3 text-sm">
        {[
          ["批准目标", c.target_id], ["只读操作", c.connection_id + "." + c.source],
          ["固定路径", `${c.method} ${c.path}`], ["接口版本", c.version],
          ["只读依据", c.read_only_evidence], ["负责人 / 复核人", c.owner + " / " + c.reviewer],
          ["业务粒度", c.grain + " · " + c.keys.join("、")], ["可用模式", semanticGrantIssue(c) ? "固定操作" : "固定操作、语义问数"],
          ["数据截止时间", c.response.data_as_of ?? "上游未声明"], ["隔离证明指针", c.trial.proof_pointer],
        ].map(([key, value]) => <div key={key}><dt className="text-xs text-fg-muted">{key}</dt><dd>{value}</dd></div>)}
      </dl>
      <Disclosure label="参数与来源" items={c.parameters.map((p) => `${p.name} · ${sources[p.source]} · ${p.in} · ${p.type}`)} />
      <Disclosure label="结果字段" items={c.fields.map((f) => `${f.name} · ${f.label} · ${f.type} ${f.unit ?? ""}${f.internal ? " · 仅内部校验" : ""}`)} />
    </div>
  );
}

function ImportCandidates({ operations, onPick }: { operations: ImportedOperation[]; onPick: (op: ImportedOperation) => void }) {
  const skipped = operations.filter((op) => op.disabled).length;
  return <div className="grid gap-2">
    <p role="status">识别 {operations.length} 个操作，{skipped} 个不可导入。每次选择一个，再补齐只读依据和映射。</p>
    <DataGrid rows={operations} aria-label="导入候选" columns={[
      { id: "source", header: "操作", render: (op) => <span className="break-all">{op.method} {op.path || "无效路径"}<br />{op.source || "待填写操作名"}</span> },
      { id: "action", header: "导入状态", render: (op) => op.disabled
        ? <span className="text-warning-strong">缺少只读声明或请求、响应结构不受支持</span>
        : <Button size="sm" onClick={() => onPick(op)}>选择此操作</Button> }
    ]} />
  </div>;
}

type Phase = "choose" | "edit" | "verify" | "preview" | "receipt";
type DrawerProps = {
  asset?: ApiSource;
  targets: string[];
  onClose: () => void;
  onRefresh: () => Promise<boolean>;
  onDatabase?: () => void;
  returnFocusTo?: OverlayReturnFocusTarget;
};

export function ApiSourceDrawer({ asset: initial, targets, onClose, onRefresh, onDatabase, returnFocusTo }: DrawerProps) {
  const [phase, setPhase] = useState<Phase>(initial?.pending_operation_id ? "receipt" : initial ? "verify" : "choose");
  const [operations, setOperations] = useState<ImportedOperation[]>([]);
  const [asset, setAsset] = useState(initial);
  const [input, setInput] = useState<ApiInput>(() => initial?.draft ?? initialContract());
  const [dirty, setDirty] = useState(false);
  const [action, setAction] = useState<SourceAction>("publish");
  const [proof, setProof] = useState<SourceValidation>();
  const [preview, setPreview] = useState<SourcePreview>();
  const [receipt, setReceipt] = useState<SourceReceipt | undefined>(() => initial?.pending_operation_id
    ? { status: "pending", operation_id: initial.pending_operation_id, asset_id: initial.asset_id } : undefined);
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState("");
  const [conflict, setConflict] = useState(false);
  const [confirm, setConfirm] = useState<"discard" | "commit" | "refresh">();
  const [staleList, setStaleList] = useState(false);
  const [now, setNow] = useState(Date.now);
  const lock = useRef(false);
  const failureRef = useRef<HTMLParagraphElement>(null);
  const headerRef = useRef<HTMLHeadingElement>(null);
  const danger = action === "disable" || action === "delete";
  const contract = action === "rollback" ? asset?.previous : action === "disable" ? asset?.active?.contract ?? asset?.draft : asset?.draft;
  const proofOk = Boolean(proof?.expires_at && proof.expires_at > now);
  const expired = !preview || preview.expires_at <= now || (!danger && !proofOk);
  const resumable = receipt?.status === "pending" && !receipt.revision && receipt.preview_id;
  const verb = actions[action];

  useEffect(() => {
    if (!proof?.expires_at && !preview) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [proof, preview]);
  useEffect(() => { if (failure) failureRef.current?.focus(); }, [failure]);
  useEffect(() => { headerRef.current?.focus(); }, [phase]);

  async function run(label: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    setFailure("");
    setConflict(false);
    try { await task(); }
    catch (error) {
      setConflict(error instanceof ApiError && error.httpStatus === 409);
      setFailure(sourceFailure(error));
    } finally {
      lock.current = false;
      setBusy("");
      setNow(Date.now());
    }
  }

  function select(next: SourceAction) {
    setAction(next);
    setProof(undefined);
    setPreview(undefined);
    setFailure("");
    setConflict(false);
  }

  function edit(next: ApiInput, modified = false) {
    setInput(next);
    setDirty(modified);
    select("publish");
    setPhase("edit");
  }

  function inspect(current: ApiSource) {
    setAsset(current);
    setDirty(false);
    select("publish");
    setReceipt(current.pending_operation_id ? {
      operation_id: current.pending_operation_id, asset_id: current.asset_id, status: "pending"
    } : undefined);
    setPhase(current.pending_operation_id ? "receipt" : "verify");
  }

  async function refreshList() {
    setStaleList(!(await onRefresh()));
  }

  function refresh() {
    if (!asset) return;
    void run("正在刷新", async () => {
      inspect(await sourceApi.read(asset));
      await refreshList();
    });
  }

  function importFile(file: File) {
    if (file.size > 1024 * 1024) { setFailure("文件过大。请拆分到 1 MiB 以内再导入。"); return; }
    setOperations([]);
    void run("正在解析文件", async () => {
      const result = await sourceApi.importFile(await file.text());
      setOperations(result.operations);
      if (!result.operations.length) setFailure("文件中没有可导入的只读操作。请更换文件。");
    });
  }

  function save() {
    void run("正在保存草稿", async () => {
      const result = await sourceApi.save(input, asset);
      inspect(result);
      await refreshList();
    });
  }

  function verify(mode: "offline" | "trial") {
    if (!asset || danger) return;
    setProof(undefined);
    void run(mode === "offline" ? "正在离线校验" : "正在隔离试查", async () => {
      const result = await sourceApi.validate(asset, mode, action);
      setProof(result);
    });
  }

  function previewChange() {
    if (!asset) return;
    void run("正在计算影响", async () => {
      const result = await sourceApi.preview(asset, action);
      setPreview(result);
      setPhase("preview");
    });
  }

  function commit() {
    if (!asset || !preview || expired) return;
    void run("正在提交", async () => {
      const result = await sourceApi.commit(asset, preview.preview_id);
      setReceipt(result);
      setPhase("receipt");
      setPreview(undefined);
      setProof(undefined);
      await refreshList();
    });
  }

  function checkStatus() {
    if (!receipt || !asset) return;
    void run("正在核对进度", async () => {
      const status = await sourceApi.status(receipt.operation_id);
      if (status.asset_id !== asset.asset_id || status.operation_id !== receipt.operation_id) {
        setFailure("操作回执不匹配。请关闭后刷新列表。");
        return;
      }
      setReceipt(status);
      await refreshList();
    });
  }

  function resume() {
    if (!asset || !receipt || !resumable) return;
    void run("正在继续原提交", async () => {
      try {
        const result = await sourceApi.commit(asset, resumable);
        if (result.asset_id !== asset.asset_id || result.operation_id !== receipt.operation_id) {
          setFailure("操作回执不匹配。请关闭后刷新列表。");
          return;
        }
        setReceipt(result);
        await refreshList();
      } catch (error) {
        if (!(error instanceof ApiError && error.httpStatus === 409)) throw error;
        // Pending operations created by an older client used a random key.
        setReceipt({ ...receipt, preview_id: undefined });
        setFailure("无法继续原提交。请按原操作号核对进度，待操作过期中止后重新核验并预览。");
      }
    });
  }

  function close() {
    if (dirty) setConfirm("discard");
    else onClose();
  }

  const headings = { choose: "选择接入方式", edit: "配置只读操作", verify: "核验只读操作", preview: verb + "预览", receipt: "操作回执" };
  const blocked = Boolean(busy);
  const primary = phase === "edit"
    ? <Button type="submit" form="api-operation-form" variant="primary" loading={blocked}>保存草稿</Button>
    : phase === "verify"
      ? danger || proofOk
        ? <Button variant="primary" loading={blocked} onClick={previewChange}>预览{verb}影响</Button>
        : <Button variant="primary" loading={blocked} onClick={() => verify("trial")}>隔离试查</Button>
      : phase === "preview"
        ? <Button variant={danger ? "danger" : "primary"} loading={blocked} disabled={expired}
            onClick={() => danger ? setConfirm("commit") : commit()}>{danger ? verb : "确认" + verb}</Button>
        : resumable
          ? <Button variant={receipt?.action === "disable" || receipt?.action === "delete" ? "danger" : "primary"}
              loading={blocked} onClick={resume}>继续原提交</Button>
          : receipt?.status === "pending"
            ? <Button variant="primary" loading={blocked} onClick={checkStatus}>查询进度</Button>
            : null;

  return <>
    <SideDrawer open size="lg" onClose={close} closeDisabled={blocked || Boolean(confirm)}
      returnFocusTo={returnFocusTo} data-testid="api-source-drawer"
      title={<span className="notranslate" translate="no">API 数据源</span>}
      description="配置已批准目标的只读操作。发布后需单独授予角色访问权限。"
      footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">
        {busy && <span role="status" className="mr-auto text-sm text-fg-muted">{busy}…</span>}
        {phase === "choose" && onDatabase && <Button disabled={blocked} onClick={onDatabase}>返回数据库配置</Button>}
        {phase === "verify" && asset && <>
          <Button disabled={blocked} onClick={() => edit(asset.draft)}>编辑草稿</Button>
          {!danger && <Button disabled={blocked} onClick={() => verify("offline")}>离线校验</Button>}
        </>}
        {phase === "preview" && <Button disabled={blocked} onClick={() => { select(action); setPhase("verify"); }}>返回核验</Button>}
        {receipt?.status === "aborted" && <Button disabled={blocked} onClick={refresh}>重新核验</Button>}
        {resumable && <Button disabled={blocked} onClick={checkStatus}>查询进度</Button>}
        <Button variant="ghost" disabled={blocked} onClick={close}>{phase === "receipt" ? "完成" : "取消"}</Button>
        {primary}
      </div>}>
      <div translate="no" className="notranslate grid min-w-0 gap-4 text-sm">
        <h2 className="text-base font-semibold" tabIndex={-1} ref={headerRef}>{headings[phase]}</h2>
        {failure && <div className="grid gap-2">
          <p role="alert" ref={failureRef} tabIndex={-1} className="text-danger-strong">{failure}</p>
          {conflict && asset && <Button disabled={blocked} onClick={() => dirty ? setConfirm("refresh") : refresh()}>刷新当前版本</Button>}
        </div>}
        {staleList && <div role="alert" className="flex items-center gap-2 text-warning-strong">
          展示待刷新，请核对操作回执。
          <Button disabled={blocked} onClick={() => void run("正在刷新", refreshList)}>刷新列表</Button>
        </div>}
        {phase === "choose" && <>
          <p>选择手工配置或导入文件。导入只读取操作及参数声明，不使用文件中的地址和密钥。</p>
          {!targets.length && <p role="alert" className="text-warning-strong">暂无批准目标。请联系运维完成配置后再刷新。</p>}
          <div className="grid grid-cols-2 gap-3">
            <Button disabled={blocked} onClick={() => edit(initialContract())}>手工配置</Button>
            <Button disabled={blocked} onClick={() => edit(initialContract(undefined, true))}>按日语义问数</Button>
          </div>
          <label className="grid gap-2 rounded-md border border-border-default p-4">
            导入 OpenAPI 文件
            <input type="file" disabled={blocked} accept=".json,.yaml,.yml" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) importFile(file);
            }} />
            <span className="text-xs text-fg-muted">支持 JSON、YAML，最大 1 MiB。请先移除密钥和外部引用。</span>
          </label>
          {operations.length > 0 && <ImportCandidates operations={operations} onPick={(op) => edit(initialContract(op), true)} />}
        </>}
        {phase === "edit" && <ApiContractForm value={input} targets={targets} existing={Boolean(asset)}
          onChange={(next) => { setDirty(true); setInput(next); }} onSave={save} busy={blocked} />}
        {phase === "verify" && asset && <>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill>草稿版本 {asset.version}</StatusPill>
            {asset.active ? <StatusPill tone="success">运行版本 {asset.active.revision}</StatusPill>
              : <StatusPill tone="warning">{asset.can_disable ? "运行受限" : "暂无生效版本"}</StatusPill>}
          </div>
          <label className="grid gap-1">变更方式
            <select className="pl-input" value={action} disabled={blocked} onChange={(e) => select(e.target.value as SourceAction)}>
              <option value="publish">发布当前草稿</option>
              {asset.previous && <option value="rollback">回退到上一版本</option>}
              {asset.active || asset.can_disable ? <option value="disable">停用</option> : <option value="delete">删除</option>}
            </select>
          </label>
          {danger ? <p className="text-warning-strong">请核对受影响角色。{verb}后旧授权无法恢复。</p>
            : <p role="status" className={proofOk ? "text-success-strong" : "text-fg-muted"}>
              {proof && <span>{proof.expires_at ? "隔离试查" : "离线校验"}通过，耗时 {proof.elapsed_ms} 毫秒。</span>}
              {proofOk && proof?.expires_at ? "证明有效至 " + new Date(proof.expires_at).toLocaleString()
                : proof?.expires_at ? "证明已过期，请重新试查。" : "缺少有效试查证明。仅在隔离范围请求测试数据，离线校验不会访问上游。"}
            </p>}
        </>}
        {phase === "preview" && preview && <>
          <p className="text-warning-strong">本次{verb}将使旧授权失效。重新授权前，相关角色无法调用此操作。</p>
          <Disclosure label="受影响角色" items={preview.affected_roles} />
          <Disclosure label="受影响主体" items={preview.affected_subjects} />
          {expired ? <p role="alert" className="text-danger-strong">预览或证明已过期。请返回核验后再预览。</p>
            : <p className="text-fg-muted">预览有效至 {new Date(preview.expires_at).toLocaleString()}。</p>}
        </>}
        {(phase === "verify" || phase === "preview") && contract && <>
          <OperationSummary contract={contract} />
          <p className="text-xs text-fg-muted">上游业务结果不落库。查询请求和参数仍按审计与隐私规则留痕。</p>
        </>}
        {phase === "receipt" && receipt && <>
          {resumable && asset && receipt.action && <p className="break-all font-medium">
            原变更 · {actions[receipt.action]} {asset.draft.connection_id}.{asset.draft.source}
          </p>}
          <p role="status">{resumable
            ? "原操作尚未提交生效。继续原提交会重新核对权限、版本和影响范围。"
            : outcomes[receipt.status]}</p>
          <p className="break-all">操作号 <code>{receipt.operation_id}</code></p>
          {receipt.revision && <p>操作版本 {receipt.revision}</p>}
          {receipt.status === "active" && <Link to="/admin/roles" className="justify-self-start underline">前往授权角色</Link>}
        </>}
      </div>
    </SideDrawer>
    <ConfirmDialog open={Boolean(confirm)} tone="danger" pending={blocked}
      title={confirm === "commit" ? "确认" + verb + "只读操作？" : "放弃未保存的更改？"}
      description={confirm === "commit" ? <span translate="no" className="notranslate">{contract?.connection_id}.{contract?.source} 的旧授权将失效。</span>
        : "未保存的内容将丢失。已保存的草稿不受影响。"}
      confirmLabel={confirm === "commit" ? "确认" + verb : confirm === "refresh" ? "放弃并刷新" : "放弃更改"}
      onOpenChange={(open) => { if (!open) setConfirm(undefined); }}
      onConfirm={() => {
        setConfirm(undefined);
        if (confirm === "commit") commit();
        else if (confirm === "refresh") refresh();
        else onClose();
      }} />
  </>;
}
