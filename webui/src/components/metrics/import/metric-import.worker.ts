import { importFailure, parseMetricWorkbook } from "./metric-xlsx";
import { importContentFingerprint } from "./metric-import-fingerprint";
self.onmessage = (
  event: MessageEvent<{
    fileName: string;
    bytes: ArrayBuffer;
    selectedSheet?: string;
  }>
) => {
  try {
    const bytes = new Uint8Array(event.data.bytes);
    self.postMessage({
      ok: true,
      workbook: {
        ...parseMetricWorkbook(
          event.data.fileName,
          bytes,
          event.data.selectedSheet
        ),
        fingerprint: importContentFingerprint(bytes)
      }
    });
  } catch (error) {
    self.postMessage({ ok: false, error: importFailure(error) });
  }
};
