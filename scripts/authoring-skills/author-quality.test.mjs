import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const kit = resolve(root, '.cursor/skills');
const authors = ['config-package', 'semantic-author', 'wiki-author', 'business-skill-author',
  'eval-author', 'semantic-reviewer'];

test('all six author entrypoints resolve their local references', () => {
  for (const name of authors) {
    const dir = resolve(kit, 'lucy-' + name);
    const text = readFileSync(resolve(dir, 'SKILL.md'), 'utf8');
    assert.ok(text.includes('name: lucy-' + name + '\n'));
    for (const [, path] of text.matchAll(/\]\(([^)#]+)\)/g)) {
      if (!path.includes('://')) assert.ok(readFileSync(resolve(dir, path)).length, path);
    }
  }
});

test('offline reviewer checks independent evidence, references and input preservation', () => {
  const result = spawnSync('python3', ['-B', 'scripts/authoring-skills/test_author_quality.py'],
    {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stderr, /Ran [1-9]\d* tests/);
});

test('current Lucy loaders read the synthetic Skill, Wiki and Eval without publishing', () => {
  const script = `
    import { parseSkillMarkdown } from './webui/server/skills/loader.ts';
    import { parseEvalSuite } from './webui/server/eval/suite-schema.ts';
    import { parseMarkdownFrontmatter } from './webui/server/markdown-frontmatter.ts';
    import { readFileSync } from 'node:fs';
    const dir = '.cursor/skills/lucy-semantic-reviewer/assets/demo/';
    const read = file => readFileSync(dir + file, 'utf8');
    const skill = parseSkillMarkdown(read('discount.skill.md'), dir+'discount.skill.md', process.cwd());
    const wiki = parseMarkdownFrontmatter(read('guide.md')).data;
    const evaluated = parseEvalSuite(read('cases.yaml'));
    process.stdout.write(JSON.stringify({skill, wiki, evaluated}));
  `;
  const result = spawnSync(process.execPath, ['--import', './webui/node_modules/tsx/dist/loader.mjs',
    '--input-type=module', '-e', script], {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  const {skill, wiki, evaluated} = JSON.parse(result.stdout);
  assert.equal(skill.status, 'draft');
  assert.deepEqual(skill.roles_allowed, []);
  assert.ok(!skill.roles_allowed_invalid && !skill.owner_invalid);
  assert.deepEqual(wiki.allowed_roles, []);
  assert.deepEqual(skill.prerequisites.sources, wiki.sl_refs.map(r => r.split('/').at(-1)));
  assert.equal(evaluated.ok, true, JSON.stringify(evaluated.errors));
  const cases = evaluated.suite.cases;
  assert.equal(cases.length, 18);
  assert.ok(cases.every(c => c.skill_version === skill.version));
  const conversations = cases.filter(c => c.case_type === 'multi_turn');
  assert.equal(conversations.length, 2);
  for (const c of conversations) {
    assert.ok(c.turns.length >= 2);
    assert.ok(c.turns.every((t, i) => t.turn_id === i + 1 && t.user.trim()));
    assert.equal(c.question, undefined);
  }
  assert.deepEqual(skill.eval_cases, evaluated.suite.cases.map(c => c.id));
});

test('maintenance limits dry runs to intended changes and protects existing access', () => {
  const result = spawnSync('python3', ['-B', 'scripts/authoring-skills/test_maintenance.py'],
    {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stderr, /Ran [1-9]\d* tests/);
});

test('recovery verifies rollback scope and recorded per-role MCP results', () => {
  const result = spawnSync('python3', ['-B', 'scripts/authoring-skills/test_recovery.py'],
    {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stderr, /Ran [1-9]\d* tests/);
});

test('isolated host checks reject mixed profiles and missing MCP evidence', () => {
  const result = spawnSync('python3', ['-B', 'scripts/authoring-skills/test_host_guard.py'],
    {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stderr, /Ran [1-9]\d* tests/);
});
