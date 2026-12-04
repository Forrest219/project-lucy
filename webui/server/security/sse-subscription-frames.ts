/** Frame the UTF-8 event stream without retaining an unbounded line or event. */
export class SseSubscriptionFrames {
  private line: number[] = [];
  private fields: string[] = [];
  private size = 0;
  private skipLf = false;
  private firstLine = true;
  private readonly utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

  constructor(private readonly maxFrameBytes: number) {}

  get hasPartialFrame(): boolean {
    return this.size > 0;
  }

  *read(chunk: Buffer): Generator<Buffer> {
    for (const byte of chunk) {
      if (this.skipLf) {
        this.skipLf = false;
        if (byte === 10) continue;
      }
      this.size += 1;
      if (this.size > this.maxFrameBytes) throw new Error("sse_frame_too_large");
      if (byte !== 10 && byte !== 13) {
        this.line.push(byte);
        continue;
      }
      this.skipLf = byte === 13;
      let line = this.utf8.decode(Uint8Array.from(this.line));
      this.line = [];
      if (this.firstLine) line = line.replace(/^\uFEFF/, "");
      this.firstLine = false;

      if (line.length > 0) {
        this.fields.push(line);
        continue;
      }
      const fields = this.fields;
      this.size = 0;
      this.fields = [];
      const frame = safeSubscriptionFrame(fields);
      if (frame) yield frame;
    }
  }
}

const CHANGE_NOTIFICATIONS = new Set([
  "notifications/tools/list_changed",
  "notifications/resources/list_changed",
  "notifications/prompts/list_changed"
]);

function protocolMessage(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("sse_unverified_message");
  const message = value as Record<string, unknown>;
  const { jsonrpc, id, method, params } = message;
  if (jsonrpc !== "2.0" || typeof method !== "string" || (params !== undefined &&
    (!params || typeof params !== "object" || Array.isArray(params) || Object.keys(params).length > 0))) {
    throw new Error("sse_unverified_message");
  }
  if (method === "ping" && ((typeof id === "number" && Number.isFinite(id)) || typeof id === "string")) return { jsonrpc, method, id };
  if (id === undefined && CHANGE_NOTIFICATIONS.has(method)) return { jsonrpc, method };
  throw new Error("sse_unverified_message");
}

function safeSubscriptionFrame(fields: string[]): Buffer | null {
  const lines: string[] = [];
  let comment = false;
  for (const field of fields) {
    if (field.startsWith(":")) comment = true;
    else if (field === "data") lines.push("");
    else if (field.startsWith("data:")) lines.push(field.slice(5).replace(/^ /, ""));
  }
  if (lines.length === 0) return comment ? Buffer.from(": keep-alive\n\n") : null;
  // The independent GET subscription carries transport notifications, never
  // row-bearing replies from an earlier POST. Those keep their own audited gate.
  const data = JSON.parse(lines.join("\n"));
  if (Array.isArray(data) && data.length === 0) throw new Error("sse_unverified_message");
  const message = Array.isArray(data) ? data.map(protocolMessage) : protocolMessage(data);
  return Buffer.from(`data: ${JSON.stringify(message)}\n\n`);
}
