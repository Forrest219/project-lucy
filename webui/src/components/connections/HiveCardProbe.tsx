import { useState } from "react";
import { apiPost, userFacingApiErrorMessage } from "../../lib/apiClient";
import { Button, StatusPill } from "../ui";

type ProbeState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "ok"; serverVersion: string }
  | { kind: "failed"; message: string };

/** On-demand HiveServer2 connectivity test for the connection card; never probes on page load. */
export function HiveCardProbe({ id }: { id: string }) {
  const [state, setState] = useState<ProbeState>({ kind: "idle" });

  async function run() {
    setState({ kind: "pending" });
    try {
      const result = await apiPost<{ serverVersion: string }>(`/api/admin/hive/connections/${encodeURIComponent(id)}/test`, {});
      setState({ kind: "ok", serverVersion: result.serverVersion });
    } catch (cause) {
      setState({ kind: "failed", message: userFacingApiErrorMessage(cause) });
    }
  }

  return (
    <>
      <Button variant="secondary" disabled={state.kind === "pending"} onClick={() => void run()}>连通测试</Button>
      {state.kind === "pending" ? <span role="status">正在连通测试…</span> : null}
      {state.kind === "ok" ? (
        <StatusPill tone="success" data-testid={`hive-probe-${id}`}>
          连接正常 · <span className="notranslate" translate="no">HiveServer2 {state.serverVersion}</span>
        </StatusPill>
      ) : null}
      {state.kind === "failed" ? (
        <StatusPill tone="danger" data-testid={`hive-probe-${id}`}>{state.message}</StatusPill>
      ) : null}
    </>
  );
}
