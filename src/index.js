import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { envNames, isEnvFile, isExample } from './env-file.js';
import { langOf } from './scanner.js';
import { codeUses } from './uses.js';
import { composeUses, workflowUses } from './yaml-uses.js';

export { addNames, envNames } from './env-file.js';
export { codeUses, composeUses, workflowUses };

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'vendor', 'target', 'obj', '__pycache__', '.venv', 'venv', '.next', '.nuxt', '.svelte-kit', 'site-packages', '.terraform']);
const DOCS = /\.(?:md|mdx|rst|txt|lock|log|svg|map)$|^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|CHANGELOG)/i;
const BINARY = /\.(?:png|jpe?g|gif|webp|avif|ico|pdf|zip|gz|tgz|7z|rar|exe|dll|so|dylib|bin|wasm|woff2?|ttf|otf|eot|mp[34]|wav|ogg|webm|mov|sqlite3?|db|pyc|class|jar|psd|parquet|pt|onnx)$/i;
const TEST = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|cypress|fixtures?|__fixtures__|__mocks__|examples?)\/|[._-](?:test|spec)\.\w+$|(?:^|\/)(?:test_\w+|conftest)\.py$/i;
const MAX_SIZE = 1_000_000;

// Set by the system, the shell, the CI service or the bundler, so nobody writes them into .env. Case differs on Windows (SystemRoot).
const PROVIDED = /^(?:NODE_ENV|NODE_OPTIONS|NODE_PATH|PATH|PATHEXT|HOME|HOMEPATH|HOMEDRIVE|USERPROFILE|USERNAME|USER|LOGNAME|HOSTNAME|COMPUTERNAME|PWD|OLDPWD|INIT_CWD|SHELL|COMSPEC|TERM|TERM_PROGRAM|COLORTERM|LANG|LANGUAGE|LC_\w+|TZ|TMP|TEMP|TMPDIR|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|SYSTEMROOT|WINDIR|EDITOR|VISUAL|PAGER|DISPLAY|WAYLAND_DISPLAY|XDG_\w+|CI|CONTINUOUS_INTEGRATION|GITHUB_\w+|RUNNER_\w+|GITLAB_CI|CIRCLECI|TRAVIS|JENKINS_URL|BUILDKITE|VERCEL|VERCEL_\w+|NETLIFY|CF_PAGES\w*|RENDER|DYNO|npm_\w+|NO_COLOR|FORCE_COLOR|NODE_DISABLE_COLORS|PYTHON\w+|VIRTUAL_ENV|CONDA_\w+|JEST_WORKER_ID|VITEST\w*|NEXT_RUNTIME|NEXT_PHASE|WSL_DISTRO_NAME|SSH_\w+|SUDO_USER|KUBERNETES_SERVICE_HOST|AWS_LAMBDA_\w+|COLUMNS|LINES|LD_LIBRARY_PATH|DYLD_\w+|TERMINFO\w*|MANPAGER|BROWSER|COMP_\w+|(?:HTTPS?|ALL|NO)_PROXY|SYSTEMDRIVE|PROGRAMW6432|PROCESSOR_\w+|NUMBER_OF_PROCESSORS|USERDOMAIN|MSYSTEM|CC|CXX|MAKE|C(?:PP|XX)?FLAGS|LDFLAGS|SOURCE_DATE_EPOCH|SSLKEYLOGFILE|JAVA_HOME|ANDROID_HOME|GOPATH|GOROOT|CARGO_\w+|OUT_DIR)$/i;

// Read by libraries and tools without a trace in the code, so "unused" would be a guess.
const READ_BY_LIBRARIES = /^(?:AWS|AZURE|GOOGLE|GCP|GCLOUD|OPENAI|ANTHROPIC|GEMINI|MISTRAL|COHERE|GROQ|HF|HUGGING\w*|LANGCHAIN|LANGSMITH|TAVILY|SENTRY|STRIPE|TWILIO|SENDGRID|CLERK|AUTH|NEXTAUTH|SUPABASE|FIREBASE|REDIS|POSTGRES|PG|MYSQL|MARIADB|MONGO\w*|PRISMA|DOCKER|COMPOSE|NODE|NPM|DJANGO|FLASK|FASTAPI|UVICORN|GUNICORN|CELERY|SPRING|ASPNETCORE|DOTNET|RAILS|RACK|APP|LOG|DB|MAIL|OTEL|DD|NEW_RELIC|CLOUDFLARE|TF_VAR|EXPO|VITE|TURBO)_|^(?:DATABASE_URL|PORT|HOST|DEBUG)$/;

