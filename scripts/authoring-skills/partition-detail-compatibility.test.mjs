import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

test('semantic author CLI rejects wrong record counts and physical conflicts without claiming runtime proof', () => {
  const result = spawnSync('python3', [resolve(root, '.cursor/skills/lucy-semantic-author/scripts/test_lint_semantic_yaml.py')], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
  });
  assert.equal(result.status, 0, `Authoring CLI tests require Python 3 and PyYAML; no dependency skip is a PASS.\n${result.stderr}${result.stdout}`);
  assert.match(result.stderr, /Ran 15 tests/);
});

test('author Eval example is accepted by the current canonical parser and an omitted suite header is rejected', () => {
  const template = readFileSync(resolve(root, '.cursor/skills/lucy-eval-author/references/case-template.md'), 'utf8');
  const yaml = template.match(/```yaml\n([\s\S]*?)\n```/)?.[1];
  assert.ok(yaml, 'Expected an authorable canonical YAML example');
  const parse = createRequire(resolve(root, 'webui/package.json'))('yaml').parse;
  const rawTemplate = parse(yaml);
  assert.equal(rawTemplate.safety_contract, undefined, 'Do not present a dropped header as imported execution safety');
  assert.equal(rawTemplate.metadata, undefined);
  assert.equal(rawTemplate.cases[0].tool_assertions, undefined, 'Offline candidate must not invent tools');
  const script = `
    import { parseEvalSuite } from ${JSON.stringify(pathToFileURL(resolve(root, 'webui/server/eval/suite-schema.ts')).href)};
    const text = ${JSON.stringify(yaml)};
    const good = parseEvalSuite(text);
    const missingHeader = parseEvalSuite(text.replace(/^lucy_eval_schema_version:.*\\n/m, ''));
    process.stdout.write(JSON.stringify({good, missingHeader}));
  `;
  const result = spawnSync(process.execPath, ['--import', resolve(root, 'webui/node_modules/tsx/dist/loader.mjs'), '--input-type=module', '-e', script], {
    cwd: root, encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.good.ok, true, JSON.stringify(parsed.good));
  assert.equal(parsed.missingHeader.ok, false);
  assert.ok(parsed.missingHeader.errors.some(e => e.code === 'REQUIRED_FIELD_MISSING' && e.path === 'lucy_eval_schema_version'));
  assert.equal(parsed.good.suite.cases[0].tool_assertions, undefined, 'Offline template must not invent undiscovered tools');
  assert.equal(parsed.good.suite.safety_contract, undefined, 'Canonical parser is not an execution safety gate');
  assert.equal(parsed.good.suite.metadata, undefined);
});
