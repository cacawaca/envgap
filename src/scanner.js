// Splits source code into code, comments and strings without parsing it fully.
// scan(text, lang) returns:
//   code      same length as the text, with comments and string contents replaced by spaces.
//             `${` ... `}` inside strings become `(` ... `)`, so braces in `code` are only real code braces
//   comments  [{ start, end, kind: 'line' | 'block' | 'directive' }]
//   strings   [{ start, end, from, to, kind, plain }]  text.slice(from, to) is the raw content,
//             `plain` is false when something is interpolated

const LANG_BY_EXT = {
  js: 'jsx', mjs: 'jsx', cjs: 'jsx', jsx: 'jsx', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx',
  py: 'python', pyi: 'python', pyw: 'python', cs: 'csharp', java: 'java', go: 'go', rs: 'rust',
  kt: 'kotlin', kts: 'kotlin', swift: 'swift', dart: 'dart', scala: 'scala', groovy: 'kotlin', gradle: 'kotlin',
  c: 'c', h: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', m: 'c', mm: 'c',
  php: 'php', rb: 'ruby', sh: 'shell', bash: 'shell', zsh: 'shell', sql: 'sql', lua: 'lua',
  css: 'css', scss: 'scss', less: 'scss', html: 'html', htm: 'html', vue: 'html', svelte: 'html', astro: 'html',
  yml: 'yaml', yaml: 'yaml', toml: 'yaml', r: 'yaml', pl: 'perl', ex: 'ruby', exs: 'ruby',
};

export function langOf(path) {
  const name = path.split(/[\\/]/).pop().toLowerCase();
  return LANG_BY_EXT[/\.([a-z]+)$/.exec(name)?.[1]] ?? null;
}

