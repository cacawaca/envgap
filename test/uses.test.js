import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addNames, envNames } from '../src/env-file.js';
import { codeUses } from '../src/uses.js';
import { composeUses, workflowUses } from '../src/yaml-uses.js';

const show = (uses) => uses.map((u) => u.name + (u.optional ? '?' : ''));
const uses = (text, lang = 'ts') => show(codeUses(text, lang).uses);

test('js: reading', () => {
  assert.deepEqual(uses(`
process.env.A; process.env["B"]; process.env['C'].x; process.env?.D; import.meta.env.VITE_E; process.env.F!; globalThis.process.env.G;
const { H, I: renamed, J = 'x', ...rest } = process.env;
const env = process.env; env.K; env.lower;
Bun.env.L; Deno.env.get("M"); \`\${process.env.N}\`;
f(<p title={process.env.O}>process.env.NO don't</p>);
`, 'tsx'), ['A', 'B', 'C', 'D', 'VITE_E', 'F', 'G', 'H', 'I', 'J?', 'K', 'L', 'M', 'N', 'O']);
});

test('js: optional or not', () => {
  assert.deepEqual(uses(`
process.env.A ?? 'x'; process.env.B || 1; Number(process.env.C) || 2; process.env.D === 'on'; process.env.E ? 1 : 2; if (process.env.F) {} process.env.G && g();
process.env.H?.split(','); if (!process.env.I) throw e; connect(process.env.J); process.env['K'] ?? '';
`), ['A?', 'B?', 'C?', 'D?', 'E?', 'F?', 'G?', 'H', 'I', 'J', 'K?']);
});

test('js: not a read', () => {
  const { uses: found, dynamic } = codeUses(`
process.env.A = '1'; delete process.env.B; process.env.hasOwnProperty('C'); // process.env.D
const s = 'process.env.E'; spawn(x, { env: { ...process.env } }); process.env[name]; my.process.env.F; process.environment.G;
import.meta.env.DEV; import.meta.env.MODE; const h = processed.env.H; const { x } = env;
`, 'ts');
  assert.deepEqual(show(found), []);
  assert.equal(dynamic, 1);
  assert.deepEqual(uses('process.env.BASE_URL'), ['BASE_URL'], 'only import.meta.env has a built-in BASE_URL');
});

test('js: schemas applied to process.env', () => {
  assert.deepEqual(uses("const s = z.object({ URL_A: z.string().url(), TTL_B: z.coerce.number().default(60), C_OPT: z.string().optional(), NOTE: 'x' });\ns.parse(process.env)"), ['URL_A', 'TTL_B?', 'C_OPT?']);
  assert.deepEqual(uses("cleanEnv(process.env, { PORT_X: port({ default: 3000 }), KEY_Y: str() })"), ['PORT_X?', 'KEY_Y']);
  assert.deepEqual(uses('const s = z.object({ URL_A: z.string() }); s.parse(body)'), []);
});

test('python', () => {
  assert.deepEqual(uses(`
import os
os.environ["A"]; os.environ.get("B"); os.environ.get("C", "x"); os.getenv('D'); os.getenv('E', None); os.getenv("F") or 1
os.environ["G"] = "1"; os.environ.setdefault("H", "x"); "I" in os.environ
if os.environ.get("J"): pass
if not os.environ.get("K"): raise X
os.environ[name]  # os.environ["L"]
environ["PATH_INFO"]; environ.get("QUERY_STRING")
"""os.environ["M"]"""
f"{os.environ['N']}"
`, 'python'), ['A', 'B', 'C?', 'D', 'E', 'F?', 'H?', 'J?', 'K', 'N']);
  assert.deepEqual(uses('from os import environ, getenv\nenviron["A"]\ngetenv("B")', 'python'), ['A', 'B']);
  assert.deepEqual(uses('from decouple import config\nconfig("A")\nconfig("B", default=1)\nconfig("C", cast=int)', 'python'), ['A', 'B?', 'C']);
  assert.deepEqual(uses('def config(x): pass\nconfig("A")', 'python'), []);
});

test('python: pydantic settings', () => {
  assert.deepEqual(uses(`
class Settings(BaseSettings):
    """Doc: not a field."""
    model_config = SettingsConfigDict(env_prefix="APP_")
    db_url: str
    size: int = 20
    key: str = Field(..., min_length=3)
    name: str = Field(default="x")
    other: str = Field(alias="REAL_NAME")
    kind: ClassVar[int] = 1

    def f(self):
        local: int = 1

class Model(BaseModel):
    title: str
`, 'python'), ['APP_DB_URL', 'APP_SIZE?', 'APP_KEY', 'APP_NAME?', 'REAL_NAME']);
});

