# Lucy Docker Demo (POC)

Self-contained POC stack: **independent database**, **YAML context**, **eval suite**, and **smoke gates** — not part of the default `docker-compose.yml` customer path.

See `docs/specs/lucy-poc-demo-isolation-spec.md` for the full boundary between customer default and POC demo.

## Contents

| Path | Purpose |
|---|---|
| `deploy/compose/docker-compose.demo.yml` | Runs Lucy plus demo MySQL |
| `examples/docker-demo/mysql/01-init.sql` | Seeds Superstore-style demo data |
| `examples/docker-demo/mysql/_baseline.json` | Numeric gold for smoke / demo eval |
| `examples/docker-demo/project-template/ktx.yaml` | Demo KTX project (`demo-mysql` → `demo-db`) |
| `examples/docker-demo/project-template/semantic-layer/` | Demo-only semantic layer |
| `examples/docker-demo/project-template/wiki/` | Demo-only wiki |
| `examples/docker-demo/project-template/evals/` | Demo-only eval (`demo_superstore`, aligned to `_baseline.json`) |
| `examples/docker-demo/project-template/webui/config/access.yaml` | Demo ACL / agent token |

**Do not** mount repo-root `evals/superstore/` here — that suite is calibrated for Aliyun 10,194-row snapshots.

## Run

From the repository root:

```bash
npm run smoke:p0:demo
```

The smoke test validates:

- Demo MySQL health.
- Lucy WebUI `/api/health`.
- Bundled KTX version.
- `ktx connection test`.
- `ktx admin reindex --force`.
- `ktx sl validate`.
- `ktx sl query --execute`.
- Lucy MCP Proxy bearer-token path with `sl_read_source` and `sl_query`.

## Ports

| Service | Default Host Port | Override |
|---|---:|---|
| Lucy WebUI/API | `55176` | `LUCY_DEMO_WEBUI_HOST_PORT` |
| Lucy MCP Proxy | `57881` | `LUCY_DEMO_PROXY_HOST_PORT` |
| Demo MySQL | `53306` | `LUCY_DEMO_MYSQL_HOST_PORT` |

### Listen / Publish / Advertise

| 层 | Demo 默认 | 说明 |
|---|---|---|
| Listen | 容器内 `7879` (`LUCY_PROXY_PORT`) | Proxy 绑定；勿写给 Agent |
| Publish | 宿主 `57881→7879` | `LUCY_DEMO_PROXY_HOST_PORT` |
| Advertise | `http://127.0.0.1:57881/mcp` (`LUCY_PUBLIC_MCP_URL`) | WebUI `/overview` 与 Agent 复制的唯一 URL |

`deploy/compose/docker-compose.demo.yml` 默认注入的 `LUCY_PUBLIC_MCP_URL` 与宿主 `57881` 对齐。若改 `LUCY_DEMO_PROXY_HOST_PORT`，必须同时设置 `LUCY_PUBLIC_MCP_URL=http://127.0.0.1:<新端口>/mcp`（或你的反代 URL）。`npm run smoke:p0:demo` 会断言 `GET /api/project.mcpEndpoint` 与宿主 proxy 端口一致。

## Template Root

`LUCY_TEMPLATE_ROOT` points Lucy at the demo project template baked into the
Docker image. It is a **demo-only** bootstrap setting. Customers editing their own
compose file should remove this variable; Lucy will fall back to the on-disk
`/data/lucy` project root after the first initialization.

## Eval

POC eval lives under `project-template/evals/demo_superstore/`. Compose bind-mounts
`../../examples/docker-demo/project-template/evals` → `/data/lucy/evals` (read-only).

Regenerate data baseline after changing seed/rows:

```bash
node examples/docker-demo/scripts/gen-demo-data.mjs
# then update demo_superstore-eval-cases.yaml gold to match _baseline.json
```

## KTX Candidate Version

To test a candidate bundled KTX version:

```bash
KTX_VERSION=<version> LUCY_EXPECTED_KTX_VERSION=<version> npm run smoke:p0:demo
```

For the full upgrade compatibility gate:

```bash
npm run compat:ktx-upgrade -- --candidate <version>
```

## Config Assistant Role `lucy_config` (REQ-0161)

