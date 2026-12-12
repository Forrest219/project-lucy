import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { parseMetricWorkbook } from '../../../../webui/src/components/metrics/import/metric-xlsx.ts';
import { mapImportSheet, suggestMapping } from '../../../../webui/src/components/metrics/import/metric-import.ts';

// Pure local parser check only. This is explicitly NOT browser / product UAT.
const here = new URL('./', import.meta.url);
const oracle = JSON.parse(await readFile(new URL('resources-oracle.json', here), 'utf8'));
const results: unknown[] = [];
let failed = 0;
for (const [name, detail] of Object.entries(oracle.files) as Array<[string, any]>) {
  const started = performance.now();
  let result: any;
  try {
    const bytes = new Uint8Array(await readFile(new URL(name, here)));
    const book = parseMetricWorkbook(name, bytes, name.endsWith('.xlsx') ? '指标清单' : undefined);
    if (!book.selectedSheet) throw new Error('Expected selected sheet');
    const mapped = mapImportSheet(book.selectedSheet, suggestMapping(book.selectedSheet), true);
    const pass = detail.expected.resourceGate === 'ACCEPT' && mapped.rows.length === 100 && !mapped.structuralError && mapped.issues.length === 0;
    result = { name, observed: 'ACCEPT', businessRows: mapped.rows.length, totalRows: mapped.totalRows, issues: mapped.issues, structuralError: mapped.structuralError, pass };
  } catch (e: any) {
    result = { name, observed: 'REJECT', code: e.code, limitKind: e.limitKind, message: e.message, pass: detail.expected.resourceGate === 'REJECT' && e.code === detail.expected.code && e.limitKind === detail.expected.field };
  }
  result.localParserMs = performance.now() - started;
  if (!result.pass) failed++;
  results.push(result);
}
const report = { state: 'LOCAL_FIXTURE_PARSER_VERIFICATION_NOT_UAT', noBrowser: true, noHttp: true, noDocker: true, noCredentials: true, failed, results, caveat: 'Local times are fixture diagnostics, not user-facing WebUI or API timings. Root must execute selected fixtures in the real foreground browser.' };
await writeFile(new URL('local-parser-verification.json', here), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ checked: results.length, failed, report: new URL('local-parser-verification.json', here).pathname, isUat: false }));
if (failed) process.exitCode = 1;
