#!/usr/bin/env node
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { addNames, inspect } from '../src/index.js';

const USAGE = `envgap - compare the environment variables your code reads with .env.example

Usage:
  envgap [folder]          report missing, unused and repeated variables (default: current folder)
  envgap --write           also add the missing names, without values, to .env.example

Options:
  --write              change .env.example (created when there is none); .env itself is never changed
  --example <file>     use this file instead of every .env.example, .env.sample, .env.template ...
  --ignore <names>     leave out these variables (comma-separated, * works: "LEGACY_*")
  --json               machine-readable output
  --version, --help

Values are never printed: only names and line numbers leave the parser, for .env files too.

Exit codes: 0 no gaps, 1 gaps found (with --write: gaps that are left), 2 bad usage or unreadable input.
`;

class UsageError extends Error {}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      write: { type: 'boolean' }, example: { type: 'string' }, ignore: { type: 'string', default: '' }, json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.version) {
    console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return 0;
  }
  if (values.help) { process.stdout.write(USAGE); return 0; }
  if (positionals.length > 1) throw new UsageError('Give one folder.');
  const root = positionals[0] ?? '.';
  if (!statSync(root).isDirectory()) throw new UsageError(`${root} is not a folder.`);

  let example;
  if (values.example) {
    example = relative(resolve(root), resolve(values.example)).replaceAll('\\', '/');
    if (example.startsWith('..')) throw new UsageError('--example must be inside the folder that is checked.');
    if (!values.write) statSync(values.example);
  }
  const options = { example, ignore: values.ignore.split(',').map((name) => name.trim()).filter(Boolean) };
  let report = inspect(root, options);
  const written = [];
  if (values.write && report.missing.length) {
    written.push(...write(root, report.missing, example));
    report = inspect(root, options);
  }
  const gaps = report.missing.length + report.unused.length + report.duplicates.length + report.undefinedEnv.length;
  if (values.json) console.log(JSON.stringify({ ...report, written }, null, 2));
  else print(report, written, gaps);
  return gaps ? 1 : 0;
}

function write(root, missing, example) {
  const byFile = groupBy(missing, (m) => m.example ?? example ?? '.env.example');
  return [...byFile].map(([file, names]) => {
    const path = join(root, file);
    const isNew = !existsSync(path);
    writeFileSync(path, addNames(isNew ? '' : readFileSync(path, 'utf8'), names));
    return { file, created: isNew, names: names.map((n) => n.name) };
  });
}

function print({ missing, unused, duplicates, required, secrets, undefinedEnv, examples, files, dynamic }, written, gaps) {
  for (const { file, created, names } of written) console.log(`${created ? 'Created' : 'Updated'} ${file}: added ${names.join(', ')}\n`);
  const width = Math.max(0, ...[...missing, ...unused, ...duplicates, ...undefinedEnv].map(({ name }) => name.length));
  const section = (title, items, note = () => '') => {
    if (!items.length) return;
    console.log(title);
    for (const item of items) console.log(`  ${item.name.padEnd(width)}  ${places(item.places)}${note(item)}`);
    console.log('');
  };
  if (!examples.length && missing.length) console.log('There is no .env.example yet. envgap --write creates one.\n');
  section(`Missing in ${examples.length === 1 ? examples[0] : '.env.example'}`, missing, ({ optional, setLocally }) => (optional ? '  (optional)' : '') + (setLocally ? '  (set in your local .env)' : ''));
  section('Declared, but nothing reads it', unused);
  section('Declared twice (most loaders use the last one)', duplicates);
  section('Read by a GitHub workflow that never sets it (env.NAME)', undefinedEnv);
  if (required.length) console.log(`Read without a default: ${required.join(', ')}`);
  if (secrets.length) console.log(`GitHub Actions secrets and variables to set in the repository: ${secrets.map((s) => s.name).join(', ')}`);
  if (dynamic) console.log(`${dynamic} lookup${dynamic === 1 ? '' : 's'} by a computed name could not be checked.`);
  console.log(gaps ? `${gaps} gap${gaps === 1 ? '' : 's'} (${files} files checked)` : `No gaps (${files} files checked)`);
}

const places = (list) => list.slice(0, 2).join(', ') + (list.length > 2 ? ` and ${list.length - 2} more` : '');

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

process.stdout.on('error', (error) => { if (error.code !== 'EPIPE') throw error; process.exit(); });

try {
  process.exitCode = main();
} catch (error) {
  if (error.code?.startsWith('ERR_PARSE_ARGS')) console.error(`${error.message}\n\n${USAGE}`);
  else if (error instanceof UsageError) console.error(error.message);
  else if (error.code === 'ENOENT') console.error(`No such file or folder: ${error.path}`);
  else console.error(error.path ? `Cannot read ${error.path}: ${error.code}` : error);
  process.exitCode = 2;
}
