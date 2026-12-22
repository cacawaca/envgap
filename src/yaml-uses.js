import { lineFinder, scan } from './scanner.js';

function withoutComments(text) {
  const parts = [];
  let from = 0;
  for (const { start, end } of scan(text, 'yaml').comments) {
    parts.push(text.slice(from, start), ' '.repeat(end - start));
    from = end;
  }
  return parts.join('') + text.slice(from);
}

// ${NAME}, ${NAME:-default}, $NAME and names passed through from the shell (`environment: [NAME]`) in a compose file.
export function composeUses(text) {
  const clean = withoutComments(text).replace(/\$\$/g, '  ');
  const lineAt = lineFinder(text);
  const uses = [];
  for (const m of clean.matchAll(/\$(?:\{([A-Za-z_]\w*)([^}]*)\}|([A-Za-z_]\w*))/g)) uses.push({ name: m[1] ?? m[3], line: lineAt(m.index), optional: /^:?[-+]/.test(m[2] ?? '') });
  for (const { key, value, index } of entriesUnder(clean, /^environment$/)) if (!value) uses.push({ name: key, line: lineAt(index), optional: false });
  return uses;
}

// What a GitHub Actions workflow needs: { secrets, uses } where `uses` are env.NAME expressions it never defines.
export function workflowUses(text) {
  const clean = withoutComments(text);
  const lineAt = lineFinder(text);
  const defined = new Set(entriesUnder(clean, /^env$/).map((entry) => entry.key));
  const secrets = [];
  const undefinedEnv = [];
  for (const m of clean.matchAll(/\$\{\{([\s\S]*?)\}\}|^\s*(?:-\s*)?if:\s*(.*)$/gm)) {
    const expression = (m[1] ?? m[2]).replace(/'[^']*'/g, (s) => ' '.repeat(s.length));
    for (const [, context, name] of expression.matchAll(/(?<![\w.])(secrets|vars|env)\.([A-Za-z_]\w*)/g)) {
      const use = { name, line: lineAt(m.index + m[0].search(/\S/)) };
      if (context !== 'env') secrets.push(use);
      else if (!defined.has(name) && !/GITHUB_ENV/.test(clean)) undefinedEnv.push(use);
    }
  }
  return { secrets: secrets.filter(({ name }) => name !== 'GITHUB_TOKEN'), undefinedEnv, defined: [...defined] };
}

// Keys (and `- NAME` or `- NAME=value` items) in the blocks below a key such as `env:`.
function entriesUnder(text, parent) {
  const entries = [];
  let blockIndent = -1;
  let index = 0;
  for (const line of text.split('\n')) {
    const at = index;
    index += line.length + 1;
    if (!line.trim()) continue;
    const indent = /^ */.exec(line)[0].length;
    const item = /^\s*-\s+["']?([A-Za-z_]\w*)(=|["']?\s*$)/.exec(line);
    if (blockIndent >= 0 && (indent > blockIndent || (indent === blockIndent && item))) {
      const pair = /^\s*["']?([A-Za-z_]\w*)["']?\s*:\s*(.*?)\s*$/.exec(line);
      if (item) entries.push({ key: item[1], value: item[2] === '=' ? '=' : '', index: at });
      else if (pair) entries.push({ key: pair[1], value: pair[2], index: at });
      continue;
    }
    const key = /^\s*(?:-\s+)?([\w-]+):\s*$/.exec(line)?.[1];
    blockIndent = key && parent.test(key) ? line.search(/[\w]/) : -1;
  }
  return entries;
}
