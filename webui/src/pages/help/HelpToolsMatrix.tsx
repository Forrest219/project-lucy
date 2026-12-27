import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApiDownloadLink } from "../../components/ApiDownloadLink";
import { Button } from "../../components/ui";
import { copyTextWithToast } from "../../lib/clipboard";
import { buildCodexMcpToml, buildMcpConfig, MCP_TOKEN_PLACEHOLDER } from "../../lib/mcpEndpoint";
import { buildClientConfigs } from "../../lib/setupAssistant";
import { helpHref } from "../../lib/helpNavigation";
import type { HelpNavResponse } from "../../lib/types";

const integrationGuide = "/api/help/guide/integration-mcp-python-java.html";
const endpoint = "<LUCY_PUBLIC_MCP_URL>";
const environment = `export LUCY_MCP_URL='${endpoint}'
export LUCY_MCP_TOKEN='${MCP_TOKEN_PLACEHOLDER}'`;
export const configurations = [
  ["Claude Code", "将 HTTP 配置合并到客户端的 MCP 配置文件。", buildMcpConfig(endpoint)],
  ["Codex", "在 ~/.codex/config.toml 中添加以下服务。", buildCodexMcpToml(endpoint)],
  ["Cursor", "在 MCP 设置中添加以下 JSON。", buildClientConfigs(endpoint).cursor.snippet],
  ["Hermes / 通用 HTTP", "通用请求配置示例，请按所用客户端的字段约定调整。", JSON.stringify({ mcpServers: { lucy: { url: endpoint, headers: { Authorization: `Bearer ${MCP_TOKEN_PLACEHOLDER}` } } } }, null, 2)],
  ["Python", "使用 Python 3 标准库。先在终端设置环境变量。", environment],
  ["Java", "需要 Java 11+ 和 Gson。先在终端设置环境变量。", environment]
] as const;

// Do not embed credentials in the page or put them on the command line.
// Handle both JSON and the event-stream responses of Streamable HTTP.
export const discoveryExample = `python3 - <<'PY'
import json, os, urllib.request

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

client = urllib.request.build_opener(NoRedirect)
headers = {"Accept": "application/json, text/event-stream",
           "Content-Type": "application/json"}

def send(method, params, number=None):
    body = dict(jsonrpc="2.0", method=method, params=params)
    if number is not None:
        body["id"] = number
    req = urllib.request.Request(os.environ["LUCY_MCP_URL"],
                                 json.dumps(body).encode(), headers)
    req.add_unredirected_header("Authorization", "Bearer " + os.environ["LUCY_MCP_TOKEN"])
    with client.open(req, timeout=15) as response:
        session = response.headers.get("Mcp-Session-Id")
        if session:
            headers["Mcp-Session-Id"] = session
        if number is None:
            return
        if response.headers.get_content_type() == "text/event-stream":
            for line in response:
                if line.startswith(b"data:"):
                    obj = json.loads(line[5:])
                    if obj.get("id") == number:
                        break
            else:
                raise RuntimeError("No response")
        else:
            obj = json.load(response)
        if "error" in obj:
            raise RuntimeError(obj["error"]["code"])
        return obj["result"]

hello = send("initialize", {"protocolVersion": "2025-03-26",
             "capabilities": {}, "clientInfo": {"name": "docs-check", "version": "1"}}, 1)
headers["MCP-Protocol-Version"] = hello["protocolVersion"]
send("notifications/initialized", {})
print([t["name"] for t in send("tools/list", {}, 2)["tools"]])
PY`;

function Example({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return <div className="pl-docs-example">
    <div className="flex items-center justify-between"><strong>{label}</strong>
      <Button size="sm" onClick={async () => {
        setState(await copyTextWithToast(text) ? "copied" : "failed");
      }}>{state === "copied" ? "已复制" : `复制${label}`}</Button>
    </div>
    {state === "failed" && <p role="alert">复制未完成，请手动选择下面的内容。</p>}
    <pre tabIndex={0} translate="no" className="notranslate"><code>{text}</code></pre>
  </div>;
}

export function HelpToolsMatrix({ nav }: { nav: HelpNavResponse }) {
  const [selected, setSelected] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [client, hint, text] = configurations[selected];
  const selectClient = (index: number) => {
    setSelected(index);
    tabRefs.current[index]?.focus();
  };
  return <section className="pl-docs-tools">
    <h2>客户端接入</h2>
    <div className="pl-docs-tabs-bar">
      <span id="tools-client-label" className="pl-docs-tabs-label">选择客户端</span>
      <div role="tablist" aria-labelledby="tools-client-label" className="pl-docs-tabs notranslate" translate="no">
        {configurations.map(([name], index) => {
          const isSelected = selected === index;
          return (
            <button
              key={name}
              ref={el => { tabRefs.current[index] = el; }}
              type="button"
              role="tab"
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              className="pl-docs-tab"
              onClick={() => setSelected(index)}
              onKeyDown={event => {
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  selectClient((index + 1) % configurations.length);
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  selectClient((index - 1 + configurations.length) % configurations.length);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  selectClient(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  selectClient(configurations.length - 1);
                }
              }}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
    <h3>1. 准备地址和令牌</h3>
    <p translate="no" className="notranslate">向管理员获取公开 MCP 地址和为你签发的 Agent 令牌。在本地替换占位符，妥善保管令牌。不要将真实令牌粘贴到搜索框。</p>
    <h3>2. 配置 <span className="notranslate" translate="no">{client}</span></h3>
    <p translate="no" className="notranslate">{hint}</p>
    <Example key={selected} label="配置模板" text={text} />
    {selected >= 4 && <div className="pl-docs-links">
      {client === "Python"
        ? <ApiDownloadLink sourceFile href="/api/help/guide/lucy_mcp_client.py" fallbackFilename="lucy_mcp_client.py">下载 Python 源码</ApiDownloadLink>
        : <ApiDownloadLink sourceFile href="/api/help/guide/LucyMcpClient.java" fallbackFilename="LucyMcpClient.java">下载 Java 源码</ApiDownloadLink>}
      <a target="_blank" rel="noopener noreferrer" href={integrationGuide}>指南与用例文件 integration-mcp-cases.json ↗</a>
      <p>完整示例会执行实际查询。仅检查连接时使用下面的自检。</p>
    </div>}
    <h3>3. 检查连接</h3>
    <p>在本机设置 <code translate="no" className="notranslate">LUCY_MCP_URL</code> 和 <code translate="no" className="notranslate">LUCY_MCP_TOKEN</code>，用 Python 3 运行。预期返回当前身份可见的工具名，不执行问数。示例未覆盖所有客户端版本。</p>
    <Example label="自检命令" text={discoveryExample} />
    <h3>4. 排查问题</h3>
    <div className="pl-docs-links">
      {[["mcp-401", "返回 401"], ["json-rpc-access-denied-decision-reason", "权限拒绝"], ["ktx-upstream-unavailable", "上游不可用"]].map(([id, title]) => {
        const href = helpHref(nav, id);
        return href && <Link key={id} to={href}>{title}</Link>;
      })}
      <Link to="/help/mcp-integration">阅读接入指南</Link>
    </div>
  </section>;
}
