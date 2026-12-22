import { basename } from 'node:path';

export const isExample = (path) => /^\.?env(?:\.\w+)*\.(?:example|sample|template|dist|defaults|tpl)$|^(?:example|sample|template)\.env$/i.test(basename(path));
export const isEnvFile = (path) => isExample(path) || /^\.env(?:\.[\w.-]+)?$|\.env$/.test(basename(path));

// Names declared in a .env file: [{ name, line, commented }]. Values are skipped and never returned.
export function envNames(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const names = [];
  for (let i = 0; i < lines.length; i++) {
    const declared = /^\s*(#\s*)?(?:export\s+)?([A-Za-z_][\w.]*)\s*=\s*(.*)$/.exec(lines[i]);
    if (!declared) continue;
    const [, comment, name, value] = declared;
    if (comment && !/^[A-Z][A-Z\d_]+$/.test(name)) continue; // prose such as "# a = b"
    names.push({ name, line: i + 1, commented: Boolean(comment) });
    const quote = /^["'`]/.exec(value)?.[0];
    if (comment || !quote || closes(value.slice(1), quote)) continue;
    const end = lines.findIndex((line, at) => at > i && closes(line, quote)); // a value over several lines, such as a key
    if (end > 0) i = end;
  }
  return names;
}

const closes = (text, quote) => text.replace(/\\./g, '').includes(quote);

// Adds empty entries at the end of an example file. `missing`: [{ name, optional, places: ['src/a.js:3'] }]
export function addNames(text, missing) {
  const newline = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = [];
  for (const { name, optional, places } of missing) {
    lines.push('', `# Used in ${places.slice(0, 3).join(', ')}${places.length > 3 ? ` and ${places.length - 3} more` : ''}${optional ? ' (optional)' : ''}`, `${name}=`);
  }
  if (!text) lines.shift();
  return text + (text && !text.endsWith('\n') ? newline : '') + lines.join(newline) + newline;
}