The demo seeds a formal Role `lucy_config` and an Agent `demo_config` for pure-MCP
configuration writes (enable tables, remove a Schema, import semantics, restore a
historical version). Problem-answering Agents keep their own tokens; this Role is
separate from them.

### What the Role grants

| Tool | Asset kind | Operations |
|---|---|---|
| `lucy_ops_connection_tables` | `governance` | set enabled-table scope, remove a Schema (`removeSchema`) |
| `lucy_ops_source_import` | `semantic` | import table semantics, restore a recorded version (`action: restore`) |

The seeded grant binds the exact connection `demo-mysql`. Nothing else is granted:
no data-plane `tools`, data connections, or `*` wildcard. Data-plane Agents do not see either tool.

### First credential (per instance)

1. The seeded Agent `demo_config` starts with `tokens: []`. No credential ships in the repository.
2. Sign in to the WebUI as the owner, open the existing Token management entry for
   `demo_config`, and issue a credential. Choose an expiry from the allowed values
   (`30d`, `90d`, `180d`, `365d`).
3. The plaintext is shown once at issue time. Store it on the operator's machine with
   owner-only permissions (for example `chmod 600`) and wire it into the MCP client from there.
   Do not commit it, paste it into logs, or put it in shared notes.
4. A credential issued on one demo volume is rejected by any other volume (`401`).
   Each fresh volume needs its own issue.

Host-side mounts are unchanged: the only secret the compose file mounts is the
one-time WebUI bootstrap token (`deploy/compose/secrets/webui-bootstrap-token` →
`/run/secrets/webui_bootstrap_token`), which is used once to create the first owner.

### Connection matching

- Every `allow.ops` grant must list at least one connection ID, one exact ID per entry.
- `*`, an empty list, and unknown IDs are refused at preview and at commit. Nothing is written.
- Find valid IDs in the connection overview. For this demo the only valid ID is `demo-mysql`.

### Using the two tools over pure MCP

Both tools use preview, then commit. Send `dry_run: true` (or the preview call) to get
`plan_id` and `confirm_digest`. Then send the commit with the same targets, those two
values, and an `idempotency_key`. A retry of the same logical operation reuses that key.

- `lucy_ops_connection_tables` takes `targets: [{ connectionId, enabledTables?, removeSchema? }]`.
  The batch is all-or-nothing.
- `lucy_ops_source_import` takes `targets: [{ connectionId, schema, table, yaml? | action?, versionId? }]`.
  Targets that touch the same asset form one atomic group.

Successful commits report `operation_state: succeeded` per target. Do not treat a
bare HTTP 200 as success on its own.

### Range rejections and what to do

| Response | Meaning | Action |
|---|---|---|
| `ops_not_granted:<tool>` (`isError=true`) | The Agent has no grant for that tool | Owner must grant the tool on this Role; the operator cannot self-serve |
| `ops_grant_unmatched` with `connection_out_of_scope` | The target connection is not in the Agent's grant | Retry with a granted connection, or ask the owner to add the exact connection ID and preview again |
| `ops_grant_unmatched` with `kind_not_covered` or `connection_scope_absent` | The grant does not cover that asset kind or connection | Same as above; re-preview after the owner fixes the Role |

A rejected call makes no business change and writes no success audit entry.

### Recovery paths

- **Re-enable tables that were disabled:** run `lucy_ops_connection_tables` again with the
  original `enabledTables`. This goes through the same authorised config MCP.
- **Restore a removed Schema:** the owner adds the Schema back through the existing WebUI
  management entry, then the operator restores the previously enabled tables with the
  config MCP. The original problem-answering Agent and Token keep working without any WebUI account.
- **Roll back semantics:** run `lucy_ops_source_import` with `action: restore` and the
  recorded `versionId`.

### Same ID, formal Role versus reference template

`lucy_config` exists in two forms. The formal Role is the seeded one in
`access.yaml`. The reference template is the built-in definition with the same ID. Both carry
the same two grants. While the formal Role exists, copying from `lucy_config` uses it as the
source. After the formal Role is deleted (possible only when no Agent references it), the
same ID resolves to the reference template. The copy form still requires at least one exact
connection ID before it saves.
