import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../../../../webui/node_modules/fflate/esm/index.mjs';

// Fixture construction only: no browser, product API, Docker, or credentials.
const require = createRequire(new URL('../../../../webui/package.json', import.meta.url));
const { SaxesParser } = require('saxes');
const HERE = new URL('./', import.meta.url), MIB = 1024 * 1024;
await mkdir(HERE, { recursive: true });
const original = new Uint8Array(await readFile(new URL('../metrics-100.xlsx', import.meta.url)));
const originalCsv = await readFile(new URL('../metrics-100.csv', import.meta.url), 'utf8');
const base = unzipSync(original), sheet = 'xl/worksheets/sheet1.xml';
const hash = b => createHash('sha256').update(b).digest('hex');
const zip = files => zipSync(files, { level: 6, mtime: new Date('2000-01-01T00:00:00Z') });
const clone = () => ({ ...base });
const text = f => strFromU8(f);
const metadata = { state: 'FIXTURES_PREPARED_NOT_UAT', source: { xlsx: '../metrics-100.xlsx', sha256: hash(original), csv: '../metrics-100.csv', csvSha256: hash(Buffer.from(originalCsv)) }, preservedBusinessRows: 100, selectedSheet: '指标清单', files: {}, notPrepared: [], noDocker: true, noHttp: true, noBrowser: true, noCredentials: true };

function central(bytes) {
  const b = Buffer.from(bytes), eocd = b.length - 22;
  if (b.readUInt32LE(eocd) !== 0x06054b50) throw new Error('Expected deterministic ZIP without comment');
  const n = b.readUInt16LE(eocd + 10), names = [], declaredByName = {};
  let offset = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < n; i++) {
    if (b.readUInt32LE(offset) !== 0x02014b50) throw new Error('Invalid generated central directory');
    const nameBytes = b.readUInt16LE(offset + 28), extra = b.readUInt16LE(offset + 30), comment = b.readUInt16LE(offset + 32);
    const name = b.subarray(offset + 46, offset + 46 + nameBytes).toString('utf8');
    declaredByName[name] = b.readUInt32LE(offset + 24); names.push(name); offset += 46 + nameBytes + extra + comment;
  }
  const expanded = unzipSync(bytes);
  if (Object.keys(expanded).length !== n || names.some(name => expanded[name]?.length !== declaredByName[name])) throw new Error('Generated actual and declared ZIP entries/sizes differ');
  return { entries: n, declaredExpandedBytes: Object.values(declaredByName).reduce((a, b) => a + b, 0), actualExpandedBytes: Object.values(expanded).reduce((n, b) => n + b.length, 0) };
}

function openingNodes(xml) {
  let count = 0;
  const parser = new SaxesParser({ xmlns: false });
  parser.on('opentag', () => { count++; }); parser.on('error', e => { throw e; });
  parser.write(xml).close(); return count;
}
const traversed = ['_rels/.rels', '[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', sheet];
const scannedNodes = files => traversed.reduce((n, f) => n + openingNodes(text(files[f])), 0);
const accept = { code: null, resourceGate: 'ACCEPT', expectedSelectedBusinessRows: 100, note: 'Continue selected-sheet mapping/preflight; fixture construction is not UAT. Existing metric name conflicts depend on root test state.' };
const reject = field => ({ code: 'METRIC_IMPORT_LIMIT_EXCEEDED', field, resourceGate: 'REJECT', expectedWrites: 0 });

async function saveXlsx(name, files, quantity, expected) {
  const bytes = zip(files), sizes = central(bytes);
  await writeFile(new URL(name, HERE), bytes);
  metadata.files[name] = { bytes: bytes.length, sha256: hash(bytes), ...sizes, ...quantity, expected };
}

for (const n of [1000, 1001]) {
  const f = clone();
  for (let k = Object.keys(f).length; k < n; k++) f[`customXml/uat_entry_${String(k).padStart(4, '0')}.xml`] = strToU8('<uat:padding xmlns:uat="urn:lucy:uat:resource"/>');
  if (Object.keys(f).length !== n) throw new Error('Entry fixture count mismatch');
  await saveXlsx(`zip-entries-${n}.xlsx`, f, { zipEntryTarget: n }, n === 1000 ? accept : reject('entries'));
}

const originalExpanded = Object.values(base).reduce((n, b) => n + b.length, 0);
for (const target of [50 * MIB, 50 * MIB + 1]) {
  const f = clone(), start = '<uat:padding xmlns:uat="urn:lucy:uat:resource">', end = '</uat:padding>';
  const length = target - originalExpanded - Buffer.byteLength(start + end);
  f['customXml/uat_expansion.xml'] = strToU8(start + ' '.repeat(length) + end);
  await saveXlsx(`expanded-${target === 50 * MIB ? '50mib' : '50mib-plus-1'}.xlsx`, f, { expandedTarget: target, paddingKind: 'Real XML whitespace content; no forged central-directory size' }, target === 50 * MIB ? accept : reject('expandedBytes'));
}