// Compares the variables a project reads with the ones its example files declare.
// Returns { missing, unused, duplicates, required, secrets, undefinedEnv, examples, files, dynamic }.
export function inspect(root, { example, ignore = [] } = {}) {
  const project = readProject(root, example);
  const ignored = (name) => ignore.some((pattern) => new RegExp(`^${pattern.replace(/[^\w*]/g, '\\$&').replaceAll('*', '.*')}$`).test(name));
  const examples = project.examples.map((path) => ({ path, dir: example ? '' : folderOf(path), names: envNames(project.read(path)) }));
  const local = new Set(project.envFiles.flatMap((path) => envNames(project.read(path)).filter((n) => !n.commented).map((n) => n.name)));

  const variables = new Map();
  for (const { name, file, line, optional } of project.uses) {
    if (PROVIDED.test(name) || ignored(name)) continue;
    if (!variables.has(name)) variables.set(name, { name, optional: true, places: [], uses: [] });
    const variable = variables.get(name);
    variable.uses.push({ file, line, optional });
  }

  const missing = [];
  const required = [];
  for (const { name, uses } of [...variables.values()].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const real = uses.filter(({ file }) => !TEST.test(file));
    if (!real.length) continue;
    const optional = real.every((use) => use.optional);
    if (!optional) required.push(name);
    const uncovered = real.filter(({ file }) => !coveringExamples(examples, file).some(({ names }) => names.some((n) => n.name === name)));
    if (uncovered.length) missing.push({ name, optional, setLocally: local.has(name), places: uncovered.map(({ file, line }) => `${file}:${line}`), example: coveringExamples(examples, uncovered[0].file).at(0)?.path ?? null });
  }

  const unused = [];
  const duplicates = [];
  for (const { path, names } of examples) {
    const active = names.filter((n) => !n.commented);
    for (const { name, line } of active) {
      const first = active.find((n) => n.name === name);
      if (first.line !== line) duplicates.push({ name, places: [`${path}:${first.line}`, `${path}:${line}`] });
      else if (!ignored(name) && !variables.has(name) && !PROVIDED.test(name) && !READ_BY_LIBRARIES.test(name) && !project.mentions(name)) unused.push({ name, places: [`${path}:${line}`] });
    }
  }
  const { secrets, undefinedEnv, files, dynamic } = project;
  return { missing, unused, duplicates, required, secrets, undefinedEnv, examples: examples.map((e) => e.path), files, dynamic };
}

const folderOf = (path) => (dirname(path) === '.' ? '' : `${dirname(path)}/`);

// An example file is responsible for its folder. Files outside of all of them belong to every example.
function coveringExamples(examples, file) {
  const own = examples.filter(({ dir }) => file.startsWith(dir)).sort((a, b) => b.dir.length - a.dir.length);
  return own.length ? own : examples;
}

function readProject(root, example) {
  const project = { uses: [], secrets: [], undefinedEnv: [], examples: [], envFiles: [], files: 0, dynamic: 0 };
  const cache = new Map();
  const others = []; // texts to look for a mention of a seemingly unused name
  project.read = (path) => {
    if (!cache.has(path)) cache.set(path, readFileSync(join(root, path), 'utf8'));
    return cache.get(path);
  };
  project.mentions = (name) => { const word = new RegExp(`(?<!\\w)${name.replace(/\./g, '\\.')}(?!\\w)`); return others.some((path) => word.test(project.read(path))); };
  const names = new Map();

  for (const path of walk(root)) {
    if (example ? path === example : isExample(path)) { project.examples.push(path); continue; }
    if (isEnvFile(path)) { if (!isExample(path)) project.envFiles.push(path); continue; }
    if (DOCS.test(basename(path)) || BINARY.test(path) || statSync(join(root, path)).size > MAX_SIZE) continue;
    others.push(path);
    const found = usesIn(path, project.read);
    if (!found) continue;
    project.files++;
    project.dynamic += found.dynamic ?? 0;
    for (const use of found.uses ?? []) project.uses.push({ file: path, ...use });
    for (const { name, line } of found.secrets ?? []) names.set(name, [...(names.get(name) ?? []), `${path}:${line}`]);
    for (const { name, line } of found.undefinedEnv ?? []) project.undefinedEnv.push({ name, places: [`${path}:${line}`] });
  }
  project.secrets = [...names].sort().map(([name, places]) => ({ name, places }));
  return project;
}

function usesIn(path, read) {
  if (/(?:^|\/)\.github\/(?:workflows|actions)\/.*\.ya?ml$/.test(path)) return workflowUses(read(path));
  if (/(?:^|\/)(?:docker-)?compose[\w.-]*\.ya?ml$/.test(path)) return { uses: composeUses(read(path)) };
  const lang = langOf(path);
  if (!lang || ['yaml', 'shell', 'perl', 'sql', 'lua', 'css', 'scss', 'c', 'swift', 'dart'].includes(lang) || /\.(?:min\.\w+|d\.ts|html?)$/.test(path)) return null;
  const text = read(path);
  return text.length > 5000 && text.length / text.split('\n').length > 300 ? null : codeUses(text, lang);
}

// Paths relative to `root`, with forward slashes.
function* walk(root, dir = root) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) yield* walk(root, path); } else if (entry.isFile()) yield relative(root, path).split(sep).join('/');
  }
}
