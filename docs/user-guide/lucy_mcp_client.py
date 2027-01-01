# lucy reference client
from decimal import Decimal
import json
import os
import sys
from pathlib import Path
import urllib.error
import urllib.request


class LucyMcpError(RuntimeError):
    def __init__(self, reason, retry_after_ms=None):
        super().__init__(reason)
        self.reason = reason
        self.retry_after_ms = retry_after_ms


def parse_response(response, request_id):
    if response.headers.get_content_type() == "text/event-stream":
        data = []
        for line in response:
            line = line.decode("utf-8").rstrip("\r\n")
            if line.startswith("data:"):
                data.append(line[5:].lstrip(" "))
            elif not line and data:
                message = json.loads("\n".join(data))
                if isinstance(message, dict) and message.get("id") == request_id:
                    return message
                data.clear()
        raise LucyMcpError("missing_rpc_response")
    return json.load(response)


def get_payload(result):
    structured = result.get("structuredContent")
    if isinstance(structured, dict):
        return structured
    texts = [item["text"] for item in result.get("content", [])
             if item.get("type") == "text" and isinstance(item.get("text"), str)]
    if len(texts) == 1:
        try:
            payload = json.loads(texts[0])
            if isinstance(payload, dict):
                return payload
        except ValueError:
            pass
    raise LucyMcpError("unexpected_tool_payload")


class LucyMcpClient:
    def __init__(self, url, token):
        self.url = url
        self.token = token
        self.session_id = None
        self.protocol_version = None
        self.next_id = 1

    def rpc(self, method, params=None, notification=False):
        body = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            body["params"] = params
        if not notification:
            body["id"] = self.next_id
            self.next_id += 1
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
            headers["MCP-Protocol-Version"] = self.protocol_version
        request = urllib.request.Request(self.url, data=json.dumps(body).encode(),
                                         headers=headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if notification:
                    if response.status != 202:
                        raise LucyMcpError(f"unexpected_notification_status_{response.status}")
                    return None, None
                session_id = response.headers.get("Mcp-Session-Id")
                message = parse_response(response, body["id"])
        except urllib.error.HTTPError as error:
            if error.code == 404 and self.session_id:
                raise LucyMcpError("upstream_session_required") from error
            raise LucyMcpError(f"http_{error.code}") from error
        except ValueError as error:
            raise LucyMcpError("invalid_rpc_response") from error

        if (not isinstance(message, dict) or message.get("jsonrpc") != "2.0"
                or message.get("id") != body["id"]):
            raise LucyMcpError("unexpected_rpc_response")
        error = message.get("error")
        result = message.get("result")
        if isinstance(error, dict) or (isinstance(result, dict) and result.get("isError") is True):
            error_envelope = error if isinstance(error, dict) else result
            data = error_envelope.get("data")
            data = data if isinstance(data, dict) else {}
            reason = data.get("reason") or ("rpc_error" if error is not None else "tool_error")
            raise LucyMcpError(reason, data.get("retryAfterMs"))
        if not isinstance(result, dict):
            raise LucyMcpError("missing_rpc_result")
        return result, session_id

    def open_session(self):
        result, session_id = self.rpc("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "lucy-python-reference", "version": "0.35.0"},
        })
        protocol_version = result.get("protocolVersion")
        if not session_id or not isinstance(protocol_version, str) or not protocol_version:
            raise LucyMcpError("missing_session_or_protocol_version")
        self.session_id = session_id
        self.protocol_version = protocol_version
        try:
            self.rpc("notifications/initialized", notification=True)
        except Exception:
            self.session_id = self.protocol_version = None
            raise

    def call_tool(self, name, arguments):
        # Replay the read once if Lucy reports an expired or unknown session.
        if not self.session_id:
            self.open_session()
        params = {"name": name, "arguments": arguments}
        try:
            result, _ = self.rpc("tools/call", params)
        except LucyMcpError as error:
            if error.reason != "upstream_session_required":
                raise
            self.session_id = self.protocol_version = None
            self.open_session()
            result, _ = self.rpc("tools/call", params)
        return get_payload(result)

    def query(self, arguments):
        payload = self.call_tool("data_query_run", arguments)
        if not isinstance(payload.get("headers"), list) or not isinstance(payload.get("rows"), list):
            raise LucyMcpError("missing_tabular_result")
        return payload


def merge(client, config, case):
    start = config["startInclusive"]
    end = config["endExclusive"]
    window = config["window"]
    limit = config["limit"]
    if not start < end or not 0 < window <= limit:
        raise ValueError("invalid shard bounds")
    field = config["rowKeyField"]
    key_column = field.rsplit(".", 1)[-1]
    template = case["query"]
    headers, merged, previous = None, [], None
    amount = Decimal(0)
    for low in range(start, end, window):
        high = min(low + window, end)
        filters = [*template.get("filters", []),
                   {"field": field, "op": "gte", "value": low},
                   {"field": field, "op": "lt", "value": high}]
        shard = client.query({**template, "filters": filters, "limit": limit,
                              "order_by": [{"field": field, "direction": "asc"}]})
        if headers is None:
            headers = shard["headers"]
        rows = shard["rows"]
        count = shard.get("totalRows")
        if shard["headers"] != headers or type(count) is not int or count != len(rows):
            raise LucyMcpError("inconsistent_shard_result")
        key_index, amount_index = headers.index(key_column), headers.index(case["amountColumn"])
        for row in rows:
            if len(row) != len(headers):
                raise LucyMcpError("unexpected_row_width")
            key, value = row[key_index], row[amount_index]
            if type(key) is not int or not low <= key < high or (previous is not None and key <= previous):
                raise LucyMcpError("invalid_or_duplicate_shard_key")
            if type(value) is not str:
                raise LucyMcpError("unexpected_amount_type")
            value = Decimal(value)
            if not value.is_finite():
                raise LucyMcpError("unexpected_amount_value")
            previous = key
            amount += value
        merged.extend(rows)
    if len(merged) != config["expectedRows"] or amount != Decimal(config["expectedAmount"]):
        raise LucyMcpError("merged_result_differs_from_expected")
    return {"headers": headers, "rows": merged, "totalRows": len(merged), "amountTotal": str(amount)}


def main():
    client = LucyMcpClient(os.environ["LUCY_MCP_URL"], os.environ["LUCY_MCP_TOKEN"])
    cases = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    catalog = client.call_tool("data_catalog_list", {})
    if len(sys.argv) > 2 and sys.argv[2] == "--merge":
        queries = {name: merge(client, cases, case) for name, case in cases["cases"].items()}
    else:
        queries = {name: client.query(arguments) for name, arguments in cases.items()}
    print(json.dumps({"catalog": catalog, "queries": queries},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