const C_COMMENTS = { line: ['//'], block: [['/*', '*/']] };
// The opener of a heredoc: [, flag, quote, terminator]
const HEREDOC = {
  shell: /<<(-?)[ \t]*(["']?)\\?([A-Za-z_][\w-]*)\2/y,
  ruby: /<<(?:([~-])(["'`]?)([A-Za-z_]\w*)|()(["'`]?)([A-Z_]\w*))(?:\2|\5)/y,
  php: /<<<()[ \t]*(["']?)([A-Za-z_]\w*)\2/y,
};
const SIMPLE = {
  java: { ...C_COMMENTS, quotes: '"', triple: true, char: true },
  go: { ...C_COMMENTS, quotes: '"', raw: '`', char: true },
  c: { ...C_COMMENTS, quotes: '"', char: true, digitQuote: true },
  kotlin: { ...C_COMMENTS, quotes: '"', triple: true, greedy: true, char: true, interpolation: '${' },
  scala: { ...C_COMMENTS, nested: true, quotes: '"', triple: true, greedy: true, char: true },
  swift: { ...C_COMMENTS, nested: true, quotes: '"', triple: true, interpolation: '\\(' },
  dart: { ...C_COMMENTS, quotes: `"'`, triple: true, interpolation: '${' },
  php: { line: ['//', '#'], block: [['/*', '*/']], quotes: `"'`, multiline: true, heredoc: HEREDOC.php },
  ruby: { line: ['#'], block: [], quotes: `"'`, multiline: true, interpolation: '#{', wordy: true, heredoc: HEREDOC.ruby },
  shell: { line: ['#'], block: [], quotes: `"'`, multiline: true, wordy: true, interpolation: '$(', rawSingle: true, heredoc: HEREDOC.shell },
  perl: { line: ['#'], block: [], quotes: `"'`, multiline: true, wordy: true, heredoc: HEREDOC.shell },
  yaml: { line: ['#'], block: [], quotes: `"'`, wordy: true },
  sql: { line: ['--'], block: [['/*', '*/']], quotes: `'"`, multiline: true, noEscape: true },
  lua: { line: ['--'], block: [['--[[', ']]']], quotes: `"'` },
  css: { line: [], block: [['/*', '*/']], quotes: `"'`, urls: true },
  scss: { ...C_COMMENTS, quotes: `"'`, urls: true },
  html: { line: [], block: [['<!--', '-->']], quotes: '' },
};

const WORD = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;
const NUMBER = /\d[\w.]*/y;
const CHAR = /'(?:\\.[^'\n]*|[^\\'\n]{1,4})'/y;
const RUST_CHAR = /'(?:\\(?:u\{[^}\n]*\}|x[\da-fA-F]{2}|.)|[^\\'\n])'/uy;

function matchAt(regex, text, index) {
  regex.lastIndex = index;
  return regex.exec(text)?.[0] ?? null;
}

const blankOut = (text) => text.replace(/[^\r\n]/g, ' ');

const MAX_DEPTH = 100;

class Scanner {
  constructor(text, lang) {
    this.text = text;
    this.n = text.length;
    this.lang = lang;
    this.i = 0;
    this.out = [];
    this.copied = 0;
    this.comments = [];
    this.strings = [];
    this.jsxFailures = 0;
    this.depth = 0; // strings inside code inside strings
    this.heredocs = []; // opened on the current line, their bodies start on the next one
  }

  replace(from, to, value) {
    this.out.push(this.text.slice(this.copied, from), value);
    this.copied = to;
  }

  hide(from, to) {
    if (to > from) this.replace(from, to, blankOut(this.text.slice(from, to)));
  }

  comment(start, end, kind) {
    this.hide(start, end);
    this.comments.push({ start, end, kind });
    this.i = end;
  }

  lineComment(kind = 'line') {
    let end = this.text.indexOf('\n', this.i);
    if (end < 0) end = this.n;
    else if (this.text[end - 1] === '\r') end--;
    this.comment(this.i, Math.max(end, this.i), kind);
  }

  blockComment(open, close, nested = false) {
    const start = this.i;
    let i = start + open.length;
    for (let depth = 1; depth;) {
      const end = this.text.indexOf(close, i);
      if (end < 0) { i = this.n; break; }
      const inner = nested ? this.text.indexOf(open, i) : -1;
      if (inner >= 0 && inner < end) { depth++; i = inner + open.length; } else { depth--; i = end + close.length; }
    }
    this.comment(start, i, 'block');
  }

  // A string whose content [from, to) has nothing interpolated.
  string(start, from, to, end, kind) {
    this.hide(from, to);
    this.strings.push({ start, end, from, to, kind, plain: true });
    this.i = end;
  }

  // Reads string content until `close`; `holes` finds interpolated code. Used by every language but JS regexes.
  // options: escape, multiline, doubled (the quote is escaped by doubling), greedy, pythonBraces,
  // hole(i) -> { open, code, close } for interpolated code, { skip } for characters that only look like it, or null
  quoted(start, from, close, kind, options = {}) {
    const { text, n } = this;
    const record = { start, end: n, from, to: n, kind, plain: true };
    this.strings.push(record);
    let segment = from;
    let i = from;
    let end = n;
    while (i < n) {
      const c = text[i];
      if (options.escape && c === '\\' && !options.hole?.(i)) {
        if (options.pythonBraces && text[i + 1] === '{') { i++; continue; } // f"\{x}" still interpolates x
        i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 3 : 2;
        continue;
      }
      if (text.startsWith(close, i)) {
        if (options.doubled && text.startsWith(close, i + close.length)) { i += 2 * close.length; continue; }
        // Kotlin: `""""` closes with the last three quotes.
        if (options.greedy) while (text[i + close.length] === close[0]) i++;
        record.to = i;
        end = i + close.length;
        break;
      }
      if (c === '\n' && !options.multiline) {
        record.to = end = text[i - 1] === '\r' ? i - 1 : i;
        break;
      }
      const hole = this.depth < MAX_DEPTH ? options.hole?.(i) : null;
      if (hole?.skip) { i += hole.skip; continue; }
      if (hole) {
        record.plain = false;
        this.hide(segment, i);
        this.replace(i, i + hole.open, '('.padStart(hole.open));
        this.i = i + hole.open;
        this.depth++;
        hole.code();
        this.depth--;
        const after = Math.min(this.i + hole.close, n);
        if (after > this.i) this.replace(this.i, after, ')'.padEnd(after - this.i));
        i = segment = after;
        continue;
      }
      i++;
    }
    i = Math.min(i, n);
    if (record.to > segment) this.hide(segment, Math.min(record.to, n));
    record.end = Math.min(end, n);
    record.to = Math.min(record.to, n);
    this.i = record.end;
    return end;
  }

  heredocBody({ word, indented, prefix, hole }) {
    const line = new RegExp(`^${indented ? '[ \\t]*' : ''}${word}${prefix ? '\\b' : '[ \\t]*\\r?$'}`, 'gm');
    line.lastIndex = this.i;
    const last = line.exec(this.text);
    if (!last) return; // `1 << SIZE` looks the same
    const to = last.index;
    const record = { start: this.i, end: to + last[0].trimEnd().length, from: this.i, to, kind: 'heredoc', plain: true };
    this.strings.push(record);
    let segment = this.i;
    while (this.i < to) {
      const found = this.text[this.i] === '\\' || this.depth >= MAX_DEPTH ? null : hole?.(this.i);
      if (!found) { this.i += this.text[this.i] === '\\' ? 2 : 1; continue; }
      record.plain = false;
      this.hide(segment, this.i);
      this.replace(this.i, this.i + found.open, '('.padStart(found.open));
      this.i += found.open;
      this.depth++;
      found.code();
      this.depth--;
      const after = Math.min(this.i + 1, this.n);
      this.replace(this.i, after, ')'.slice(0, after - this.i));
      this.i = segment = after;
    }
    if (record.end > segment) this.hide(segment, record.end);
    this.i = Math.max(segment, record.end);
  }

  finish() {
    this.out.push(this.text.slice(this.copied));
    return { code: this.out.join(''), comments: this.comments, strings: this.strings };
  }

  snapshot() {
    return { i: this.i, copied: this.copied, out: this.out.length, comments: this.comments.length, strings: this.strings.length };
  }

  restore(mark) {
    this.i = mark.i;
    this.copied = mark.copied;
    this.out.length = mark.out;
    this.comments.length = mark.comments;
    this.strings.length = mark.strings;
  }
}

// --- JavaScript and TypeScript ------------------------------------------------------------------------------------

// After these words an expression follows, so `/` starts a regex and `<` may start JSX.
const EXPRESSION_AFTER = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'instanceof', 'else', 'do',
  'yield', 'await', 'default', 'extends', 'export', 'finally', 'try']);
const BLOCK_AFTER = new Set(['else', 'do', 'try', 'finally']);

function regexEnd(text, start) {
  let inClass = false;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || c === '\r') return 0;
    if (c === '\\') i++;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return i;
  }
  return 0;
}

// Scans code up to the end, or up to an unmatched `}` when `nested`. Returns false when that brace is missing.
function jsCode(s, nested) {
  const { text, n } = s;
  const stack = [];
  let value = false; // does the previous token end an expression?
  let prev = ''; // previous token
  let newline = false;
  const token = (length, isValue, name = text.slice(s.i, s.i + length)) => {
    s.i += length;
    value = isValue;
    prev = name;
    newline = false;
  };
  while (s.i < n) {
    const c = text[s.i];
    const next = text[s.i + 1];
    if (c === '\n') { newline = true; s.i++; continue; }
    if (c <= ' ') { s.i++; continue; }
    if (c === '/' && next === '/') { s.lineComment(); continue; }
    if (c === '/' && next === '*') { s.blockComment('/*', '*/'); continue; }
    if (c === '#' && next === '!' && s.i <= 1) { s.lineComment(); continue; }
    if (c === '/') {
      const end = value ? 0 : regexEnd(text, s.i);
      if (end) {
        s.string(s.i, s.i + 1, end, end + 1, 'regex');
        token(matchAt(/[a-z]*/y, text, s.i).length, true, 'regex');
      } else token(1, false);
      continue;
    }
    if (c === '"' || c === "'") {
      s.quoted(s.i, s.i + 1, c, 'string', { escape: true });
      token(0, true, 'string');
      continue;
    }
    if (c === '`') {
      s.quoted(s.i, s.i + 1, '`', 'template', { escape: true, multiline: true, hole: (i) => (text[i] === '$' && text[i + 1] === '{'
        ? { open: 2, close: 1, code: () => jsCode(s, true) } : null) });
      token(0, true, 'template');
      continue;
    }
    const word = matchAt(WORD, text, s.i);
    if (word) {
      if (word === 'await' && prev === 'for') { s.i += 5; continue; } // `for await (`
      const property = prev === '.' || prev === '?.' || prev === '#';
      token(word.length, property || !EXPRESSION_AFTER.has(word), property ? 'name' : word);
      continue;
    }
    const number = matchAt(NUMBER, text, s.i);
    if (number) { token(number.length, true, 'number'); continue; }
    if (c === '(') {
      stack.push({ c, control: prev === 'if' || prev === 'while' || prev === 'for' || prev === 'with' });
      token(1, false);
    } else if (c === '[') {
      stack.push({ c });
      token(1, false);
    } else if (c === '{') {
      const block = value || prev === '' || prev === ';' || prev === '{' || prev === '}' || prev === '=>' || prev === ')' || BLOCK_AFTER.has(prev)
        || (prev === ':' && stack.at(-1)?.block !== false && stack.at(-1)?.c === '{');
      stack.push({ c, block });
      token(1, false);
    } else if (c === ')' || c === ']') {
      const open = c === ')' ? '(' : '[';
      const top = stack.at(-1)?.c === open ? stack.pop() : null;
      token(1, !top?.control);
    } else if (c === '}') {
      while (stack.length && stack.at(-1).c !== '{') stack.pop();
      if (!stack.length) {
        if (nested) return true;
        token(1, false);
      } else token(1, !stack.pop().block);
    } else if (c === '<' && !value && s.lang !== 'ts' && jsx(s)) token(0, true, 'jsx');
    else if (c === '=' && next === '>') token(2, false);
    else if (c === '.' && text.startsWith('...', s.i)) token(3, false);
    else if (c === '?' && next === '.' && !/\d/.test(text[s.i + 2] ?? '')) token(2, false);
    else if ((c === '+' || c === '-') && next === c) token(2, value);
    else if (c === '!' && value && next !== '=' && !newline) token(1, true); // TypeScript `x!`
    else token(1, false);
  }
  return !nested;
}

const JSX_NAME = /[\p{ID_Start}$_][\p{ID_Continue}$.:-]*/uy;

// Tries to read a JSX element at `<`. TypeScript also uses `<` for type parameters, so on failure nothing is consumed.
function jsx(s) {
  if (s.jsxFailures > 50) return false;
  const mark = s.snapshot();
  if (jsxElement(s)) return true;
  s.restore(mark);
  s.jsxFailures++;
  return false;
}

function skipSpaceAndComments(s) {
  for (;;) {
    while (s.i < s.n && /\s/.test(s.text[s.i])) s.i++;
    if (s.text.startsWith('//', s.i)) s.lineComment();
    else if (s.text.startsWith('/*', s.i)) s.blockComment('/*', '*/');
    else return;
  }
}

function jsxBraces(s) {
  s.i++;
  if (!jsCode(s, true)) return false;
  s.i++;
  return true;
}

function jsxElement(s) {
  const { text } = s;
  s.i++;
  skipSpaceAndComments(s);
  const name = matchAt(JSX_NAME, text, s.i);
  if (name) {
    s.i += name.length;
    if (text[s.i] === '<') { // <Select<Option> ...>
      const args = matchAt(/<[^(){};]*?>(?=[\s/>])/y, text, s.i);
      if (!args) return false;
      s.i += args.length;
    }
  } else if (text[s.i] !== '>') return false;
  for (;;) {
    skipSpaceAndComments(s);
    const c = text[s.i];
    if (c === '>') { s.i++; return jsxChildren(s); }
    if (c === '/' && text[s.i + 1] === '>') { s.i += 2; return true; }
    if (c === '{') { if (!jsxBraces(s)) return false; continue; }
    const attribute = matchAt(JSX_NAME, text, s.i);
    if (!attribute) return false;
    s.i += attribute.length;
    skipSpaceAndComments(s);
    if (text[s.i] !== '=') {
      if (attribute === 'extends') return false; // <T extends U>(x) => ...
      continue;
    }
    s.i++;
    skipSpaceAndComments(s);
    const q = text[s.i];
    if (q === '"' || q === "'") {
      if (s.quoted(s.i, s.i + 1, q, 'string', { multiline: true }) >= s.n) return false;
    } else if (q === '{') { if (!jsxBraces(s)) return false; } else if (q === '<') { if (!jsxElement(s)) return false; } else return false;
  }
}

function jsxChildren(s) {
  const { text, n } = s;
  let segment = s.i;
  while (s.i < n) {
    const c = text[s.i];
    if (c !== '<' && c !== '{') { s.i++; continue; }
    s.hide(segment, s.i);
    if (c === '{') { if (!jsxBraces(s)) return false; } else {
      const closing = matchAt(/<\s*\/\s*[\p{ID_Continue}$.:-]*\s*>/uy, text, s.i);
      if (closing) { s.i += closing.length; return true; }
      if (!jsxElement(s)) return false;
    }
    segment = s.i;
  }
  return false;
}

// --- Python -------------------------------------------------------------------------------------------------------

const PY_WORD = /[\p{ID_Start}_][\p{ID_Continue}]*/uy;
const PY_PREFIX = /^(?:[rbuft]|br|rb|fr|rf|tr|rt)$/i;

// mode 'hole' stops at the `}`, `!conversion` or `:format` that ends the expression of an f-string.
function pyCode(s, hole) {
  const { text, n } = s;
  let depth = 0;
  while (s.i < n) {
    const c = text[s.i];
    if (c === '#') { s.lineComment(); continue; }
    if (c === '"' || c === "'") { pyString(s, s.i, ''); continue; }
    const word = matchAt(PY_WORD, text, s.i);
    if (word) {
      const start = s.i;
      s.i += word.length;
      if (PY_PREFIX.test(word) && /["']/.test(text[s.i] ?? '')) pyString(s, start, word.toLowerCase());
      continue;
    }
    if (hole) {
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (depth && (c === ')' || c === ']' || c === '}')) depth--;
      else if (!depth && (c === '}' || c === ':' || (c === '!' && text[s.i + 1] !== '='))) return;
    }
    s.i++;
  }
}

function pyString(s, start, prefix) {
  const { text } = s;
  const q = text[s.i];
  const triple = text.startsWith(q.repeat(3), s.i);
  const close = triple ? q.repeat(3) : q;
  const from = s.i + close.length;
  const formatted = /[ft]/.test(prefix);
  const raw = prefix.includes('r');
  const hole = (i) => {
    if (!raw && text[i] === '\\' && text[i + 1] === 'N' && text[i + 2] === '{') {
      const end = text.indexOf('}', i);
      return end > 0 && end - i < 100 ? { skip: end - i + 1 } : null;
    }
    if (text[i] !== '{') return null;
    if (text[i + 1] === '{') return { skip: 2 };
    return { open: 1, close: 1, code: () => { pyCode(s, true); pyFormat(s, close); } };
  };
  s.quoted(start, from, close, 'string', { escape: true, multiline: triple, pythonBraces: formatted, hole: formatted ? hole : undefined });
}

// `!r:>{width}` between the expression and the closing brace.
function pyFormat(s, close) {
  const { text, n } = s;
  let segment = s.i;
  while (s.i < n && text[s.i] !== '}' && !text.startsWith(close, s.i)) {
    if (text[s.i] !== '{') { s.i++; continue; }
    s.hide(segment, s.i);
    s.replace(s.i, s.i + 1, '(');
    s.i++;
    pyCode(s, true);
    pyFormat(s, close);
    if (text[s.i] === '}') { s.replace(s.i, s.i + 1, ')'); s.i++; }
    segment = s.i;
  }
  s.hide(segment, s.i);
}

// --- C#, Rust and the rest ----------------------------------------------------------------------------------------

// Skips code inside an interpolation up to `close` at depth 0 (or `:` for a C# format).
function holeCode(s, step, close, stopAtColon) {
  let depth = 0;
  while (s.i < s.n) {
    const c = s.text[s.i];
    if (!depth && (c === close || (stopAtColon && c === ':' && s.text[s.i + 1] !== ':' && s.text[s.i - 1] !== ':'))) return;
    if (step(s)) continue;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    s.i++;
  }
}

function csharpStep(s) {
  const { text } = s;
  const c = text[s.i];
  if (c === '/' && text[s.i + 1] === '/') { s.lineComment(); return true; }
  if (c === '/' && text[s.i + 1] === '*') { s.blockComment('/*', '*/'); return true; }
  if (c === '#' && !text.slice(text.lastIndexOf('\n', s.i - 1) + 1, s.i).trim()) { s.lineComment('directive'); return true; }
  if (c === "'") {
    const char = matchAt(CHAR, text, s.i);
    if (char) s.string(s.i, s.i + 1, s.i + char.length - 1, s.i + char.length, 'char');
    else s.i++;
    return true;
  }
  if (c === '"' || c === '$' || c === '@') {
    const [open, prefix, quotes] = /^([$@]*)("+)/.exec(text.slice(s.i, s.i + 40)) ?? [];
    if (open) { csharpString(s, prefix, quotes.length); return true; }
  }
  const word = matchAt(WORD, text, s.i);
  if (word) s.i += word.length;
  return Boolean(word);
}

function csharpString(s, prefix, quotes) {
  const { text } = s;
  const start = s.i;
  const verbatim = prefix.includes('@');
  const dollars = prefix.split('$').length - 1;
  const raw = quotes >= 3 && !verbatim;
  const close = raw ? '"'.repeat(quotes) : '"';
  const width = raw ? dollars : 1;
  const hole = (i) => {
    if (text[i] !== '{') return null;
    let run = 1;
    while (text[i + run] === '{') run++;
    if (!raw && run >= 2) return { skip: 2 };
    if (run < width) return { skip: run };
    if (run > width) return { skip: run - width };
    return { open: width, close: width, code: () => {
      holeCode(s, csharpStep, '}', true);
      const from = s.i;
      while (s.i < s.n && text[s.i] !== '}' && text[s.i] !== '\n') s.i++;
      s.hide(from, s.i);
    } };
  };
  s.quoted(start, start + prefix.length + close.length, close, 'string', {
    escape: !verbatim && !raw, multiline: verbatim || raw, doubled: verbatim, hole: dollars ? hole : undefined,
  });
}

function rustStep(s) {
  const { text } = s;
  const c = text[s.i];
  if (c === '/' && text[s.i + 1] === '/') { s.lineComment(); return true; }
  if (c === '/' && text[s.i + 1] === '*') { s.blockComment('/*', '*/', true); return true; }
  const open = c === '"' ? 1 : /^[bc]"/.test(text.slice(s.i, s.i + 2)) ? 2 : 0;
  if (open) { s.quoted(s.i, s.i + open, '"', 'string', { escape: true, multiline: true }); return true; }
  if (c === "'") {
    const char = matchAt(RUST_CHAR, text, s.i);
    if (char) s.string(s.i, s.i + 1, s.i + char.length - 1, s.i + char.length, 'char');
    else s.i++; // a lifetime
    return true;
  }
  const raw = matchAt(/(?:r|br|cr)#*"/y, text, s.i);
  if (raw) {
    const hashes = raw.split('#').length - 1;
    s.quoted(s.i, s.i + raw.length, `"${'#'.repeat(hashes)}`, 'string', { multiline: true });
    return true;
  }
  const word = matchAt(WORD, text, s.i);
  if (word) s.i += word.length;
  return Boolean(word);
}

function simpleStep(config) {
  const step = (s) => {
    const { text } = s;
    const c = text[s.i];
    const before = text[s.i - 1] ?? '\n';
    if (config === SIMPLE.php && (s.i === 0 || text.startsWith('?>', s.i))) { // HTML around the PHP code
      const start = text.indexOf('<?', s.i);
      if (start !== s.i) { s.hide(s.i, start < 0 ? s.n : start); s.i = start < 0 ? s.n : start; return true; }
    }
    if (c === '\n' && s.heredocs.length) {
      s.i++;
      for (const heredoc of s.heredocs.splice(0)) s.heredocBody(heredoc);
      return true;
    }
    if (c === '<' && config.heredoc && before !== '<') {
      config.heredoc.lastIndex = s.i;
      const opener = config.heredoc.exec(text);
      if (opener) {
        const [flag, quote, word] = opener[3] ? opener.slice(1) : opener.slice(4);
        const php = config === SIMPLE.php;
        const open = php ? '{$' : config.interpolation;
        const hole = quote === "'" || !open ? null : ((i) => (text.startsWith(open, i)
          ? { open: php ? 1 : 2, code: () => holeCode(s, step, open === '$(' ? ')' : '}', false) } : null));
        s.heredocs.push({ word, indented: php || Boolean(flag), prefix: php, hole });
        s.i += opener[0].length;
        return true;
      }
    }
    if (config.rawSingle && c === '\\') { s.i += 2; return true; } // \' and \" outside of quotes
    const url = config.urls && matchAt(/url\((?!\s*["'])[^)'"\n]*\)/y, text, s.i);
    if (url) { s.string(s.i, s.i + 4, s.i + url.length - 1, s.i + url.length, 'url'); return true; }
    for (const [open, close] of config.block) if (text.startsWith(open, s.i)) { s.blockComment(open, close, config.nested); return true; }
    for (const open of config.line) {
      if (!text.startsWith(open, s.i) || (open === '#' && ((config.wordy && !/\s/.test(before)) || text[s.i + 1] === '['))) continue;
      s.lineComment();
      return true;
    }
    if (config.quotes.includes(c) && !(config.wordy && !config.rawSingle && /\w/.test(before))) {
      const triple = config.triple && text.startsWith(c.repeat(3), s.i);
      const close = triple ? c.repeat(3) : c;
      const literal = config.rawSingle && c === "'"; // a shell expands nothing here, and a backslash only escapes in $'...'
      const interpolation = literal ? null : config.interpolation;
      const hole = interpolation && ((i) => (text.startsWith(interpolation, i)
        ? { open: 2, close: 1, code: () => holeCode(s, step, interpolation[1] === '(' ? ')' : '}', false) } : null));
      s.quoted(s.i, s.i + close.length, close, 'string', { escape: !config.noEscape && !(literal && before !== '$'), doubled: config.noEscape, multiline: triple || config.multiline, greedy: triple && config.greedy, hole });
      return true;
    }
    if (c === config.raw) { s.quoted(s.i, s.i + 1, c, 'string', { multiline: true }); return true; }
    if (config.char && c === "'") {
      const char = matchAt(CHAR, text, s.i);
      if (char) s.string(s.i, s.i + 1, s.i + char.length - 1, s.i + char.length, 'char');
      else s.i++;
      return true;
    }
    const word = matchAt(config.digitQuote ? /\d[\w.']*|[\p{ID_Start}_][\p{ID_Continue}]*/uy : WORD, text, s.i);
    if (word) s.i += word.length;
    return Boolean(word);
  };
  return step;
}

export function scan(text, lang) {
  const s = new Scanner(text, lang);
  if (lang === 'jsx' || lang === 'ts' || lang === 'tsx') jsCode(s, false);
  else if (lang === 'python') pyCode(s, false);
  else {
    const step = lang === 'csharp' ? csharpStep : lang === 'rust' ? rustStep : SIMPLE[lang] && simpleStep(SIMPLE[lang]);
    if (!step) throw new Error(`Unsupported language: ${lang}`);
    while (s.i < s.n) if (!step(s)) s.i++;
  }
  return s.finish();
}

// 1-based line number for an offset.
export function lineFinder(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

// HTML, Vue, Svelte: HTML comments plus the contents of <script> elements, with the original offsets.
export function scanMarkup(text) {
  const markup = scan(text, 'html');
  const blocks = [...markup.code.matchAll(/(<script\b[^>]*>)([\s\S]*?)(?=<\/script\s*>)/gi)]
    .map((m) => ({ start: m.index + m[1].length, end: m.index + m[0].length }));
  if (!blocks.length) return { ...markup, code: blankOut(text) };
  let only = '';
  for (const { start, end } of blocks) only += blankOut(text.slice(only.length, start)) + text.slice(start, end);
  const script = scan(only + blankOut(text.slice(only.length)), 'ts');
  const outside = markup.comments.filter((c) => !blocks.some((b) => c.start >= b.start && c.end <= b.end));
  return { ...script, comments: [...outside, ...script.comments].sort((a, b) => a.start - b.start) };
}
