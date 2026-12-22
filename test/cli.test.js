import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from '../src/index.js';

const BIN = fileURLToPath(new URL('../bin/envgap.js', import.meta.url));
const dirs = [];
function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'envgap-'));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}
const run = (cwd, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' });
const names = (list) => list.map((item) => item.name);
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

test('missing, unused, duplicates, required', () => {
  const report = inspect(project({
    '.env.example': 'USED=1\nOLD=1\nUSED=2\n# DOCUMENTED=\nIN_SCRIPT=1\nAWS_REGION=x\nNODE_ENV=dev\n',
    'a.js': 'process.env.USED; process.env.GONE; process.env.DOCUMENTED; process.env.NODE_ENV; process.env.PATH; process.env.SOFT ?? 1',
    'deploy.sh': 'echo $IN_SCRIPT',
    'README.md': 'Set OLD=1',
    'test/a.test.js': 'process.env.ONLY_IN_TESTS',
    'node_modules/x/i.js': 'process.env.HIDDEN',
  }));
  assert.deepEqual(names(report.missing), ['GONE', 'SOFT']);
  assert.deepEqual(names(report.unused), ['OLD']);
  assert.deepEqual(report.duplicates, [{ name: 'USED', places: ['.env.example:1', '.env.example:3'] }]);
  assert.deepEqual(report.required, ['DOCUMENTED', 'GONE', 'USED']);
});

test('an example file answers for its folder, the root one for everything', () => {
  const report = inspect(project({
    '.env.example': 'SHARED=1\n', 'api/.env.example': 'API=1\n', 'web/.env.sample': 'WEB=1\n',
    'api/a.js': 'process.env.API; process.env.SHARED; process.env.WEB', 'web/a.js': 'process.env.WEB',
  }));
  assert.deepEqual(report.missing.map((m) => [m.name, m.example]), [['WEB', 'api/.env.example']]);
  assert.deepEqual(report.unused, []);
});

test('values of .env never appear in any output', () => {
  const dir = project({ '.env': 'KEY=TOPSECRET1\nMULTI="line\nTOPSECRET2=TOPSECRET3\n"\n', '.env.example': 'OTHER=TOPSECRET4\n', 'a.js': 'process.env.KEY; process.env.MULTI' });
  for (const args of [[], ['--json'], ['--write']]) {
    const { stdout, stderr } = run(dir, ...args);
    assert.doesNotMatch(stdout + stderr, /TOPSECRET/);
  }
  assert.doesNotMatch(readFileSync(join(dir, '.env.example'), 'utf8').replace('OTHER=TOPSECRET4', ''), /TOPSECRET/);
  assert.match(readFileSync(join(dir, '.env'), 'utf8'), /^KEY=TOPSECRET1\nMULTI="line\nTOPSECRET2/, '.env is untouched');
});

test('--write fills the gap once and only when asked', () => {
  const dir = project({ 'a.py': 'import os\nos.environ["ONE"]\nos.getenv("TWO", "2")\n' });
  const first = run(dir);
  assert.equal(first.status, 1);
  assert.match(first.stdout, /There is no \.env\.example yet/);
  assert.equal(existsSync(join(dir, '.env.example')), false);
  const second = run(dir, '--write');
  assert.equal(second.status, 0);
  assert.match(second.stdout, /^Created \.env\.example: added ONE, TWO\n/);
  const written = readFileSync(join(dir, '.env.example'), 'utf8');
  assert.equal(written, '# Used in a.py:2\nONE=\n\n# Used in a.py:3 (optional)\nTWO=\n');
  assert.equal(run(dir, '--write').status, 0);
  assert.equal(readFileSync(join(dir, '.env.example'), 'utf8'), written);
});

test('options and errors', () => {
  const dir = project({ 'a.js': 'process.env.LEGACY_A; process.env.B', 'config/vars.env': 'B=1\n' });
  assert.equal(run(dir, '--ignore', 'LEGACY_*', '--example', 'config/vars.env').status, 0);
  assert.deepEqual(names(JSON.parse(run(dir, '--json', '--example', 'config/vars.env').stdout).missing), ['LEGACY_A']);
  for (const args of [['nope'], ['a.js'], ['--nope'], ['.', '.'], ['--example', 'nope.env'], ['--example', '../x.env']]) {
    const { status, stderr } = run(dir, ...args);
    assert.equal(status, 2, args.join(' '));
    assert.doesNotMatch(stderr, /\n {4}at /);
  }
  assert.equal(run(dir, '--help').status, 0);
});