test('other languages', () => {
  assert.deepEqual(uses('var a = Environment.GetEnvironmentVariable("A"); var b = Environment.GetEnvironmentVariable("B") ?? "x"; Environment.SetEnvironmentVariable("C", "1"); // GetEnvironmentVariable("D")', 'csharp'), ['A', 'B?']);
  assert.deepEqual(uses('a := os.Getenv("A")\nb, ok := os.LookupEnv("B")\nos.Setenv("C", "1")\nif os.Getenv("D") == "" {}', 'go'), ['A', 'B?', 'D?']);
  assert.deepEqual(uses('System.getenv("A"); System.getenv().get("B");', 'java'), ['A']);
  assert.deepEqual(uses('env::var("A")?; std::env::var("B").unwrap_or("x".into()); env!("C"); option_env!("D");', 'rust'), ['A', 'B?', 'C', 'D?']);
  assert.deepEqual(uses('ENV["A"]\nENV.fetch("B", 1)\nENV.fetch("C") { 2 }\nENV["D"] = "x"\nENV["E"] || 1', 'ruby'), ['A', 'B?', 'C?', 'E?']);
  assert.deepEqual(uses("<p>getenv('NO')</p><?php getenv('A'); env('B', 1); $_ENV['C']; $_SERVER['D'] ?? 1; $x->env('E');", 'php'), ['A', 'B?', 'C', 'D?']);
});

test('docker compose', () => {
  assert.deepEqual(show(composeUses(`
services:
  web:
    image: "x:\${TAG:-latest}" # \${COMMENT}
    command: echo $$SHELL_VAR \${B:?must be set} $C \${D-}
    environment:
      - E
      - F=1
      - G=\${H}
    ports: ["80"]
  db:
    environment:
      I:
      J: value
    volumes:
      - data
volumes:
  data:
`)), ['TAG?', 'B', 'C', 'D?', 'H', 'E', 'I']);
});

test('github workflows', () => {
  const { secrets, undefinedEnv } = workflowUses(`
env:
  A: 1
jobs:
  x:
    env: { }
    steps:
      - env:
          B: \${{ secrets.TOKEN }}
        run: echo \${{ env.A }} \${{ env.B }} \${{ env.C }} \${{ secrets.GITHUB_TOKEN }} \${{ vars.REGION }}
      - if: env.D == 'env.E'
`);
  assert.deepEqual(secrets.map((s) => s.name), ['TOKEN', 'REGION']);
  assert.deepEqual(undefinedEnv.map((s) => s.name), ['C', 'D']);
  assert.deepEqual(workflowUses('run: echo "X=1" >> $GITHUB_ENV\nif: env.X').undefinedEnv, []);
});

test('.env files: names and lines only, multi-line values, comments', () => {
  const text = '\uFEFFA=1\r\nexport B = "x"\r\n# C_X=\r\n# note: a = b\r\nD="-----BEGIN\r\nINNER=secret\r\n-----END"\r\nE=\'it\\\'s\'\r\nF=don\'t\r\nG="unterminated\r\nH=1\r\nnot a line\r\n';
  assert.deepEqual(envNames(text).map((n) => `${n.name}:${n.line}${n.commented ? '#' : ''}`), ['A:1', 'B:2', 'C_X:3#', 'D:5', 'E:8', 'F:9', 'G:10', 'H:11']);
  assert.doesNotMatch(JSON.stringify(envNames(text)), /secret|BEGIN|unterminated/);
});

test('addNames keeps the text, line endings and is empty of values', () => {
  const missing = [{ name: 'A', optional: false, places: ['a.js:1', 'b.js:2', 'c.js:3', 'd.js:4'] }, { name: 'B', optional: true, places: ['a.js:9'] }];
  assert.equal(addNames('X=1', missing), 'X=1\n\n# Used in a.js:1, b.js:2, c.js:3 and 1 more\nA=\n\n# Used in a.js:9 (optional)\nB=\n');
  assert.equal(addNames('X=1\r\n', missing.slice(1)), 'X=1\r\n\r\n# Used in a.js:9 (optional)\r\nB=\r\n');
  assert.equal(addNames('', missing.slice(1)), '# Used in a.js:9 (optional)\nB=\n');
  assert.deepEqual(envNames(addNames('X=1', missing)).map((n) => n.name), ['X', 'A', 'B']);
});

test('ruby and php: heredocs', () => {
  assert.deepEqual(uses("a = <<~SQL\n  # don't use ENV['NO'] #{ENV['A']}\nSQL\nb = ENV['B']\n", 'ruby'), ['A', 'B']);
  assert.deepEqual(uses("a = <<~'SQL'\n  #{ENV['NO']}\nSQL\nputs 1 # ENV['NO']\nENV['A']\n", 'ruby'), ['A']);
  assert.deepEqual(uses("<?php $a = <<<HTML\n  don't {$_ENV['A']} getenv('NO')\n  HTML;\n$b = getenv('B');", 'php'), ['A', 'B']);
});
