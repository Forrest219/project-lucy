package com.example.lucy.integration;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

public final class LucyMcpClient {
  public static final class McpException extends IOException {
    public final String reason;
    public final Long retryAfterMs;

    McpException(String reason, Long retryAfterMs) {
      super(reason);
      this.reason = reason;
      this.retryAfterMs = retryAfterMs;
    }
  }

  private final HttpClient http = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(10)).build();
  private final URI endpoint;
  private final String token;
  private int nextId = 1;
  private String sessionId;
  private String protocolVersion;

  public LucyMcpClient(String url, String token) {
    this.endpoint = URI.create(Objects.requireNonNull(url, "LUCY_MCP_URL"));
    this.token = Objects.requireNonNull(token, "LUCY_MCP_TOKEN");
  }

  private static JsonObject object(JsonElement value) {
    return value != null && value.isJsonObject() ? value.getAsJsonObject() : null;
  }

  private static String string(JsonObject object, String key, String fallback) {
    JsonElement value = object == null ? null : object.get(key);
    return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
        ? value.getAsString() : fallback;
  }

  private static JsonObject readMessage(BufferedReader reader, String contentType, int id)
      throws IOException {
    if (!contentType.startsWith("text/event-stream")) {
      return object(JsonParser.parseReader(reader));
    }
    List<String> data = new ArrayList<>();
    String line;
    while ((line = reader.readLine()) != null) {
      if (line.startsWith("data:")) {
        data.add(line.substring(5).replaceFirst("^ ", ""));
      } else if (line.isEmpty() && !data.isEmpty()) {
        JsonObject message = object(JsonParser.parseString(String.join("\n", data)));
        if (message != null && matchesId(message, id)) {
          return message;
        }
        data.clear();
      }
    }
    throw new McpException("missing_rpc_response", null);
  }

  private static boolean matchesId(JsonObject message, int id) {
    JsonElement value = message.get("id");
    return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber()
        && Integer.toString(id).equals(value.getAsString());
  }

  private JsonObject rpc(String method, JsonObject params, boolean notification)
      throws IOException, InterruptedException {
    JsonObject body = new JsonObject();
    body.addProperty("jsonrpc", "2.0");
    body.addProperty("method", method);
    if (params != null) {
      body.add("params", params);
    }
    int id = nextId;
    if (!notification) {
      body.addProperty("id", nextId++);
    }
    HttpRequest.Builder request = HttpRequest.newBuilder(endpoint)
        .timeout(Duration.ofSeconds(30))
        .header("Authorization", "Bearer " + token)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json, text/event-stream")
        .POST(HttpRequest.BodyPublishers.ofString(body.toString()));
    if (sessionId != null) {
      request.header("Mcp-Session-Id", sessionId);
      request.header("MCP-Protocol-Version", protocolVersion);
    }

    HttpResponse<InputStream> response = http.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
    try (BufferedReader reader = new BufferedReader(new InputStreamReader(response.body(), StandardCharsets.UTF_8))) {
      if (response.statusCode() == 404 && sessionId != null) {
        throw new McpException("upstream_session_required", null);
      }
      if (notification && response.statusCode() == 202) {
        return null;
      }
      if (notification || response.statusCode() != 200) {
        throw new McpException("http_" + response.statusCode(), null);
      }

      JsonObject message = readMessage(reader, response.headers().firstValue("Content-Type").orElse(""), id);
      if (message == null || !"2.0".equals(string(message, "jsonrpc", "")) || !matchesId(message, id)) {
        throw new McpException("unexpected_rpc_response", null);
      }
      JsonObject error = object(message.get("error"));
      JsonObject result = object(message.get("result"));
      if (error != null || (result != null && result.has("isError") && result.get("isError").getAsBoolean())) {
        JsonObject failure = error == null ? result : error;
        JsonObject data = object(failure.get("data"));
        JsonElement delay = data == null ? null : data.get("retryAfterMs");
        throw new McpException(string(data, "reason", error == null ? "tool_error" : "rpc_error"),
            delay != null && delay.isJsonPrimitive() && delay.getAsJsonPrimitive().isNumber()
                ? delay.getAsLong() : null);
      }
      if (result == null) {
        throw new McpException("missing_rpc_result", null);
      }
      if ("initialize".equals(method)) {
        String newSession = response.headers().firstValue("Mcp-Session-Id").orElse("");
        String newVersion = string(result, "protocolVersion", "");
        if (newSession.isEmpty() || newVersion.isEmpty()) {
          throw new McpException("missing_session_or_protocol_version", null);
        }
        sessionId = newSession;
        protocolVersion = newVersion;
      }
      return result;
    } catch (JsonParseException error) {
      throw new McpException("invalid_rpc_response", null);
    }
  }

  private void openSession() throws IOException, InterruptedException {
    rpc("initialize", JsonParser.parseString("{\"protocolVersion\":\"2024-11-05\",\"capabilities\":{},"
        + "\"clientInfo\":{\"name\":\"lucy-java-reference\",\"version\":\"0.35.0\"}}").getAsJsonObject(), false);
    try {
      rpc("notifications/initialized", null, true);
    } catch (IOException | InterruptedException error) {
      sessionId = null;
      protocolVersion = null;
      throw error;
    }
  }

  private static JsonObject payload(JsonObject result) throws IOException {
    JsonObject structured = object(result.get("structuredContent"));
    if (structured != null) {
      return structured;
    }
    JsonElement content = result.get("content");
    if (content != null && content.isJsonArray()) {
      String text = null;
      for (JsonElement item : content.getAsJsonArray()) {
        JsonObject block = object(item);
        if ("text".equals(string(block, "type", ""))) {
          if (text != null) {
            throw new McpException("unexpected_tool_payload", null);
          }
          text = string(block, "text", "");
        }
      }
      if (text != null) {
        try {
          JsonObject parsed = object(JsonParser.parseString(text));
          if (parsed != null) {
            return parsed;
          }
        } catch (JsonParseException ignored) {
          // A successful data tool must still return a JSON object.
        }
      }
    }
    throw new McpException("unexpected_tool_payload", null);
  }

  public synchronized JsonObject callTool(String name, JsonObject arguments)
      throws IOException, InterruptedException {
    if (sessionId == null) {
      openSession();
    }
    JsonObject params = new JsonObject();
    params.addProperty("name", name);
    params.add("arguments", arguments);
    JsonObject result;
    try {
      result = rpc("tools/call", params, false);
    } catch (McpException error) {
      if (!"upstream_session_required".equals(error.reason)) {
        throw error;
      }
      sessionId = null;
      protocolVersion = null;
      openSession();
      result = rpc("tools/call", params, false);
    }
    return payload(result);
  }

  private JsonObject query(JsonObject arguments) throws IOException, InterruptedException {
    JsonObject result = callTool("data_query_run", arguments);
    JsonElement headers = result.get("headers");
    JsonElement rows = result.get("rows");
    if (!(headers instanceof JsonArray) || !(rows instanceof JsonArray)) {
      throw new McpException("missing_tabular_result", null);
    }
    return result;
  }

  private static long integer(JsonElement value) {
    if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
      throw new IllegalArgumentException("Expected an integer");
    }
    return value.getAsBigDecimal().longValueExact();
  }

  private static int columnIndex(JsonArray headers, String name) {
    for (int i = 0; i < headers.size(); i++) {
      if (name.equals(headers.get(i).getAsString())) return i;
    }
    throw new IllegalArgumentException("Missing column: " + name);
  }

  private JsonObject merge(JsonObject config, JsonObject definition)
      throws IOException, InterruptedException {
    long start = integer(config.get("startInclusive"));
    long end = integer(config.get("endExclusive"));
    long window = integer(config.get("window"));
    long limit = integer(config.get("limit"));
    if (start >= end || window <= 0 || window > limit) {
      throw new IllegalArgumentException("Invalid shard bounds");
    }
    String field = config.get("rowKeyField").getAsString();
    String keyColumn = field.substring(field.lastIndexOf('.') + 1);
    JsonObject template = definition.getAsJsonObject("query");
    JsonArray headers = null;
    JsonArray merged = new JsonArray();
    BigDecimal amount = BigDecimal.ZERO;
    Long previous = null;
    for (long low = start; low < end;) {
      long high = low + Math.min(window, end - low);
      JsonObject arguments = template.deepCopy();
      JsonArray filters = arguments.has("filters") ? arguments.getAsJsonArray("filters") : new JsonArray();
      for (String op : List.of("gte", "lt")) {
        JsonObject filter = new JsonObject();
        filter.addProperty("field", field);
        filter.addProperty("op", op);
        filter.addProperty("value", "gte".equals(op) ? low : high);
        filters.add(filter);
      }
      arguments.add("filters", filters);
      arguments.addProperty("limit", limit);
      JsonObject order = new JsonObject();
      order.addProperty("field", field);
      order.addProperty("direction", "asc");
      JsonArray ordering = new JsonArray();
      ordering.add(order);
      arguments.add("order_by", ordering);
      JsonObject shard = query(arguments);
      if (headers == null) headers = shard.getAsJsonArray("headers");
      JsonArray rows = shard.getAsJsonArray("rows");
      if (!headers.equals(shard.getAsJsonArray("headers")) || integer(shard.get("totalRows")) != rows.size()) {
        throw new McpException("inconsistent_shard_result", null);
      }
      int keyIndex = columnIndex(headers, keyColumn);
      int amountIndex = columnIndex(headers, definition.get("amountColumn").getAsString());
      for (JsonElement element : rows) {
        JsonArray row = element.getAsJsonArray();
        if (row.size() != headers.size()) throw new McpException("unexpected_row_width", null);
        long key = integer(row.get(keyIndex));
        JsonElement value = row.get(amountIndex);
        if (key < low || key >= high || (previous != null && key <= previous)) {
          throw new McpException("invalid_or_duplicate_shard_key", null);
        }
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
          throw new McpException("unexpected_amount_type", null);
        }
        previous = key;
        amount = amount.add(new BigDecimal(value.getAsString()));
        merged.add(row);
      }
      low = high;
    }
    if (merged.size() != integer(config.get("expectedRows"))
        || amount.compareTo(new BigDecimal(config.get("expectedAmount").getAsString())) != 0) {
      throw new McpException("merged_result_differs_from_expected", null);
    }
    JsonObject result = new JsonObject();
    result.add("headers", headers);
    result.add("rows", merged);
    result.addProperty("totalRows", merged.size());
    result.addProperty("amountTotal", amount.toPlainString());
    return result;
  }

  public static void main(String[] args) throws Exception {
    LucyMcpClient client = new LucyMcpClient(System.getenv("LUCY_MCP_URL"), System.getenv("LUCY_MCP_TOKEN"));
    JsonObject cases = JsonParser.parseString(Files.readString(Path.of(args[0]))).getAsJsonObject();
    JsonObject result = new JsonObject();
    result.add("catalog", client.callTool("data_catalog_list", new JsonObject()));
    JsonObject queries = new JsonObject();
    boolean mergeShards = args.length > 1 && "--merge".equals(args[1]);
    JsonObject definitions = mergeShards ? cases.getAsJsonObject("cases") : cases;
    for (var entry : definitions.entrySet()) {
      JsonObject definition = entry.getValue().getAsJsonObject();
      queries.add(entry.getKey(), mergeShards ? client.merge(cases, definition) : client.query(definition));
    }
    result.add("queries", queries);
    System.out.println(result);
  }
}