function columnLabel(n) { let s = ''; for (; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }
for (const n of [64, 65]) {
  const f = clone(), blanks = Array.from({ length: n - 7 }, (_, i) => `<c r="${columnLabel(i + 8)}1"/>`).join('');
  f[sheet] = strToU8(text(base[sheet]).replace('</row>', blanks + '</row>'));
  await saveXlsx(`columns-${n}.xlsx`, f, { actualHeaderCells: n, maxColumn: columnLabel(n), physicalRows: 101, scannedNodes: scannedNodes(f) }, n === 64 ? accept : reject('coordinates'));
}

for (const n of [10000, 10001]) {
  const f = clone(), emptyRows = Array.from({ length: n - 101 }, (_, i) => `<row r="${i + 102}"/>`).join('');
  f[sheet] = strToU8(text(base[sheet]).replace('</sheetData>', emptyRows + '</sheetData>'));
  await saveXlsx(`physical-rows-${n}.xlsx`, f, { actualRowElements: n, maxPhysicalRow: n, businessRows: 100, scannedNodes: scannedNodes(f), padding: 'Actual empty <row> elements, not forged worksheet dimension' }, n === 10000 ? accept : reject('physicalRows'));
}

// OOXML extLst permits an extension payload in its own namespace. The product
// scans these real XML opentags but does not treat them as row/cell business data.
for (const target of [640000, 640001]) {
  const f = clone(), prefix = '<extLst><ext uri="urn:lucy:uat:resource:nodes"><uat:padding xmlns:uat="urn:lucy:uat:resource">', suffix = '</uat:padding></ext></extLst>';
  const extra = target - scannedNodes(base) - 3;
  f[sheet] = strToU8(text(base[sheet]).replace('</worksheet>', prefix + '<uat:n/>'.repeat(extra) + suffix + '</worksheet>'));
  const actual = scannedNodes(f);
  if (actual !== target) throw new Error(`Node fixture count differs: ${actual} != ${target}`);
  await saveXlsx(`scan-nodes-${target}.xlsx`, f, { actualScannedOpeningNodes: actual, countedPaths: traversed, physicalRows: 101, maxColumn: 'G', note: 'Exact nodes across parser-traversed package relationships, content types, workbook relationships, workbook and selected sheet; no shared strings in base.' }, target === 640000 ? accept : reject('nodes'));
}

for (const target of [10 * MIB, 10 * MIB + 1]) {
  const f = clone(), prefix = '<uat:padding xmlns:uat="urn:lucy:uat:resource">', suffix = '</uat:padding>';
  // A STORED valid XML part makes file size linear and exactly controllable.
  f['customXml/uat_file_bytes.xml'] = [strToU8(prefix + suffix), { level: 0 }];
  const overhead = zip(f).length;
  f['customXml/uat_file_bytes.xml'] = [strToU8(prefix + ' '.repeat(target - overhead) + suffix), { level: 0 }];
  const bytes = zip(f);
  if (bytes.length !== target) throw new Error('Exact XLSX file byte boundary failed');
  const name = `file-${target === 10 * MIB ? '10mib' : '10mib-plus-1'}.xlsx`;
  await writeFile(new URL(name, HERE), bytes);
  metadata.files[name] = { bytes: bytes.length, sha256: hash(bytes), ...central(bytes), fileByteTarget: target, padding: 'Actual STORED XML part; no trailing junk or false sizes', expected: target === 10 * MIB ? accept : reject('fileBytes') };

  // Keep all seven source fields and data rows byte-for-byte. An eighth,
  // unmapped quoted blank header is legal CSV padding, not a giant data field.
  const split = originalCsv.indexOf('\r\n'), insertionOverhead = Buffer.byteLength(',""');
  const padding = ' '.repeat(target - Buffer.byteLength(originalCsv) - insertionOverhead);
  const csv = originalCsv.slice(0, split) + ',"' + padding + '"' + originalCsv.slice(split);
  const b = Buffer.from(csv);
  if (b.length !== target) throw new Error('Exact CSV file byte boundary failed');
  const csvName = `file-${target === 10 * MIB ? '10mib' : '10mib-plus-1'}.csv`;
  await writeFile(new URL(csvName, HERE), b);
  metadata.files[csvName] = { bytes: b.length, sha256: hash(b), fileByteTarget: target, padding: 'Eighth quoted whitespace-only unmapped header cell; original seven columns and 100 data rows unchanged', expected: target === 10 * MIB ? accept : reject('fileBytes') };
}

await writeFile(new URL('resources-oracle.json', HERE), JSON.stringify(metadata, null, 2));
console.log(JSON.stringify({ prepared: Object.keys(metadata.files).length, output: HERE.pathname, noRuntimeUat: true, notPrepared: metadata.notPrepared }));
